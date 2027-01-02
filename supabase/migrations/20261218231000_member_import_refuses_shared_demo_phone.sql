-- BUG-UNIONGROUND-MEMBER-IMPORT-PHONE-FOLLOWUPS-20261219 (#14868), gate
-- follow-up of #14788 (#14662): a phone row for a shared SAMPLE demo member
-- passed validation and then aborted the whole commit with 42501 from
-- guard_shared_demo_personal_data_write. Validation now refuses that row with
-- its own reason, so the batch never looks ready. Nothing else changes.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.validate_member_operations_import(uuid, uuid)'::regprocedure))
    is distinct from 'c1d6c205225f95273bc900b31548ac1d' then
    raise exception 'unreviewed predecessor: public.validate_member_operations_import';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.validate_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  row_item public.organization_import_rows%rowtype;
  errors jsonb;
  member_id uuid;
  raw_member_id text;
  raw_hire_date text;
  raw_deadline text;
  clean_phone text;
  phone_sharing text;
  valid_rows integer;
  invalid_rows integer;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state in ('committed','discarded') then raise exception 'batch is not editable' using errcode = '55000'; end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number
  loop
    errors := '[]'::jsonb;
    member_id := null;
    raw_member_id := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_id', '')), '');
    if raw_member_id is not null then
      if raw_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        member_id := raw_member_id::uuid;
      else
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','member_id','code','invalid_uuid','message','Member ID must be a UUID'
        ));
      end if;
    end if;
    if member_id is null and coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email') is not null then
      select membership.user_id into member_id
      from public.organization_memberships membership join auth.users user_row on user_row.id = membership.user_id
      where membership.organization_id = org and membership.status = 'active'
        and pg_catalog.lower(user_row.email) = pg_catalog.lower(coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email'))
      limit 1;
    end if;
    if member_id is null or not exists (select 1 from public.organization_memberships membership
      where membership.organization_id = org and membership.user_id = member_id and membership.status = 'active') then
      -- A supplied id outside this organization is an unresolved member.
      -- Do not use it for chapter, case-reference or stored resolution lookups.
      member_id := null;
      errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member','code','member_not_found','message','Existing active member not found'));
    end if;
    if batch.kind = 'member' then
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'member_number', '')) > 80 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','too_long','message','Member number is limited to 80 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'job_title', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','job_title','code','too_long','message','Job title is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'department', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','department','code','too_long','message','Department is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'work_location', '')) > 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','work_location','code','too_long','message','Work location is limited to 200 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'membership_class', '')) > 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','membership_class','code','too_long','message','Membership classification is limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'administrative_notes', '')) > 4000 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','administrative_notes','code','too_long','message','Administrative notes are limited to 4,000 characters'));
      end if;
      if nullif(row_item.normalized_data ->> 'preferred_language', '') is not null
         and not private.is_language(row_item.normalized_data ->> 'preferred_language') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','preferred_language','code','invalid_language','message','Preferred language must be en or es'));
      end if;
      -- #14662: a phone follows the rule a member's own phone follows
      -- (set_my_profile_details). A blank cell imports no phone. Nothing here
      -- reads the member's saved phone: a refusal that depended on it would
      -- tell the admin about a phone the member keeps private.
      clean_phone := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone', '')), '');
      phone_sharing := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone_sharing', ''))), '');
      if clean_phone is not null
         and (pg_catalog.char_length(clean_phone) not between 7 and 40 or clean_phone !~ '^[0-9+().\- ]+$') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','phone','code','invalid_phone','message','Phone must be 7 to 40 digits, spaces or + ( ) . -'));
      end if;
      if phone_sharing is not null and phone_sharing not in ('private','only_me','shared','admins') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','phone_sharing','code','invalid_phone_sharing','message','Phone sharing must be private or shared'));
      end if;
      -- #14868: a shared SAMPLE demo member's profile details are practice
      -- only (guard_shared_demo_personal_data_write refuses the write at
      -- commit, aborting the whole batch), so the row is refused here first.
      if clean_phone is not null and member_id is not null
         and private.is_shared_demo_persona_user(member_id) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','phone','code','shared_demo_member_phone','message','A shared demo member''s phone cannot be imported'));
      end if;
      -- Keep an empty cell's legacy meaning. A supplied nonempty value must parse.
      raw_hire_date := nullif(row_item.normalized_data ->> 'hire_date', '');
      if raw_hire_date is not null and private.regional_import_date(raw_hire_date, batch.regional_date_order) is null then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','hire_date','code','ambiguous_or_invalid_date','message','Use an unambiguous hire date or YYYY-MM-DD'));
      end if;
      if nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_number', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'member_number'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        ) or exists (
          select 1 from public.organization_member_operational_profiles profile
          where profile.organization_id = org and profile.member_user_id is distinct from member_id
            and pg_catalog.lower(profile.member_number) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','duplicate','message','Member number must be unique'));
      end if;
    else
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'title', ''))) not between 1 and 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','title','code','invalid_title','message','Title is required and limited to 200 characters'));
      end if;
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', ''))) not between 1 and 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','invalid_reference','message','Reference is required and limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'articles', '')) > 500 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','articles','code','too_long','message','Articles are limited to 500 characters'));
      end if;
      if not exists (select 1 from public.chapters chapter where chapter.id = row_item.normalized_data ->> 'chapter_id' and chapter.organization_id = org) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','chapter_id','code','chapter_not_found','message','Chapter not found'));
      end if;
      if member_id is not null and not exists (
        select 1
        from public.member_profiles profile
        where profile.id = member_id
          and profile.chapter_id = row_item.normalized_data ->> 'chapter_id'
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','chapter_id','code','case_owner_chapter_mismatch',
          'message','Grievance chapter must match the member case-owning chapter'
        ));
      end if;
      raw_deadline := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'deadline', '')), '');
      if raw_deadline is not null then
        begin
          perform raw_deadline::date;
          -- fixed-zone: retain the grievance import range while changing roster hire date parsing.
          if raw_deadline::date < private.local_day(private.record_time_zone(org, null, null)) - 3650 or raw_deadline::date > private.local_day(private.record_time_zone(org, null, null)) + 3650 then
            errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','out_of_range','message','Deadline must be within 10 years'));
          end if;
        exception when others then
          errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','invalid_date','message','Deadline must be a valid date'));
        end;
      end if;
      if member_id is not null and nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and duplicate_row.normalized_data ->> '_resolved_member_id' = member_id::text
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'reference'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        ) or exists (
          select 1 from public.member_cases existing_case
          where existing_case.user_id = member_id
            and pg_catalog.lower(existing_case.reference) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','duplicate','message','Reference already exists for this member'));
      end if;
    end if;
    update public.organization_import_rows set normalized_data = normalized_data || pg_catalog.jsonb_build_object('_resolved_member_id', member_id),
      validation_errors = errors where batch_id = batch.id and row_number = row_item.row_number;
  end loop;
  -- #14662: two rows that give one member different phones or sharing
  -- choices are both refused, so no row is dropped silently at commit.
  if batch.kind = 'member' then
    update public.organization_import_rows as phone_row
    set validation_errors = phone_row.validation_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'field','phone','code','duplicate_member_phone','message','Another row gives this member a different phone or sharing choice'))
    where phone_row.batch_id = batch.id
      and phone_row.normalized_data ->> '_resolved_member_id' is not null
      and nullif(pg_catalog.btrim(coalesce(phone_row.normalized_data ->> 'phone', '')), '') is not null
      and exists (
        select 1 from public.organization_import_rows other_row
        where other_row.batch_id = batch.id and other_row.row_number <> phone_row.row_number
          and other_row.normalized_data ->> '_resolved_member_id' = phone_row.normalized_data ->> '_resolved_member_id'
          and nullif(pg_catalog.btrim(coalesce(other_row.normalized_data ->> 'phone', '')), '') is not null
          and (pg_catalog.btrim(other_row.normalized_data ->> 'phone') <> pg_catalog.btrim(phone_row.normalized_data ->> 'phone')
            or (pg_catalog.lower(pg_catalog.btrim(coalesce(other_row.normalized_data ->> 'phone_sharing', ''))) in ('shared','admins'))
              <> (pg_catalog.lower(pg_catalog.btrim(coalesce(phone_row.normalized_data ->> 'phone_sharing', ''))) in ('shared','admins')))
      );
  end if;
  select pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) = 0),
    pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) > 0)
  into valid_rows, invalid_rows from public.organization_import_rows row where row.batch_id = batch.id;
  update public.organization_import_batches set state = 'validated', valid_count = valid_rows, error_count = invalid_rows,
    validated_at = pg_catalog.now() where id = batch.id;
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'validated', 'validCount', valid_rows, 'errorCount', invalid_rows
  );
  perform private.member_operations_store_receipt(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

commit;

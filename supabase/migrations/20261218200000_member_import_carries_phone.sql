-- REQ-UNIONGROUND-MEMBER-IMPORT-CARRIES-PHONE-20261218 (#14662), project decision
-- 19A of Dec 18, 2026: the member import carries a phone with the member's
-- sharing choice; grievance import stays Admin-only (the roster delegate of
-- #14531 is not given it).
--
-- - stage: a member row may carry `phone` and `phone_sharing`.
-- - validate: a phone follows the member's own rule (7 to 40 characters of
--   digits, spaces and + ( ) . -); sharing is private (only_me) or shared
--   (admins), private when blank; two rows giving one member different
--   phones or sharing are refused. Each refusal names its field and reason.
-- - commit: fills the member's empty phone in public.member_profile_details
--   and never replaces a saved one. Shared reaches admins only when the
--   importing organization is the member's one active organization. The
--   batch stays all or nothing: any refused row blocks the commit.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.stage_member_operations_import(text, text, jsonb, jsonb, uuid)'::regprocedure))
    is distinct from 'c205aa1f32e0bba6e76767a0399dc4d2' then
    raise exception 'unreviewed predecessor: public.stage_member_operations_import';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.validate_member_operations_import(uuid, uuid)'::regprocedure))
    is distinct from 'afcd01a5ae217066ef8fad7e3a5a7521' then
    raise exception 'unreviewed predecessor: public.validate_member_operations_import';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.commit_member_operations_import(uuid, uuid)'::regprocedure))
    is distinct from '7fce9ed32e258934eada0e685c74bb10' then
    raise exception 'unreviewed predecessor: public.commit_member_operations_import';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.stage_member_operations_import(p_kind text, p_filename text, p_mapping jsonb, p_rows jsonb, p_idempotency_key uuid)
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
  created_batch_id uuid;
  request_payload jsonb;
  prior jsonb;
  result jsonb;
  allowed_fields text[];
begin
  if p_idempotency_key is null or p_kind not in ('member','grievance')
     or pg_catalog.jsonb_typeof(p_mapping) <> 'object'
     or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_mapping)) > 64
     or pg_catalog.octet_length(pg_catalog.convert_to(p_mapping::text, 'UTF8')) > 65536
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_mapping) key
       where pg_catalog.char_length(key) > 200)
     or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) < 1
     or pg_catalog.jsonb_array_length(p_rows) > 500
     or pg_catalog.octet_length(pg_catalog.convert_to(p_rows::text, 'UTF8')) > 2097152
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_filename, ''))) not between 1 and 240 then
    raise exception 'import kind must be member or grievance and contain 1 to 500 rows' using errcode = '22023';
  end if;
  allowed_fields := case when p_kind = 'member' then array[
    'member_id','email','member_number','job_title','department','work_location',
    'hire_date','membership_class','preferred_language','administrative_notes',
    'phone','phone_sharing'
  ] else array[
    'member_id','member_email','chapter_id','reference','title','deadline','articles'
  ] end;
  if exists (
      select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped
      where mapped.value <> '' and mapped.value <> all(allowed_fields)
    ) or (
      select pg_catalog.count(*) from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value <> ''
    ) <> (
      select pg_catalog.count(distinct mapped.value) from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value <> ''
    ) or not exists (
      select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped
      where mapped.value in ('member_id', case when p_kind = 'member' then 'email' else 'member_email' end)
    ) or (p_kind = 'grievance' and exists (
      select required.field from pg_catalog.unnest(array['chapter_id','reference','title']) required(field)
      where not exists (select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value = required.field)
    )) then
    raise exception 'import mapping is incomplete, duplicated, or unsupported' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) item(value)
       where pg_catalog.jsonb_typeof(item.value) <> 'object')
     or (select pg_catalog.count(*)
      from pg_catalog.jsonb_array_elements(p_rows) item(value)
      cross join lateral pg_catalog.jsonb_object_keys(case
        when pg_catalog.jsonb_typeof(item.value) = 'object' then item.value else '{}'::jsonb end)) > 10000
     or exists (
       select 1
       from pg_catalog.jsonb_array_elements(p_rows) item(value)
       cross join lateral pg_catalog.jsonb_each(case
         when pg_catalog.jsonb_typeof(item.value) = 'object' then item.value else '{}'::jsonb end) cell
       where cell.key <> all(allowed_fields)
          or pg_catalog.jsonb_typeof(cell.value) not in ('string','null')
          or pg_catalog.char_length(coalesce(cell.value #>> '{}', '')) > 10000
     ) then
    raise exception 'import rows exceed the bounded allowlist' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object(
    'kind', p_kind,
    'filename', pg_catalog.btrim(p_filename),
    'mapping', p_mapping,
    'rowCount', pg_catalog.jsonb_array_length(p_rows),
    'rowsSha256', pg_catalog.encode(extensions.digest(p_rows::text, 'sha256'), 'hex')
  );
  prior := private.member_operations_replay(
    org, 'stage_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  insert into public.organization_import_batches (
    organization_id, kind, filename, mapping, row_count, created_by, regional_date_order
  ) values (org, p_kind, pg_catalog.btrim(p_filename), p_mapping, pg_catalog.jsonb_array_length(p_rows), (select auth.uid()),
    (select o.regional_date_order from public.organizations as o where o.id = org))
  returning id into created_batch_id;
  insert into public.organization_import_rows (organization_id, batch_id, row_number, normalized_data)
  select org, created_batch_id, item.ordinality::integer, item.value
  from pg_catalog.jsonb_array_elements(p_rows) with ordinality item(value, ordinality)
  where pg_catalog.jsonb_typeof(item.value) = 'object'
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(item.value)) <= 64;
  if (select pg_catalog.count(*) from public.organization_import_rows row where row.batch_id = created_batch_id)
     <> pg_catalog.jsonb_array_length(p_rows) then
    raise exception 'every import row must be a bounded object' using errcode = '22023';
  end if;
  result := pg_catalog.jsonb_build_object(
    'id', created_batch_id, 'state', 'uploaded', 'rowCount', pg_catalog.jsonb_array_length(p_rows)
  );
  perform private.member_operations_store_receipt(
    org, 'stage_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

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

CREATE OR REPLACE FUNCTION public.commit_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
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
  imported integer := 0;
  row_item public.organization_import_rows%rowtype;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
  validation_result jsonb;
  row_phone text;
  row_member uuid;
begin
  prior := private.member_operations_replay(
    org, 'commit_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state <> 'validated' then raise exception 'batch must be validated' using errcode = '55000'; end if;
  validation_result := public.validate_member_operations_import(batch.id, extensions.gen_random_uuid());
  select * into batch from public.organization_import_batches
  where id = p_batch_id and organization_id = org for update;
  if batch.error_count > 0 or exists (select 1 from public.organization_import_rows row
    where row.batch_id = batch.id and row.organization_id = org
      and pg_catalog.jsonb_array_length(row.validation_errors) > 0) then
    result := validation_result || pg_catalog.jsonb_build_object(
      'state', 'validated', 'committed', false, 'reason', 'revalidation_failed'
    );
    perform private.member_operations_store_receipt(
      org, 'commit_member_operations_import', p_idempotency_key, request_payload, result
    );
    return result;
  end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number for update
  loop
    if batch.kind = 'member' then
      insert into public.organization_member_operational_profiles as existing_profile (
        organization_id, member_user_id, member_number, job_title, department, work_location,
        hire_date, membership_class, preferred_language, administrative_notes, updated_by
      ) values (
        org, (row_item.normalized_data ->> '_resolved_member_id')::uuid,
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'job_title'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'department'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'work_location'), ''),
        private.regional_import_date(row_item.normalized_data ->> 'hire_date', batch.regional_date_order),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'membership_class'), ''),
        nullif(row_item.normalized_data ->> 'preferred_language', ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'administrative_notes'), ''),
        (select auth.uid())
      ) on conflict (organization_id, member_user_id) do update
        set member_number = case when row_item.normalized_data ? 'member_number'
              then excluded.member_number else existing_profile.member_number end,
            job_title = case when row_item.normalized_data ? 'job_title'
              then excluded.job_title else existing_profile.job_title end,
            department = case when row_item.normalized_data ? 'department'
              then excluded.department else existing_profile.department end,
            work_location = case when row_item.normalized_data ? 'work_location'
              then excluded.work_location else existing_profile.work_location end,
            hire_date = coalesce(excluded.hire_date, existing_profile.hire_date),
            membership_class = case when row_item.normalized_data ? 'membership_class'
              then excluded.membership_class else existing_profile.membership_class end,
            preferred_language = case when row_item.normalized_data ? 'preferred_language'
              then excluded.preferred_language else existing_profile.preferred_language end,
            administrative_notes = case when row_item.normalized_data ? 'administrative_notes'
              then excluded.administrative_notes else existing_profile.administrative_notes end,
            version = existing_profile.version + 1,
            updated_by = excluded.updated_by, updated_at = pg_catalog.now();
      -- #14662: fill the member's empty phone. Private unless the row says
      -- shared; shared reaches admins only when this is the member's one
      -- active organization, because the row is the member's across every
      -- local and another local's admins were never given the phone. A
      -- phone the member saved is kept, with the same outcome whether or not
      -- it matches, so nothing tells the admin about a private phone.
      row_phone := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone', '')), '');
      row_member := (row_item.normalized_data ->> '_resolved_member_id')::uuid;
      if row_phone is not null then
        insert into public.member_profile_details as details (user_id, phone, phone_visibility, updated_at)
        values (
          row_member, row_phone,
          case when pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone_sharing', '')))
              in ('shared','admins')
            and not exists (
              select 1 from public.organization_memberships other_membership
              where other_membership.user_id = row_member and other_membership.status = 'active'
                and other_membership.organization_id <> org
            ) then 'admins' else 'only_me' end,
          pg_catalog.now()
        ) on conflict (user_id) do update
          set phone = excluded.phone, phone_visibility = excluded.phone_visibility, updated_at = pg_catalog.now()
          where details.phone is null;
      end if;
    else
      insert into public.member_cases (
        user_id, organization_id, chapter_id, reference, title, deadline, case_type, articles, step, status
      ) values (
        (row_item.normalized_data ->> '_resolved_member_id')::uuid, org,
        row_item.normalized_data ->> 'chapter_id', pg_catalog.btrim(row_item.normalized_data ->> 'reference'),
        pg_catalog.btrim(row_item.normalized_data ->> 'title'), nullif(row_item.normalized_data ->> 'deadline', '')::date,
        'Other', coalesce(row_item.normalized_data ->> 'articles', ''), 'Intake', 'active'
      );
    end if;
    imported := imported + 1;
  end loop;
  update public.organization_import_batches set state = 'committed', committed_at = pg_catalog.now() where id = batch.id;
  perform private.mi1_w2_write_audit(org, 'member_operations_import_committed', pg_catalog.jsonb_build_object(
    'organizationId', org, 'batchId', batch.id, 'kind', batch.kind, 'count', imported
  ));
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'committed', 'importedCount', imported
  );
  perform private.member_operations_store_receipt(
    org, 'commit_member_operations_import', p_idempotency_key, request_payload, result
  );
  perform private.learning_casework_journal('case_operations_import', null, true);
  return result;
end;
end;
$function$;

commit;

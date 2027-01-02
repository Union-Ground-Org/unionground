-- #15822 rollback: restore the 20261218236000 import body and forget the private
-- phones. Phones already corrected stay as they are.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.commit_member_operations_import(uuid, uuid)'::regprocedure))
    is distinct from '258ecf447bf81c89495e61bed393e70e' then
    raise exception 'unreviewed successor: public.commit_member_operations_import' using errcode = '55000';
  end if;
end;
$preflight$;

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
  row_sharing text;
  row_written integer;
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
        row_sharing := case when pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone_sharing', '')))
              in ('shared','admins')
            and not exists (
              select 1 from public.organization_memberships other_membership
              where other_membership.user_id = row_member and other_membership.status = 'active'
                and other_membership.organization_id <> org
            ) then 'admins' else 'only_me' end;
        insert into public.member_profile_details as details (user_id, phone, phone_visibility, updated_at)
        values (row_member, row_phone, row_sharing, pg_catalog.now())
        on conflict (user_id) do update
          set phone = excluded.phone, phone_visibility = excluded.phone_visibility, updated_at = pg_catalog.now()
          where details.phone is null;
        get diagnostics row_written = row_count;
        -- #14875: remember that this import, not the member, shared the
        -- phone, so a later join to another local can withdraw it.
        if row_written > 0 and row_sharing = 'admins' then
          insert into private.member_import_shared_phones (user_id, organization_id, phone_md5)
          values (row_member, org, pg_catalog.md5(row_phone))
          on conflict (user_id) do update
            set organization_id = excluded.organization_id, phone_md5 = excluded.phone_md5, shared_at = pg_catalog.now();
        end if;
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

-- A marker stands only while the profile keeps the sharing the import set, so
-- the private ones are those whose profile says only_me.
delete from private.member_import_shared_phones marker
  using public.member_profile_details details
  where details.user_id = marker.user_id and details.phone_visibility = 'only_me';
comment on table private.member_import_shared_phones is
  'Phones a member import shared with admins (#14875): the member, the importing organization and an md5 of the phone (never the phone). Read only by the triggers that withdraw that sharing when the member joins another organization; forgotten when the member changes the phone or its sharing, or the profile row is deleted.';

commit;

-- BUG-UNIONGROUND-IMPORTED-SHARED-PHONE-REACHES-A-LATER-LOCAL-20261219
-- (#14875, line 1; gate follow-up of #14788 for #14662): a member import
-- shares a phone with admins only when the importing organization is the
-- member's one active organization. The phone lives on the member's one
-- profile row, so when that member later became active in a second local,
-- the second local's admins saw a phone they were never given.
--
-- - private.member_import_shared_phones remembers a sharing the import chose
--   (member, importing organization, and an md5 of the phone, never the
--   phone itself). Nothing reads it but the two
--   triggers below; no Data API role can. It carries no foreign key, so it
--   stays outside the account case graph: the trigger that forgets a marker
--   also runs when the profile row is deleted (account deletion cascades to
--   that row), so no marker outlives its member.
-- - commit_member_operations_import writes that marker when it fills a phone
--   as shared. Nothing else in the function changes.
-- - The member's own later change of the phone or its sharing forgets the
--   marker: a choice the member makes is never changed. A profile save that
--   leaves both as they were (the profile form always sends them) is not a
--   change. A learning-period undo that restores the import-era sharing is
--   the member's own act and is left as it is.
-- - Imports committed before this migration get their markers here: only
--   where the member's profile row is still exactly as that commit wrote it
--   (its updated_at is the commit's time), so a sharing the member chose, or
--   a phone the import skipped, is never credited to the import. A member
--   already active in another organization has that sharing withdrawn now,
--   which closes the leak for members who joined before this migration.
-- - When the member becomes active in another organization, a phone whose
--   sharing came from the import and is unchanged since goes back to private
--   (only_me) and the marker is forgotten. The member can share it again.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.commit_member_operations_import(uuid, uuid)'::regprocedure))
    is distinct from '891ae6ae63e5de154cb1046bba250de1' then
    raise exception 'unreviewed predecessor: public.commit_member_operations_import';
  end if;
  if pg_catalog.to_regclass('private.member_import_shared_phones') is not null then
    raise exception 'private.member_import_shared_phones already exists';
  end if;
end;
$predecessor$;

create table private.member_import_shared_phones (
  user_id uuid primary key,
  organization_id uuid not null,
  phone_md5 text not null check (phone_md5 ~ '^[0-9a-f]{32}$'),
  shared_at timestamptz not null default pg_catalog.now()
);
create index member_import_shared_phones_organization_idx on private.member_import_shared_phones (organization_id);
alter table private.member_import_shared_phones enable row level security;
revoke all on table private.member_import_shared_phones from public, anon, authenticated, service_role;
comment on table private.member_import_shared_phones is
  'Phones a member import shared with admins (#14875): the member, the importing organization and an md5 of the phone (never the phone). Read only by the triggers that withdraw that sharing when the member joins another organization; forgotten when the member changes the phone or its sharing, or the profile row is deleted.';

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


-- Markers for imports committed before this migration: the latest committed
-- member batch whose row shared the phone, where the member's profile row is
-- still as that commit wrote it (the import set updated_at = now(), the
-- commit's time; any later write moves it).
insert into private.member_import_shared_phones (user_id, organization_id, phone_md5, shared_at)
select distinct on (details.user_id) details.user_id, batch.organization_id, pg_catalog.md5(details.phone), batch.committed_at
from public.organization_import_batches batch
join public.organization_import_rows row_item on row_item.batch_id = batch.id
join public.member_profile_details details
  on details.user_id = (row_item.normalized_data ->> '_resolved_member_id')::uuid
where batch.kind = 'member' and batch.state = 'committed' and batch.committed_at is not null
  and row_item.normalized_data ? '_resolved_member_id'
  and pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone_sharing', ''))) in ('shared','admins')
  and details.phone_visibility = 'admins'
  and details.phone = nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'phone', '')), '')
  and details.updated_at = batch.committed_at
order by details.user_id, batch.committed_at desc
on conflict (user_id) do nothing;

-- A marked member already active in another organization: that local was
-- never given the phone, so the import's sharing is withdrawn now, as a later
-- join would. (The update forgets the marker through the trigger below once
-- it exists; this runs before it, so the marker is deleted here.)
update public.member_profile_details details
  set phone_visibility = 'only_me', updated_at = pg_catalog.now()
  from private.member_import_shared_phones marker
  where details.user_id = marker.user_id
    and pg_catalog.md5(details.phone) = marker.phone_md5
    and details.phone_visibility = 'admins'
    and exists (
      select 1 from public.organization_memberships other_membership
      where other_membership.user_id = marker.user_id and other_membership.status = 'active'
        and other_membership.organization_id <> marker.organization_id);
delete from private.member_import_shared_phones marker
  where exists (
    select 1 from public.organization_memberships other_membership
    where other_membership.user_id = marker.user_id and other_membership.status = 'active'
      and other_membership.organization_id <> marker.organization_id);
-- end of backfill

create or replace function private.forget_member_import_shared_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- #14875: the member changed the phone or its sharing, so the choice is
  -- theirs now; or the profile row is gone (account deletion), so is the
  -- marker. A save that leaves both as they were changes nothing.
  if tg_op = 'UPDATE' and new.phone is not distinct from old.phone
     and new.phone_visibility is not distinct from old.phone_visibility then
    return null;
  end if;
  delete from private.member_import_shared_phones marker
    where marker.user_id = case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  return null;
end;
$function$;
revoke all on function private.forget_member_import_shared_phone() from public, anon, authenticated, service_role;
comment on function private.forget_member_import_shared_phone() is
  'Forgets an import-set phone sharing once the phone or its sharing changes, or the profile row is deleted (#14875).';

create trigger forget_member_import_shared_phone
after update of phone, phone_visibility or delete on public.member_profile_details
for each row execute function private.forget_member_import_shared_phone();

create or replace function private.withdraw_import_shared_phone_on_other_organization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  marker private.member_import_shared_phones%rowtype;
begin
  -- It may write the member's profile row, a case-graph table: the gate first.
  perform private.lock_case_graph(array[new.user_id], array[]::uuid[]);
  if new.status is distinct from 'active' then
    return null;
  end if;
  select * into marker from private.member_import_shared_phones m where m.user_id = new.user_id for update;
  if not found or marker.organization_id = new.organization_id then
    return null;
  end if;
  -- #14875: the import shared this phone with its one local's admins; this
  -- local was never given it. A phone or sharing the member has written
  -- since is not touched (that write already forgot the marker).
  update public.member_profile_details details
    set phone_visibility = 'only_me', updated_at = pg_catalog.now()
    where details.user_id = new.user_id and pg_catalog.md5(details.phone) = marker.phone_md5 and details.phone_visibility = 'admins';
  delete from private.member_import_shared_phones m where m.user_id = new.user_id;
  return null;
end;
$function$;
revoke all on function private.withdraw_import_shared_phone_on_other_organization() from public, anon, authenticated, service_role;
comment on function private.withdraw_import_shared_phone_on_other_organization() is
  'Makes an import-shared, unchanged phone private when its member becomes active in another organization (#14875).';

create trigger withdraw_import_shared_phone_on_other_organization
after insert or update of status on public.organization_memberships
for each row execute function private.withdraw_import_shared_phone_on_other_organization();

-- Review the new triggers and their functions; an unreviewed dependency
-- blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'public' and (table_name, object_name) in (
        ('member_profile_details', 'forget_member_import_shared_phone'),
        ('organization_memberships', 'withdraw_import_shared_phone_on_other_organization')))
   or (kind = 'function' and schema_name = 'private' and object_name in (
        'forget_member_import_shared_phone()',
        'withdraw_import_shared_phone_on_other_organization()'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_import_shared_phone_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after import shared phone withdrawal: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_import_shared_phone_lifecycle$;

notify pgrst, 'reload schema';
commit;

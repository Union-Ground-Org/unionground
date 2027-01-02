begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- #14514, project decision D1. Keep existing case/file reads and the member
-- and coordinator write branches. The old one-step register RPC was retired
-- by 20261206095030; only the two-phase upload path remains.
do $preflight$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.begin_member_case_file_upload(uuid,uuid,text,text,bigint)', '2f444b43fe21bfd47a9ccaa8fb919c10'),
    ('public.sensitive_case_upload_target(uuid)', 'd86898d52954cb688bb0aca9e98c4d64'),
    ('public.confirm_member_case_file_upload(uuid)', 'e090579bda2789e1551d0121426c68fc'),
    ('public.abort_member_case_file_upload(uuid)', 'a4b471ecc0493e040a4c5ced2d0decbe'),
    ('private.can_write_member_case_object(text,text)', 'a7ca7afd441f15a42dbf261a2c4558d3'),
    ('public.request_member_case_file_removal(uuid,uuid)', '663d2bf2a0b41d671514c2305d7defa2'),
    ('public.list_archived_member_case_files(uuid,timestamptz,uuid)', '3f5cb0a6a7f663d41cfe225c23ab7d5e'),
    ('public.restore_member_case_file(uuid)', 'cc5e76632e5b04767c79b24c24346209'),
    ('private.learning_undo_case_file(text,jsonb)', 'f4e2d74411f8fb1f5ce1db8ce38cc71d')
  ) as v(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(reviewed.signature)))
        is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
    if exists (
      select 1 from private.account_lifecycle_trigger_review r
      join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(reviewed.signature)
      where r.kind = 'function' and r.schema_name = p.pronamespace::regnamespace::text
        and r.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
        and r.definition_hash is distinct from reviewed.digest
    ) then
      raise exception 'stale trigger review for %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

-- Clients also call this predicate before offering controls. A database that
-- predates D1 has no such RPC and the steward's file list stays read only.
create function public.can_write_assigned_steward_case_files(p_case_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1 from public.member_cases c
    where c.id = p_case_id and c.steward_user_id = (select auth.uid())
      and c.user_id <> (select auth.uid())
      and not private.member_pin_session_restricted()
      and not private.is_shared_demo_persona_user((select auth.uid()))
      and private.mfa_satisfied()
      and private.member_case_is_live(c.id)
      and private.member_case_visible_to_caller(c.id)
      and (
        private.chapter_grievance_steward_scope(c.chapter_id, c.user_id)
        or (
          -- Only chapter-wide coverage survives the owner's membership ending.
          c.organization_id = private.current_member_organization()
          and private.chapter_case_readable(c)
          and private.actor_role_covers_member((select auth.uid()), c.chapter_id, 'steward', null, true)
          and not exists (
            select 1 from public.organization_memberships om
            join public.member_chapter_memberships cm on cm.user_id = om.user_id
            where om.organization_id = c.organization_id and om.user_id = c.user_id
              and cm.chapter_id = c.chapter_id and om.status = 'active' and cm.status = 'active'
          )
        )
      )
  );
$function$;
comment on function public.can_write_assigned_steward_case_files(uuid) is
  'Whether the current assigned steward can attach case files and manage only their own uploads.';
revoke all on function public.can_write_assigned_steward_case_files(uuid) from public, anon, authenticated, service_role;
grant execute on function public.can_write_assigned_steward_case_files(uuid) to authenticated;

create or replace function public.begin_member_case_file_upload(p_file_id uuid, p_case_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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
  caller uuid := (select auth.uid());
  case_row public.member_cases%rowtype;
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_file_id is null then raise exception 'file id required' using errcode = '22023'; end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'file type is not accepted' using errcode = '22023'; end if;

  select c.* into case_row from public.member_cases c
  where c.id = p_case_id
    and (
      c.user_id = caller
      or (public.staff_can_see_user(c.user_id, 'coordinator')
        and private.member_case_visible_to_caller(c.id))
      or public.can_write_assigned_steward_case_files(c.id)
    )
  for update of c;
  if case_row.id is null then raise exception 'case unavailable' using errcode = '22023'; end if;
  insert into public.member_case_files(
    id, case_id, user_id, object_name, filename, mime_type, size_bytes,
    uploaded_by, confirmed_at, cleanup_requested_at
  ) values (
    p_file_id, case_row.id, case_row.user_id,
    case_row.user_id || '/' || case_row.id || '/' || p_file_id || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, null, null
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'caseId', inserted.case_id, 'userId', inserted.user_id,
    'bucketId', inserted.bucket_id, 'objectName', inserted.object_name,
    'filename', inserted.filename, 'mimeType', inserted.mime_type,
    'sizeBytes', inserted.size_bytes, 'uploadedBy', inserted.uploaded_by,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at);
end;
end;
$function$;

create or replace function public.sensitive_case_upload_target(p_file_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  perform private.member_pin_require_full_session();

declare f public.member_case_files%rowtype; org uuid;
begin
  perform private.casework_require_mfa();
  select * into f from public.member_case_files where id = p_file_id
    and uploaded_by = (select auth.uid()) and confirmed_at is null and removal_requested_at is null
    and cleanup_requested_at is null;
  if f.id is null then raise exception 'file unavailable' using errcode = '42501'; end if;
  select organization_id into org from public.member_cases where id = f.case_id;
  if org is distinct from private.mi1_require_selected_organization()
    or not (f.user_id = (select auth.uid()) or (public.staff_can_see_user(f.user_id, 'coordinator')
      and private.casework_staff_can_access(f.case_id))
      or public.can_write_assigned_steward_case_files(f.case_id)) then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  return to_jsonb(f) || jsonb_build_object('organization_id', org);
end;
end;
$function$;

create or replace function public.confirm_member_case_file_upload(p_file_id uuid)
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
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  join public.member_cases c on c.id = f.case_id and c.user_id = f.user_id
  where f.id = p_file_id and f.uploaded_by = caller
    and f.cleanup_requested_at is null
    and f.removal_requested_at is null
    and (
      c.user_id = caller
      or (public.staff_can_see_user(c.user_id, 'coordinator')
        and private.member_case_visible_to_caller(c.id))
      or public.can_write_assigned_steward_case_files(c.id)
    )
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  select o.* into object from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
      and coalesce(o.metadata ->> 'mimetype', '') = file_row.mime_type
      and coalesce(o.metadata ->> 'size', '') = file_row.size_bytes::text
    for update;
  if object.id is null then
    raise exception 'uploaded file was not found' using errcode = '22023';
  end if;
  if not private.private_upload_is_current(file_row.bucket_id, file_row.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  update public.member_case_files set confirmed_at = coalesce(confirmed_at, now())
    where id = file_row.id returning * into file_row;
  -- Journalled once, when it first becomes visible.
  if file_row.confirmed_at = pg_catalog.now() then
    perform private.learning_journal_append('case_file_upload', 'public.member_case_files', file_row.id::text, null,
      private.learning_fingerprint(private.learning_case_file_state(file_row.id)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', file_row.id, 'caseId', file_row.case_id, 'userId', file_row.user_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at);
end;
end;
$function$;

create or replace function public.abort_member_case_file_upload(p_file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id and f.uploaded_by = caller and f.confirmed_at is null
    and (
      f.user_id = caller
      or (public.staff_can_see_user(f.user_id, 'coordinator')
        and private.member_case_visible_to_caller(f.case_id))
      or public.can_write_assigned_steward_case_files(f.case_id)
    )
  for update;
  if file_row.id is null then
    return pg_catalog.jsonb_build_object('deleted', false, 'absent', true, 'id', p_file_id);
  end if;
  if not exists (select 1 from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name) then
    delete from public.member_case_files where id = file_row.id;
    return pg_catalog.jsonb_build_object('deleted', true, 'absent', false, 'id', file_row.id);
  end if;
  update public.member_case_files
  set cleanup_requested_at = coalesce(cleanup_requested_at, now())
  where id = file_row.id and confirmed_at is null
  returning * into file_row;
  return pg_catalog.jsonb_build_object(
    'deleted', false, 'absent', false, 'cleanupQueued', true,
    'cleanupRequestedAt', file_row.cleanup_requested_at, 'id', file_row.id);
end;
end;
$function$;

create or replace function private.can_write_member_case_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from public.member_case_files f
    where f.bucket_id = p_bucket and f.object_name = p_name
      and ((f.confirmed_at is null and f.uploaded_by = (select auth.uid()))
        or f.confirmed_at is not null)
      and (f.confirmed_at is not null or f.cleanup_requested_at is null)
      and f.removal_requested_at is null
      and f.archived_at is null
      and (
        f.user_id = (select auth.uid())
        or (public.staff_can_see_user(f.user_id, 'coordinator')
          and private.member_case_visible_to_caller(f.case_id))
        or (f.confirmed_at is null and public.can_write_assigned_steward_case_files(f.case_id))
      )
  );
$function$;

create or replace function public.request_member_case_file_removal(p_file_id uuid, p_removal_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_file_id is null or p_removal_id is null then
    raise exception 'file and removal ids required' using errcode = '22023';
  end if;

  if exists (
    select 1 from private.attachment_removal_receipts r
    where r.file_kind = 'member_case'
      and r.file_id = p_file_id
      and r.removal_id = p_removal_id
      and r.requested_by = caller
  ) then
    -- A replayed archive says archived while the file is still kept; a
    -- receipt from a removal completed before the archive says only absent.
    return pg_catalog.jsonb_build_object(
      'deleted', false, 'absent', true, 'id', p_file_id, 'removalId', p_removal_id,
      'archived', exists (select 1 from public.member_case_files f
        where f.id = p_file_id and f.archived_at is not null));
  end if;

  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id
    and (
      (f.removal_id = p_removal_id and f.removal_requested_by = caller)
      or (
        f.removal_id is null
        and f.confirmed_at is not null
        and (
          f.user_id = caller
          or (public.staff_can_see_user(f.user_id, 'coordinator')
            and private.member_case_visible_to_caller(f.case_id))
          or (f.uploaded_by = caller and public.can_write_assigned_steward_case_files(f.case_id))
        )
      )
    )
  for update;
  if file_row.id is null then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if file_row.confirmed_at is null then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if file_row.removal_id is not null then
    -- A removal requested before archives existed finishes as it began.
    if file_row.removal_id <> p_removal_id or file_row.removal_requested_by <> caller then
      raise exception 'file unavailable' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'id', file_row.id, 'caseId', file_row.case_id, 'userId', file_row.user_id,
      'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
      'filename', file_row.filename, 'mimeType', file_row.mime_type,
      'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
      'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at,
      'removalId', file_row.removal_id,
      'removalRequestedAt', file_row.removal_requested_at);
  end if;

  if file_row.archived_at is null then
    update public.member_case_files
    set archived_at = pg_catalog.now(), archived_by = caller
    where id = file_row.id and archived_at is null;
    perform private.learning_journal_append('case_file_remove', 'public.member_case_files', file_row.id::text);
  end if;
  insert into private.attachment_removal_receipts (file_kind, file_id, removal_id, requested_by)
  values ('member_case', file_row.id, p_removal_id, caller)
  on conflict do nothing;
  return pg_catalog.jsonb_build_object(
    'deleted', false, 'absent', true, 'archived', true, 'id', p_file_id, 'removalId', p_removal_id);
end;
end;
$function$;

create or replace function public.list_archived_member_case_files(
  p_case_id uuid,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_case_id is null or (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select f.id, f.case_id, f.filename, f.mime_type, f.size_bytes, f.archived_at
      from public.member_case_files f
      where f.case_id = p_case_id
        and f.archived_at is not null
        and f.confirmed_at is not null and f.removal_id is null and f.cleanup_requested_at is null
        and private.member_case_is_live(f.case_id)
        and (
          f.user_id = caller
          or (public.staff_can_see_user(f.user_id, 'coordinator')
            and private.member_case_visible_to_caller(f.case_id))
          or (f.uploaded_by = caller and public.can_write_assigned_steward_case_files(f.case_id))
        )
        and exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        and (p_before is null or (f.archived_at, f.id) < (p_before, p_before_id))
      order by f.archived_at desc, f.id desc
      limit 51
    ), page as (
      select * from candidates order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'files', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', id, 'caseId', case_id, 'filename', filename, 'mimeType', mime_type,
          'sizeBytes', size_bytes, 'archivedAt', archived_at
        ) order by archived_at desc, id desc), '[]'::jsonb) from page),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > 50 then (
        select pg_catalog.jsonb_build_object('before', archived_at, 'id', id)
        from page order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

create or replace function public.restore_member_case_file(p_file_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id
    and f.confirmed_at is not null and f.removal_id is null and f.cleanup_requested_at is null
    and private.member_case_is_live(f.case_id)
    and (
      f.user_id = caller
      or (public.staff_can_see_user(f.user_id, 'coordinator')
        and private.member_case_visible_to_caller(f.case_id))
      or (f.uploaded_by = caller and public.can_write_assigned_steward_case_files(f.case_id))
    )
  for update of f;
  if file_row.id is null or not exists (
    select 1 from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
  ) then
    raise exception 'archived file unavailable' using errcode = '22023';
  end if;
  -- A repeated restore (a lost reply) answers with the file as it now is.
  if file_row.archived_at is not null then
    update public.member_case_files f
    set archived_at = null, archived_by = null
    where f.id = file_row.id
    returning * into file_row;
    perform private.learning_journal_append('case_file_restore', 'public.member_case_files', file_row.id::text, null,
      private.learning_fingerprint(private.learning_case_file_state(file_row.id)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'restored', true,
    'id', file_row.id, 'caseId', file_row.case_id, 'userId', file_row.user_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at);
end;
end;
$function$;

-- Undo archives the file again, under the same authority as removal and
-- restore. The steward branch always requires ownership of the upload.
create or replace function private.learning_undo_case_file(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  file_row public.member_case_files%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_case_files f where f.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_file_state(target);
  elsif p_mode = 'before' then
    return '{"live": false}'::jsonb;
  end if;
  select f.* into file_row from public.member_case_files f where f.id = target;
  if p_mode = 'check' then
    if file_row.id is null
       or (p_entry ->> 'action_kind' = 'case_file_upload' and file_row.uploaded_by is distinct from caller)
       or file_row.confirmed_at is null or file_row.removal_id is not null
       or file_row.archived_at is not null
       or not (file_row.user_id = caller
         or (public.staff_can_see_user(file_row.user_id, 'coordinator')
           and private.member_case_visible_to_caller(file_row.case_id))
         or (file_row.uploaded_by = caller and public.can_write_assigned_steward_case_files(file_row.case_id))) then
      raise exception 'you can no longer remove this file' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  update public.member_case_files f
  set archived_at = pg_catalog.now(), archived_by = caller
  where f.id = target and f.removal_id is null and f.archived_at is null;
  return null;
end;
end;
$function$;
revoke all on function private.learning_undo_case_file(text,jsonb) from public, anon, authenticated, service_role;

-- Explicitly keep these existing entrypoints limited to end users.
revoke all on function public.begin_member_case_file_upload(uuid,uuid,text,text,bigint) from public, anon, authenticated, service_role;
grant execute on function public.begin_member_case_file_upload(uuid,uuid,text,text,bigint) to authenticated;
revoke all on function public.sensitive_case_upload_target(uuid) from public, anon, authenticated, service_role;
grant execute on function public.sensitive_case_upload_target(uuid) to authenticated;
revoke all on function public.confirm_member_case_file_upload(uuid) from public, anon, authenticated, service_role;
grant execute on function public.confirm_member_case_file_upload(uuid) to authenticated;
revoke all on function public.abort_member_case_file_upload(uuid) from public, anon, authenticated, service_role;
grant execute on function public.abort_member_case_file_upload(uuid) to authenticated;
revoke all on function private.can_write_member_case_object(text,text) from public, anon, authenticated, service_role;
grant execute on function private.can_write_member_case_object(text,text) to authenticated;
revoke all on function public.request_member_case_file_removal(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.request_member_case_file_removal(uuid,uuid) to authenticated;
revoke all on function public.list_archived_member_case_files(uuid,timestamptz,uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_member_case_files(uuid,timestamptz,uuid) to authenticated;
revoke all on function public.restore_member_case_file(uuid) from public, anon, authenticated, service_role;
grant execute on function public.restore_member_case_file(uuid) to authenticated;

-- Refresh only the reviewed replacements on the lifecycle trigger surface.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
  ('public', 'begin_member_case_file_upload'),
  ('public', 'sensitive_case_upload_target'),
  ('public', 'confirm_member_case_file_upload'),
  ('public', 'abort_member_case_file_upload'),
  ('private', 'can_write_member_case_object'),
  ('public', 'request_member_case_file_removal'),
  ('public', 'list_archived_member_case_files'),
  ('public', 'restore_member_case_file'),
  ('private', 'learning_undo_case_file'),
  ('public', 'can_write_assigned_steward_case_files')
)
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'case file writers have an incomplete account lifecycle trigger review';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

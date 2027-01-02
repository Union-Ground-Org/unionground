-- Ledger 1215: the follow-ups to #12737's case and form file archive
-- (20261206094920), from its review (r1o1, r1o2, r1o3, r2o2, r2o3).
--
-- - restore_member_case_file and restore_member_form_file refuse a
--   restricted PIN session, as the two archived-file lists and the removal
--   routes already do.
-- - learning_undo_case: another person's archived upload still counts as
--   "someone else worked on this case", so undoing the case's creation cannot
--   leave that file where no restore reaches it.
-- - register_member_form_file (4 arguments): archived files keep their bytes,
--   so a form holds at most 60 files with bytes, archived ones included, on
--   top of the 20 current files it already allowed.
-- - register_member_form_file (5 arguments): a replayed operation key whose
--   file was archived is settled ("no longer available") instead of returning
--   the archived file as if it were attached.
-- - Removal receipts: the reconciler keeps private.attachment_removal_receipts
--   for 30 days, so a removal replayed after that is treated as a new removal.
--   The web and phone clients retry only at once; the table comment now says
--   so instead of the archive migration's "never archives again".
-- Refs #12411.

begin;
set local search_path = pg_catalog, public;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- Refuse to overwrite a function changed since this migration was written.
do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.register_member_form_file(uuid,text,text,bigint)'::regprocedure, 'cb15639993a346debe438cd13458466f'),
    ('public.register_member_form_file(uuid,text,text,bigint,uuid)'::regprocedure, '0e4053d8da078004e670ea991da7231b'),
    ('private.learning_undo_case(text,jsonb)'::regprocedure, '7eeffcd6791fa63dd126d0c80f4f9809'),
    ('public.restore_member_case_file(uuid)'::regprocedure, '78cc7209bea60f3f44d94322d2297f5c'),
    ('public.restore_member_form_file(uuid)'::regprocedure, 'a65126a24012187da127e9fc75ea2ffb')
  ) v(fn, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(reviewed.fn)) <> reviewed.digest then
      raise exception '% changed after the ledger 1215 archive follow-ups were written', reviewed.fn;
    end if;
  end loop;
end;
$guard$;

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

create or replace function public.restore_member_form_file(p_file_id uuid)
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
  form_id uuid;
  rec public.member_form_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select ff.form_id into form_id from public.member_form_files ff where ff.id = p_file_id;
  if form_id is null then raise exception 'archived file unavailable' using errcode = '22023'; end if;
  perform private.lock_member_form(form_id);
  select ff.* into rec from public.member_form_files ff
    join public.member_forms f on f.id = ff.form_id
    where ff.id = p_file_id and f.user_id = caller
      and f.status in ('draft', 'returned')
      and ff.confirmed_at is not null and ff.deletion_requested_at is null
    for update of f, ff;
  if rec.id is null or not exists (
    select 1 from storage.objects o
    where o.bucket_id = rec.bucket_id and o.name = rec.object_name
  ) then
    raise exception 'archived file unavailable' using errcode = '22023';
  end if;
  -- A repeated restore (a lost reply) answers with the file as it now is.
  if rec.archived_at is not null then
    -- The form's 20 attachment places are counted as register_member_form_file counts them.
    if (select count(*) from public.member_form_files current_file
        where current_file.form_id = rec.form_id and current_file.archived_at is null) >= 20 then
      raise exception 'attachment limit reached (max 20)' using errcode = '22023';
    end if;
    update public.member_form_files
      set archived_at = null, archived_by = null
      where id = rec.id returning * into rec;
    perform private.invalidate_member_form_signatures(rec.form_id);
  end if;
  return pg_catalog.jsonb_build_object(
    'restored', true,
    'id', rec.id, 'formId', rec.form_id, 'bucketId', rec.bucket_id,
    'objectName', rec.object_name, 'filename', rec.filename,
    'mimeType', rec.mime_type, 'sizeBytes', rec.size_bytes,
    'confirmedAt', rec.confirmed_at, 'createdAt', rec.created_at);
end;
end
$function$;

CREATE OR REPLACE FUNCTION private.learning_undo_case(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  case_row public.member_cases%rowtype;
  earlier jsonb;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'case_create' then return null; end if;
    return private.learning_case_state_from(
      (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  end if;
  select c.* into case_row from public.member_cases c where c.id = target;
  if p_mode = 'check' then
    -- Today's rule for changing the case: its owner, or staff who can work on it.
    if case_row.id is null or not private.mfa_satisfied() or not (
        (case_row.user_id = caller and private.chapter_case_readable(case_row))
        or private.casework_staff_can_access(case_row.id)
        -- Whoever opened the case at intake may undo that, under the same
        -- intake rule open_member_case applies, assigned or not.
        or (p_entry ->> 'action_kind' = 'case_create' and (
          private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')))) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Undoing a member's own edit is still the member changing status,
    -- deadline and step: refused once a steward, a coordinator or an
    -- organization procedure holds the case, as update_my_member_case refuses
    -- the edit itself (#7980). Staff who can work on the case keep their undo,
    -- and so does an undo whose chain also undoes the caller's own creation of
    -- this case: the case goes as a whole, under the case_create checks below.
    if p_entry ->> 'action_kind' = 'case_edit' and not private.casework_staff_can_access(case_row.id)
       and not exists (
         select 1 from private.learning_action_journal created
         where created.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and created.action_kind = 'case_create'
           and created.target_table = 'public.member_cases'
           and created.target_id = target::text
           and created.actor_user_id = caller)
       and private.member_case_managed(case_row) then
      raise exception 'case is managed by its representative' using errcode = '42501';
    end if;
    -- A step this edit moved cannot go back by hand once a procedure governs
    -- the case: the procedure's own transition is the only way to move it.
    -- The step is the one the newer undos in this chain leave (projected).
    if p_entry ->> 'action_kind' = 'case_edit'
       and coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) is distinct from (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)
       and private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null
       -- A step the caller's own transition moved goes back by the reverse
       -- transition (20261104123000); any other step change still does not.
       and not exists (select 1 from public.casework_step_transitions st
         where st.case_id = target and st.to_step = coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) and st.transitioned_by = caller
           and st.from_step = (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)) then
      raise exception 'this case now follows a procedure; move its step there' using errcode = '55000';
    end if;
    -- Opening a case is undone only while nobody else has worked on it:
    -- no one else's note, contact, file, outcome, audited action or change
    -- in its history.
    if p_entry ->> 'action_kind' = 'case_create' and (
        exists (select 1 from public.member_case_updates u
          where u.case_id = target and u.learning_undone_at is null and u.author_user_id is distinct from caller)
        or exists (select 1 from public.member_case_files f
          where f.case_id = target and f.removal_requested_at is null and f.uploaded_by is distinct from caller)
        or exists (select 1 from public.member_case_outcomes o where o.case_id = target and o.recorded_by is distinct from caller)
        or exists (select 1 from public.member_case_contacts k where k.case_id = target and k.coordinator_id is distinct from caller)
        or exists (select 1 from public.coordinator_case_audit a where a.case_id = target and a.actor_id is distinct from caller)
        -- A President's review and a steward's identity-privacy decision
        -- leave no case history row, so they are checked here (#7000 r2s2, r2g1).
        or exists (select 1 from public.member_vp_case_reviews r where r.case_id = target and r.reviewed_by is distinct from caller)
        -- An administrator's Action Lab action on the case (#7000 r3s3).
        or exists (select 1 from public.organization_object_action_runs a
          where a.target_kind = 'member_case' and a.target_id = target and a.actor_user_id is distinct from caller)
        or exists (select 1 from public.member_admin_audit a
          where a.action = 'grievance_identity_visibility_updated' and a.detail ->> 'caseId' = target::text
            and a.actor is distinct from caller)
        or exists (select 1 from private.casework_record_versions v
          where v.case_id = target and v.actor is not null and v.actor is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id
             -- #12830: and convert's unit scope.
             and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id))) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    if p_entry ->> 'action_kind' = 'case_create' then
      -- Ordinary staff intake uses open_member_case's current predicate.
      -- Conversion, import and approved forms have their own gates instead;
      -- none acquires an unrelated intake requirement from this handler.
      if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is null
         and not exists (select 1 from public.member_forms f where f.case_id = target)
         and not exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and case_row.user_id is distinct from caller
         and not (private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')) then
        raise exception 'case intake authority required' using errcode = '42501';
      end if;
      -- Freeing an approved form is open_form_as_case's steward-only action,
      -- even when an admin or coordinator could otherwise open a case.
      -- Evaluate the unlinked form the forward writer saw, without changing
      -- its stored row: linked-case readability is not form-opening authority.
      if exists (select 1 from public.member_forms f where f.case_id = target)
         and (not public.member_has_role(array['steward']) or exists (
           select 1 from public.member_forms f where f.case_id = target
             and (f.user_id = caller or not private.member_form_scope_and_identity_allowed(
                 pg_catalog.jsonb_populate_record(f, '{"case_id": null}'::jsonb))
               or not public.staff_can_see_user(f.user_id, 'steward')))) then
        raise exception 'steward role and form scope required' using errcode = '42501';
      end if;
      -- Import children retain the parent's provenance. A broad case role
      -- must not stand in for the import writer's current organization admin.
      if exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and private.require_member_operations_admin() is distinct from case_row.organization_id then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if p_entry ->> 'action_kind' = 'case_create' then
    update public.member_cases c set learning_undone_at = pg_catalog.clock_timestamp()
    where c.id = target and c.learning_undone_at is null;
    -- A form the case was opened from can be opened as a case again.
    update public.member_forms f set case_id = null, updated_at = pg_catalog.now() where f.case_id = target;
    -- An intake report converted into the case goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;
  earlier := private.learning_case_state_from(
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  if earlier is null then
    raise exception 'this practice action can no longer be undone' using errcode = '55000';
  end if;
  perform private.restore_case_deadline_zone('member_cases', target,
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  update public.member_cases c
  set title = earlier ->> 'title', deadline = (earlier ->> 'deadline')::date, case_type = earlier ->> 'case_type',
      articles = earlier ->> 'articles', status = earlier ->> 'status', description = earlier ->> 'description',
      filing_status = earlier ->> 'filing_status', incident_date = (earlier ->> 'incident_date')::date,
      remedy_sought = earlier ->> 'remedy_sought'
  where c.id = target;
  -- An unused restore never outlives its statement.
  perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
  -- The step guard fires only on a real change; a step the edit did not
  -- move is left alone.
  if case_row.step is distinct from earlier ->> 'step' then
    if private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null then
      perform private.learning_reverse_transition(target, case_row.step, earlier ->> 'step');
    end if;
    update public.member_cases c set step = earlier ->> 'step' where c.id = target;
  end if;
  return null;
end;
end;
$function$;

create or replace function public.register_member_form_file(p_form_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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
  rec record;
  file_id uuid := extensions.gen_random_uuid();
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.member_form_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
    'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then
    raise exception 'file type is not accepted' using errcode = '22023';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status into rec from public.member_forms
    where id = p_form_id for update;
  if not found or rec.user_id <> caller or rec.status not in ('draft', 'returned') then
    raise exception 'form not found or attachments are locked' using errcode = '22023';
  end if;
  if (select count(*) from public.member_form_files where form_id = p_form_id and archived_at is null) >= 20 then
    raise exception 'attachment limit reached (max 20)' using errcode = '22023';
  end if;
  -- Ledger 1215 (r1o1 of #12737): archived files keep their bytes, so they
  -- count toward a second, larger bound per form.
  if (select count(*) from public.member_form_files
      where form_id = p_form_id and deletion_requested_at is null) >= 60 then
    raise exception 'attachment limit reached (max 60 including archived files)' using errcode = '22023';
  end if;
  perform private.invalidate_member_form_signatures(p_form_id);
  insert into public.member_form_files (
    id, form_id, object_name, filename, mime_type, size_bytes, uploaded_by, upload_expires_at
  ) values (
    file_id, p_form_id, p_form_id::text || '/' || file_id::text || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, case
      when nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info' = 'unionground-private-upload-expiry/1'
      then pg_catalog.now() + interval '720 hours'
    end
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'formId', inserted.form_id, 'bucketId', inserted.bucket_id,
    'objectName', inserted.object_name, 'filename', inserted.filename,
    'mimeType', inserted.mime_type, 'sizeBytes', inserted.size_bytes,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at,
    'uploadExpiresAt', inserted.upload_expires_at);
end;
end;
$function$;

create or replace function public.register_member_form_file(
  p_form_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint, p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  original_id uuid;
  receipt jsonb;
  original public.member_form_files%rowtype;
begin
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_operation_id is null then
    raise exception 'file registration requires an operation key' using errcode = '22023';
  end if;

  perform private.lock_member_form(p_form_id);
  perform 1 from public.member_forms f
    where f.id = p_form_id and f.user_id = caller and f.status in ('draft', 'returned')
    for update of f;
  if not found then
    raise exception 'form not found or attachments are locked' using errcode = '22023';
  end if;

  select r.file_id into original_id
    from private.member_form_file_registration_receipts r
    where r.form_id = p_form_id and r.operation_id = p_operation_id;
  if not found then
    -- Keep the existing validation, signature invalidation, expiry and byte
    -- path under the same lock, without changing the old client's behavior.
    receipt := public.register_member_form_file(p_form_id, p_filename, p_mime_type, p_size_bytes);
    insert into private.member_form_file_registration_receipts (form_id, operation_id, file_id)
    values (p_form_id, p_operation_id, (receipt ->> 'id')::uuid);
    return receipt;
  end if;

  select f.* into original from public.member_form_files f
    where f.id = original_id and f.form_id = p_form_id and f.uploaded_by = caller
      and f.deletion_requested_at is null and f.archived_at is null;
  if not found then
    raise exception 'file registration is no longer available' using errcode = '22023';
  end if;
  if original.filename is distinct from pg_catalog.btrim(p_filename)
     or original.mime_type is distinct from p_mime_type
     or original.size_bytes is distinct from p_size_bytes then
    raise exception 'file registration retry does not match the original file' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object(
    'id', original.id, 'formId', original.form_id, 'bucketId', original.bucket_id,
    'objectName', original.object_name, 'filename', original.filename,
    'mimeType', original.mime_type, 'sizeBytes', original.size_bytes,
    'confirmedAt', original.confirmed_at, 'createdAt', original.created_at,
    'uploadExpiresAt', original.upload_expires_at);
end;
end;
$function$;

comment on table private.attachment_removal_receipts is
  'Short-lived exact caller receipts for idempotent attachment-removal retries; never exposed through the Data API. The reconciler deletes rows older than 30 days, so a removal replayed after that is treated as a new removal (ledger 1215).';

notify pgrst, 'reload schema';
commit;

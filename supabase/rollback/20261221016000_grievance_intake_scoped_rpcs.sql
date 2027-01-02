-- Rollback for supabase/migrations/20261221016000_grievance_intake_scoped_rpcs.sql (#15394).
-- Restores the seven case intake routines, brings back the ten-argument
-- open_member_case and removes the scoped intake functions and the step owner
-- column. Roll back 20261221022000 first when it is applied; its rollback puts
-- back the bodies this file checks.
-- It refuses while any procedure step names an owner side
-- (public.casework_procedure_steps.owner_side): an admin chose it. Never clear
-- the column to get past this: leave the migration in place and repair forward.
-- Cases, files and reports made through the scoped functions stay. The restored
-- routines stay callable by signed-in people only: if a hosted project's default
-- gave service_role a grant on one, the migration took it away and it stays away.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table public.casework_procedure_steps in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.assign_member_case_implementation(uuid,uuid,uuid,uuid,boolean)', 'e92f5bbed4306cc9abd15930d5e57541'),
    ('private.begin_member_case_file_upload_implementation(uuid,uuid,text,text,bigint,text,boolean)', '13525d0986090140d140b13906b8c44d'),
    ('private.case_intake_active(uuid,text)', 'f255643dc51e1c460d17b0e62ec8a16a'),
    ('private.case_intake_candidates(text,text)', '0634d47e116c340c955a370b2318e20b'),
    ('private.case_intake_normalized_name(text)', 'd913032fe70427aace4c07de33a55f21'),
    ('private.confirm_member_case_file_upload_implementation(uuid,text,boolean)', 'b830c739e43bcddf41164196f7673e3c'),
    ('private.convert_member_intake_report_implementation(uuid,text,uuid,text,boolean)', '1ebe70e5e79b36e6761b3accb568d8ba'),
    ('private.steward_intake_chapter_covers(uuid,text)', 'b9f68e271cba25b39ed947d7a365e2ff'),
    ('private.steward_intake_report_covers(uuid,uuid,text)', '68fe822063ceeea670f07e92f6f70481'),
    ('public.assign_member_case(uuid,uuid,uuid)', '8a9af7c1ebe3d44adee00a6ba53100d3'),
    ('public.assign_member_case(uuid,uuid,uuid,uuid)', 'd8be242ae4dbbeeacfbbe292d198bdd5'),
    ('public.begin_member_case_file_upload(uuid,uuid,text,text,bigint)', 'cac3799f6e9640daa6044b8448d4b3b5'),
    ('public.begin_member_case_file_upload(uuid,uuid,text,text,bigint,text)', '8b5b41b3d05e65a41add71df458b5d32'),
    ('public.casework_get_intake_deadline_config(uuid,text,text,text)', '036d665a245163c2f886cc3788021601'),
    ('public.casework_list_escalation_flags(uuid[])', '58cc3491398c0d1408289d8a44b59a82'),
    ('public.casework_save_procedure(uuid,text,text,text,jsonb,integer)', '2d30c71f4670ecd8a72f44d243a4b417'),
    ('public.confirm_member_case_file_upload(uuid)', '7cdb5191ef2d61f4ae6c37d75e547785'),
    ('public.confirm_member_case_file_upload(uuid,text)', 'e7d9c73dc12974c0eacbd73c89b1f000'),
    ('public.convert_member_intake_report(uuid,text,uuid)', '39f3d91fe9df159c28ca24c6ccbd34de'),
    ('public.convert_steward_intake_report(uuid,text,text,uuid)', '9d91203f20dfdb880b3bdd7419243137'),
    ('public.create_member_case(text,date,text,text)', 'a385656a4ecda429d0ad527c14b0c48d'),
    ('public.list_case_member_candidates(text,text,text)', '9fa5703270c0de9ccf1d8467c152d1df'),
    ('public.list_case_steward_candidates(uuid,integer,integer)', '221c92834cb1e46df68d09be1f8f6cac'),
    ('public.list_steward_open_intake_reports(text,integer)', '1019ab55efc1f7bbb9a0b4283775eb0b'),
    ('public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean,text,text)', '0be157b2db95900325c1042e4df183e2')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from public.casework_procedure_steps where owner_side is not null) then
    raise exception 'procedure steps name an owner side; keep it and repair forward' using errcode = '55000';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION public.assign_member_case(p_case_id uuid, p_steward uuid DEFAULT NULL::uuid, p_coordinator uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
begin
  perform private.lock_message_lifecycle();
declare
  caller uuid := (select auth.uid());
  unchanged uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  case_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
  before_value jsonb;
  after_value jsonb;
  new_steward uuid;
  new_coordinator uuid;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  select c.* into case_row from public.member_cases c where c.id = p_case_id for update;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not public.staff_can_see_user(case_row.user_id, 'coordinator') or not private.chapter_case_staff_readable(case_row) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select p.chapter_id into case_chapter from public.member_profiles p where p.id = case_row.user_id;

  -- The leave-unchanged intent is resolved against the locked row before any
  -- validation: a role the caller did not name is carried over byte-for-byte,
  -- never re-checked, never re-labelled, and never written as a null.
  new_steward := case when p_steward = unchanged then case_row.steward_user_id else p_steward end;
  new_coordinator := case when p_coordinator = unchanged then case_row.coordinator_user_id else p_coordinator end;

  -- Scope checks run only for a role that is actually being written. The
  -- stored display name follows the same three-way intent as the user id: a
  -- named person is looked up, the leave-unchanged sentinel keeps the existing
  -- label, and an explicit null clears the label with the id.
  if p_steward is not null and p_steward <> unchanged then
    select p.full_name into steward_label
    from public.member_roles r join public.member_profiles p on p.id = r.user_id
    where r.user_id = p_steward and r.role = 'steward'
      and (r.chapter_id is null or r.chapter_id = case_chapter)
      and private.actor_role_covers_member(r.user_id,case_chapter,r.role,case_row.user_id,true);
    if not found then raise exception 'steward is outside case scope or lacks role' using errcode = '23514'; end if;
  elsif p_steward = unchanged then
    steward_label := case_row.steward_name;
  else
    steward_label := null;
  end if;
  if p_coordinator is not null and p_coordinator <> unchanged then
    select p.full_name into coordinator_label
    from public.member_roles r join public.member_profiles p on p.id = r.user_id
    where r.user_id = p_coordinator and r.role = 'coordinator'
      and (r.chapter_id is null or r.chapter_id = case_chapter)
      and private.actor_role_covers_member(r.user_id,case_chapter,r.role,case_row.user_id,true);
    if not found then raise exception 'coordinator is outside case scope or lacks role' using errcode = '23514'; end if;
  elsif p_coordinator = unchanged then
    coordinator_label := case_row.coordinator_name;
  else
    coordinator_label := null;
  end if;

  before_value := pg_catalog.jsonb_build_object(
    'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
    'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name
  );
  after_value := pg_catalog.jsonb_build_object(
    'stewardUserId', new_steward, 'stewardName', steward_label,
    'coordinatorUserId', new_coordinator, 'coordinatorName', coordinator_label
  );
  if before_value = after_value then return; end if;

  update public.member_cases set
    steward_user_id = new_steward, steward_name = steward_label,
    coordinator_user_id = new_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when new_steward is null and new_coordinator is null then null else now() end
  where id = p_case_id;

  actor_label := coalesce(
    (select p.full_name from public.member_profiles p where p.id = caller),
    'Staff member'
  );
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (p_case_id, caller, actor_label, before_value, after_value);

  -- REQ-UG-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103: a
  -- practice reassignment can be undone while the ones set here stay.
  if private.learning_case_in_own_organization(p_case_id) then
    perform private.learning_journal_append(
      'case_assign', 'public.member_case_assignment_audit', p_case_id::text, null,
      private.learning_fingerprint(private.learning_case_assignment_state(p_case_id)), null,
      pg_catalog.jsonb_build_object('steward_user_id', case_row.steward_user_id,
        'coordinator_user_id', case_row.coordinator_user_id, 'assigned_at', case_row.assigned_at,
        'audit_floor', (select pg_catalog.max(a.id) from public.member_case_assignment_audit a where a.case_id = p_case_id)));
  end if;
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.begin_member_case_file_upload(p_file_id uuid, p_case_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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

CREATE OR REPLACE FUNCTION public.casework_save_procedure(p_procedure_id uuid, p_chapter_id text, p_case_type text, p_name text, p_steps jsonb, p_expected_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_org uuid := private.casework_procedure_actor(true); v_id uuid; v_version integer;
  v_case public.member_cases%rowtype; v_target text;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('casework-procedure:' || v_org::text, 0));
  if p_chapter_id is not null and not exists (select 1 from public.chapters where id = p_chapter_id and organization_id = v_org)
    then raise exception 'chapter not found' using errcode = 'P0002'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 200
    or p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 100
    then raise exception 'invalid procedure' using errcode = '22023'; end if;
  -- Positions come from array order. Mapping is explicit and unambiguous.
  if exists (select 1 from jsonb_array_elements(p_steps) s where jsonb_typeof(s) <> 'object'
    or (s ? 'migrate_from' and jsonb_typeof(s->'migrate_from') <> 'array'))
    then raise exception 'invalid step mapping' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_steps) s, jsonb_array_elements(s->'migrate_from') m
    where jsonb_typeof(m) <> 'string' or char_length(m #>> '{}') not between 1 and 100)
    or exists (select 1 from jsonb_array_elements(p_steps) s, jsonb_array_elements_text(s->'migrate_from') m group by m having count(*) > 1)
    then raise exception 'ambiguous step mapping' using errcode = '22023'; end if;
  if p_procedure_id is not null then
    select id, version into v_id, v_version from public.casework_procedures where id = p_procedure_id and organization_id = v_org for update;
    if not found then raise exception 'procedure not found' using errcode = 'P0002'; end if;
    if p_expected_version is distinct from v_version then raise exception 'procedure changed' using errcode = 'PT409'; end if;
    -- Scope changes could silently strand cases under a fallback procedure.
    if exists (select 1 from public.casework_procedures where id = v_id and (chapter_id is distinct from p_chapter_id or case_type is distinct from nullif(btrim(p_case_type), '')))
      then raise exception 'create a new procedure for a different scope' using errcode = '22023'; end if;
  else
    if p_expected_version is not null then raise exception 'unexpected procedure version' using errcode = 'PT409'; end if;
    insert into public.casework_procedures(organization_id, chapter_id, case_type, name, created_by)
    values(v_org, p_chapter_id, nullif(btrim(p_case_type), ''), btrim(p_name), (select auth.uid())) returning id into v_id;
  end if;
  -- Require migration for a removed key only on cases this procedure resolves.
  -- A new configuration also accepts explicit mappings from legacy free text.
  for v_case in select * from public.member_cases c where c.organization_id = v_org and c.status <> 'resolved'
    and private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type) = v_id order by c.id for update
  loop
    if not exists (select 1 from jsonb_array_elements(p_steps) s where s->>'key' = v_case.step) then
      select s->>'key' into v_target from jsonb_array_elements(p_steps) s where s->'migrate_from' ? v_case.step;
      if v_target is null and p_procedure_id is not null then raise exception 'open case step needs migrate_from' using errcode = '22023'; end if;
      if v_target is not null then
        if not private.casework_staff_can_access(v_case.id) then raise exception 'case migration is not authorized' using errcode = '42501'; end if;
        insert into public.casework_step_transitions(case_id, organization_id, chapter_id, from_step, to_step, outcome, transitioned_by, idempotency_key, procedure_transaction_id)
        values(v_case.id, v_org, v_case.chapter_id, v_case.step, v_target, 'procedure_migration', (select auth.uid()), extensions.gen_random_uuid(), pg_current_xact_id());
        update public.member_cases set step = v_target, updated_at = now() where id = v_case.id;
      end if;
    end if;
  end loop;
  delete from public.casework_procedure_steps where procedure_id = v_id;
  insert into public.casework_procedure_steps(procedure_id, organization_id, position, key, label, deadline_rule, requires_checklist, terminal, allow_terminal_exit)
  select v_id, v_org, (ordinality - 1)::integer, s->>'key', btrim(s->>'label'), s->'deadline_rule',
    coalesce((s->>'requires_checklist')::boolean, false), coalesce((s->>'terminal')::boolean, false),
    coalesce((s->>'allow_terminal_exit')::boolean, false)
  from jsonb_array_elements(p_steps) with ordinality as x(s, ordinality);
  update public.casework_procedures set name = btrim(p_name), version = case when p_procedure_id is null then 1 else version + 1 end,
    updated_at = now() where id = v_id;
  return private.casework_procedure_json(v_id);
end;

end;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_member_case_file_upload(p_file_id uuid)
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

CREATE OR REPLACE FUNCTION public.convert_member_intake_report(p_report_id uuid, p_target text, p_space_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  learning_parent uuid;
  learning_report jsonb;
  caller uuid := (select auth.uid());
  report_row public.member_intake_reports%rowtype;
  updated public.member_intake_reports%rowtype;
  target_id uuid;
  attachment_id uuid;
  ref text;
  attempts integer := 0;
  case_type text;
  outcome_owner uuid;
  outcome_roles text[];
  outcome_owner_name text;
  outcome_owner_is_steward boolean := false;
  outcome_owner_is_coordinator boolean := false;
  task_workstream text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;
  if p_target is null or p_target not in ('case', 'task', 'thread') then
    raise exception 'invalid intake conversion target' using errcode = '22023';
  end if;

  select r.* into report_row
  from public.member_intake_reports r
  join (select access_row.* from public.member_profiles access_row where (private.chapter_member_readable(access_row.id))) caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
    -- #12830: a unit-limited steward reaches only reports filed by members of
    -- their own units; chapter-wide intake staff keep the chapter.
    and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id)
  for update of r;

  if report_row.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;
  -- A retried request is safe. Repeating the same target returns the existing
  -- result; changing targets after conversion is refused.
  if pg_catalog.num_nonnulls(report_row.case_id, report_row.task_id, report_row.thread_id) > 0 then
    target_id := case p_target
      when 'case' then report_row.case_id
      when 'task' then report_row.task_id
      when 'thread' then report_row.thread_id
    end;
    if target_id is null then
      raise exception 'intake report already converted to another target' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'report', pg_catalog.to_jsonb(report_row),
      'target', p_target,
      'targetId', target_id
    );
  end if;
  if report_row.status = 'closed' then
    raise exception 'closed intake reports cannot be converted' using errcode = '22023';
  end if;

  -- A retained assignee may have lost their chapter authority. In that case
  -- conversion leaves the report unassigned rather than transferring it.
  outcome_owner := coalesce(report_row.assigned_to, caller);
  outcome_roles := private.intake_owner_roles(outcome_owner, report_row.chapter_id);
  -- #12830: so does a retained owner whose intake scope no longer covers the
  -- reporter.
  if pg_catalog.cardinality(outcome_roles) = 0
     or not private.intake_owner_in_actor_scope(outcome_owner, report_row.reporter_id, report_row.chapter_id) then
    outcome_owner := null;
  end if;

  if p_target = 'case' then
    case_type := case report_row.category when 'safety' then 'Safety' else 'Other' end;
    select p.full_name,
           'steward' = any(outcome_roles),
           'coordinator' = any(outcome_roles)
      into outcome_owner_name, outcome_owner_is_steward, outcome_owner_is_coordinator
    from public.member_profiles p
    where p.id = outcome_owner;
    loop
      attempts := attempts + 1;
      ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
      begin
        insert into public.member_cases (
          user_id, reference, title, case_type, articles, step, status,
          steward_user_id, steward_name, coordinator_user_id, coordinator_name, assigned_at
        ) values (
          report_row.reporter_id,
          ref,
          pg_catalog.left('Intake follow-up: ' || report_row.title, 200),
          case_type,
          '',
          'Intake',
          'active',
          case when outcome_owner_is_steward then outcome_owner else null end,
          case when outcome_owner_is_steward then outcome_owner_name else null end,
          case when outcome_owner_is_coordinator then outcome_owner else null end,
          case when outcome_owner_is_coordinator then outcome_owner_name else null end,
          case when outcome_owner_is_steward or outcome_owner_is_coordinator then now() else null end
        ) returning id into target_id;
        exit;
      exception when unique_violation then
        if attempts >= 5 then
          raise exception 'could not allocate a case reference' using errcode = '23505';
        end if;
      end;
    end loop;
  elsif p_target = 'task' then
    -- Standard Task defaults are deliberate. Sensitive report text is not
    -- copied into the card; the attachment is an authorized in-app link whose
    -- destination remains protected by intake RLS.
    -- `General` is preferred while it exists, but workstream rename is a
    -- supported chapter operation. Lock the chosen row so a concurrent rename
    -- cannot invalidate it between selection and the task trigger's check.
    select w.name into task_workstream
    from public.chapter_workstreams w
    where w.chapter_id = report_row.chapter_id and w.archived_at is null
    order by (w.name = 'General') desc, w.name, w.id
    limit 1
    for key share of w;

    if task_workstream is null then
      raise exception 'chapter has no available task workstream' using errcode = '22023';
    end if;

    insert into public.chapter_tasks (
      title, description, status, priority, task_type, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index
    ) values (
      'Follow up on intake report', '', 'to_do', 'medium', 'general', task_workstream,
      null, null, null, 0, false, false, 0
    ) returning id into target_id;

    insert into public.chapter_task_attachments (
      task_id, chapter_id, label, record_url, created_by
    ) values (
      target_id,
      report_row.chapter_id,
      'Authorized intake report',
      '/m/organize?intake=' || report_row.id::text,
      caller
    ) returning id into attachment_id;

    insert into public.chapter_task_activity (
      task_id, chapter_id, actor_id, action, to_value
    ) values (
      target_id, report_row.chapter_id, caller, 'attachment_added', attachment_id::text
    );
  else
    if p_space_id is null or not exists (
      select 1
      from public.chapter_spaces s
      where s.id = p_space_id
        and s.chapter_id = report_row.chapter_id
        and s.archived_at is null
        and private.can_read_chapter_space(s)
    ) then
      raise exception 'choose an available same-chapter space' using errcode = '22023';
    end if;

    insert into public.chapter_threads (space_id, title, kind)
    values (p_space_id, 'Intake follow-up', 'intake')
    returning id into target_id;
  end if;

  update public.member_intake_reports r
     set status = 'in_progress',
         assigned_to = outcome_owner,
         case_id = case when p_target = 'case' then target_id else null end,
         task_id = case when p_target = 'task' then target_id else null end,
         thread_id = case when p_target = 'thread' then target_id else null end
   where r.id = report_row.id
  returning r.* into updated;

  -- The created case or task keeps the report as it stood and as conversion
  -- left it, so undoing the creation puts the report back.
  learning_report := pg_catalog.jsonb_build_object('intake_report', pg_catalog.jsonb_build_object('id', report_row.id,
    'before', private.learning_intake_report_fields(report_row), 'after', private.learning_intake_report_fields(updated)));
  if p_target = 'case' then
    perform private.learning_casework_journal('case_intake_convert', target_id, false, learning_report);
  elsif p_target = 'task' then
    learning_parent := private.learning_journal_append('task_create', 'public.chapter_tasks', target_id::text, null,
      private.learning_fingerprint(private.learning_task_state(target_id) - 'order_index'), null, learning_report);
    perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_id::text, learning_parent,
      private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_id::text)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'report', pg_catalog.to_jsonb(updated),
    'target', p_target,
    'targetId', target_id
  );
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_member_case(p_title text, p_deadline date, p_case_type text, p_articles text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller         uuid := (select auth.uid());
  clean_title    text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_articles text := pg_catalog.btrim(coalesce(p_articles, ''));
  ref            text;
  new_case       uuid;
  attempts       integer := 0;
  akey           text;
  awarded        integer;
  today          date;
  case_org       uuid;
  intake_date_raw text;
  intake_date    date;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- Bounds are raised, never truncated. A grievance is a legal document; a
  -- server that quietly clips the member's account of what happened at 200
  -- characters is worse than one that refuses and says why.
  if pg_catalog.char_length(clean_title) < 1 then
    raise exception 'case title is required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_title) > 200 then
    raise exception 'case title too long (200 characters max)' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;

  case_org := private.member_organization_for(caller);
  if case_org is null then
    raise exception 'case owner requires a current organization chapter' using errcode = '23514';
  end if;
  if (p_case_type in ('Account shut off', 'Legal threat')
      and not private.organization_feature_enabled(case_org, 'features.cases.shut_off_and_legal_threat'))
     or not exists (
       select 1 from public.organization_case_types t
       where t.organization_id = case_org and t.type_key = p_case_type and t.active
     ) then
    raise exception 'invalid case type' using errcode = '22023';
  end if;

  today := private.local_day(private.record_time_zone(case_org, private.current_member_chapter()), pg_catalog.now());
  -- Deadlines drive the member's Today screen and the steward deadline board.
  -- +/- 10 years is generous for a real contractual deadline and still keeps a
  -- fat-fingered year 0202 or 20260 out of every downstream sort.
  if p_deadline is not null
     and (p_deadline < today - 3650 or p_deadline > today + 3650) then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;

  -- Bounded retry rather than a uniqueness pre-check: the check-then-insert
  -- race is exactly the duplicate this migration exists to remove. 5 attempts
  -- over a 100000-value space is astronomically more than enough; exhausting
  -- it means something is badly wrong and the caller gets a clean error rather
  -- than a hung loop.
  loop
    attempts := attempts + 1;
    ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (user_id, organization_id, reference, title, deadline, case_type, articles, step)
      values (caller, case_org, ref, clean_title, p_deadline, p_case_type, clean_articles, 'Intake')
      returning id into new_case;
      exit;
    exception when unique_violation then
      if attempts >= 5 then
        raise exception 'could not allocate a case reference' using errcode = '23505';
      end if;
    end;
  end loop;

  if p_case_type in ('Account shut off', 'Legal threat') then
    intake_date_raw := nullif(pg_catalog.current_setting('app.case_intake_incident_date', true), '');
    perform pg_catalog.set_config('app.case_intake_incident_date', '', true);
    if intake_date_raw ~ '^\d{4}-\d{2}-\d{2}$' then
      intake_date := intake_date_raw::date;
    end if;
    perform private.start_case_type_retaliation_clock(new_case, coalesce(intake_date, today), null);
  end if;

  akey := 'case-' || ref;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'case')
  on conflict (user_id, action_key) do nothing;

  -- 'case' is capped at 3/week; read the real award, not the rule.
  select e.points into awarded
  from public.member_point_events e
  where e.user_id = caller and e.action_key = akey;

  perform private.learning_case_journal('case_create', new_case, null);
  return pg_catalog.jsonb_build_object(
    'caseId', new_case,
    'reference', ref,
    'awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;

-- Nothing outside this migration may still name what is dropped next.
do $dependents$
declare
  dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(owner_side|case_intake_normalized_name|case_intake_active|case_intake_candidates|steward_intake_chapter_covers|steward_intake_report_covers|assign_member_case_implementation|begin_member_case_file_upload_implementation|confirm_member_case_file_upload_implementation|convert_member_intake_report_implementation|convert_steward_intake_report|list_case_member_candidates|list_case_steward_candidates|list_steward_open_intake_reports|casework_get_intake_deadline_config|casework_list_escalation_flags|open_member_case|assign_member_case|begin_member_case_file_upload|confirm_member_case_file_upload)\M'
    and p.oid <> all (array[
      'private.assign_member_case_implementation(uuid,uuid,uuid,uuid,boolean)',
      'private.begin_member_case_file_upload_implementation(uuid,uuid,text,text,bigint,text,boolean)',
      'private.case_intake_active(uuid,text)',
      'private.case_intake_candidates(text,text)',
      'private.case_intake_normalized_name(text)',
      'private.confirm_member_case_file_upload_implementation(uuid,text,boolean)',
      'private.convert_member_intake_report_implementation(uuid,text,uuid,text,boolean)',
      'private.steward_intake_chapter_covers(uuid,text)',
      'private.steward_intake_report_covers(uuid,uuid,text)',
      'public.assign_member_case(uuid,uuid,uuid,uuid)',
      'public.begin_member_case_file_upload(uuid,uuid,text,text,bigint,text)',
      'public.casework_get_intake_deadline_config(uuid,text,text,text)',
      'public.casework_list_escalation_flags(uuid[])',
      'public.confirm_member_case_file_upload(uuid,text)',
      'public.convert_steward_intake_report(uuid,text,text,uuid)',
      'public.list_case_member_candidates(text,text,text)',
      'public.list_case_steward_candidates(uuid,integer,integer)',
      'public.list_steward_open_intake_reports(text,integer)',
      'public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean,text,text)'
    ]::regprocedure[]::oid[])
    -- These named or called the earlier forms before this migration.
    and p.oid::regprocedure::text <> all (array[
      'private.learning_undo_case(text,jsonb)',
      'private.learning_undo_case_assignment(text,jsonb)',
      'public.attach_member_evidence_log_to_case(uuid,uuid,text,text,boolean)',
      'public.casework_apply_macro(uuid,uuid[],uuid)',
      'public.convert_chapter_workplace_issue_to_case(uuid,uuid,jsonb,uuid)',
      'public.demo_seed_begin_case_file(uuid,uuid,integer,uuid,text,text,bigint,text,jsonb,timestamp with time zone,text)',
      'public.offboard_member(uuid,jsonb,text)'
    ]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

drop function private.assign_member_case_implementation(uuid,uuid,uuid,uuid,boolean) restrict;
drop function private.begin_member_case_file_upload_implementation(uuid,uuid,text,text,bigint,text,boolean) restrict;
drop function private.case_intake_active(uuid,text) restrict;
drop function private.case_intake_candidates(text,text) restrict;
drop function private.case_intake_normalized_name(text) restrict;
drop function private.confirm_member_case_file_upload_implementation(uuid,text,boolean) restrict;
drop function private.convert_member_intake_report_implementation(uuid,text,uuid,text,boolean) restrict;
drop function private.steward_intake_chapter_covers(uuid,text) restrict;
drop function private.steward_intake_report_covers(uuid,uuid,text) restrict;
drop function public.assign_member_case(uuid,uuid,uuid,uuid) restrict;
drop function public.begin_member_case_file_upload(uuid,uuid,text,text,bigint,text) restrict;
drop function public.casework_get_intake_deadline_config(uuid,text,text,text) restrict;
drop function public.casework_list_escalation_flags(uuid[]) restrict;
drop function public.confirm_member_case_file_upload(uuid,text) restrict;
drop function public.convert_steward_intake_report(uuid,text,text,uuid) restrict;
drop function public.list_case_member_candidates(text,text,text) restrict;
drop function public.list_case_steward_candidates(uuid,integer,integer) restrict;
drop function public.list_steward_open_intake_reports(text,integer) restrict;
drop function public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean,text,text) restrict;

alter table public.casework_procedure_steps drop column owner_side restrict;

CREATE OR REPLACE FUNCTION public.open_member_case(p_member_id uuid, p_title text, p_case_type text, p_articles text, p_deadline date, p_description text, p_incident_date date, p_remedy_sought text, p_filing_status text, p_assign_self boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
begin
  perform private.lock_message_lifecycle();
declare
  caller uuid;
  clean_title text;
  clean_articles text;
  clean_description text;
  clean_remedy text;
  steward_scope boolean;
  assign boolean;
  steward_label text;
  actor_label text;
  created jsonb;
  ref text;
  new_case uuid;
  attempts integer;
  today date;
  case_org uuid;
begin
  caller := (select auth.uid());
  -- The intake's member: the named one, or the caller filing their own.
  case_org := private.member_organization_for(coalesce(p_member_id, caller));
  today := private.local_day(private.record_time_zone(case_org,
    (select p.chapter_id from public.member_profiles p where p.id = coalesce(p_member_id, caller))), pg_catalog.now());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  clean_description := nullif(pg_catalog.btrim(coalesce(p_description, '')), '');
  clean_remedy := nullif(pg_catalog.btrim(coalesce(p_remedy_sought, '')), '');
  -- Bounds are raised, never clipped, as in public.create_member_case.
  if pg_catalog.char_length(clean_description) > 10000 then
    raise exception 'case description too long (10000 characters max)' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_remedy) > 2000 then
    raise exception 'remedy sought too long (2000 characters max)' using errcode = '22023';
  end if;
  if p_filing_status is not null and p_filing_status not in ('informal', 'filed') then
    raise exception 'invalid filing status' using errcode = '22023';
  end if;
  if p_incident_date is not null
     and (p_incident_date < today - 3650 or p_incident_date > today + 1) then
    raise exception 'incident date out of range' using errcode = '22023';
  end if;

  -- The member's own intake keeps every rule, reference and award of
  -- public.create_member_case and adds the details to that same row.
  if p_member_id is null or p_member_id = caller then
    perform pg_catalog.set_config(
      'app.case_intake_incident_date',
      coalesce(pg_catalog.to_char(least(p_incident_date, today), 'YYYY-MM-DD'), ''),
      true
    );
    created := public.create_member_case(p_title, p_deadline, p_case_type, p_articles);
    perform pg_catalog.set_config('app.case_intake_incident_date', '', true);
    update public.member_cases set
      description = clean_description,
      incident_date = p_incident_date,
      remedy_sought = clean_remedy,
      filing_status = p_filing_status
    where id = (created->>'caseId')::uuid and user_id = caller;
    -- The details are a later step on the case create_member_case journalled,
    -- so undoing the case undoes both, newest first.
    perform private.learning_case_journal('case_edit', (created->>'caseId')::uuid, null);
    return created || pg_catalog.jsonb_build_object('assigned', false);
  end if;

  -- A case opened for another member: staff in the member's scope only.
  if not public.member_has_role(array['steward', 'coordinator', 'admin']) then
    raise exception 'steward, coordinator or admin role required' using errcode = '42501';
  end if;
  steward_scope := private.chapter_case_intake_role_allows(p_member_id, 'steward');
  if not (steward_scope
          or private.chapter_case_intake_role_allows(p_member_id, 'coordinator')
          or private.chapter_case_intake_role_allows(p_member_id, 'admin')) then
    raise exception 'member outside your scope' using errcode = '42501';
  end if;

  clean_title := pg_catalog.btrim(coalesce(p_title, ''));
  clean_articles := pg_catalog.btrim(coalesce(p_articles, ''));
  if pg_catalog.char_length(clean_title) < 1 then
    raise exception 'case title is required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_title) > 200 then
    raise exception 'case title too long (200 characters max)' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  if case_org is null then
    raise exception 'case owner requires a current organization chapter' using errcode = '23514';
  end if;
  if (p_case_type in ('Account shut off', 'Legal threat')
      and not private.organization_feature_enabled(case_org, 'features.cases.shut_off_and_legal_threat'))
     or not exists (
       select 1 from public.organization_case_types t
       where t.organization_id = case_org and t.type_key = p_case_type and t.active
     ) then
    raise exception 'invalid case type' using errcode = '22023';
  end if;
  if p_deadline is not null
     and (p_deadline < today - 3650 or p_deadline > today + 3650) then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;

  -- A steward who opens the case is its steward, so it is on their caseload.
  assign := coalesce(p_assign_self, true) and steward_scope;
  if assign then
    select p.full_name into steward_label from public.member_profiles p where p.id = caller;
  end if;

  attempts := 0;
  loop
    attempts := attempts + 1;
    ref := 'GR-' || pg_catalog.to_char(pg_catalog.now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (
        user_id, organization_id, reference, title, deadline, case_type, articles, step,
        description, incident_date, remedy_sought, filing_status,
        steward_user_id, steward_name, assigned_at)
      values (
        p_member_id, case_org, ref, clean_title, p_deadline, p_case_type, clean_articles, 'Intake',
        clean_description, p_incident_date, clean_remedy, p_filing_status,
        case when assign then caller end,
        case when assign then coalesce(steward_label, 'Steward') end,
        case when assign then pg_catalog.now() end)
      returning id into new_case;
      exit;
    exception when unique_violation then
      if attempts >= 5 then
        raise exception 'could not allocate a case reference' using errcode = '23505';
      end if;
    end;
  end loop;

  if p_case_type in ('Account shut off', 'Legal threat') then
    perform private.start_case_type_retaliation_clock(new_case, least(coalesce(p_incident_date, today), today), caller);
  end if;

  if assign then
    actor_label := coalesce(steward_label, 'Staff member');
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (new_case, caller, actor_label,
      pg_catalog.jsonb_build_object('stewardUserId', null, 'stewardName', null,
        'coordinatorUserId', null, 'coordinatorName', null),
      pg_catalog.jsonb_build_object('stewardUserId', caller, 'stewardName', coalesce(steward_label, 'Steward'),
        'coordinatorUserId', null, 'coordinatorName', null));
  end if;

  perform private.learning_case_journal('case_create', new_case, null);
  return pg_catalog.jsonb_build_object('caseId', new_case, 'reference', ref, 'assigned', assign);
end;
end;
end;
$function$;
revoke all on function public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean) to authenticated;
comment on function public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean) is
  'REQ-UNIONGROUND-STEWARD-CASEWORK-GAPS-20261030: a member''s own intake with case details (delegates to create_member_case), or a case a steward, coordinator or admin opens for a member in their staff scope; a steward opener becomes the case steward (audited).';

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

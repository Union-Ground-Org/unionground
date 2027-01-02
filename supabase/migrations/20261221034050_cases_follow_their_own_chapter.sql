-- Cases follow their own chapter.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.name, ', ') into changed
  from (values
    ('private.assign_member_case_implementation', 'd5d09baee43077631074ff11c2600e41'),
    ('private.begin_member_case_file_upload_implementation', '65b0e17f5c4a1c6271573fb476217b70'),
    ('private.confirm_member_case_file_upload_implementation', '838255c6494fd1300d92965e6545f88e'),
    ('private.can_delete_member_case_object', '51144f5938f66195b0fb72e1c9b5547e'),
    ('private.can_write_member_case_object', '5f00211fb54b494ac9873234a17a8193'),
    ('private.casework_staff_can_access', '676e4e282d8970aa67067cccea9dee12'),
    ('private.chapter_case_readable', '1eb964dea146918a89ecafaac252ca05'),
    ('private.coordinator_case_for_update', 'd99158a3e2d43abbc6e714fddd729884'),
    ('private.learning_undo_case_assignment', '7852dbe1721c8ab281abf793086bebd9'),
    ('private.learning_undo_case_file', '45100d2a3259c128bd374a7e7903c625'),
    ('private.organization_analytics_readable_cases', '86f86cd8f857ff178ac3a008e12a28ca'),
    ('public.abort_member_case_file_upload', '60568f00b1338eed98b078d4cbc5ece6'),
    ('public.can_record_case_settlement', '5e3814443198b96c3f63f440aa56629f'),
    ('public.casework_apply_macro', '415c82be62c2b93bdfdcc90149ec763a'),
    ('public.casework_desk_case_details', 'de5a0cc1cd573121eb702c80829ea7c9'),
    ('public.create_chapter_task_from_source', 'c0027db0383e91458f1eeba0a35c9d9a'),
    ('public.list_archived_member_case_files', '871830c441652e7ae25f9982d8724739'),
    ('public.list_case_steward_candidates', '0b633c2c3b5d8653852e66e78b2e9a92'),
    ('public.list_casework_audit_events', 'ef01e15f9f03b627a2fa1f4df12f1f04'),
    ('public.list_coordinator_case_audit', '588a28fccaa6848ba5028c21325c3944'),
    ('public.list_member_case_assignment_audit', '5d703079aa499a60614606f1df53c066'),
    ('public.remove_member_case_file', 'a8e052124e3993c1aa2ff479ea66b096'),
    ('public.request_member_case_file_removal', '02b407453a12e873ae74403b43deec6a'),
    ('public.restore_member_case_file', '862a05acf518ad73bbf76c997cad3008'),
    ('public.sensitive_case_upload_target', 'b50b2eca1a9ec8a4adc43e66a93351d8'),
    ('public.list_member_case_assignment_candidates', 'cd4d963bb67c8cbcca7ddd1375b5fa66'),
    ('private.search_member_cases', '4c3bb64f02306ab54674654522c348f9'),
    ('public.list_contract_clause_grievance_counts', 'b903d0ffb7d6e782bbcf96b36abcc202'),
    ('private.automation_v2_case_visible', 'a2390b10bd504752a9f9961644854d19'),
    ('private.casework_reminder_owner_can_read', '3e0f9bf75ed6d984aa4e35b28ef6e1db'),
    ('private.casework_require_case_access_grantee', 'da0b22a3d3d9db8a83e868da3a7aa43a'),
    ('private.workload_rebalancing', '73803f46162f271eb74b5949eb55e777'),
    ('public.save_chapter_contact_log', '663cf2d114068dbccf3c2c1214de560e'),
    ('private.chapter_case_intake_role_allows', 'c779286d0e7d4236851bd30408d84a62'),
    ('public.staff_can_see_user', '58902e203bc8c09fc861e159c178ea42'),
    ('private.staff_visible_member_ids', '2fe01c262f28296ebe5844a8012482f6')
  ) expected(name, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname = expected.name and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'case access predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create function private.role_covers_case(p_actor uuid, p_role text, p_chapter text, p_person uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  return coalesce(private.actor_role_covers_member(p_actor,p_chapter,p_role,p_person,true)
    -- The member left the chapter and is still in the organization: the case
    -- stays with those who cover its whole chapter.
    or (exists(select 1 from public.chapters own join public.organization_memberships union_member
          on union_member.organization_id=own.organization_id and union_member.user_id=p_person and union_member.status='active'
        where own.id=p_chapter)
      and private.actor_role_covers_member(p_actor,p_chapter,p_role,null,true)),false);
end;
$function$;
revoke all on function private.role_covers_case(uuid, text, text, uuid) from public, anon, authenticated, service_role;
comment on function private.role_covers_case(uuid, text, text, uuid) is
  'True when this person''s role covers a case of this member in this chapter: the member in the chapter, or, once the member has left it but not the organization, the whole chapter (#15854).';
create function private.coordinator_reaches_person(p_actor uuid, p_person uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  return exists(select 1 from public.member_profiles person join public.chapters selected on selected.id=person.chapter_id
    where person.id=p_person and (private.actor_role_covers_member(p_actor,selected.id,'coordinator',null,true)
      or exists(select 1 from public.member_chapter_memberships member
        join public.chapters home on home.id=member.chapter_id and home.organization_id=selected.organization_id
        where member.user_id=p_person and member.status='active'
          and private.actor_role_covers_member(p_actor,member.chapter_id,'coordinator',p_person,true))));
end;
$function$;
revoke all on function private.coordinator_reaches_person(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.coordinator_reaches_person(uuid, uuid) is
  'True when this actor is a coordinator who still sees this person: by an active membership or by the chapter the person has open, in that organization. The person rule of public.staff_can_see_user for work without a signed-in caller (#15854).';
create function private.coordinator_keeps_case(p_actor uuid, p_case public.member_cases)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  return coalesce(private.role_covers_case(p_actor,'coordinator',p_case.chapter_id,p_case.user_id)
    or ((p_case.organization_id is null or p_case.chapter_id is null
        or exists(select 1 from public.casework_access_grants ag where ag.case_id=p_case.id and ag.grantee_user_id=p_actor and ag.revoked_at is null)
        -- Somebody who left the organization, while a chapter of it is still the one they have open.
        or (exists(select 1 from public.member_profiles person join public.chapters selected on selected.id=person.chapter_id
            where person.id=p_case.user_id and selected.organization_id=p_case.organization_id)
          and not exists(select 1 from public.organization_memberships union_member
            where union_member.organization_id=p_case.organization_id and union_member.user_id=p_case.user_id and union_member.status='active')))
      and private.coordinator_reaches_person(p_actor,p_case.user_id)),false);
end;
$function$;
revoke all on function private.coordinator_keeps_case(uuid, public.member_cases) from public, anon, authenticated, service_role;
comment on function private.coordinator_keeps_case(uuid, public.member_cases) is
  'private.coordinator_covers_case for a named person instead of the signed-in caller, for reminders and automations (#15854).';
create function private.coordinator_covers_case(p_case public.member_cases)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  -- Lists ask this for every case, so whoever holds no coordinator role at all is answered first.
  if not exists(select 1 from private.effective_chapter_roles held where held.user_id=(select auth.uid()) and held.role='coordinator')
    and not exists(select 1 from public.organization_role_grants held where held.user_id=(select auth.uid()) and held.role='coordinator')
    and not exists(select 1 from private.organization_group_steward_roots held where held.user_id=(select auth.uid()) and held.role='coordinator')
    and not exists(select 1 from public.member_roles held where held.user_id=(select auth.uid()) and held.role='coordinator') then
    return false;
  end if;
  if p_case.chapter_id is not null and p_case.organization_id=private.current_member_organization() and private.mfa_satisfied()
      and private.role_covers_case((select auth.uid()),'coordinator',p_case.chapter_id,p_case.user_id) then
    return true;
  end if;
  -- A shared case is open to the person it is shared with, and a case with no
  -- chapter, or of somebody who left the organization, follows the rule about
  -- the person, each as before.
  if p_case.organization_id is null or p_case.chapter_id is null or private.casework_actor_has_active_grant(p_case.id)
      or (p_case.organization_id=private.current_member_organization() and not exists(select 1 from public.organization_memberships union_member
        where union_member.organization_id=p_case.organization_id and union_member.user_id=p_case.user_id and union_member.status='active')) then
    return coalesce(public.staff_can_see_user(p_case.user_id,'coordinator'),false);
  end if;
  return false;
end;
$function$;
revoke all on function private.coordinator_covers_case(public.member_cases) from public, anon, authenticated, service_role;
comment on function private.coordinator_covers_case(public.member_cases) is
  'True when the caller is a coordinator for this case, judged by the case''s own chapter, also after the member left that chapter for another of the organization; by a grant to it; and for somebody who left the organization by the rule about the person. It does not judge restricted cases or protected identities; its callers do (#15854).';
create function private.coordinator_covers_case_id(p_case_id uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  return exists(select 1 from public.member_cases c where c.id=p_case_id and private.coordinator_covers_case(c));
end;
$function$;
revoke all on function private.coordinator_covers_case_id(uuid) from public, anon, authenticated, service_role;
-- Four row policies below ask it, and a policy runs with the reader's rights.
grant execute on function private.coordinator_covers_case_id(uuid) to authenticated;
comment on function private.coordinator_covers_case_id(uuid) is 'private.coordinator_covers_case for a case known by its id (#15854).';

CREATE OR REPLACE FUNCTION private.assign_member_case_implementation(p_case_id uuid, p_steward uuid, p_coordinator uuid, p_expected_steward_id uuid, p_scoped boolean)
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
  if p_scoped then perform private.member_pin_require_full_session(); end if;
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  select c.* into case_row from public.member_cases c where c.id = p_case_id for update;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.coordinator_covers_case(case_row) or not private.chapter_case_staff_readable(case_row) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_scoped and case_row.steward_user_id is distinct from p_expected_steward_id then
    raise exception 'steward assignment changed' using errcode='PT409',detail='case_steward_changed';
  end if;
  -- #15854: the case's own chapter.
  case_chapter := coalesce(case_row.chapter_id,
    (select p.chapter_id from public.member_profiles p where p.id = case_row.user_id));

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
      and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id);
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
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      and (r.chapter_id is null or r.chapter_id = case_chapter
        or private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, null))
      and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id);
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

  -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103: a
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

CREATE OR REPLACE FUNCTION private.begin_member_case_file_upload_implementation(p_file_id uuid, p_case_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint, p_expected_chapter_id text, p_scoped boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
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

  if p_scoped then
    perform private.member_pin_require_full_session();
    perform 1 from public.member_profiles p where p.id=caller for update of p;
    if p_expected_chapter_id is null or private.current_member_chapter() is distinct from p_expected_chapter_id
        or not private.case_intake_active(caller,p_expected_chapter_id) then
      raise exception 'case chapter changed' using errcode='PT409',detail='case_chapter_changed';
    end if;
  end if;
  select c.* into case_row from public.member_cases c
  where c.id = p_case_id
    and (
      c.user_id = caller
      or (private.coordinator_covers_case(c)
        and private.member_case_visible_to_caller(c.id))
      or public.can_write_assigned_steward_case_files(c.id)
    )
  for update of c;
  if case_row.id is null then raise exception 'case unavailable' using errcode = '22023'; end if;
  if p_scoped and case_row.chapter_id is distinct from p_expected_chapter_id then
    raise exception 'case chapter changed' using errcode='PT409',detail='case_chapter_changed';
  end if;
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

CREATE OR REPLACE FUNCTION private.confirm_member_case_file_upload_implementation(p_file_id uuid, p_expected_chapter_id text, p_scoped boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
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
  first_confirmation boolean;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_scoped then
    perform private.member_pin_require_full_session();
    perform 1 from public.member_profiles p where p.id=caller for update of p;
    if p_expected_chapter_id is null or private.current_member_chapter() is distinct from p_expected_chapter_id
        or not private.case_intake_active(caller,p_expected_chapter_id) then
      raise exception 'case chapter changed' using errcode='PT409',detail='case_chapter_changed';
    end if;
  end if;
  select f.* into file_row from public.member_case_files f
  join public.member_cases c on c.id = f.case_id and c.user_id = f.user_id
  where f.id = p_file_id and f.uploaded_by = caller
    and f.cleanup_requested_at is null
    and f.removal_requested_at is null
    and (
      c.user_id = caller
      or (private.coordinator_covers_case(c)
        and private.member_case_visible_to_caller(c.id))
      or public.can_write_assigned_steward_case_files(c.id)
    )
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  if p_scoped and (select c.chapter_id from public.member_cases c where c.id=file_row.case_id) is distinct from p_expected_chapter_id then
    raise exception 'case chapter changed' using errcode='PT409',detail='case_chapter_changed';
  end if;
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
  first_confirmation := file_row.confirmed_at is null;
  update public.member_case_files set confirmed_at = coalesce(confirmed_at, now())
    where id = file_row.id returning * into file_row;
  -- Journalled once, when it first becomes visible.
  if first_confirmation then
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

CREATE OR REPLACE FUNCTION private.can_delete_member_case_object(p_bucket text, p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
  select exists (
    select 1 from public.member_case_files f
    where f.bucket_id = p_bucket and f.object_name = p_name
      and f.confirmed_at is not null
      and f.removal_requested_at is null
      and (
        f.user_id = (select auth.uid())
        or (private.coordinator_covers_case_id(f.case_id)
          and private.member_case_visible_to_caller(f.case_id))
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.can_write_member_case_object(p_bucket text, p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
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
        or (private.coordinator_covers_case_id(f.case_id)
          and private.member_case_visible_to_caller(f.case_id))
        or (f.confirmed_at is null and public.can_write_assigned_steward_case_files(f.case_id))
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.casework_staff_can_access(p_case_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
begin
  return (
  select exists(select 1 from public.member_cases c where c.id=p_case_id
    and c.organization_id is not null and c.chapter_id is not null
    and private.case_scope_and_identity_allowed(c)
    and (
      (private.actor_has_chapter_staff_role((select auth.uid()),c.chapter_id)
        and (c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid())
          or private.coordinator_covers_case(c)
          or private.has_organization_role(c.organization_id,array['advisor','admin','vp']))
        and (not c.is_restricted or c.steward_user_id=(select auth.uid()) or c.coordinator_user_id=(select auth.uid())
          or private.has_organization_role(c.organization_id,array['admin','vp'])
          or private.casework_actor_has_active_grant(c.id)))
      or (c.organization_id=private.current_member_organization()
        and private.actor_role_covers_member((select auth.uid()),c.chapter_id,'coordinator',c.user_id,true)
        and (not c.is_restricted or c.coordinator_user_id=(select auth.uid()) or private.casework_actor_has_active_grant(c.id)))
    ))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.chapter_case_readable(p_case public.member_cases) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
  select private.mfa_satisfied() and private.member_case_row_visible(p_case)
    and (p_case.user_id=(select auth.uid())
      or (p_case.steward_user_id=(select auth.uid()) and public.member_has_role(array['steward'])
        and (p_case.organization_id is null or private.engagement_user_in_organization(p_case.organization_id,p_case.steward_user_id)))
      or private.coordinator_covers_case(p_case)
      or (not p_case.is_restricted
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id=p_case.chapter_id),false)
        and private.chapter_grievance_steward_scope(p_case.chapter_id,p_case.user_id)));
$function$;

CREATE OR REPLACE FUNCTION private.coordinator_case_for_update(p_case_id uuid) RETURNS public.member_cases
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare found public.member_cases%rowtype;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if not private.member_case_visible_to_caller(p_case_id) then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  select c.* into found from public.member_cases c
  where c.id = p_case_id and private.coordinator_covers_case(c)
    and private.member_case_visible_to_caller(c.id)
  for update of c;
  if found.id is null then raise exception 'case unavailable' using errcode = '42501'; end if;
  return found;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.learning_undo_case_assignment(p_mode text, p_entry jsonb)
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
  image jsonb := p_entry -> 'before_image';
  restored_steward uuid := (p_entry -> 'before_image' ->> 'steward_user_id')::uuid;
  restored_coordinator uuid := (p_entry -> 'before_image' ->> 'coordinator_user_id')::uuid;
  case_row public.member_cases%rowtype;
  restored_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_assignment_state(target);
  elsif p_mode = 'before' then
    return pg_catalog.jsonb_build_object(
      'steward_user_id', image -> 'steward_user_id', 'coordinator_user_id', image -> 'coordinator_user_id');
  end if;

  select c.* into case_row from public.member_cases c where c.id = target;
  -- #15854: the case's own chapter.
  case_chapter := coalesce(case_row.chapter_id,
    (select p.chapter_id from public.member_profiles p where p.id = case_row.user_id));
  if p_mode = 'check' then
    -- Checks precede every apply. Newer entries in this chain may already
    -- have projected a different assignment; use that state for authority
    -- and unchanged-assignee comparisons, never the still-live assignment.
    case_row := pg_catalog.jsonb_populate_record(case_row,
      coalesce(nullif(p_entry -> 'projected_state', 'null'::jsonb), '{}'::jsonb));
    if case_row.id is null or case_row.organization_id is distinct from (p_entry ->> 'organization_id')::uuid
       or not private.mfa_satisfied() then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- Someone else changed the assignment since, even through a path no
    -- learning period journals: their decision stands.
    if exists (
      select 1 from public.member_case_assignment_audit a
      where a.case_id = target and a.id > coalesce((image ->> 'audit_floor')::bigint, 0)
        and a.actor_id is distinct from caller
    ) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    if p_entry ->> 'action_kind' = 'case_claim' then
      -- Recheck claim_member_case's current steward authority and scope.
      -- Keeping membership after losing that role is insufficient.
      if not public.member_has_role(array['steward'])
         or case_row.organization_id is distinct from private.current_member_organization()
         or not (private.has_organization_role(case_row.organization_id, array['steward'])
           or private.member_has_chapter_role(case_row.chapter_id, array['steward'])
           or private.chapter_scoped_role_allows(case_row.chapter_id, 'steward', case_row.user_id, true))
         or not private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
         or private.chapter_case_readable(case_row) is not true then
        raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
      end if;
      return null;
    end if;
    -- Today's rule for assigning this case (assign_member_case) ...
    if not public.member_has_role(array['coordinator', 'admin'])
       or not private.coordinator_covers_case(case_row)
       or not private.chapter_case_staff_readable(case_row) then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- ... and for each person put back: they must still hold the role in the
    -- case's scope, as assign_member_case requires of anyone it names.
    if restored_steward is not null and restored_steward is distinct from case_row.steward_user_id
       and not exists (
         select 1 from public.member_roles r
         where r.user_id = restored_steward and r.role = 'steward'
           and (r.chapter_id is null or r.chapter_id = case_chapter)
           and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id)) then
      raise exception 'the earlier steward can no longer be assigned to this case' using errcode = '42501';
    end if;
    if restored_coordinator is not null and restored_coordinator is distinct from case_row.coordinator_user_id
       and not exists (
         select 1 from public.member_roles r
         where r.user_id = restored_coordinator and r.role = 'coordinator'
           -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
           and (r.chapter_id is null or r.chapter_id = case_chapter
             or private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, null))
           and private.role_covers_case(r.user_id, r.role, case_chapter, case_row.user_id)) then
      raise exception 'the earlier coordinator can no longer be assigned to this case' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  steward_label := case
    when restored_steward is null then null
    when restored_steward = case_row.steward_user_id then case_row.steward_name
    else (select p.full_name from public.member_profiles p where p.id = restored_steward) end;
  coordinator_label := case
    when restored_coordinator is null then null
    when restored_coordinator = case_row.coordinator_user_id then case_row.coordinator_name
    else (select p.full_name from public.member_profiles p where p.id = restored_coordinator) end;
  update public.member_cases set
    steward_user_id = restored_steward, steward_name = steward_label,
    coordinator_user_id = restored_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when restored_steward is null and restored_coordinator is null then null
      else coalesce((image ->> 'assigned_at')::timestamptz, pg_catalog.now()) end
  where id = target returning * into restored_row;
  -- On a restricted case the assignment may be what lets you in: an undo
  -- that would leave you unable to reach it (and so unable to lift or undo
  -- its restriction) is refused, as casework_set_restriction refuses a
  -- restriction that locks you out. Undo the restriction first.
  if restored_row.is_restricted
     and (not private.casework_staff_can_access(target) or private.member_case_row_visible(restored_row) is not true) then
    raise exception 'undoing this would remove your own access to this restricted case' using errcode = '22023', detail = 'casework_restriction_self_lockout';
  end if;
  actor_label := coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Staff member');
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (target, caller, actor_label,
    pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name),
    pg_catalog.jsonb_build_object(
      'stewardUserId', restored_steward, 'stewardName', steward_label,
      'coordinatorUserId', restored_coordinator, 'coordinatorName', coordinator_label));
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.learning_undo_case_file(p_mode text, p_entry jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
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
         or (private.coordinator_covers_case_id(file_row.case_id)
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

CREATE OR REPLACE FUNCTION private.organization_analytics_readable_cases(p_organization uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  org_is_caller_org boolean;
  org_reader boolean;
  org_restricted_reader boolean;
  caller_has_scopes boolean;
  coordinator_capable boolean;
  grievance_mfa_ok boolean := false;
  local_breadth boolean := false;
  case_chapters text[];
  staff_chapters text[];
  unassigned_chapters text[];
  scope_null_chapters text[];
  steward_possible text[];
  coordinator_possible text[];
  advisor_possible text[];
  admin_possible text[];
  vp_possible text[];
  grievance_open_chapters text[] := '{}'::text[];
  grievance_cover_chapters text[] := '{}'::text[];
begin
  -- chapter_case_staff_readable requires private.mfa_satisfied(), which is
  -- false without a caller.
  if caller is null or not coalesce(private.mfa_satisfied(), false) then
    return;
  end if;
  caller_org := private.current_member_organization();
  org_is_caller_org := coalesce(p_organization = caller_org, false);
  -- has_organization_role(c.organization_id, ...) with c.organization_id = p_organization.
  org_reader := coalesce(private.has_organization_role(p_organization, array['advisor', 'admin', 'vp']), false);
  org_restricted_reader := coalesce(private.has_organization_role(p_organization, array['admin', 'vp']), false);
  -- The scope test private.actor_case_scope_and_identity_allowed makes, verbatim.
  caller_has_scopes := exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) s where s.user_id=caller);

  select coalesce(pg_catalog.array_agg(distinct c.chapter_id), '{}'::text[])
    into case_chapters
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to;

  -- Per chapter, the same helper calls the wrapper makes for every case there.
  select coalesce(pg_catalog.array_agg(x.id) filter (where private.actor_has_chapter_staff_role(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where private.organization_steward_unassigned(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where
      private.actor_role_covers_member(caller, x.id, 'steward', null, true)
      or private.actor_role_covers_member(caller, x.id, 'coordinator', null, true)
      or private.actor_role_covers_member(caller, x.id, 'advisor', null, true)
      or private.actor_role_covers_member(caller, x.id, 'admin', null, true)
      or private.actor_role_covers_member(caller, x.id, 'vp', null, true)), '{}'::text[])
    into staff_chapters, unassigned_chapters, scope_null_chapters
  from pg_catalog.unnest(case_chapters) x(id);

  -- private.actor_role_covers_member(caller, chapter, role, ...) is false
  -- unless the chapter exists and the caller holds the role there by an
  -- organization grant, a chapter role row or a group assignment. Only those
  -- chapters call it.
  select coalesce(pg_catalog.array_agg(ch.id) filter (where possible.steward), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.coordinator), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.advisor), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.admin), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.vp), '{}'::text[])
    into steward_possible, coordinator_possible, advisor_possible, admin_possible, vp_possible
  from public.chapters ch
  cross join lateral (
    select
      pg_catalog.bool_or(held.role = 'steward') as steward,
      pg_catalog.bool_or(held.role = 'coordinator') as coordinator,
      pg_catalog.bool_or(held.role = 'advisor') as advisor,
      pg_catalog.bool_or(held.role = 'admin') as admin,
      pg_catalog.bool_or(held.role = 'vp') as vp
    from (
      select g.role from public.organization_role_grants g
      where g.organization_id = ch.organization_id and g.user_id = caller
      union all
      select r.role from private.effective_chapter_roles r
      where r.chapter_id = ch.id and r.user_id = caller
      union all
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      select assigned.role from private.organization_group_steward_roots assigned
      where assigned.user_id = caller and assigned.organization_id = ch.organization_id
        and assigned.role in ('coordinator','vp')
        and private.group_anchor_covers(caller, assigned.role, ch.id, null)
    ) held
  ) possible
  where ch.id = any (case_chapters);

  -- public.staff_can_see_user(target, 'coordinator') needs, for a caller with
  -- an organization, a coordinator role reaching a chapter of that
  -- organization or a coordinator assignment scope.
  coordinator_capable := caller_org is null
    or exists(select 1 from public.chapters ch
      where ch.organization_id = caller_org
        and (private.chapter_organization_role_allowed(ch.id, array['coordinator'])
          or private.member_has_chapter_role(ch.id, array['coordinator'])))
    or exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope
      where scope.user_id = caller and scope.role = 'coordinator');

  -- private.chapter_grievance_steward_scope: the caller-only and chapter-only
  -- parts. Its chapter must belong to the caller's organization.
  if caller_org is not null then
    grievance_mfa_ok := coalesce(not private.staff_mfa_required(caller_org) or private.has_second_factor(caller), false);
    local_breadth := exists(select 1 from private.effective_chapter_roles r
      join public.chapters source on source.id=r.chapter_id and source.organization_id=caller_org
      join public.member_chapter_memberships m on m.chapter_id=r.chapter_id and m.user_id=r.user_id and m.status='active'
      join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
      where r.user_id=caller and r.role='steward'
        and private.member_has_chapter_role(r.chapter_id,array['steward']));
    select coalesce(pg_catalog.array_agg(ch.id) filter (where open_chapter.allowed), '{}'::text[]),
      coalesce(pg_catalog.array_agg(ch.id) filter (where not open_chapter.allowed and ch.id = any (steward_possible)), '{}'::text[])
      into grievance_open_chapters, grievance_cover_chapters
    from public.chapters ch
    cross join lateral (
      select coalesce(private.chapter_organization_role_allowed(ch.id, array['steward'])
        or private.member_has_chapter_role(ch.id, array['steward'])
        or local_breadth, false) as allowed
    ) open_chapter
    where ch.id = any (case_chapters) and ch.organization_id = caller_org;
  end if;

  return query
  select c.*
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to
    and c.learning_undone_at is null
    and case
      when c.user_id = caller then true
      -- private.case_scope_and_identity_allowed(c): casework_staff_can_access
      -- and, for an unrestricted case, member_case_row_visible both require it.
      when not (case
        when c.chapter_id = any (unassigned_chapters)
          and not exists(select 1 from public.casework_access_grants access_grant
            where access_grant.case_id=c.id and access_grant.grantee_user_id=caller and access_grant.revoked_at is null)
          then false
        when not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=c.id) then (case
          when not caller_has_scopes then true
          when c.chapter_id = any (scope_null_chapters) then true
          when c.chapter_id = any (steward_possible) and private.actor_role_covers_member(caller,c.chapter_id,'steward',c.user_id,true) then true
          when c.chapter_id = any (coordinator_possible) and private.actor_role_covers_member(caller,c.chapter_id,'coordinator',c.user_id,true) then true
          when c.chapter_id = any (advisor_possible) and private.actor_role_covers_member(caller,c.chapter_id,'advisor',c.user_id,true) then true
          when c.chapter_id = any (admin_possible) and private.actor_role_covers_member(caller,c.chapter_id,'admin',c.user_id,true) then true
          when c.chapter_id = any (vp_possible) and private.actor_role_covers_member(caller,c.chapter_id,'vp',c.user_id,true) then true
          else false
        end)
        else private.actor_case_scope_and_identity_allowed(caller, c)
      end) then false
      -- private.casework_staff_can_access, first branch.
      when c.chapter_id = any (staff_chapters)
        and (case
          when c.steward_user_id = caller or c.coordinator_user_id = caller or org_reader then true
          when coordinator_capable then private.coordinator_covers_case(c)
          else false
        end)
        and (not c.is_restricted or c.steward_user_id = caller or c.coordinator_user_id = caller
          or org_restricted_reader or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_access, second branch.
      when org_is_caller_org
        and c.chapter_id = any (coordinator_possible)
        and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
        and (not c.is_restricted or c.coordinator_user_id = caller or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_read, grievance branch, with
      -- private.chapter_grievance_steward_scope(c.chapter_id, c.user_id).
      when c.user_id <> caller
        and not c.is_restricted
        and org_is_caller_org
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
        and grievance_mfa_ok
        and (c.chapter_id = any (grievance_open_chapters)
          or (c.chapter_id = any (grievance_cover_chapters)
            and private.actor_role_covers_member(caller, c.chapter_id, 'steward', c.user_id, true)))
        and exists(select 1 from public.organization_memberships om
          where om.organization_id = caller_org and om.user_id = c.user_id and om.status = 'active')
        and exists(select 1 from public.member_chapter_memberships cm
          where cm.chapter_id = c.chapter_id and cm.user_id = c.user_id and cm.status = 'active')
        then true
      else false
    end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.abort_member_case_file_upload(p_file_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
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
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id and f.uploaded_by = caller and f.confirmed_at is null
    and (
      f.user_id = caller
      or (private.coordinator_covers_case_id(f.case_id)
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

CREATE OR REPLACE FUNCTION public.can_record_case_settlement(p_case_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    return false;
  end if;
  perform private.member_pin_require_full_session();
  if not exists (
    select 1 from public.member_case_outcomes o
    where o.case_id = p_case_id and o.outcome = 'settled'
  ) then
    return false;
  end if;
  return exists (
    select 1
    from public.member_cases x
    where x.id = p_case_id
      and x.organization_id is not null
      and x.chapter_id is not null
      and private.member_case_visible_to_caller(x.id)
      and (
        -- The assigned Steward, as save_case_settlement admits them.
        (x.steward_user_id = caller
          and x.organization_id = private.current_member_organization()
          and public.member_has_role(array['steward'])
          and coalesce(private.casework_staff_can_access(x.id), false))
        -- A Grievance coordinator, as private.coordinator_case_for_update
        -- admits them.
        or (public.member_has_role(array['coordinator'])
          and private.coordinator_covers_case(x))
      )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_apply_macro(p_macro_id uuid, p_case_ids uuid[], p_idempotency_key uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare
  v_macro public.casework_macros%rowtype;
  v_case public.member_cases%rowtype;
  v_case_id uuid;
  v_action jsonb;
  v_index integer;
  v_key uuid;
  v_applied integer;
  v_skipped integer;
  v_count integer;
  v_org_count integer;
  v_org uuid;
  v_alert_id uuid;
  v_entity uuid;
begin
  -- Applying a macro re-enters casework_advance_step, casework_bulk_update_cases
  -- and assign_member_case, so this routine is itself a message-lifecycle and
  -- case-graph writer entry. It therefore opens with the canonical entry gate in
  -- the exact shape every other enrolled entry carries (the wrapper's
  -- array[auth.uid()], array[]::uuid[] form, pinned by
  -- tests/message-preservation-db.test.js), and only then adds this batch's own
  -- case identifiers. Both calls run through private.lock_case_graph, which takes
  -- the message-lifecycle lock and (509, 700) first and then walks its
  -- identifiers in sorted order, so the second call widens the acquisition
  -- without reordering it. Each per-action routine re-enters the same advisory
  -- locks, so the ordering established here is the ordering they all see.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[(select auth.uid())], p_case_ids);
  v_applied := 0;
  v_skipped := 0;
  perform private.casework_require_mfa();
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then
    raise exception 'select 1 to 100 cases' using errcode = '22023';
  end if;

  -- Decide the caller's application role before touching the supplied id.
  -- Unreadable and missing macros take the same caller-scoped lookup and
  -- refusal, without inspecting their active flag, actions or chapter.
  v_org := (select private.current_mobile_staff_organization());
  if not private.has_organization_role(v_org, array['coordinator','admin','vp']) then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;
  select * into v_macro from public.casework_macros
    where id = p_macro_id and organization_id = v_org
      and private.casework_macro_audience(organization_id, chapter_id, false);
  if v_macro.id is null or not v_macro.active then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;

  -- Same selection bound casework_bulk_update_cases enforces: every case
  -- accessible, every case in this macro's organization, one organization.
  select pg_catalog.count(*), pg_catalog.count(distinct c.organization_id)
    into v_count, v_org_count
  from public.member_cases c
  where c.id = any(p_case_ids)
    and c.organization_id = v_macro.organization_id
    and private.casework_staff_can_access(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then
    raise exception 'case selection is not authorized' using errcode = 'P0002';
  end if;
  if v_macro.chapter_id is not null and exists (
    select 1 from public.member_cases c
    where c.id = any(p_case_ids) and c.chapter_id is distinct from v_macro.chapter_id
  ) then
    raise exception 'macro is scoped to another chapter' using errcode = '42501';
  end if;

  -- The gate above admits the organization admin/VP hats because only they may
  -- author an organization-wide macro, but two delegates ask a narrower hat.
  -- Settle both before any write, so an author is never told mid-batch that
  -- they lack a role this routine just admitted:
  --   add_note: coordinator_add_case_note (through
  --     private.coordinator_case_for_update, the one visibility-gated note
  --     path every client-callable note writer must use) wants coordinator.
  --   assign: assign_member_case's role gate and its
  --     staff_can_see_user(..., 'coordinator') scope check, which only a
  --     coordinator hat passes, evaluated for every selected case.
  -- An admin/VP without the coordinator hat can write neither anywhere, so a
  -- macro does not grant it; their macros of the other kinds run as before.
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element)
    where t.element->>'kind' = 'add_note'
  ) and not public.member_has_role(array['coordinator']) then
    raise exception 'adding case notes requires the coordinator role' using errcode = '42501';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element)
    where t.element->>'kind' = 'assign'
  ) and (
    not public.member_has_role(array['coordinator', 'admin'])
    or exists (
      select 1 from public.member_cases c
      where c.id = any(p_case_ids)
        and not private.coordinator_covers_case(c))
  ) then
    raise exception 'assigning cases requires the coordinator role' using errcode = '42501';
  end if;

  foreach v_case_id in array p_case_ids loop
    v_index := 0;
    for v_action in select element from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element) loop
      v_key := pg_catalog.md5(p_idempotency_key::text || v_case_id::text || v_index::text)::uuid;
      if exists (
        select 1 from public.casework_audit_events e
        where e.case_id = v_case_id and e.event_type = 'macro_applied'
          and e.metadata->>'operationId' = v_key::text
      ) then
        v_skipped := v_skipped + 1;
        v_index := v_index + 1;
        continue;
      end if;

      select * into v_case from public.member_cases where id = v_case_id;
      v_entity := v_case.id;

      if v_action->>'kind' = 'advance_step' then
        -- casework_advance_step refuses a no-op hop, so a case already parked
        -- on the target step is left alone instead of failing the batch.
        if v_case.step is distinct from pg_catalog.btrim(v_action->>'step') then
          perform public.casework_advance_step(
            v_case.id, v_case.step, v_action->>'step', v_action->>'outcome', v_key);
        end if;
      elsif v_action->>'kind' = 'set_status' then
        if v_case.status is distinct from (v_action->>'status') then
          perform public.casework_bulk_update_cases(
            array[v_case.id], v_case.status, v_action->>'status', null, v_key);
        end if;
      elsif v_action->>'kind' = 'assign' then
        perform public.assign_member_case(
          v_case.id, (v_action->>'stewardId')::uuid, (v_action->>'coordinatorId')::uuid);
        insert into public.casework_audit_events(
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
        values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
          'case_assigned', 'case', v_case.id,
          pg_catalog.jsonb_build_object('operationId', v_key::text, 'macroId', v_macro.id));
      elsif v_action->>'kind' = 'add_note' then
        perform public.coordinator_add_case_note(v_case.id, v_action->>'body');
      elsif v_action->>'kind' = 'add_alert' then
        insert into public.casework_alerts(
          case_id, organization_id, chapter_id, kind, severity, message, created_by)
        values (v_case.id, v_case.organization_id, v_case.chapter_id,
          v_action->>'alertKind', v_action->>'severity',
          pg_catalog.btrim(v_action->>'message'), (select auth.uid()))
        returning id into v_alert_id;
        v_entity := v_alert_id;
        insert into public.casework_audit_events(
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
        values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
          'alert_created', 'alert', v_alert_id,
          pg_catalog.jsonb_build_object('operationId', v_key::text, 'macroId', v_macro.id));
      end if;

      insert into public.casework_audit_events(
        organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
        'macro_applied', 'macro', v_macro.id,
        pg_catalog.jsonb_build_object(
          'operationId', v_key::text, 'batchId', p_idempotency_key::text,
          'macroId', v_macro.id, 'actionIndex', v_index,
          'kind', v_action->>'kind', 'entityId', v_entity));
      v_applied := v_applied + 1;
      v_index := v_index + 1;
    end loop;
  end loop;

  return pg_catalog.jsonb_build_object(
    'macroId', v_macro.id,
    'caseCount', pg_catalog.array_length(p_case_ids, 1),
    'actionsApplied', v_applied,
    'actionsSkipped', v_skipped);
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_desk_case_details(p_case_ids uuid[]) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied()
     or (select private.member_pin_session_restricted()) then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  if p_case_ids is null or coalesce(pg_catalog.cardinality(p_case_ids), 0) > 100 then
    raise exception 'pass at most 100 case ids' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'caseId', c.id,
      -- #15854: the name on the case, for its coordinator only, also when the
      -- member's own row is out of their sight because they changed chapter.
      'memberName', case when private.coordinator_covers_case(c) then (select p.full_name from public.member_profiles p where p.id = c.user_id) end,
      'openedAt', c.created_at,
      'closedAt', case when c.status = 'resolved' then events.closed_at end,
      'outcome', outcome.value,
      'clocks', coalesce(clocks.value, '[]'::jsonb),
      'hearings', coalesce(hearings.value, '[]'::jsonb),
      'statusEvents', coalesce(events.value, '[]'::jsonb)
    ) order by c.id)
    from public.member_cases c
    left join lateral (
      select pg_catalog.jsonb_build_object('outcome', o.outcome, 'summary', o.summary, 'recordedAt', o.updated_at) as value
      from public.member_case_outcomes o
      where o.case_id = c.id and c.status = 'resolved'
        and private.coordinator_covers_case(c)
    ) outcome on true
    left join lateral (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'label', d.label, 'dueAt', d.due_at, 'status', d.status,
        'stepLabel', step.label, 'rule', step.deadline_rule
      ) order by d.due_at, d.id) as value
      from (
        select d.* from public.casework_deadlines d
        where d.case_id = c.id and d.kind <> 'hearing' and d.status in ('active', 'extended', 'missed')
        order by d.due_at, d.id
        limit 25
      ) d
      -- A procedure step clock is written in the same transaction as its step
      -- transition (public.casework_advance_step), so both carry the same
      -- now(); the step it entered names the rule that set the clock. No
      -- rule is snapshotted with the clock, so one is shown only when it is
      -- certain: exactly one transition of the case carries that now() (a
      -- macro can advance a case twice in one transaction), and the case's
      -- procedure has not been saved since the clock was set
      -- (public.casework_save_procedure replaces its steps and bumps
      -- updated_at). Otherwise the clock shows its label without a rule.
      left join lateral (
        select s.label, s.deadline_rule
        from public.casework_step_transitions t
        join public.casework_procedures p
          on p.id = private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type)
         and p.updated_at <= d.created_at
        join public.casework_procedure_steps s on s.procedure_id = p.id and s.key = t.to_step
        where d.kind = 'procedure' and t.case_id = d.case_id and t.created_at = d.created_at
          and (select pg_catalog.count(*) from public.casework_step_transitions same
               where same.case_id = d.case_id and same.created_at = d.created_at) = 1
      ) step on true
    ) clocks on true
    left join lateral (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'label', h.label, 'dueAt', h.due_at, 'status', h.status
      ) order by h.due_at, h.id) as value
      from (
        select h.* from public.casework_deadlines h
        where h.case_id = c.id and h.kind = 'hearing' and h.status in ('active', 'extended', 'missed')
        order by h.due_at, h.id
        limit 25
      ) h
    ) hearings on true
    left join lateral (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'at', v.at,
        'from', v.old_row ->> 'status',
        'to', v.new_row ->> 'status',
        'actorRole', case
          when v.actor is null then null
          when v.actor = c.steward_user_id then 'steward'
          when v.actor = c.coordinator_user_id then 'coordinator'
          when v.actor = c.user_id then 'member'
          else 'staff' end,
        'actorName', case
          when v.actor is null then null
          when v.actor = c.steward_user_id then nullif(pg_catalog.btrim(coalesce(c.steward_name, '')), '')
          when v.actor = c.coordinator_user_id then nullif(pg_catalog.btrim(coalesce(c.coordinator_name, '')), '')
          end,
        'byYou', v.actor is not null and v.actor = caller
      ) order by v.at desc, v.id desc) as value,
        pg_catalog.max(v.at) filter (where v.new_row ->> 'status' = 'resolved') as closed_at
      from (
        select v.* from private.casework_record_versions v
        where v.case_id = c.id and v.record_table = 'member_cases' and v.op = 'UPDATE'
          and (v.old_row ->> 'status') is distinct from (v.new_row ->> 'status')
        order by v.at desc, v.id desc
        limit 10
      ) v
    ) events on true
    where c.id = any(p_case_ids)
      and private.casework_staff_can_access(c.id)
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_chapter_task_from_source(p_source_kind text, p_source_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  learning_parent uuid;
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid;
  clean_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_source_kind, '')));
  clean_source_id text := pg_catalog.btrim(coalesce(p_source_id, ''));
  source_uuid uuid;
  source_found boolean := false;
  source_is_current boolean := true;
  task_title text;
  attachment_label text;
  record_url text;
  task_workstream text;
  message_owner uuid;
  message_conversation uuid;
  case_row public.member_cases%rowtype;
  task_row public.chapter_tasks%rowtype;
  attachment_row public.chapter_task_attachments%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if clean_kind not in ('message', 'broadcast', 'notification', 'survey', 'case')
     or clean_source_id = ''
     or pg_catalog.char_length(clean_source_id) > 200 then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  if clean_kind in ('message', 'notification', 'case') then
    begin
      source_uuid := clean_source_id::uuid;
      clean_source_id := source_uuid::text;
    exception when invalid_text_representation then
      raise exception 'source unavailable' using errcode = '22023';
    end;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));

  select p.chapter_id, c.organization_id into caller_chapter, caller_org
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if caller_chapter is null then
    raise exception 'source unavailable' using errcode = '22023';
  end if;
  if not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  case clean_kind
    when 'message' then
      select m.user_id, m.conversation_id into message_owner, message_conversation
      from public.member_messages m
      where m.id = source_uuid
        and m.learning_removal_held_at is null
        and m.sender_kind = 'member'
        and (
          m.user_id = caller
          or public.staff_can_see_user(m.user_id, 'steward')
        );
      source_found := found;
      task_title := 'Follow up on member message';
      attachment_label := 'Authorized member message';
      record_url := case when message_owner = caller
        then '/m/messages?conversation=' || message_conversation::text
        else '/m/steward?thread=' || message_conversation::text
      end;
    when 'broadcast' then
      select b.retracted_at is null into source_is_current
      from public.member_broadcasts b
      where b.id = clean_source_id
        and b.organization_id is not null
        and caller_org is not null
        and b.organization_id = caller_org
        and private.can_read_member_broadcast(b.id);
      source_found := found;
      task_title := 'Review chapter broadcast';
      attachment_label := 'Authorized chapter broadcast';
      record_url := '/m/messages?broadcast=' || clean_source_id;
    when 'notification' then
      select true into source_found
      from public.member_notifications n
      where n.id = source_uuid
        and n.user_id = caller;
      source_found := found;
      task_title := 'Review notification';
      attachment_label := 'Authorized notification';
      record_url := '/m/messages?notification=' || clean_source_id;
    when 'survey' then
      select s.active into source_is_current
      from public.member_surveys s
      where s.id = clean_source_id
        and s.chapter_id is not null
        and s.chapter_id = caller_chapter;
      source_found := found;
      task_title := 'Follow up on survey';
      attachment_label := 'Authorized survey';
      record_url := '/m/voting?survey=' || clean_source_id;
    when 'case' then
      select c.* into case_row
      from public.member_cases c
      where c.id = source_uuid and private.casework_can_read(c.id)
        and (
          c.user_id = caller
          or (
            c.steward_user_id = caller
            and (private.member_has_chapter_role(caller_chapter, array['steward']) or private.chapter_staff_member_allowed(caller_chapter, c.user_id, array['steward']))
          )
          or private.coordinator_covers_case(c)
        );
      source_found := found;
      source_is_current := case_row.status = 'active';
      task_title := 'Follow up on grievance';
      attachment_label := 'Authorized grievance';
      record_url := case
        when case_row.user_id = caller then '/m/cases?case=' || clean_source_id
        when case_row.steward_user_id = caller
          and (private.member_has_chapter_role(caller_chapter, array['steward']) or private.chapter_staff_member_allowed(caller_chapter, case_row.user_id, array['steward']))
          then '/m/steward?case=' || clean_source_id
        else '/m/coordinator?case=' || clean_source_id
      end;
  end case;

  if not source_found then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      caller_chapter || pg_catalog.chr(31) || clean_kind || pg_catalog.chr(31) || clean_source_id,
      0
    )
  );

  select a.* into attachment_row
  from public.chapter_task_attachments a
  where a.chapter_id = caller_chapter
    and a.source_kind = clean_kind
    and a.source_id = clean_source_id;
  if found then
    select t.* into task_row
    from public.chapter_tasks t
    where t.id = attachment_row.task_id and t.deleted_at is null;
    if not found then
      raise exception 'linked task was archived' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'task', pg_catalog.to_jsonb(task_row),
      'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
      'created', false
    );
  end if;

  if not source_is_current then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  select w.name into task_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
  order by
    (pg_catalog.lower(pg_catalog.btrim(w.name)) = 'general') desc,
    pg_catalog.lower(pg_catalog.btrim(w.name)),
    w.name,
    w.id
  limit 1
  for key share of w;
  if task_workstream is null then
    raise exception 'chapter has no available task workstream' using errcode = '22023';
  end if;

  insert into public.chapter_tasks (
    title, description, status, priority, task_type, workstream,
    assignee_id, start_date, due_date, progress, blocked, milestone, order_index
  ) values (
    task_title, '', 'to_do', 'medium', 'general', task_workstream,
    null, null, null, 0, false, false, 0
  ) returning * into task_row;

  insert into public.chapter_task_attachments (
    task_id, chapter_id, label, record_url, created_by, source_kind, source_id
  ) values (
    task_row.id, caller_chapter, attachment_label, record_url, caller,
    clean_kind, clean_source_id
  ) returning * into attachment_row;

  insert into public.chapter_task_activity (
    task_id, chapter_id, actor_id, action, to_value
  ) values (
    task_row.id, caller_chapter, caller, 'attachment_added', attachment_row.id::text
  );

  learning_parent := private.learning_task_journal('task_create', task_row.id, null);
  perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_row.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_row.id::text)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(task_row),
    'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
    'created', true
  );
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.list_archived_member_case_files(p_case_id uuid, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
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
          or (private.coordinator_covers_case_id(f.case_id)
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

CREATE OR REPLACE FUNCTION public.list_case_steward_candidates(p_case_id uuid, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare c public.member_cases%rowtype; chapter text;
begin
  perform private.member_pin_require_full_session();
  if auth.uid() is null or not private.mfa_satisfied()
    or not public.member_has_role(array['coordinator','admin']) then
    raise exception 'coordinator role and MFA required' using errcode='42501';
  end if;
  select * into c from public.member_cases where id=p_case_id;
  if not found or private.coordinator_covers_case(c) is not true
    or private.chapter_case_staff_readable(c) is not true then
    raise exception 'case not found' using errcode='P0002';
  end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid page' using errcode='22023';
  end if;
  -- #15854: the case's own chapter.
  chapter:=coalesce(c.chapter_id,(select p.chapter_id from public.member_profiles p where p.id=c.user_id));
  return (with eligible as (
    select distinct p.id,p.full_name,private.case_intake_normalized_name(p.full_name) as nk,
      ch.name as chapter_name,private.case_intake_normalized_name(ch.name) as ck
    from public.member_roles r join public.member_profiles p on p.id=r.user_id
    join public.chapters ch on ch.id=chapter
    where r.role='steward' and (r.chapter_id is null or r.chapter_id=chapter)
      and private.role_covers_case(r.user_id,r.role,chapter,c.user_id)
  ), peers as (
    select *,count(*) over(partition by nk,ck)>1 as collision from eligible
  ), units as (
    -- Eligibility to take a case alone does not authorize a directory read.
    -- Only a chapter-wide reader can distinguish namesakes by membership.
    select e.id,e.nk,u.name,private.case_intake_normalized_name(u.name) as uk
    from peers e join private.chapter_unit_members m on m.user_id=e.id and m.chapter_id=chapter
    join private.chapter_units u on u.id=m.unit_id and u.chapter_id=chapter and u.organization_id=c.organization_id
    where e.collision and u.kind='unit' and private.case_intake_active(e.id,chapter)
      and private.actor_role_covers_member(auth.uid(),chapter,'coordinator',null,true)
      and public.staff_can_see_user(e.id,'coordinator')
  ), labels as (
    select e.*,unit.name as unit_label,
      e.nk||' · '||e.ck||coalesce(' · '||unit.uk,'') as rendered
    from peers e left join lateral (
      select u.name,u.uk from units u where u.id=e.id and u.uk<>''
        and u.uk !~ '[a-f0-9]{8}(-?[a-f0-9]{4}){3}-?[a-f0-9]{12}'
        and not exists(select 1 from units v where v.id<>u.id and v.nk=u.nk and v.uk=u.uk)
      order by u.uk,u.name limit 1
    ) unit on true
  ), page as (
    select *, (collision and unit_label is null) or count(*) over(partition by rendered)>1 as ambiguous,
      row_number() over(order by nk,id) as n
    from labels order by nk,id offset p_offset limit p_limit+1
  ) select jsonb_build_object('has_more',count(*)>p_limit,'candidates',coalesce(jsonb_agg(jsonb_build_object(
      'userId',id,'fullName',full_name,'chapterName',chapter_name,'unitName',unit_label,'is_ambiguous',ambiguous) order by n)
      filter(where n<=p_offset::bigint+p_limit),'[]'::jsonb)) from page);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_casework_audit_events(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  if p_kind is not null
     and p_kind <> all (private.casework_audit_event_kinds()) then
    raise exception 'unknown casework audit event kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'casework_audit_events',
          'organizationId', a.organization_id,
          'chapterId', a.chapter_id,
          'kind', a.event_type,
          'caseId', a.case_id,
          'entityId', a.entity_id,
          'actorUserId', a.actor_user_id,
          'createdAt', a.created_at
        ) as item
      from public.casework_audit_events a
      where a.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or a.event_type = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        and (
          private.has_organization_role(a.organization_id, array['admin', 'vp'])
          -- #14655/#14811: an Advisor, and a Coordinator, read audit rows except a
          -- restricted case's they may not open, including one deleted with its
          -- owner's account (case_id null), as casework_audit_events_staff_read does.
          or (
            private.has_organization_role(a.organization_id, array['advisor'])
            and (
              (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text))
              or (a.case_id is not null and not private.member_case_restriction_hides(a.case_id))
            )
          )
          or (
            private.has_organization_role(a.organization_id, array['coordinator'])
            and (
              (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text))
              or (
                exists (
                  select 1
                  from public.member_cases c
                  where c.id = a.case_id
                    and private.coordinator_covers_case(c)
                )
                and private.member_case_visible_to_caller(a.case_id)
              )
            )
          )
          or (a.case_id is not null and private.casework_staff_can_read(a.case_id))
        )
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_coordinator_case_audit(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  if p_kind is not null
     and p_kind <> all (array['case_updated', 'note_added', 'contact_logged', 'outcome_recorded',
       'settlement_recorded', 'issue_confirmed']) then
    raise exception 'unknown coordinator case audit kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'coordinator_case_audit',
          'organizationId', c.organization_id,
          'chapterId', c.chapter_id,
          'kind', a.action,
          'caseId', a.case_id,
          'entityId', a.case_id,
          'memberUserId', a.user_id,
          'actorUserId', a.actor_id,
          'createdAt', a.created_at
        ) as item
      from public.coordinator_case_audit a
      join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c on c.id = a.case_id
      where c.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or a.action = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        -- Exactly the table's SELECT policy (coordinator_case_audit_select_coordinator).
        and private.coordinator_covers_case_id(a.case_id)
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_case_assignment_audit(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  -- The table stores two assignment images and no kind column. The kind is
  -- derived from whether the case gained, changed, or lost its staff, so the
  -- filter never needs the images themselves to reach the caller.
  if p_kind is not null
     and p_kind <> all (array['assigned', 'reassigned', 'unassigned']) then
    raise exception 'unknown case assignment audit kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'member_case_assignment_audit',
          'organizationId', c.organization_id,
          'chapterId', c.chapter_id,
          'kind', derived.kind,
          'caseId', a.case_id,
          'entityId', a.case_id,
          'memberUserId', c.user_id,
          'actorUserId', a.actor_id,
          'createdAt', a.created_at
        ) as item
      from public.member_case_assignment_audit a
      join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c on c.id = a.case_id
      cross join lateral (values (
        case
          when a.after_assignment->>'stewardUserId' is null
               and a.after_assignment->>'coordinatorUserId' is null then 'unassigned'
          when a.before_assignment->>'stewardUserId' is null
               and a.before_assignment->>'coordinatorUserId' is null then 'assigned'
          else 'reassigned'
        end
      )) as derived(kind)
      where c.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or derived.kind = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        -- Exactly the table's SELECT policy (member_case_assignment_audit_select_coordinator)
        -- for rows that have a case; the retained-case clause covers only case-less rows,
        -- which the member_cases join already excludes.
        and private.coordinator_covers_case(c)
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.remove_member_case_file(p_file_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id and f.confirmed_at is not null
    and f.removal_requested_at is null
    and (
      f.user_id = caller
      or (private.coordinator_covers_case_id(f.case_id)
        and private.member_case_visible_to_caller(f.case_id))
    )
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  if file_row.archived_at is null then
    update public.member_case_files
    set archived_at = pg_catalog.now(), archived_by = caller
    where id = file_row.id and archived_at is null;
    perform private.learning_journal_append('case_file_remove', 'public.member_case_files', file_row.id::text);
  end if;
  return pg_catalog.jsonb_build_object('deleted', true, 'archived', true, 'id', file_row.id);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_member_case_file_removal(p_file_id uuid, p_removal_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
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
          or (private.coordinator_covers_case_id(f.case_id)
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

CREATE OR REPLACE FUNCTION public.restore_member_case_file(p_file_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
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
      or (private.coordinator_covers_case_id(f.case_id)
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

CREATE OR REPLACE FUNCTION public.sensitive_case_upload_target(p_file_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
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
    or not (f.user_id = (select auth.uid()) or (private.coordinator_covers_case_id(f.case_id)
      and private.casework_staff_can_access(f.case_id))
      or public.can_write_assigned_steward_case_files(f.case_id)) then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  return to_jsonb(f) || jsonb_build_object('organization_id', org);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_case_assignment_candidates(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  case_chapter text;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  -- #15854: the case's own chapter.
  select coalesce(c.chapter_id, p.chapter_id) into case_chapter
  from (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c
  join public.member_profiles p on p.id = c.user_id
  where c.id = p_case_id;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.coordinator_covers_case_id(p_case_id) then
    raise exception 'member outside your scope' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', eligible.user_id,
      'fullName', eligible.full_name,
      'roles', eligible.roles
    ) order by eligible.full_name, eligible.user_id)
    from (
      select r.user_id, p.full_name,
             pg_catalog.jsonb_agg(r.role order by r.role) as roles
      from public.member_roles r
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = r.user_id
      where r.role in ('steward', 'coordinator')
        -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
        and (r.chapter_id is null or r.chapter_id = case_chapter
          or (r.role = 'coordinator' and private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, null)))
      group by r.user_id, p.full_name
      order by p.full_name, r.user_id
      limit 200
    ) eligible
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION private.search_member_cases(p_query text, p_limit integer DEFAULT 20) RETURNS TABLE(case_id uuid, reference text, title text, case_type text, articles text, step text, status text, deadline date, updated_at timestamp with time zone, rank real, headline text, headline_source text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
#variable_conflict use_column
begin
  perform private.member_pin_require_full_session();

declare
  v_query tsquery := pg_catalog.websearch_to_tsquery(
    'pg_catalog.english'::pg_catalog.regconfig, coalesce(p_query, ''));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_actor uuid := (select auth.uid());
begin
  -- An anonymous caller and an empty or stop-word-only query are the same
  -- answer: nothing. Returning early keeps both off the indexes entirely.
  -- Both tests read the request's JWT and the argument, never the database, so
  -- deciding them before the statement below costs the boundary nothing.
  if v_actor is null or pg_catalog.numnode(v_query) = 0 then
    return;
  end if;

  return query
  -- Everything that depends only on the caller, resolved exactly once, in this
  -- statement's snapshot — the same snapshot the row reads below use, which is
  -- what RLS gives the policies. MATERIALIZED is load-bearing: a single-row CTE
  -- referenced once would be inlined and these helpers would run per row again.
  with actor_scope as materialized (
    select
      exists(select 1 from (select * from private.steward_assignment_scopes(v_actor,null) where not legacy_chapter_coverage) s where s.user_id=v_actor) as has_scoped_grants,
      -- #8589 stage 148: chapters where the organization steward grant is the
      -- caller's only steward authority take the shared case oracle.
      array(select ch.id from public.organization_role_grants grant_row
        join public.chapters ch on ch.organization_id=grant_row.organization_id
        where grant_row.user_id=v_actor and grant_row.role='steward'
          and private.organization_steward_unassigned(v_actor,ch.id)) as unassigned_chapters,
      array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=private.current_member_organization()
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(v_actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from public.member_role_chapters r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships actor on actor.chapter_id=r.chapter_id and actor.user_id=r.user_id and actor.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=v_actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      ) as default_steward_chapters,
      -- mfa_assurance, the RESTRICTIVE policy both case tables carry. It ANDs
      -- over every permissive branch, so it gates the whole `visible` CTE.
      (select private.mfa_satisfied()) as mfa_satisfied,
      -- member_cases_select_steward's second conjunct.
      public.member_has_role(array['steward']) as steward_hat,
      -- public.staff_can_see_user(user_id, 'coordinator') as a set of chapters.
      array(select private.staff_visible_chapter_scope('coordinator')) as coordinator_chapters,
      -- private.has_organization_role(organization_id, array['admin','vp'])
      -- is false unless organization_id is this organization, so the grant test
      -- is a constant and the per-row test is a column comparison.
      (select private.current_mobile_staff_organization()) as staff_organization,
      coalesce((select private.has_organization_role(
        (select private.current_mobile_staff_organization()),
        array['admin','vp'])), false) as organization_officer,
      -- private.casework_actor_has_active_grant(id), as the set it tests.
      array(
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = v_actor
          and g.revoked_at is null
      ) as granted_cases
  ),
  -- The candidate list is what makes the two GIN indexes load-bearing, and it
  -- is not a micro-optimisation. `<case document> @@ v_query OR note.body is
  -- not null` sits above a LEFT JOIN LATERAL, so the planner cannot push the
  -- case-side predicate into the scan: driving straight off public.member_cases
  -- reads EVERY row of a table this deployment sizes at ~400k and runs the
  -- lateral once per row. Selecting the candidate ids through the indexes first
  -- and joining back on the primary key returns the same set: the union is a
  -- superset of the final predicate, and every row it adds is re-tested below.
  --
  -- The two expressions in this CTE are the two index expressions verbatim,
  -- down to the argument order and the weight letters, because an expression
  -- index only serves a query whose expression matches it. Changing one without
  -- the other silently returns this statement to a sequential scan;
  -- tests/member-case-search-db.test.js pins the equality and EXPLAINs the
  -- statement cut out of this file.
  --
  -- Which arm matched is carried forward instead of recomputed: `case_hit` IS
  -- `<case document> @@ v_query` for that row, so the WHERE clause below needs
  -- no second evaluation of a four-call tsvector expression, and `note_hit` is
  -- false exactly when no note on the case can match, which turns the note
  -- lateral into a one-time filter for those rows.
  candidate_hits as (
    select c.id as candidate_id, true as case_hit, false as note_hit
    from public.member_cases c
    where c.learning_undone_at is null and (
      pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.reference, '')), 'A')
      || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.title, '')), 'A')
      || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.case_type, '')), 'B')
      || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.articles, '')), 'C')
    ) @@ v_query
    union all
    select u.case_id as candidate_id, false as case_hit, true as note_hit
    from public.member_case_updates u
    where u.learning_undone_at is null and (
      pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(u.body, ''))
    ) @@ v_query
  ),
  candidates as (
    select
      candidate_id,
      pg_catalog.bool_or(case_hit) as case_hit,
      pg_catalog.bool_or(note_hit) as note_hit
    from candidate_hits
    group by candidate_id
  ),
  -- private.coordinator_covers_case, as a set (#15854): the case's own chapter
  -- or a grant, and a person the coordinator may see.
  -- member_cases_select_coordinator, as a set. No function call per row: the
  -- staff scope is the chapter array resolved once above, the organization
  -- officer test is a column comparison against the one organization
  -- private.has_organization_role can accept, and the access grant is an array
  -- membership test. A caller with no coordinator scope produces this set
  -- without reading public.member_profiles at all.
  --
  -- Every actor_scope value below is read through a scalar subquery rather
  -- than a join to the CTE, here and in the `visible` CTE and the note
  -- lateral. That is deliberate and load-bearing: an uncorrelated scalar
  -- subquery becomes an InitPlan the executor runs once, so each scope value
  -- reaches the row predicates as a constant. Joining actor_scope in instead
  -- makes those values ordinary columns, and the planner is then free to drive
  -- this join from public.member_profiles and re-derive the whole set per outer
  -- row: measured at 48,006 primary-key lookups over an 8,001-candidate
  -- corpus, and unbounded on a deployment where the caller's chapter scope
  -- holds thousands of members. The same rewrite turned the note lateral's
  -- author lookup from a rescan of public.member_profiles per note into one
  -- hashed probe for the statement.
  --
  -- `offset 0` is the optimisation fence explained above the same construct in
  -- the `visible` CTE below: it keeps the candidate list the driving relation
  -- so this CTE reads one case row per candidate and never scans the table.
  staff_visible as (
    select k.candidate_id
    from candidates k
    cross join lateral (
      select row_case.user_id, row_case.is_restricted, row_case.coordinator_user_id,
             row_case.organization_id, row_case.chapter_id, row_case.id
      from public.member_cases row_case
      where row_case.id = k.candidate_id and row_case.learning_undone_at is null
      offset 0
    ) c
    join public.member_profiles case_owner on case_owner.id = c.user_id
    where (select s.coordinator_chapters from actor_scope s) <> '{}'::text[]
      and case when exists (select 1 from public.organization_memberships union_member
            where union_member.organization_id = c.organization_id and union_member.user_id = c.user_id and union_member.status = 'active')
          and c.chapter_id = any((select s.coordinator_chapters from actor_scope s)::text[]) then true
        when c.organization_id is null or c.chapter_id is null or c.id = any((select s.granted_cases from actor_scope s)::uuid[]) then
          case_owner.chapter_id = any((select s.coordinator_chapters from actor_scope s)::text[])
          or exists (select 1 from public.member_chapter_memberships member
            join public.chapters home on home.id = member.chapter_id
            join public.chapters selected on selected.id = case_owner.chapter_id and selected.organization_id = home.organization_id
            join public.organization_memberships om on om.user_id = member.user_id
              and om.organization_id = home.organization_id and om.status = 'active'
            where member.user_id = c.user_id and member.status = 'active' and member.chapter_id = any((select s.coordinator_chapters from actor_scope s)::text[]))
        -- Someone who left the organization: under the rule about the person, as before.
        else case_owner.chapter_id = any((select s.coordinator_chapters from actor_scope s)::text[])
          and exists (select 1 from public.chapters selected where selected.id = case_owner.chapter_id and selected.organization_id = c.organization_id)
          and not exists (select 1 from public.organization_memberships union_member
            where union_member.organization_id = c.organization_id and union_member.user_id = c.user_id and union_member.status = 'active') end
      and (
        not c.is_restricted
        or c.coordinator_user_id = v_actor
        or (
          c.organization_id is not null
          and c.organization_id = (select s.staff_organization from actor_scope s)
          and (select s.organization_officer from actor_scope s)
        )
        or c.id = any((select s.granted_cases from actor_scope s)::uuid[])
      )
  ),
  -- The mirror itself: mfa_assurance ANDed over the three permissive SELECT
  -- policies, the first two as column tests and the third as a semijoin.
  visible as (
    select
      k.case_hit,
      k.note_hit,
      c.id,
      c.reference,
      c.title,
      c.case_type,
      c.articles,
      c.step,
      c.status,
      c.deadline,
      c.updated_at,
      c.user_id,
      c.steward_user_id
    from candidates k
    cross join lateral (
      select
        row_case as authorization_case,
        row_case.is_restricted, row_case.organization_id, row_case.chapter_id,
        row_case.id,
        row_case.reference,
        row_case.title,
        row_case.case_type,
        row_case.articles,
        row_case.step,
        row_case.status,
        row_case.deadline,
        row_case.updated_at,
        row_case.user_id,
        row_case.steward_user_id
      from public.member_cases row_case
      where row_case.id = k.candidate_id and row_case.learning_undone_at is null
      -- `offset 0` is the standard PostgreSQL optimisation fence, and it is
      -- load-bearing rather than decorative. Without it the planner flattens
      -- this LATERAL back into an ordinary join, and because a GIN @@
      -- selectivity estimate over a CTE defaults to 200 rows it then prices a
      -- sequential scan of the whole case table plus a hash join below this
      -- primary-key lookup: measured at 79,999 rows removed by filter for a
      -- query with ONE candidate. The fence keeps the candidate list the
      -- driving relation, so the work is one primary-key probe per candidate
      -- and nothing in this function ever reads a case row the two GIN indexes
      -- did not name.
      offset 0
    ) c
    -- Preserve the established set-wise mirror for unscoped, unmarked cases.
    -- Scoped grants and private identities use the full shared row oracle;
    -- the CASE prevents expensive per-case role queries on the ordinary path.
    where (select s.mfa_satisfied from actor_scope s)
      and case when (select s.has_scoped_grants from actor_scope s)
        or c.chapter_id=any((select s.unassigned_chapters from actor_scope s)::text[])
        or exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=c.id)
      then private.chapter_case_readable(c.authorization_case)
      else (
        c.user_id=v_actor
        or (c.steward_user_id=v_actor and (select s.steward_hat from actor_scope s)
          and (c.organization_id is null or private.engagement_user_in_organization(c.organization_id,c.steward_user_id)))
        or c.id in (select candidate_id from staff_visible)
        or (not c.is_restricted and c.chapter_id=any((select s.default_steward_chapters from actor_scope s)::text[])
          and exists(select 1 from public.member_chapter_memberships member
            join public.organization_memberships om on om.user_id=member.user_id and om.organization_id=private.current_member_organization() and om.status='active'
            where member.user_id=c.user_id and member.chapter_id=c.chapter_id and member.status='active'))
      ) end
  ),
  scored as (
    select
      c.id,
      c.reference,
      c.title,
      c.case_type,
      c.articles,
      c.step,
      c.status,
      c.deadline,
      c.updated_at,
      note.body as note_body,
      pg_catalog.ts_rank(
        pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.reference, '')), 'A')
        || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.title, '')), 'A')
        || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.case_type, '')), 'B')
        || pg_catalog.setweight(pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(c.articles, '')), 'C'),
        v_query)
        + coalesce(note.note_rank, 0) * 0.5 as rank_value
    from visible c
    left join lateral (
      select
        n.body,
        pg_catalog.ts_rank(n.note_document, v_query) as note_rank
      from (
        select
          u.body,
          u.user_id,
          u.created_at,
          u.id,
          pg_catalog.to_tsvector('pg_catalog.english'::pg_catalog.regconfig, coalesce(u.body, '')) as note_document
        from public.member_case_updates u
        where c.note_hit
          and u.case_id = c.id and u.learning_undone_at is null
      ) n
      where n.note_document @@ v_query
        -- The visible parent supplies the same authorization as the scoped-parent notes policy.

      order by note_rank desc, n.created_at desc, n.id
      limit 1
    ) note on true
    -- `case_hit` is the case-document match the candidate CTE already made.
    where c.case_hit or note.body is not null
  ),
  -- Rank and cut FIRST, then build the snippets. ts_headline is by far the most
  -- expensive expression in this function and a projection is evaluated before
  -- the sort, so leaving it in `scored` would have built one snippet per
  -- visible candidate instead of at most p_limit of them.
  ranked as (
    select r.*
    from scored r
    order by r.rank_value desc, r.updated_at desc, r.id
    limit v_limit
  )
  select
    r.id,
    r.reference,
    r.title,
    r.case_type,
    r.articles,
    r.step,
    r.status,
    r.deadline,
    r.updated_at,
    r.rank_value::real,
    pg_catalog.ts_headline(
      'pg_catalog.english'::pg_catalog.regconfig,
      case
        when r.note_body is not null then r.note_body
        when coalesce(r.articles, '') <> '' then r.articles
        else r.title
      end,
      v_query,
      'StartSel="[[",StopSel="]]",MaxFragments=1,MaxWords=28,MinWords=8,ShortWord=2'),
    case
      when r.note_body is not null then 'update'
      when coalesce(r.articles, '') <> '' then 'articles'
      else 'title'
    end
  from ranked r
  order by r.rank_value desc, r.updated_at desc, r.id;
end;

end;
$function$;

CREATE OR REPLACE FUNCTION public.list_contract_clause_grievance_counts() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  org uuid := private.mi1_require_selected_organization();
  v_actor uuid := (select auth.uid());
  staff boolean;
  steward_hat boolean;
  coordinator_chapters text[];
  staff_organization uuid;
  organization_officer boolean;
  granted_cases uuid[];
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- A platform organization's per-article case counts are platform results.
  if private.organization_is_platform(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- Same clause visibility as public.list_contract_clauses.
  staff := private.has_organization_role(
    org,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  );

  -- Caller-only inputs of the member_cases SELECT policies, resolved once.
  -- mfa_assurance is already satisfied by the gate above.
  steward_hat := coalesce(public.member_has_role(array['steward']), false);
  coordinator_chapters := array(select private.staff_visible_chapter_scope('coordinator'));
  staff_organization := private.current_mobile_staff_organization();
  organization_officer := coalesce(
    private.has_organization_role(staff_organization, array['admin', 'vp']),
    false
  );
  granted_cases := array(
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = v_actor
      and g.revoked_at is null
  );

  -- Each visible case's articles are normalized and split into tokens ONCE,
  -- then joined to the caller-visible clause articles on equality. The
  -- 20260925110500 body re-ran the regexp_replace for every (clause, case)
  -- pair as a LIKE join filter, so its cost grew with clauses x cases.
  return coalesce((
    with actor_scope as materialized (
    select
      exists(select 1 from (select * from private.steward_assignment_scopes(v_actor,null) where not legacy_chapter_coverage) s where s.user_id=v_actor) as has_scoped_grants,
      -- #8589 stage 148: chapters where the organization steward grant is the
      -- caller's only steward authority take the shared case oracle.
      array(select ch.id from public.chapters ch
        where ch.organization_id=org
          and private.organization_steward_unassigned(v_actor,ch.id)) as unassigned_chapters,
      array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(v_actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from private.effective_chapter_roles r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships actor on actor.chapter_id=r.chapter_id and actor.user_id=r.user_id and actor.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=v_actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      ) as default_steward_chapters
    ), visible_cases as (
      select cs.id,
             ',' || pg_catalog.regexp_replace(
               pg_catalog.lower(pg_catalog.btrim(cs.articles)),
               '[[:space:]]*[,;/]+[[:space:]]*',
               ',',
               'g'
             ) || ',' as line
      from public.member_cases cs
      left join public.member_profiles case_owner
        on coordinator_chapters <> '{}'::text[]
       and case_owner.id = cs.user_id
      where cs.organization_id = org
        and cs.articles is not null
        and pg_catalog.btrim(cs.articles) <> ''
        and case when (select s.has_scoped_grants from actor_scope s)
          or cs.chapter_id=any((select s.unassigned_chapters from actor_scope s)::text[])
          or exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
        then private.chapter_case_readable(cs)
        else (
          cs.user_id = v_actor
          or (cs.steward_user_id = v_actor and steward_hat)
          -- private.coordinator_covers_case, as a set (#15854).
          or (case when exists (select 1 from public.organization_memberships union_member
                where union_member.organization_id = org and union_member.user_id = cs.user_id and union_member.status = 'active')
              and cs.chapter_id = any(coordinator_chapters) then true
            when cs.chapter_id is null or cs.id = any(granted_cases) then
              case_owner.chapter_id = any(coordinator_chapters)
              or (exists (select 1 from public.chapters selected where selected.id = case_owner.chapter_id and selected.organization_id = org)
                and exists (select 1 from public.member_chapter_memberships member
                  join public.organization_memberships om on om.user_id = member.user_id and om.organization_id = org and om.status = 'active'
                  where member.user_id = cs.user_id and member.status = 'active' and member.chapter_id = any(coordinator_chapters)))
            -- Someone who left the organization: under the rule about the person, as before.
            else case_owner.chapter_id = any(coordinator_chapters)
              and not exists (select 1 from public.organization_memberships union_member
                where union_member.organization_id = org and union_member.user_id = cs.user_id and union_member.status = 'active') end
            and (
            not cs.is_restricted or cs.coordinator_user_id = v_actor
            or (cs.organization_id = staff_organization and organization_officer)
            or cs.id = any(granted_cases)))
          or (not cs.is_restricted
            and cs.chapter_id=any((select s.default_steward_chapters from actor_scope s)::text[])
            and exists(select 1 from public.member_chapter_memberships member
              join public.organization_memberships om on om.user_id=member.user_id and om.organization_id=org and om.status='active'
              where member.user_id=cs.user_id and member.chapter_id=cs.chapter_id and member.status='active'))
        ) end

    ),
    case_articles as (
      select v.id as case_id, token.article
      from visible_cases v
      cross join lateral pg_catalog.unnest(
        pg_catalog.string_to_array(pg_catalog.btrim(v.line, ','), ',')
      ) as token(article)
      where token.article <> ''
    ),
    -- Counted per token before the clause join and materialized, so the join
    -- only ever sees distinct tokens: the planner cannot rescan member_cases
    -- (or re-run the regexp) once per clause article when statistics are thin.
    token_counts as materialized (
      select ca.article, pg_catalog.count(distinct ca.case_id)::integer as n
      from case_articles ca
      group by ca.article
    ),
    visible_articles as (
      select distinct pg_catalog.lower(pg_catalog.btrim(c.article)) as article
      from public.contract_clauses c
      where c.organization_id = org
        and (staff or c.status = 'published')
    )
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'article', counts.article,
      'count', counts.n
    ) order by counts.article)
    from (
      select a.article, t.n
      from visible_articles a
      join token_counts t on t.article = a.article
    ) counts
  ), '[]'::jsonb);
end;

end;
$function$;

CREATE OR REPLACE FUNCTION private.automation_v2_case_visible(p_actor uuid, p_org uuid, p_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.member_cases c
 join public.member_profiles subject on subject.id=c.user_id
 join public.chapters ch on ch.id=coalesce(c.chapter_id,subject.chapter_id) and ch.organization_id=p_org
 where c.id=p_case and c.learning_undone_at is null and c.organization_id=p_org and private.actor_case_scope_and_identity_allowed(p_actor,c)
 and (c.user_id=p_actor or
   (c.steward_user_id=p_actor and exists(select 1 from private.effective_chapter_roles g where g.user_id=p_actor and g.chapter_id=c.chapter_id and g.role='steward')) or
   exists(select 1 from public.organization_role_grants g where g.user_id=p_actor and g.organization_id=p_org and g.role='coordinator') or
   -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
   (exists(select 1 from private.organization_group_steward_roots held where held.user_id=p_actor and held.organization_id=p_org and held.role='coordinator') and private.coordinator_keeps_case(p_actor,c)) or
   exists(select 1 from private.effective_chapter_roles g join public.member_chapter_memberships m on m.user_id=g.user_id and m.chapter_id=g.chapter_id and m.status='active' where g.user_id=p_actor and g.role='coordinator' and private.coordinator_keeps_case(p_actor,c))));
$function$;

CREATE OR REPLACE FUNCTION private.casework_reminder_owner_can_read(p_owner uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with org_staff as (
    select c.id as case_id,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('advisor', 'admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as elevated,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as restriction_elevated
    from public.member_cases c
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
  )
  select p_owner is not null and exists (
    select 1
    from public.member_cases c
    join org_staff s on s.case_id = c.id
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
      and (
        c.user_id = p_owner
        or (
          c.organization_id is not null
          and c.chapter_id is not null
          and private.actor_has_chapter_staff_role(p_owner, c.chapter_id)
          and (
            c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.elevated
            or exists (
              select 1
              from private.active_acting_officers live
              -- The member can select another chapter without moving this case.
              where live.user_id = p_owner and live.role = 'coordinator'
                and live.chapter_id = c.chapter_id and live.organization_id = c.organization_id
                and private.role_covers_case(p_owner, 'coordinator', c.chapter_id, c.user_id)
            )
            -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
            or (exists (select 1 from private.organization_group_steward_roots held
                where held.user_id = p_owner and held.organization_id = c.organization_id and held.role = 'coordinator')
              and private.coordinator_keeps_case(p_owner, c))
            or exists (
              select 1
              from public.member_roles r
              where r.user_id = p_owner
                and r.role = 'coordinator'
                -- #15854: a coordinator is reminded of a case exactly while they work it.
                and private.coordinator_keeps_case(p_owner, c)
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships cm
                      on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and cm.status = 'active'
                  )
                )
            )
          )
          and (
            not c.is_restricted
            or c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.restriction_elevated
            or exists (
              select 1
              from public.casework_access_grants ag
              where ag.case_id = c.id
                and ag.grantee_user_id = p_owner
                and ag.revoked_at is null
            )
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.casework_require_case_access_grantee(p_case_id uuid, p_grantee_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_case public.member_cases%rowtype; v_member_org uuid;
begin
  select * into strict v_case from public.member_cases where id = p_case_id;
  if not exists (select 1 from public.organization_memberships m where m.organization_id = v_case.organization_id and m.user_id = p_grantee_user_id and m.status = 'active')
     or not private.actor_has_chapter_staff_role(p_grantee_user_id, v_case.chapter_id)
  then raise exception 'grantee is not active chapter staff' using errcode = '22023'; end if;
  if not (
       exists (select 1 from public.organization_role_grants g
                where g.organization_id = v_case.organization_id and g.user_id = p_grantee_user_id and g.role = 'coordinator')
       -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
       or private.group_anchor_covers(p_grantee_user_id, 'coordinator',
            (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id), null)
       or private.group_anchor_covers(p_grantee_user_id, 'coordinator', v_case.chapter_id, null)
       or exists (select 1 from public.member_role_chapters rc
                    join public.member_chapter_memberships cm on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
                   where rc.user_id = p_grantee_user_id and rc.role = 'coordinator'
                     and rc.chapter_id in (v_case.chapter_id, (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id))))
  then raise exception 'only a coordinator can be given explicit access' using errcode = '22023', detail = 'casework_grantee_cannot_use_grant'; end if;
  -- The grantee then reads the case only through staff_can_see_user's organization branch: the
  -- grantee's active organization is the organization of the member's profile chapter, and the
  -- grantee is a coordinator of that organization or of that chapter. Otherwise the grant would be
  -- saved and still open nothing.
  v_member_org := (select ch.organization_id from public.member_profiles mp join public.chapters ch on ch.id = mp.chapter_id
                    where mp.id = v_case.user_id);
  if v_member_org is null
     -- #15854: a grant opens a case only for a coordinator who still reaches its member.
     or not (private.role_covers_case(p_grantee_user_id, 'coordinator', v_case.chapter_id, v_case.user_id)
       or private.coordinator_reaches_person(p_grantee_user_id, v_case.user_id))
     or private.member_organization_for(p_grantee_user_id) is distinct from v_member_org
     or not (
       exists (select 1 from public.organization_role_grants g
                where g.organization_id = v_member_org and g.user_id = p_grantee_user_id and g.role = 'coordinator')
       or private.group_anchor_covers(p_grantee_user_id, 'coordinator',
            (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id), null)
       or private.group_anchor_covers(p_grantee_user_id, 'coordinator', v_case.chapter_id, null)
       or exists (select 1 from public.member_role_chapters rc
                    join public.member_chapter_memberships cm on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
                   where rc.user_id = p_grantee_user_id and rc.role = 'coordinator'
                     and rc.chapter_id in (v_case.chapter_id, (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id))))
  then raise exception 'grantee cannot reach this member through the case organization' using errcode = '22023', detail = 'casework_grantee_outside_case_organization'; end if;
end;
$function$;

CREATE OR REPLACE FUNCTION private.workload_rebalancing(p_chapter text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
  with chapter_scope as materialized (
    select c.organization_id, private.caller_unit_limited_in_chapter(p_chapter) as unit_limited
    from public.chapters c
    where c.id = p_chapter
  ), steward_roster as materialized (
    select distinct p.id as steward_id, p.full_name
    from public.member_profiles p
    cross join chapter_scope
    where p.chapter_id = p_chapter
      -- A steward limited to some units sees itself, the chapter-wide and
      -- organization-wide stewards and the stewards whose unit or committee
      -- scope overlaps its own. An
      -- organization-wide staff grant wins over a unit scope left from before
      -- it was granted.
      and (not chapter_scope.unit_limited
        or p.id = (select auth.uid())
        or exists (
          select 1 from public.organization_role_grants broad
          join public.organization_memberships membership
            on membership.user_id = broad.user_id and membership.organization_id = broad.organization_id
           and membership.status = 'active'
          where broad.user_id = p.id and broad.organization_id = chapter_scope.organization_id
            and broad.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp']))
        -- #9043: a chapter-wide staff grant in this chapter (a role row with no
        -- unit or committee scope for that role, as
        -- private.member_has_chapter_role reads it) wins over a unit steward
        -- scope too.
        or exists (
          select 1 from private.effective_chapter_roles chapter_grant
          join public.member_chapter_memberships chapter_membership
            on chapter_membership.user_id = chapter_grant.user_id
           and chapter_membership.chapter_id = chapter_grant.chapter_id
           and chapter_membership.status = 'active'
          where chapter_grant.user_id = p.id and chapter_grant.chapter_id = p_chapter
            and chapter_grant.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
            and not exists (
              select 1 from private.effective_chapter_scopes grant_scope
              where grant_scope.user_id = chapter_grant.user_id
                and grant_scope.chapter_id = chapter_grant.chapter_id
                and grant_scope.role = chapter_grant.role))
        or not exists (
          select 1 from private.effective_chapter_scopes steward_scope
          where steward_scope.user_id = p.id and steward_scope.chapter_id = p_chapter
            and steward_scope.role = 'steward')
        or exists (
          select 1 from private.effective_chapter_scopes steward_scope
          join private.effective_chapter_scopes caller_scope
            on caller_scope.user_id = (select auth.uid()) and caller_scope.chapter_id = p_chapter
           and (steward_scope.unit_id = caller_scope.unit_id or steward_scope.committee_id = caller_scope.committee_id)
          where steward_scope.user_id = p.id and steward_scope.chapter_id = p_chapter
            and steward_scope.role = 'steward'))
      and (
        (
          chapter_scope.organization_id is not null
          and private.organization_member_roles(
            p.id,
            chapter_scope.organization_id,
            p_chapter
          ) ? 'steward'
        )
        or (
          chapter_scope.organization_id is null
          and exists (
            select 1
            from public.member_roles legacy_role
            where legacy_role.user_id = p.id
              and legacy_role.role = 'steward'
              and (legacy_role.chapter_id is null or legacy_role.chapter_id = p_chapter)
          )
        )
      )
    order by p.full_name, p.id
    limit 50
  ), counts as (
    select s.steward_id, s.full_name,
      pg_catalog.count(c.id)::integer as active,
      pg_catalog.count(c.id) filter (
        where c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 6)::integer as due_soon,
      pg_catalog.count(c.id) filter (where c.deadline < private.local_day(c.time_zone, pg_catalog.now()))::integer as overdue
    from steward_roster s
    left join public.member_cases c on c.steward_user_id = s.steward_id
      and c.status = 'active' and c.learning_undone_at is null
      and not private.organization_is_platform(c.organization_id)
      and exists (
        select 1 from public.member_profiles owner
        where owner.id = c.user_id and coalesce(c.chapter_id, owner.chapter_id) = p_chapter)
      -- and counts only the cases of members it may see.
      and (not (select scope.unit_limited from chapter_scope scope) or private.caller_may_see_member(c.user_id))
    group by s.steward_id, s.full_name
  ), mean as (
    select coalesce(pg_catalog.avg(active), 0) as avg_active from counts
  ), ranked_high as (
    select c.*, pg_catalog.row_number() over (order by active desc, overdue desc, steward_id) as rn
    from counts c, mean m where c.active >= pg_catalog.ceil(m.avg_active)::integer + 2
  ), ranked_low as (
    select c.*, pg_catalog.row_number() over (order by active asc, overdue asc, steward_id) as rn
    from counts c, mean m where c.active <= greatest(pg_catalog.floor(m.avg_active)::integer - 1, 0)
  ), suggestions as (
    select h.steward_id as from_id, h.full_name as from_name,
      l.steward_id as to_id, l.full_name as to_name,
      least(greatest((h.active - l.active) / 2, 1), 10)::integer as review_count,
      h.active as from_active, l.active as to_active
    from ranked_high h join ranked_low l using (rn)
    where h.steward_id <> l.steward_id
    order by h.active desc, l.active asc, h.steward_id, l.steward_id
    limit 10
  )
  select pg_catalog.jsonb_build_object(
    'stewards', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', c.steward_id, 'name', c.full_name, 'activeCases', c.active,
      'dueSoon', c.due_soon, 'overdue', c.overdue) order by c.full_name, c.steward_id) from counts c), '[]'::jsonb),
    'suggestions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'fromUserId', s.from_id, 'fromName', s.from_name,
      'toUserId', s.to_id, 'toName', s.to_name,
      'reviewCount', s.review_count, 'fromActiveCases', s.from_active,
      'toActiveCases', s.to_active) order by s.from_active desc, s.from_id) from suggestions s), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.save_chapter_contact_log(p_contact_id uuid, p_contact_kind text, p_channel text, p_purpose text, p_summary text, p_outcome text, p_occurred_at timestamp with time zone, p_follow_up_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_subject_user_id uuid DEFAULT NULL::uuid, p_case_id uuid DEFAULT NULL::uuid, p_task_id uuid DEFAULT NULL::uuid, p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare ctx record; saved public.chapter_contact_log%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then raise exception 'contact access required' using errcode='42501'; end if;
  if p_contact_kind not in ('member','management','community','provider','other')
     or p_channel not in ('in_person','phone','email','message','meeting','other')
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_summary, ''))) not between 1 and 4000
     or pg_catalog.char_length(coalesce(p_outcome, '')) > 1000
     or p_occurred_at is null or (p_follow_up_at is not null and p_follow_up_at < p_occurred_at) then
    raise exception 'invalid contact log' using errcode = '22023';
  end if;
  if not private.chapter_contact_entry_allowed(ctx.chapter_id, p_subject_user_id, p_case_id) then
    raise exception 'contact access required' using errcode='42501';
  end if;

  if p_subject_user_id is not null and not exists (
    select 1 from public.member_chapter_memberships cm where cm.chapter_id = ctx.chapter_id and cm.user_id = p_subject_user_id and cm.status = 'active'
  ) then raise exception 'contact subject is outside this chapter' using errcode = '42501'; end if;
  if p_case_id is not null and not exists (
    select 1 from public.member_cases c join public.member_profiles p on p.id = c.user_id
    where c.id = p_case_id and coalesce(c.chapter_id, p.chapter_id) = ctx.chapter_id
  ) then raise exception 'case is outside this chapter' using errcode = '42501'; end if;
  if p_task_id is not null and not exists (
    select 1 from public.chapter_tasks t where t.id = p_task_id and t.chapter_id = ctx.chapter_id
  ) then raise exception 'task is outside this chapter' using errcode = '42501'; end if;
  -- #14793: a workplace issue the subject member raised in this chapter, and
  -- one the caller may read under member_intake_reports_read.
  if p_workplace_issue_id is not null and not exists (
    select 1 from public.member_intake_reports r
    where r.id = p_workplace_issue_id
      and r.category = 'workplace_issue'
      and p_subject_user_id is not null and r.reporter_id = p_subject_user_id
      and r.chapter_id = ctx.chapter_id
      and r.chapter_id = private.current_member_chapter()
      and public.member_has_role(array['steward','coordinator'])
      and private.intake_report_in_caller_scope(r.reporter_id, r.chapter_id)
  ) then raise exception 'workplace issue is outside this contact' using errcode = '42501'; end if;

  if p_contact_id is null then
    insert into public.chapter_contact_log (
      organization_id, chapter_id, subject_user_id, contact_kind, channel, purpose, summary,
      outcome, occurred_at, follow_up_at, case_id, task_id, created_by, updated_by, archived_at,
      workplace_issue_id
    ) values (
      ctx.organization_id, ctx.chapter_id, p_subject_user_id, p_contact_kind, p_channel,
      pg_catalog.btrim(p_purpose), pg_catalog.btrim(p_summary), nullif(pg_catalog.btrim(p_outcome), ''),
      p_occurred_at, p_follow_up_at, p_case_id, p_task_id, ctx.caller_id, ctx.caller_id,
      case when p_archive then pg_catalog.now() end, p_workplace_issue_id
    ) returning * into saved;
    insert into public.chapter_contact_log_versions (
      contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
      outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
      workplace_issue_id
    ) values (
      saved.id, saved.chapter_id, 1, saved.subject_user_id, saved.contact_kind, saved.channel,
      saved.purpose, saved.summary, saved.outcome, saved.occurred_at, saved.follow_up_at,
      saved.case_id, saved.task_id, saved.archived_at, ctx.caller_id, pg_catalog.now(),
      saved.workplace_issue_id
    );
    insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
    values (saved.id, ctx.caller_id, 'created', pg_catalog.now());
  else
    with pre as (
      select *
      from public.chapter_contact_log l
      where l.id = p_contact_id
        and l.organization_id = ctx.organization_id
        and l.chapter_id = ctx.chapter_id
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
      for update
    ),
    written as (
      update public.chapter_contact_log l set
        subject_user_id = p_subject_user_id, contact_kind = p_contact_kind, channel = p_channel,
        purpose = pg_catalog.btrim(p_purpose), summary = pg_catalog.btrim(p_summary),
        outcome = nullif(pg_catalog.btrim(p_outcome), ''), occurred_at = p_occurred_at,
        follow_up_at = p_follow_up_at, case_id = p_case_id, task_id = p_task_id,
        -- #14793: a caller that does not send the link keeps it, unless the
        -- entry moves to another member, whose issue it cannot be.
        workplace_issue_id = case
          when p_workplace_issue_id is not null then p_workplace_issue_id
          when p_subject_user_id is distinct from pre.subject_user_id then null
          else pre.workplace_issue_id end,
        updated_by = ctx.caller_id, updated_at = pg_catalog.now(),
        archived_at = case when p_archive then pg_catalog.now() else null end
      from pre
      where l.id = pre.id
      returning l.*
    ),
    versioned as (
      insert into public.chapter_contact_log_versions (
        contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
        outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
        workplace_issue_id
      )
      select
        pre.id,
        pre.chapter_id,
        (select coalesce(max(v.version), 0) + 1 from public.chapter_contact_log_versions v where v.contact_id = pre.id),
        pre.subject_user_id, pre.contact_kind, pre.channel, pre.purpose, pre.summary, pre.outcome,
        pre.occurred_at, pre.follow_up_at, pre.case_id, pre.task_id, pre.archived_at,
        ctx.caller_id, pg_catalog.now(), pre.workplace_issue_id
      from pre
      returning contact_id
    ),
    audited as (
      insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
      select
        written.id,
        ctx.caller_id,
        case
          when pre.archived_at is null and written.archived_at is not null then 'archived'
          when pre.archived_at is not null and written.archived_at is null then 'unarchived'
          else 'edited'
        end,
        pg_catalog.now()
      from pre
      cross join written
      returning contact_id
    )
    select written.* into saved
    from written
    left join versioned on true
    left join audited on true;
    if saved.id is null then raise exception 'contact log not found' using errcode = 'P0002'; end if;
  end if;
  return pg_catalog.to_jsonb(saved);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.chapter_case_intake_role_allows(p_member uuid, p_role text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $function$
  select private.mfa_satisfied() and not private.member_pin_session_restricted()
    and public.staff_can_see_user(p_member,p_role)
    and (not exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope
      join public.chapters c on c.id=scope.chapter_id
      where scope.user_id=(select auth.uid()) and scope.role=p_role
        and c.organization_id=private.current_member_organization())
      or exists(select 1 from public.member_profiles target
        where target.id=p_member and private.actor_role_covers_member((select auth.uid()),target.chapter_id,p_role,p_member,true)))
    -- #15854: a new case is opened only by a coordinator of the chapter it lands in.
    and (p_role is distinct from 'coordinator' or exists(select 1 from public.member_profiles target
      left join public.chapters open_chapter on open_chapter.id=target.chapter_id
      where target.id=p_member and (open_chapter.organization_id is null
        or private.actor_role_covers_member((select auth.uid()),target.chapter_id,p_role,p_member,true)
        or private.actor_role_covers_member((select auth.uid()),target.chapter_id,p_role,null,true))));
$function$;

CREATE OR REPLACE FUNCTION public.staff_can_see_user(p_target uuid, p_role text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select case
    when (select auth.uid()) is null or p_target is null or p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then false
    when not (select private.mfa_satisfied()) then false
    else exists (
      select 1
      from public.member_profiles target
      join public.chapters target_chapter on target_chapter.id = target.chapter_id
      where target.id = p_target
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_member_organization())
            and (
              (private.chapter_organization_role_allowed(target_chapter.id,array[p_role]) or (p_role='steward' and private.organization_steward_scope_allows((select auth.uid()),target_chapter.id,p_target)))
              or private.member_has_chapter_role(target_chapter.id, array[p_role])
              -- #15854: a coordinator of a whole chapter sees its active
              -- members, as a coordinator of one unit does. The other roles
              -- keep their rule.
              or (p_role='coordinator' and exists (
                select 1 from public.member_chapter_memberships member
                join public.chapters home on home.id = member.chapter_id and home.organization_id = target_chapter.organization_id
                join public.organization_memberships om on om.user_id = member.user_id
                  and om.organization_id = home.organization_id and om.status = 'active'
                where member.user_id = p_target and member.status = 'active'
                  and private.member_has_chapter_role(home.id, array[p_role])))
              or exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=(select auth.uid()) and scope.role=p_role and private.chapter_scoped_role_allows(scope.chapter_id,p_role,p_target,false))
              -- #9491 S3: the detail twin of private.chapter_scoped_member_ids' anchor arm.
              or exists(select 1 from private.group_anchor_chapters((select auth.uid()),p_role) anchor
                where anchor.organization_id=target_chapter.organization_id
                  and private.chapter_scoped_role_allows(anchor.chapter_id,p_role,p_target,false))
            )
          )
          or (
            target_chapter.organization_id is null
            and (select private.current_member_organization()) is null
            and exists (
              select 1
              from public.member_profiles caller_profile
              left join public.chapters caller_chapter
                on caller_chapter.id = caller_profile.chapter_id
              where caller_profile.id = (select auth.uid())
                and (caller_chapter.id is null or caller_chapter.organization_id is null)
            )
            and (
              not (select private.staff_mfa_required())
              or (select private.has_second_factor((select auth.uid())))
            )
            and exists (
              select 1
              from public.member_roles r
              where r.user_id = (select auth.uid())
                and r.role = p_role
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships m
                      on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                    join public.chapters mapped on mapped.id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and mapped.organization_id is null
                      and m.status = 'active'
                  )
                )
            )
          )
        )
    )
  end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.staff_visible_member_ids(p_role text)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then return; end if;
  return query
  with caller as materialized (
    select
      (select auth.uid()) as uid,
      (select private.current_member_organization()) as organization_id
  ),
  organization_role as materialized (
    select case when caller.uid is not null and p_role is not null
      and caller.organization_id is not null and (select private.mfa_satisfied())
      then private.has_organization_role(caller.organization_id, array[p_role])
      else false end as allowed
    from caller
  ),
  -- #9491 (10A): the chapters below a Coordinator's or President's group assignment.
  assigned_chapters as materialized (
    select anchor.chapter_id
    from caller
    cross join lateral private.group_anchor_chapters(caller.uid, p_role) anchor
    where p_role in ('coordinator','vp') and anchor.organization_id = caller.organization_id
      and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor(caller.uid))
  ),
  visible_chapters as materialized (
    select chapter.id
    from public.chapters chapter
    cross join caller
    cross join organization_role
    where caller.uid is not null
      and p_role is not null
      and (select private.mfa_satisfied())
      and (
        (
          chapter.organization_id is not null
          and chapter.organization_id = caller.organization_id
          and (
            (organization_role.allowed and (p_role<>'steward' or private.organization_steward_scope_allows(caller.uid,chapter.id,null)))
            or private.member_has_chapter_role(
              chapter.id,
              array[p_role]
            )
            or chapter.id in (select assigned_chapters.chapter_id from assigned_chapters)
          )
        )
        or (
          chapter.organization_id is null
          and caller.organization_id is null
          and exists (
            select 1
            from public.member_profiles caller_profile
            left join public.chapters caller_chapter
              on caller_chapter.id = caller_profile.chapter_id
            where caller_profile.id = caller.uid
              and (
                caller_chapter.id is null
                or caller_chapter.organization_id is null
              )
          )
          and (
            not (select private.staff_mfa_required())
            or (select private.has_second_factor(caller.uid))
          )
          and exists (
            select 1
            from public.member_roles role_grant
            where role_grant.user_id = caller.uid
              and role_grant.role = p_role
              and (
                role_grant.chapter_id is null
                or exists (
                  select 1
                  from private.effective_chapter_roles role_chapter
                  join public.member_chapter_memberships membership
                    on membership.user_id = role_chapter.user_id
                   and membership.chapter_id = role_chapter.chapter_id
                  join public.chapters mapped_chapter
                    on mapped_chapter.id = role_chapter.chapter_id
                  where role_chapter.user_id = role_grant.user_id
                    and role_chapter.role = role_grant.role
                    and role_chapter.chapter_id = chapter.id
                    and mapped_chapter.organization_id is null
                    and membership.status = 'active'
                )
              )
          )
        )
      )
  )
  select profile.id
  from public.member_profiles profile
  where profile.chapter_id = any (array(select visible_chapters.id from visible_chapters))
    or profile.id in (select private.chapter_scoped_member_ids(p_role))
    -- #15854: the set form of the membership arm in public.staff_can_see_user.
    or (p_role='coordinator' and profile.id in (
      select member.user_id
      from public.member_chapter_memberships member
      join public.chapters home on home.id = member.chapter_id
      join public.organization_memberships om on om.user_id = member.user_id
        and om.organization_id = home.organization_id and om.status = 'active'
      join public.member_profiles target on target.id = member.user_id
      join public.chapters selected on selected.id = target.chapter_id and selected.organization_id = home.organization_id
      where member.status = 'active'
        and member.chapter_id = any (array(select visible_chapters.id from visible_chapters))));
end;
$function$;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name || '.' || pg_catalog.split_part(s.object_name,'(',1) in (
    'private.role_covers_case',
    'private.coordinator_reaches_person',
    'private.coordinator_keeps_case',
    'private.coordinator_covers_case',
    'private.coordinator_covers_case_id',
    'private.assign_member_case_implementation',
    'private.begin_member_case_file_upload_implementation',
    'private.confirm_member_case_file_upload_implementation',
    'private.can_delete_member_case_object',
    'private.can_write_member_case_object',
    'private.casework_staff_can_access',
    'private.chapter_case_readable',
    'private.coordinator_case_for_update',
    'private.learning_undo_case_assignment',
    'private.learning_undo_case_file',
    'private.organization_analytics_readable_cases',
    'public.abort_member_case_file_upload',
    'public.can_record_case_settlement',
    'public.casework_apply_macro',
    'public.casework_desk_case_details',
    'public.create_chapter_task_from_source',
    'public.list_archived_member_case_files',
    'public.list_case_steward_candidates',
    'public.list_casework_audit_events',
    'public.list_coordinator_case_audit',
    'public.list_member_case_assignment_audit',
    'public.remove_member_case_file',
    'public.request_member_case_file_removal',
    'public.restore_member_case_file',
    'public.sensitive_case_upload_target',
    'public.list_member_case_assignment_candidates',
    'private.search_member_cases',
    'public.list_contract_clause_grievance_counts',
    'private.automation_v2_case_visible',
    'private.casework_reminder_owner_can_read',
    'private.casework_require_case_access_grantee',
    'private.workload_rebalancing',
    'public.save_chapter_contact_log',
    'private.chapter_case_intake_role_allows',
    'public.staff_can_see_user',
    'private.staff_visible_member_ids')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

-- Last, because each takes its table's lock until the commit: the records beside a
-- case ask about the case, not about the person.
-- All four together in short tries: a try waits at most 0.3 seconds for each busy
-- table, then lets go of all, so nobody waits long behind this file. After eight
-- seconds it gives up with an error code of its own: nothing is changed then,
-- and the file can be applied again.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '300ms', true);
  loop
    begin
      lock table public.member_case_assignment_audit, public.coordinator_case_audit,
        public.member_case_contacts, public.member_case_outcomes in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the four case tables stayed busy for 8 seconds; nothing was changed, apply the file again' using errcode = 'UGLK1';
      end if;
      perform pg_catalog.pg_sleep(0.2);
    end;
  end loop;
end;
$lock$;
alter policy coordinator_case_audit_select_coordinator on public.coordinator_case_audit using (((private.coordinator_covers_case_id(case_id) AND (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = coordinator_case_audit.case_id)))) OR ((action = 'case_updated'::text) AND (before_value ? 'articles'::text) AND (after_value ? 'articles'::text) AND ((before_value -> 'articles'::text) IS DISTINCT FROM (after_value -> 'articles'::text)) AND (NOT ((before_value - 'articles'::text) IS DISTINCT FROM (after_value - 'articles'::text))) AND private.casework_staff_can_access(case_id))));
alter policy member_case_assignment_audit_select_coordinator on public.member_case_assignment_audit using (((EXISTS ( SELECT 1
   FROM public.member_cases case_row
  WHERE ((case_row.id = member_case_assignment_audit.case_id) AND private.coordinator_covers_case_id(case_row.id)))) OR ((case_id IS NULL) AND private.account_lifecycle_retained_case_scope_allows('assignment_audit'::text, (id)::text, NULL::text))));
alter policy member_case_contacts_select_coordinator on public.member_case_contacts using ((private.coordinator_covers_case_id(case_id) AND (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = member_case_contacts.case_id)))));
alter policy member_case_outcomes_select on public.member_case_outcomes using ((((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE ((c.id = member_case_outcomes.case_id) AND (c.user_id = ( SELECT auth.uid() AS uid)))))) OR (private.coordinator_covers_case_id(case_id) AND (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = member_case_outcomes.case_id))))));
comment on policy coordinator_case_audit_select_coordinator on public.coordinator_case_audit is
  'The coordinator of that case (private.coordinator_covers_case_id, #15854) reads its change trail while the case row is visible to them. Scoped editors may read only actual article-only changes; key presence never grants access to unchanged or mixed coordinator reasons. Restrictive MFA still applies.';
comment on policy member_case_assignment_audit_select_coordinator on public.member_case_assignment_audit is
  'Assignment history is read by the coordinator of that case (private.coordinator_covers_case_id, #15854) while the case row is visible to them, or when captured retained-case authorization permits it.';
comment on policy member_case_contacts_select_coordinator on public.member_case_contacts is
  'A logged case contact is read by the coordinator of that case (private.coordinator_covers_case_id, #15854), not by whoever may see the member, and only while the case row itself is visible to them, so what stands beside a restricted case needs an explicit casework access grant. The restrictive MFA policy still applies.';
comment on policy member_case_outcomes_select on public.member_case_outcomes is
  'The case owner reads the outcome recorded on their own case (#7195), OR the coordinator of that case (private.coordinator_covers_case_id, #15854), not whoever may see the member, reads it only while the case row itself is visible to them, so what stands beside a restricted case needs an explicit casework access grant. The restrictive MFA policy still applies.';

notify pgrst, 'reload schema';
commit;

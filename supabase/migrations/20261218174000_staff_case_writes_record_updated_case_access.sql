-- #14598 (BUG-UNIONGROUND-WEB-STAFF-CASE-WRITE-CAN-LOSE-ITS-UPDATED-CASE-ACCESS-HISTORY-ENTRY-20261218):
-- a staff change to another member's case writes that member's "updated your
-- case" access-history entry in the same transaction as the change, so a
-- committed write always has its entry and a refused write has none. Before
-- this, every case desk sent the entry as a second request after the write
-- answered; a session that changed, ended or lost the network in between left
-- a changed case with no entry.
--
-- One private recorder, modelled on private.record_staff_profile_access (the
-- server-side updated_profile entry of 20261003052000), reached from row triggers on the tables a staff case
-- write changes: every case-scoped row version (member_cases and the case
-- tools' casework_* tables, through private.casework_record_versions), case
-- notes, contact logs, outcomes, case-file confirm/archive/restore and staff
-- retaliation flags and their review. The actor is the session's authenticated user; a write
-- with no user (service jobs, account deletion), on one's own case, or by a
-- person with no staff hat in the case's organization records nothing. One
-- entry per person and case per transaction, however many rows the write
-- touched.
--
-- Released phone builds still send their own updated_case entry after a
-- write; public.record_member_access_event now answers that follow-up with the
-- entry the write already recorded (same person, member and case in the last
-- ten minutes) instead of adding a second one.
begin;
set local lock_timeout = '5s';

create function private.record_staff_case_update(p_case_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  subject uuid;
  org uuid;
  hat_role text;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or p_case_id is null then
    return;
  end if;
  select c.user_id, c.organization_id
    into subject, org
  from public.member_cases c
  where c.id = p_case_id;
  if subject is null or org is null or subject = caller then
    return;
  end if;
  if not exists (select 1 from auth.users u where u.id = caller) then
    return;
  end if;
  -- Every row written in this transaction carries this transaction's start
  -- time, so an entry already written for this person and case is found here
  -- and a multi-row write records once.
  if exists (
    select 1
    from public.member_access_events e
    where e.organization_id = org
      and e.subject_user_id = subject
      and e.occurred_at = pg_catalog.now()
      and e.actor_user_id = caller
      and e.action = 'updated_case'
      and e.entity_type = 'case'
      and e.entity_id = p_case_id::text
  ) then
    return;
  end if;
  -- The actor's staff hat in the case's organization, read as the profile
  -- writes' recorder reads it.
  hat_role := private.member_access_actor_role(org, caller);
  if hat_role is null then
    return;
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    org, subject, caller, hat_role, 'updated_case', 'case', p_case_id::text
  );
  -- The tenant audit line the browser-sent entry wrote. It is bound to the
  -- session's organization, so a write outside it keeps its entry without
  -- the line rather than failing.
  if org = private.current_member_organization() then
    perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
      'organizationId', org,
      'userId', subject,
      'action', 'updated_case',
      'entityType', 'case',
      'entityId', p_case_id::text
    ));
  end if;
end;
$function$;
revoke all on function private.record_staff_case_update(uuid) from public, anon, authenticated, service_role;

-- Case-scoped versions of the tables the case desks and case tools write. The
-- audit-event log is left out (it also logs exports and saved macros), and so
-- are organization-level templates, intake drafts, bargaining and the
-- retaliation-pattern scan.
create function private.record_staff_case_update_from_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  if new.case_id is not null
    and new.actor is not null
    and new.actor = (select auth.uid())
    and new.record_table = any (array[
      'member_cases',
      'casework_access_grants',
      'casework_strength_analyses',
      'casework_deadlines',
      'casework_deadline_extensions',
      'casework_checklists',
      'casework_checklist_items',
      'casework_step_transitions',
      'casework_alerts',
      'casework_alert_acknowledgements',
      'casework_management_people',
      'casework_management_entries',
      'casework_management_addenda',
      'casework_retaliation_reports',
      'casework_entity_links',
      'casework_reminders'
    ])
  then
    perform private.record_staff_case_update(new.case_id);
  end if;
  return null;
end;
$function$;
revoke all on function private.record_staff_case_update_from_version() from public, anon, authenticated, service_role;

create function private.record_staff_case_update_from_case_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  perform private.record_staff_case_update(new.case_id);
  return null;
end;
$function$;
revoke all on function private.record_staff_case_update_from_case_row() from public, anon, authenticated, service_role;

create trigger record_staff_case_update_access
after insert on private.casework_record_versions
for each row execute function private.record_staff_case_update_from_version();

create trigger record_staff_case_update_access
after insert on public.member_case_updates
for each row execute function private.record_staff_case_update_from_case_row();

create trigger record_staff_case_update_access
after insert on public.member_case_contacts
for each row execute function private.record_staff_case_update_from_case_row();

create trigger record_staff_case_update_access
after insert or update on public.member_case_outcomes
for each row execute function private.record_staff_case_update_from_case_row();

-- Confirm (the file becomes visible), archive and restore; the pending row an
-- upload begins with is not yet a change to the case.
create trigger record_staff_case_update_access
after update of confirmed_at, archived_at, removal_requested_at on public.member_case_files
for each row
when (
  (old.confirmed_at is null and new.confirmed_at is not null)
  or old.archived_at is distinct from new.archived_at
  or old.removal_requested_at is distinct from new.removal_requested_at
)
execute function private.record_staff_case_update_from_case_row();

-- A flag staff raise, and a staff review of any flag. Flags the timing
-- detector writes (also run from a coordinator's session, across many
-- members' cases) and its notice stamps are not a change by that person.
create trigger record_staff_case_update_access
after insert on public.casework_retaliation_flags
for each row
when (new.source = 'staff')
execute function private.record_staff_case_update_from_case_row();

create trigger record_staff_case_update_access_review
after update of status, note, reviewed_at on public.casework_retaliation_flags
for each row
when (
  old.status is distinct from new.status
  or old.note is distinct from new.note
  or old.reviewed_at is distinct from new.reviewed_at
)
execute function private.record_staff_case_update_from_case_row();

-- Unchanged from 20261111184200 except the follow-up guard before the insert.
CREATE OR REPLACE FUNCTION public.record_member_access_event(p_expected_organization_id uuid, p_subject_user_id uuid, p_action text, p_entity_type text, p_entity_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  caller uuid := (select auth.uid());
  selected_chapter text := private.current_member_chapter();
  role text;
  saved public.member_access_events%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not (
    private.has_organization_role(
      org,
      array['steward', 'coordinator', 'advisor', 'admin', 'vp']
    )
    or (
      selected_chapter is not null
      and exists (
        select 1
        from public.chapters chapter
        where chapter.id = selected_chapter
          and chapter.organization_id = org
      )
      and private.member_has_chapter_staff_grant(
        selected_chapter,
        array['steward', 'coordinator', 'advisor', 'admin', 'vp']
      )
    )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_subject_user_id is null or p_subject_user_id is not distinct from caller then
    raise exception 'cannot record self access' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('viewed_profile', 'viewed_case', 'updated_profile', 'updated_case') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if p_entity_type is null or p_entity_type not in ('member', 'case') then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if (p_action in ('viewed_profile', 'updated_profile') and p_entity_type <> 'member')
    or (p_action in ('viewed_case', 'updated_case') and p_entity_type <> 'case')
    or (p_entity_id is not null and pg_catalog.char_length(p_entity_id) not between 1 and 80)
    or (p_entity_type = 'case' and p_entity_id is null)
  then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = org
      and membership.user_id = p_subject_user_id
      and membership.status = 'active'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select hat.role into role
  from (
    select r.role
    from public.organization_role_grants r
    where r.organization_id = org
      and r.user_id = caller
    union
    select rc.role
    from public.member_role_chapters rc
    join public.chapters chapter
      on chapter.id = rc.chapter_id
     and chapter.organization_id = org
    join public.member_chapter_memberships m
      on m.user_id = rc.user_id
     and m.chapter_id = rc.chapter_id
     and m.status = 'active'
    where rc.user_id = caller
      and rc.chapter_id = selected_chapter
  ) hat
  where hat.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    and public.staff_can_see_user(p_subject_user_id, hat.role)
  order by case hat.role
    when 'admin' then 1
    when 'vp' then 2
    when 'coordinator' then 3
    when 'advisor' then 4
    when 'steward' then 5
    else 6
  end
  limit 1;
  if role is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #14598: a staff case write records its own updated_case entry in the
  -- write's transaction. A released phone build still sends one after the
  -- write; answer it with the entry already on record instead of a second.
  if p_action = 'updated_case' then
    select e.* into saved
    from public.member_access_events e
    where e.organization_id = org
      and e.subject_user_id = p_subject_user_id
      and e.actor_user_id = caller
      and e.action = 'updated_case'
      and e.entity_type = 'case'
      and e.entity_id = nullif(p_entity_id, '')
      and e.occurred_at > pg_catalog.now() - interval '10 minutes'
    order by e.occurred_at desc
    limit 1;
    if saved.id is not null then
      return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
    end if;
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    org, p_subject_user_id, caller, role, p_action, p_entity_type, nullif(p_entity_id, '')
  )
  returning * into saved;
  perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'userId', p_subject_user_id,
    'action', p_action,
    'entityType', p_entity_type,
    'entityId', nullif(p_entity_id, '')
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
end;
end;
$function$;

-- Review the new triggers and their functions; an unreviewed dependency
-- blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and object_name = 'record_staff_case_update_access' and (schema_name, table_name) in (
        ('private', 'casework_record_versions'),
        ('public', 'member_case_updates'),
        ('public', 'member_case_contacts'),
        ('public', 'member_case_outcomes'),
        ('public', 'member_case_files'),
        ('public', 'casework_retaliation_flags')))
   or (kind = 'trigger' and object_name = 'record_staff_case_update_access_review'
       and schema_name = 'public' and table_name = 'casework_retaliation_flags')
   or (kind = 'function' and schema_name = 'private' and object_name in (
        'record_staff_case_update(p_case_id uuid)',
        'record_staff_case_update_from_version()',
        'record_staff_case_update_from_case_row()',
        'mi1_write_tenant_audit(p_organization_id uuid, p_event_type text, p_metadata jsonb)',
        'current_member_organization()'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_staff_case_update_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after staff case update access: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_staff_case_update_lifecycle$;

notify pgrst, 'reload schema';
commit;

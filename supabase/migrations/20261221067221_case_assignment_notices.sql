-- BUG-UNIONGROUND-CASE-ASSIGNMENT-TELLS-NOBODY-20261224 (#15811, with #15837)
--
-- A case that is assigned, moved, taken away, handed over when a Steward is
-- offboarded, or opened for a member now tells the people it concerns, in the
-- transaction that changes it: the new Steward or Grievance coordinator, and
-- the one before. A member is told that staff opened a case for them; a change of
-- Steward on it they hear from #14158 (20261221067161), which sends that notice
-- from the history row of every change, claims and undos included.
--
-- private.notify_case_assignments decides who is told, one notice for each
-- person, and answers with what happened to each of them ('told', 'not_told',
-- 'self'). The two public.assign_member_case functions return that answer, so
-- the page can say who was told; they returned nothing before, and every caller
-- ignores it. Notices go through private.notify_member with kind 'cases': the
-- person's own setting, quiet hours, language and rate limits hold. The text
-- names no person, case or content. Not told: whoever makes the change, a new
-- holder who may not open the case, a former holder who no longer works for the
-- chapter.
--
-- #15837: a case opened by approving a form had no Steward, no history row and
-- a type the case form does not know, so the Steward who opened it could not find
-- it. It now follows public.open_member_case.
--
-- private.assign_member_case_implementation is not touched, because #9491
-- (#15703) replaces it. No table, trigger or index changes, so no table is
-- locked beyond the rows an assignment already writes.
-- The body of public.open_member_case is private.open_member_case_once since
-- #15766 (20261221067086); the public function in front of it stays as it is.
-- The learning-period undo of an assignment follows with #15796.
-- Rollback: supabase/rollback/20261221067221_case_assignment_notices.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.assign_member_case(uuid,uuid,uuid)', '6587855a72ffff8d1f7f586e2768df77'),
    ('public.assign_member_case(uuid,uuid,uuid,uuid)', 'e399727ce6092cc85f6a508990914888'),
    ('public.offboard_member(uuid,jsonb,text)', '3c110d224ff21709686ee9c843374c27'),
    ('private.open_member_case_once(uuid,text,text,text,date,text,date,text,text,boolean,text,text)', 'c6b2a95c040d5eda90e35b28cc20efa6'),
    ('private.convert_member_intake_report_implementation(uuid,text,uuid,text,boolean)', '90605a0733f3e1ef2d5890a12c12cc72'),
    ('public.open_form_as_case(uuid)', 'f07655df2ca8198819fc225735a3a99c'),
    ('private.notify_member_of_case_steward()', 'a75703532168255636e22de75a0a02f4')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

insert into private.notification_copy (key, lang, title, body) values
  ('case.steward.assigned', 'en', 'A case was assigned to you', 'Open the Casework desk to see it.'),
  ('case.steward.assigned', 'es', 'Se te asignó un caso', 'Abre el Escritorio de casos para verlo.'),
  ('case.steward.ended', 'en', 'A case is no longer assigned to you', 'Open the Casework desk to see the cases you have now.'),
  ('case.steward.ended', 'es', 'Ya no tienes asignado uno de tus casos', 'Abre el Escritorio de casos para ver los que tienes ahora.'),
  ('case.coordinator.assigned', 'en', 'A case was assigned to you', 'Open the Case queue to see it.'),
  ('case.coordinator.assigned', 'es', 'Se te asignó un caso', 'Abre la Cola de casos para verlo.'),
  ('case.coordinator.ended', 'en', 'A case is no longer assigned to you', 'Open the Case queue to see the cases you have now.'),
  ('case.coordinator.ended', 'es', 'Ya no tienes asignado uno de tus casos', 'Abre la Cola de casos para ver los que tienes ahora.'),
  ('case.steward.several', 'en', 'Several of your cases changed hands', 'Open the Casework desk to see the cases you have now.'),
  ('case.steward.several', 'es', 'Varios de tus casos cambiaron de manos', 'Abre el Escritorio de casos para ver los que tienes ahora.'),
  ('case.coordinator.several', 'en', 'Several of your cases changed hands', 'Open the Case queue to see the cases you have now.'),
  ('case.coordinator.several', 'es', 'Varios de tus casos cambiaron de manos', 'Abre la Cola de casos para ver los que tienes ahora.'),
  ('case.member.opened', 'en', 'A case was opened for you', 'Open My cases to see it and who is on it.'),
  ('case.member.opened', 'es', 'Se abrió un caso a tu nombre', 'Abre Mis casos para verlo y saber quién está a cargo.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

create function private.notify_case_assignments(p_changes jsonb, p_leave_out uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  concerned record;
  notice_key text;
  answer text;
  result jsonb := '{}'::jsonb;
begin
  for concerned in
    with changes as (
      select c.id as case_id, c.user_id as subject, c.chapter_id as chapter,
        (item -> 'before' ->> 'stewardUserId')::uuid as steward_before,
        (item -> 'after' ->> 'stewardUserId')::uuid as steward_after,
        (item -> 'before' ->> 'coordinatorUserId')::uuid as coordinator_before,
        (item -> 'after' ->> 'coordinatorUserId')::uuid as coordinator_after
      from pg_catalog.jsonb_array_elements(p_changes) item
      join public.member_cases c on c.id = (item ->> 'caseId')::uuid
    ), people as materialized (
      -- One row for each part a person has in a change, the new holders first.
      -- Someone who still holds the case in the other role has not lost it.
      select changes.case_id, changes.chapter, parts.*
      from changes cross join lateral (values
        (1, 'steward', steward_after, 'case.steward.assigned',
          steward_after is distinct from steward_before),
        (2, 'coordinator', coordinator_after, 'case.coordinator.assigned',
          coordinator_after is distinct from coordinator_before),
        (3, 'formerSteward', steward_before, 'case.steward.ended',
          steward_before is distinct from steward_after and steward_before is distinct from coordinator_after),
        (4, 'formerCoordinator', coordinator_before, 'case.coordinator.ended',
          coordinator_before is distinct from coordinator_after and coordinator_before is distinct from steward_after),
        (5, 'member', subject,
          'case.steward_changed', steward_after is distinct from steward_before)
      ) parts(place, part, person, copy_key, changed)
      where parts.changed and parts.person is not null
        and not (parts.person = any(coalesce(p_leave_out, array[]::uuid[])))
    ), allowed as (
      -- Not told: a new holder who may not open the case, and a former holder who
      -- no longer works for the chapter.
      select people.*, person is distinct from actor and case when part = 'member' then true
          when part in ('formerSteward', 'formerCoordinator') then private.actor_has_chapter_staff_role(person, chapter)
          else private.casework_reminder_owner_can_read(person, case_id) end as may
      from people
    )
    select person, pg_catalog.array_agg(distinct part) as parts,
      pg_catalog.count(distinct case_id) filter (where may) as cases,
      (pg_catalog.array_agg(copy_key order by place, case_id) filter (where may))[1] as copy_key
    from allowed group by person order by pg_catalog.min(place), person
  loop
    if concerned.person = actor then
      answer := 'self';
    elsif concerned.copy_key is null then
      answer := 'not_told';
    else
      -- One notice for each person, however many cases or parts they have in it.
      notice_key := case when concerned.cases > 1 and concerned.copy_key <> 'case.steward_changed'
        then pg_catalog.regexp_replace(concerned.copy_key, '[^.]+$', 'several') else concerned.copy_key end;
      -- The member already has theirs: private.notify_member_of_case_steward (#14158)
      -- sends it from the history row of every change of Steward.
      if notice_key <> 'case.steward_changed' then
        perform private.notify_member(concerned.person, notice_key, '{}'::jsonb, 'cases');
      end if;
      -- A notice can be dropped without saying so: report only one that is stored.
      answer := case when exists (
        select 1 from public.member_notifications n
        where n.user_id = concerned.person and n.copy_key = notice_key and n.created_at = pg_catalog.now()
      ) then 'told' else 'not_told' end;
    end if;
    result := result || (select pg_catalog.jsonb_object_agg(part, answer) from pg_catalog.unnest(concerned.parts) part);
  end loop;
  return result;
end;
end;
$function$;
revoke all on function private.notify_case_assignments(jsonb,uuid[]) from public, anon, authenticated, service_role;

comment on function private.notify_case_assignments(jsonb,uuid[]) is
  'Tells the people a set of assignment changes concerns, one notice each, and answers per part (steward, coordinator, formerSteward, formerCoordinator, member) told, not_told or self. Internal (#15811).';
create function private.notify_case_opened(p_case_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  opened public.member_cases%rowtype;
begin
  select c.* into opened from public.member_cases c where c.id = p_case_id;
  if not found then return; end if;
  if opened.user_id is distinct from (select auth.uid())
     and private.casework_reminder_owner_can_read(opened.user_id, opened.id) then
    perform private.notify_member(opened.user_id, 'case.member.opened', '{}'::jsonb, 'cases');
  end if;
  -- The member has their one notice; this one is for whoever holds the case.
  perform private.notify_case_assignments(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'caseId', opened.id, 'before', '{}'::jsonb,
    'after', pg_catalog.jsonb_build_object('stewardUserId', opened.steward_user_id, 'coordinatorUserId', opened.coordinator_user_id))),
    array[opened.user_id]);
end;
end;
$function$;
revoke all on function private.notify_case_opened(uuid) from public, anon, authenticated, service_role;

comment on function private.notify_case_opened(uuid) is
  'Tells a member that somebody opened a case for them, and a Steward or Grievance coordinator who did not open it that it is theirs. Internal (#15811).';

-- The answer is new, so both functions are replaced under their old names and grants.
drop function public.assign_member_case(uuid,uuid,uuid) restrict;
drop function public.assign_member_case(uuid,uuid,uuid,uuid) restrict;
create function public.assign_member_case(p_case_id uuid, p_steward uuid default null, p_coordinator uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  earlier bigint;
  entry public.member_case_assignment_audit%rowtype;
begin
  -- Every assignment takes this lock first, so no other one can add its
  -- history row between the read below and this call's own.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  select coalesce(pg_catalog.max(a.id), 0) into earlier
  from public.member_case_assignment_audit a where a.case_id = p_case_id;
  perform private.assign_member_case_implementation(p_case_id, p_steward, p_coordinator, null, false);
  -- A save that changed nothing wrote no history row, so it tells nobody.
  select a.* into entry from public.member_case_assignment_audit a
  where a.case_id = p_case_id and a.id > earlier order by a.id desc limit 1;
  if not found then return '{}'::jsonb; end if;
  return private.notify_case_assignments(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'caseId', p_case_id, 'before', entry.before_assignment, 'after', entry.after_assignment)));
end;
$function$;
revoke all on function public.assign_member_case(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.assign_member_case(uuid,uuid,uuid) to authenticated;

create function public.assign_member_case(p_case_id uuid, p_steward uuid, p_coordinator uuid, p_expected_steward_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  earlier bigint;
  entry public.member_case_assignment_audit%rowtype;
begin
  -- Every assignment takes this lock first, so no other one can add its
  -- history row between the read below and this call's own.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  select coalesce(pg_catalog.max(a.id), 0) into earlier
  from public.member_case_assignment_audit a where a.case_id = p_case_id;
  perform private.assign_member_case_implementation(p_case_id, p_steward, p_coordinator, p_expected_steward_id, true);
  -- A save that changed nothing wrote no history row, so it tells nobody.
  select a.* into entry from public.member_case_assignment_audit a
  where a.case_id = p_case_id and a.id > earlier order by a.id desc limit 1;
  if not found then return '{}'::jsonb; end if;
  return private.notify_case_assignments(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'caseId', p_case_id, 'before', entry.before_assignment, 'after', entry.after_assignment)));
end;
$function$;
revoke all on function public.assign_member_case(uuid,uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.assign_member_case(uuid,uuid,uuid,uuid) to authenticated;

create or replace function public.offboard_member(p_user_id uuid, p_plan jsonb, p_expected text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(509, 701);
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
declare
  caller uuid;
  caller_name text;
  org uuid;
  plan jsonb;
  state jsonb;
  operation uuid;
  item jsonb;
  entry jsonb;
  successor uuid;
  successor_label text;
  chapter_row record;
  case_row public.member_cases%rowtype;
  task_row public.chapter_tasks%rowtype;
  before_value jsonb;
  after_value jsonb;
  old_ids uuid[];
  new_ids uuid[];
  invitation_row public.member_invitations%rowtype;
  role_row record;
  cases_moved integer := 0;
  tasks_moved integer := 0;
  coverage_moved integer := 0;
  invitations_revoked integer := 0;
  invitations_kept integer := 0;
  chapter_roles integer := 0;
  organization_roles integer := 0;
  sessions_ended integer := 0;
  cases_unassigned integer := 0;
  case_changes jsonb := '[]'::jsonb;
  coverage_removed integer := 0;
  handoffs_cancelled integer := 0;
  budget_offices integer := 0;
  case_access_revoked integer := 0;
  claims_rejected integer := 0;
  counts jsonb;
begin
  caller := (select auth.uid());
  if not private.mfa_satisfied() then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  org := private.member_offboarding_organization(p_user_id);

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || org::text, 509));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || p_user_id::text, 0));
  -- Re-derive and reauthorize under the tenant lock, as the role paths do.
  if private.member_offboarding_organization(p_user_id) is distinct from org then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  -- The guard's own per-chapter locks, in chapter order, serialise the
  -- last-Admin check below with a commit-time check of the same chapter.
  for chapter_row in
    select r.chapter_id
    from public.member_role_chapters r
    join public.chapters c on c.id = r.chapter_id
    where r.user_id = p_user_id and r.role = 'admin' and c.organization_id = org
    order by r.chapter_id
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('chapter-last-admin:' || chapter_row.chapter_id, 509));
  end loop;

  state := private.member_offboarding_state(org, p_user_id);
  if p_expected is null or pg_catalog.md5(state::text) is distinct from p_expected then
    raise exception 'this person''s roles or work changed since the preview: preview again'
      using errcode = 'P0001', detail = 'offboarding:preview_again';
  end if;
  item := state -> 'blocked' -> 0;
  if item ->> 'reason' = 'learning_period' then
    raise exception 'offboarding is not available while the learning period runs' using errcode = '55000';
  elsif item ->> 'reason' = 'last_organization_admin' then
    raise exception 'cannot remove the last organization admin' using errcode = '22023';
  elsif item ->> 'reason' = 'last_chapter_admin' then
    raise exception 'cannot remove the last chapter admin'
      using errcode = '23514', detail = 'chapter:' || (item ->> 'chapterId'),
            hint = 'Make another member of this chapter an Admin first.';
  elsif item is not null then
    raise exception 'offboarding blocked' using errcode = '22023';
  end if;

  -- The plan names a person for every open case role, task and covered
  -- member, and nothing this person does not hold.
  plan := coalesce(p_plan, '{}'::jsonb);
  if pg_catalog.jsonb_typeof(plan) <> 'object' or (plan - array['cases', 'tasks', 'coverage']) <> '{}'::jsonb
     or pg_catalog.jsonb_typeof(coalesce(plan -> 'cases', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(plan -> 'tasks', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(plan -> 'coverage', '[]'::jsonb)) <> 'array' then
    raise exception 'offboarding plan must name cases, tasks and coverage' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(coalesce(plan -> 'cases', '[]'::jsonb)) e
    where not exists (select 1 from pg_catalog.jsonb_array_elements(state -> 'cases') s where s ->> 'caseId' = e ->> 'caseId'))
  or exists (
    select 1 from pg_catalog.jsonb_array_elements(coalesce(plan -> 'tasks', '[]'::jsonb)) e
    where not exists (select 1 from pg_catalog.jsonb_array_elements(state -> 'tasks') s where s ->> 'taskId' = e ->> 'taskId'))
  or exists (
    select 1 from pg_catalog.jsonb_array_elements(coalesce(plan -> 'coverage', '[]'::jsonb)) e
    where not exists (select 1 from pg_catalog.jsonb_array_elements(state -> 'coverage') s
      where s ->> 'chapterId' = e ->> 'chapterId' and s ->> 'memberUserId' = e ->> 'memberUserId')) then
    raise exception 'offboarding plan names an item this person does not hold' using errcode = '22023';
  end if;

  operation := extensions.gen_random_uuid();
  caller_name := coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Staff member');

  -- Cases: the write and the assignment audit row of public.assign_member_case.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'cases') loop
    select e.value into entry from pg_catalog.jsonb_array_elements(plan -> 'cases') e
    where e ->> 'caseId' = item ->> 'caseId' limit 1;
    if entry is null then
      raise exception 'every open case needs a new steward or coordinator'
        using errcode = '22023', detail = 'case:' || (item ->> 'caseId');
    end if;
    select c.* into case_row from public.member_cases c where c.id = (item ->> 'caseId')::uuid for update;
    before_value := pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name);
    after_value := before_value;
    if (item ->> 'steward')::boolean then
      successor := nullif(entry ->> 'stewardUserId', '')::uuid;
      if successor is null or successor = p_user_id
         or not private.actor_role_covers_member(successor, case_row.chapter_id, 'steward', case_row.user_id, true) then
        raise exception 'steward is outside case scope or lacks role'
          using errcode = '23514', detail = 'case:' || case_row.id;
      end if;
      select p.full_name into successor_label from public.member_profiles p where p.id = successor;
      after_value := after_value || pg_catalog.jsonb_build_object('stewardUserId', successor, 'stewardName', successor_label);
    end if;
    if (item ->> 'coordinator')::boolean then
      successor := nullif(entry ->> 'coordinatorUserId', '')::uuid;
      if successor is null or successor = p_user_id
         or not private.actor_role_covers_member(successor, case_row.chapter_id, 'coordinator', case_row.user_id, true) then
        raise exception 'coordinator is outside case scope or lacks role'
          using errcode = '23514', detail = 'case:' || case_row.id;
      end if;
      select p.full_name into successor_label from public.member_profiles p where p.id = successor;
      after_value := after_value || pg_catalog.jsonb_build_object('coordinatorUserId', successor, 'coordinatorName', successor_label);
    end if;
    update public.member_cases set
      steward_user_id = (after_value ->> 'stewardUserId')::uuid, steward_name = after_value ->> 'stewardName',
      coordinator_user_id = (after_value ->> 'coordinatorUserId')::uuid, coordinator_name = after_value ->> 'coordinatorName',
      assigned_at = pg_catalog.now()
    where id = case_row.id;
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (case_row.id, caller, caller_name, before_value, after_value);
    case_changes := case_changes || pg_catalog.jsonb_build_object('caseId', case_row.id, 'before', before_value, 'after', after_value);
    cases_moved := cases_moved + 1;
  end loop;

  -- An open case whose member left its chapter: the person's role on it is
  -- cleared, as public.assign_member_case clears a role named as null, with
  -- the same assignment audit row.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'staleCases') loop
    select c.* into case_row from public.member_cases c where c.id = (item ->> 'caseId')::uuid for update;
    before_value := pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name);
    after_value := before_value;
    if (item ->> 'steward')::boolean then
      after_value := after_value || '{"stewardUserId": null, "stewardName": null}'::jsonb;
    end if;
    if (item ->> 'coordinator')::boolean then
      after_value := after_value || '{"coordinatorUserId": null, "coordinatorName": null}'::jsonb;
    end if;
    update public.member_cases set
      steward_user_id = (after_value ->> 'stewardUserId')::uuid, steward_name = after_value ->> 'stewardName',
      coordinator_user_id = (after_value ->> 'coordinatorUserId')::uuid, coordinator_name = after_value ->> 'coordinatorName',
      assigned_at = case when after_value ->> 'stewardUserId' is null and after_value ->> 'coordinatorUserId' is null
        then null else pg_catalog.now() end
    where id = case_row.id;
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (case_row.id, caller, caller_name, before_value, after_value);
    case_changes := case_changes || pg_catalog.jsonb_build_object('caseId', case_row.id, 'before', before_value, 'after', after_value);
    cases_unassigned := cases_unassigned + 1;
  end loop;

  -- #15811: one notice for each person whose cases these are or become, however
  -- many cases move. The person being offboarded is not told case by case.
  perform private.notify_case_assignments(case_changes, array[p_user_id]);

  -- Tasks: the person is replaced in the assignee list, which is written the
  -- way public.set_chapter_task_assignees writes it.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'tasks') loop
    select e.value into entry from pg_catalog.jsonb_array_elements(plan -> 'tasks') e
    where e ->> 'taskId' = item ->> 'taskId' limit 1;
    if entry is null then
      raise exception 'every open task needs a new assignee'
        using errcode = '22023', detail = 'task:' || (item ->> 'taskId');
    end if;
    select t.* into task_row from public.chapter_tasks t
    where t.id = (item ->> 'taskId')::uuid and t.deleted_at is null for update;
    successor := nullif(entry ->> 'assigneeUserId', '')::uuid;
    if successor is null or successor = p_user_id or not exists (
      select 1 from public.member_chapter_memberships m
      join public.organization_memberships om
        on om.user_id = m.user_id and om.organization_id = org and om.status = 'active'
      where m.user_id = successor and m.chapter_id = task_row.chapter_id and m.status = 'active') then
      raise exception 'assignee must be a member of the task''s chapter'
        using errcode = '22023', detail = 'task:' || task_row.id;
    end if;
    select coalesce(pg_catalog.array_agg(a.assignee_id order by a.position), '{}') into old_ids
    from public.chapter_task_assignments a where a.task_id = task_row.id;
    if pg_catalog.cardinality(old_ids) = 0 and task_row.assignee_id is not null then
      old_ids := array[task_row.assignee_id];
    end if;
    select coalesce(pg_catalog.array_agg(d.assignee_id order by d.first_position), '{}') into new_ids
    from (
      select u.assignee_id, pg_catalog.min(u.ordinality) as first_position
      from pg_catalog.unnest(pg_catalog.array_replace(old_ids, p_user_id, successor)) with ordinality as u(assignee_id, ordinality)
      where u.assignee_id is not null
      group by u.assignee_id
    ) d;
    delete from public.chapter_task_assignments a where a.task_id = task_row.id;
    insert into public.chapter_task_assignments (task_id, chapter_id, assignee_id, position, assigned_by)
    select task_row.id, task_row.chapter_id, ids.assignee_id, ids.ordinality - 1, caller
    from pg_catalog.unnest(new_ids) with ordinality as ids(assignee_id, ordinality);
    -- The task trigger resolves the display name, audits, broadcasts and
    -- notifies a new primary assignee. sg.offboarding_task names this one
    -- task, so private.prepare_chapter_task checks the new primary assignee
    -- against the task's own chapter, not the Admin's selected chapter.
    perform pg_catalog.set_config('sg.setting_task_assignees', '1', true);
    perform pg_catalog.set_config('sg.offboarding_task', task_row.id::text, true);
    update public.chapter_tasks set assignee_id = new_ids[1] where id = task_row.id;
    perform pg_catalog.set_config('sg.offboarding_task', '', true);
    perform pg_catalog.set_config('sg.setting_task_assignees', '', true);
    if successor is distinct from new_ids[1] and not (successor = any(old_ids)) and successor <> caller then
      perform private.notify_member(successor, 'task.assigned',
        pg_catalog.jsonb_build_object('name', caller_name), 'tasks');
    end if;
    tasks_moved := tasks_moved + 1;
  end loop;

  -- Pending handoffs to or from the person are cancelled first, with the
  -- audit row a cancelled handoff writes, so none can undo the plan below.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'handoffs') loop
    update public.member_handoffs
    set status = 'cancelled', acknowledged_at = null, resolved_at = pg_catalog.now()
    where id = (item ->> 'handoffId')::uuid and status = 'pending';
    if not found then
      continue;
    end if;
    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      org, 'member_handoff_cancelled', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', org, 'chapterId', item ->> 'chapterId',
        'userId', item ->> 'memberUserId', 'status', 'cancelled', 'handoffId', item ->> 'handoffId',
        'fromStewardId', item ->> 'fromStewardId', 'toStewardId', item ->> 'toStewardId',
        'operationId', operation));
    handoffs_cancelled := handoffs_cancelled + 1;
  end loop;

  -- Left-over coverage of someone no longer a live member of the chapter.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'staleCoverage') loop
    delete from public.member_steward_relationships
    where organization_id = org and chapter_id = item ->> 'chapterId'
      and member_user_id = (item ->> 'memberUserId')::uuid and steward_user_id = p_user_id;
    coverage_removed := coverage_removed + 1;
  end loop;

  -- Coverage moves straight to the named steward: the Admin is the
  -- authority here, so there is no accept step.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'coverage') loop
    select e.value into entry from pg_catalog.jsonb_array_elements(plan -> 'coverage') e
    where e ->> 'chapterId' = item ->> 'chapterId' and e ->> 'memberUserId' = item ->> 'memberUserId' limit 1;
    if entry is null then
      raise exception 'every covered member needs a new steward'
        using errcode = '22023', detail = 'member:' || (item ->> 'memberUserId');
    end if;
    successor := nullif(entry ->> 'stewardUserId', '')::uuid;
    if successor is null or successor = p_user_id or successor = (item ->> 'memberUserId')::uuid
       or not private.actor_role_covers_member(successor, item ->> 'chapterId', 'steward', (item ->> 'memberUserId')::uuid, false) then
      raise exception 'steward does not cover this member'
        using errcode = '23514', detail = 'member:' || (item ->> 'memberUserId');
    end if;
    update public.member_steward_relationships
    set steward_user_id = successor, updated_at = pg_catalog.clock_timestamp()
    where organization_id = org and chapter_id = item ->> 'chapterId'
      and member_user_id = (item ->> 'memberUserId')::uuid and steward_user_id = p_user_id;
    coverage_moved := coverage_moved + 1;
  end loop;

  -- Invitations they sent: a staff or Admin starting role stops working; a
  -- plain member invitation is kept.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'invitations') loop
    if item ->> 'action' <> 'revoke' then
      invitations_kept := invitations_kept + 1;
      continue;
    end if;
    update public.member_invitations
    set status = 'revoked', token_hash = null, revoked_at = pg_catalog.clock_timestamp(),
        failure_code = null, learning_revoke_held_at = null
    where id = (item ->> 'invitationId')::uuid and status in ('pending', 'accepting')
    returning * into invitation_row;
    if not found then
      continue;
    end if;
    perform private.audit_member_invitation(
      invitation_row.id, invitation_row.chapter_id, caller, 'invite_revoked',
      pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
        'deliveryVersion', invitation_row.delivery_version, 'source', 'offboarding', 'operationId', operation));
    invitations_revoked := invitations_revoked + 1;
  end loop;

  -- Chapter budget offices, with the ledger row set_chapter_budget_office
  -- writes; the membership itself is kept.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'budgetOffices') loop
    update public.member_chapter_memberships set budget_office = null
    where user_id = p_user_id and chapter_id = item ->> 'chapterId' and budget_office is not null;
    insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
    values (org, 'administration', 'chapter_budget_office', 'revoke', caller, 'membership', p_user_id::text,
      extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('chapterId', item ->> 'chapterId', 'fromRole', item ->> 'office', 'toRole', null,
        'reasonCode', 'offboarding', 'operation', operation));
    budget_offices := budget_offices + 1;
  end loop;

  -- Open restricted-case access grants, with the casework audit row a
  -- revoke writes.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'caseAccess') loop
    update public.casework_access_grants set revoked_at = pg_catalog.now(), revoked_by = caller
    where id = (item ->> 'grantId')::uuid and revoked_at is null;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (org, item ->> 'chapterId', (item ->> 'caseId')::uuid, caller, 'access_revoked', 'casework_access_grant',
      (item ->> 'grantId')::uuid, pg_catalog.jsonb_build_object('granteeUserId', p_user_id, 'operationId', operation));
    case_access_revoked := case_access_revoked + 1;
  end loop;

  -- Pending leadership claims, rejected as public.reject_chapter_leadership_claim
  -- rejects one, with its notice to the claimant.
  for item in select value from pg_catalog.jsonb_array_elements(state -> 'leadershipClaims') loop
    update public.chapter_leadership_claims
    set status = 'rejected', decided_at = pg_catalog.now(), decided_by = caller, decision_note = null
    where id = (item ->> 'claimId')::uuid and organization_id = org and status = 'pending';
    if not found then
      continue;
    end if;
    perform private.notify_member(p_user_id, 'governance.leadership_claim.rejected',
      pg_catalog.jsonb_build_object('chapter', coalesce(
        (select c.name from public.chapters c where c.id = item ->> 'chapterId'), item ->> 'chapterId')), 'general');
    claims_rejected := claims_rejected + 1;
  end loop;

  -- Roles: chapter roles and offices first (their unit and committee scopes
  -- cascade), the legacy rows, then the organization grants (their steward
  -- units and regions cascade), as SCIM deprovisioning removes them.
  for role_row in
    delete from public.member_role_chapters r
    using public.chapters c
    where c.id = r.chapter_id and c.organization_id = org and r.user_id = p_user_id
    returning r.chapter_id, r.role
  loop
    insert into public.member_admin_audit (actor, action, target_user, detail)
    values (caller, 'revoke_role', p_user_id, pg_catalog.jsonb_build_object(
      'role', role_row.role, 'chapterId', role_row.chapter_id, 'changed', true, 'operationId', operation));
    chapter_roles := chapter_roles + 1;
  end loop;
  perform private.reconcile_legacy_member_roles(p_user_id, null, org);
  for role_row in
    delete from public.organization_role_grants g
    where g.organization_id = org and g.user_id = p_user_id
    returning g.role
  loop
    insert into public.organization_audit_events (
      organization_id, event_type, actor_user_id, idempotency_key, metadata
    ) values (
      org, 'organization_role_revoked', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', org::text, 'userId', p_user_id::text,
        'role', role_row.role, 'operationId', operation));
    organization_roles := organization_roles + 1;
  end loop;
  delete from public.member_roles r
  where r.user_id = p_user_id and r.chapter_id is null
    and not exists (select 1 from public.organization_role_grants g
      join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
      where g.user_id = r.user_id and g.role = r.role);

  -- Every sign-in session ends; the membership is kept.

  update private.acting_officer_terms set ended_at=clock_timestamp(),ended_by=caller,end_reason='offboarded'
    where organization_id=org and p_user_id in (user_id,officer_id)
      and ended_at is null and ends_at>clock_timestamp();
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics sessions_ended = row_count;
  delete from private.member_pin_sessions where user_id = p_user_id;

  counts := pg_catalog.jsonb_build_object(
    'cases', cases_moved, 'tasks', tasks_moved, 'coverage', coverage_moved,
    'invitationsRevoked', invitations_revoked, 'invitationsKept', invitations_kept,
    'chapterRoles', chapter_roles, 'organizationRoles', organization_roles, 'sessions', sessions_ended,
    'casesUnassigned', cases_unassigned, 'coverageRemoved', coverage_removed, 'handoffsCancelled', handoffs_cancelled,
    'budgetOffices', budget_offices, 'caseAccessRevoked', case_access_revoked,
    'leadershipClaimsRejected', claims_rejected);
  insert into public.organization_audit_events (
    organization_id, event_type, actor_user_id, idempotency_key, metadata
  ) values (
    org, 'member_offboarded', caller, operation,
    pg_catalog.jsonb_build_object('organizationId', org::text, 'userId', p_user_id::text,
      'operationId', operation, 'counts', counts));

  return pg_catalog.jsonb_build_object(
    'organizationId', org, 'userId', p_user_id, 'operationId', operation,
    'offboarded', true, 'counts', counts);
end;
end;
$function$;
revoke all on function public.offboard_member(uuid,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.offboard_member(uuid,jsonb,text) to authenticated;

create or replace function private.open_member_case_once(p_member_id uuid, p_title text, p_case_type text, p_articles text, p_deadline date, p_description text, p_incident_date date, p_remedy_sought text, p_filing_status text, p_assign_self boolean, p_expected_chapter_id text DEFAULT NULL::text, p_acting_role text DEFAULT NULL::text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(case when p_member_id is null or p_member_id=auth.uid()
    then array[auth.uid()] else array[auth.uid(),p_member_id] end, array[]::uuid[]);
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode='42501';
  end if;
  perform private.member_pin_require_full_session();
  perform 1 from public.member_profiles p where p.id in (auth.uid(),p_member_id) order by p.id for update of p;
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
  case_org uuid; filing_chapter text; ambiguous boolean;
begin
  caller := (select auth.uid());
  select chapter_id into filing_chapter from public.member_profiles where id=coalesce(p_member_id,caller);
  if p_member_id is null or p_member_id=caller then
    if p_acting_role is not null and p_acting_role<>'member' then
      raise exception 'member filing role required' using errcode='42501';
    end if;
  else
  -- A case opened for another member: staff in the member's scope only.
  if not public.member_has_role(array['steward', 'coordinator', 'admin']) then
    raise exception 'steward, coordinator or admin role required' using errcode = '42501';
  end if;
  steward_scope := (p_acting_role is null or p_acting_role='steward') and private.chapter_case_intake_role_allows(p_member_id, 'steward');
  if not (steward_scope
          or private.chapter_case_intake_role_allows(p_member_id, 'coordinator')
          or private.chapter_case_intake_role_allows(p_member_id, 'admin')) then
    raise exception 'member outside your scope' using errcode = '42501';
  end if;

    if p_acting_role is not null or p_expected_chapter_id is not null then
      if p_acting_role is null or p_acting_role not in ('steward','coordinator','admin')
        or not public.member_has_role(array[p_acting_role]) or p_expected_chapter_id is null
        or not private.chapter_case_intake_role_allows(p_member_id,p_acting_role)
        or not private.case_intake_active(p_member_id,filing_chapter) then
        raise exception 'member outside your scope' using errcode='42501';
      end if;
    end if;
  end if;
  if p_expected_chapter_id is not null then
    if private.current_member_chapter() is distinct from p_expected_chapter_id
       or filing_chapter is distinct from p_expected_chapter_id
       or not private.case_intake_active(caller,p_expected_chapter_id) then
      raise exception 'case chapter changed' using errcode='PT409',detail='case_chapter_changed';
    end if;
    if p_member_id<>caller then
      select c.is_ambiguous into ambiguous from private.case_intake_candidates(p_acting_role,filing_chapter,
        (select array[private.case_intake_normalized_name(p.full_name)] from public.member_profiles p where p.id=p_member_id)) c
        where c.user_id=p_member_id;
      if ambiguous is distinct from false then
        raise exception 'member must be selected again' using errcode='PT409',detail='case_member_ambiguous';
      end if;
    end if;
  end if;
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
        user_id, organization_id, chapter_id, reference, title, deadline, case_type, articles, step,
        description, incident_date, remedy_sought, filing_status,
        steward_user_id, steward_name, assigned_at)
      values (
        p_member_id, case_org, filing_chapter, ref, clean_title, p_deadline, p_case_type, clean_articles, 'Intake',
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

  -- #15811: a case opened for somebody else is told to them, and a Steward or
  -- Grievance coordinator who did not open it themselves learns that it is theirs.
  perform private.notify_case_opened(new_case);

  perform private.learning_case_journal('case_create', new_case, null);
  return pg_catalog.jsonb_build_object('caseId', new_case, 'reference', ref, 'assigned', assign, 'chapterId', filing_chapter);
end;
end;
end;
$function$;
revoke all on function private.open_member_case_once(uuid,text,text,text,date,text,date,text,text,boolean,text,text) from public, anon, authenticated, service_role;

create or replace function private.convert_member_intake_report_implementation(p_report_id uuid, p_target text, p_space_id uuid, p_expected_chapter_id text, p_scoped boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  learning_parent uuid;
  learning_report jsonb;
  caller uuid := (select auth.uid());
  reporter uuid;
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
  if p_scoped then perform private.member_pin_require_full_session(); end if;
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;
  if p_target is null or p_target not in ('case', 'task', 'thread') then
    raise exception 'invalid intake conversion target' using errcode = '22023';
  end if;

  if p_scoped then
    select reporter_id into reporter from public.member_intake_reports where id=p_report_id;
    perform 1 from public.member_profiles p where p.id in (caller,reporter) order by p.id for update of p;
    if p_expected_chapter_id is null
      or private.current_member_chapter() is distinct from p_expected_chapter_id then
      raise exception 'intake report unavailable' using errcode='22023';
    end if;
  end if;
  select r.* into report_row
  from public.member_intake_reports r
  join (select access_row.* from public.member_profiles access_row where (private.chapter_member_readable(access_row.id))) caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
    -- #12830: a unit-limited steward reaches only reports filed by members of
    -- their own units; chapter-wide intake staff keep the chapter.
    and case when p_scoped then r.chapter_id=p_expected_chapter_id and r.reporter_id=reporter
      and private.steward_intake_report_covers(caller,r.reporter_id,r.chapter_id)
      else private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id) end
  for update of r;

  if report_row.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;
  if p_scoped and p_target='case' and (
      not private.case_intake_active(reporter,p_expected_chapter_id)
      or not exists(select 1 from public.member_profiles where id=reporter and chapter_id=p_expected_chapter_id)
      or private.chapter_case_intake_role_allows(reporter,'steward') is not true) then
    raise exception 'intake report unavailable' using errcode='22023';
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
    if p_scoped then return pg_catalog.jsonb_build_object('target',p_target,'targetId',target_id); end if;
    return pg_catalog.jsonb_build_object(
      'report', pg_catalog.to_jsonb(report_row),
      'target', p_target,
      'targetId', target_id
    );
  end if;
  if report_row.status = 'closed' or (p_scoped and report_row.status not in ('new','triaged','in_progress')) then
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
           'coordinator' = any(outcome_roles) and not (p_scoped and outcome_owner=caller)
      into outcome_owner_name, outcome_owner_is_steward, outcome_owner_is_coordinator
    from public.member_profiles p
    where p.id = outcome_owner;
    loop
      attempts := attempts + 1;
      ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
      begin
        insert into public.member_cases (
          user_id, chapter_id, organization_id, reference, title, case_type, articles, step, status,
          steward_user_id, steward_name, coordinator_user_id, coordinator_name, assigned_at
        ) values (
          report_row.reporter_id,
          case when p_scoped then p_expected_chapter_id end,
          case when p_scoped then private.current_member_organization() end,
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
    perform private.notify_case_opened(target_id);
    perform private.learning_casework_journal('case_intake_convert', target_id, false, learning_report);
  elsif p_target = 'task' then
    learning_parent := private.learning_journal_append('task_create', 'public.chapter_tasks', target_id::text, null,
      private.learning_fingerprint(private.learning_task_state(target_id) - 'order_index'), null, learning_report);
    perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_id::text, learning_parent,
      private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_id::text)), null, '{}'::jsonb);
  end if;
  if p_scoped then return pg_catalog.jsonb_build_object('target',p_target,'targetId',target_id); end if;
  return pg_catalog.jsonb_build_object(
    'report', pg_catalog.to_jsonb(updated),
    'target', p_target,
    'targetId', target_id
  );
end;
end;
end;
$function$;
revoke all on function private.convert_member_intake_report_implementation(uuid,text,uuid,text,boolean) from public, anon, authenticated, service_role;

create or replace function public.open_form_as_case(p_form_id uuid)
returns uuid language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  rec record;
  new_case uuid;
  ref text;
  attempts integer;
  violated text;
  steward_label text;
  assign boolean;
  case_kind text;
  today date;
  incident date;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  select f.id, f.user_id, f.status, f.template_key, f.template_version, f.answers, f.case_id, coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
    left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  -- Not-found, the caller's own form, member-private states (draft/returned
  -- are never steward-visible), and out-of-chapter-scope targets all collapse
  -- to one generic error so a steward holding a guessed form UUID cannot use
  -- the status-specific raises below as an existence oracle for another
  -- member's in-progress filing.
  if not found or rec.user_id = caller or rec.status in ('draft', 'returned')
     or not private.steward_reads_form(rec.id)
     -- #15944: a new case lands in the chapter the member has open, so it is
     -- opened only while that chapter is one this Steward covers, as before.
     or not public.staff_can_see_user(rec.user_id, 'steward') then
    raise exception 'form not found or your own' using errcode = '22023';
  end if;
  if rec.status <> 'approved' then
    raise exception 'only approved forms can be opened as cases' using errcode = '22023';
  end if;
  if rec.template_key not in ('grievance', 'alliance_grievance') then
    raise exception 'only grievance forms can be opened as cases' using errcode = '22023';
  end if;
  if rec.case_id is not null then
    raise exception 'this form already has a case' using errcode = '22023';
  end if;

  -- server-generated reference (pre-mortem #3): the form id is member-visible,
  -- so a reference derived from it could be pre-inserted to block this call.
  -- The reference is the same GR-YYYY-NNNNN every other case writer makes:
  -- private.member_case_suffix() draws five CSPRNG digits on the server, so
  -- the member can neither predict nor choose it (members have no insert on
  -- member_cases). Only a collision with one of the member's own references
  -- (the (user_id, reference) unique constraint) is retried, with a fresh
  -- case id and a fresh suffix on every try; any other unique violation is
  -- re-raised unchanged. The case_id-null guard keeps this single-shot, and
  -- exhausting the bounded retry surfaces as the same clean error rather than
  -- a duplicate case. No action-log write here: steward actions never mint
  -- member points.
  -- #15837: as in public.open_member_case, the Steward who opens the case is
  -- its Steward, so it is on their caseload; without that scope it waits in the
  -- unassigned list. The type is one the case form knows, and the day of the
  -- incident comes along from the form when it is a date the case form accepts.
  assign := private.chapter_case_intake_role_allows(rec.user_id, 'steward');
  select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Steward') into steward_label
  from public.member_profiles p where p.id = caller;
  select t.type_key into case_kind from public.organization_case_types t
  where t.organization_id = private.member_organization_for(rec.user_id) and t.active
    and t.type_key not in ('Account shut off', 'Legal threat')
  order by t.type_key <> 'Other', t.type_key limit 1;
  today := private.local_day(private.record_time_zone(private.member_organization_for(rec.user_id),
    (select p.chapter_id from public.member_profiles p where p.id = rec.user_id)), pg_catalog.now());
  if pg_catalog.pg_input_is_valid(coalesce(rec.answers->>'incident_date', ''), 'date')
     and rec.answers->>'incident_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    incident := (rec.answers->>'incident_date')::date;
    if incident < today - 3650 or incident > today + 1 then incident := null; end if;
  end if;

  attempts := 0;
  loop
    attempts := attempts + 1;
    new_case := extensions.gen_random_uuid();
    ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (id, user_id, reference, title, case_type, articles, step,
        incident_date, steward_user_id, steward_name, assigned_at)
      values (
        new_case,
        rec.user_id,
        ref,
        coalesce(nullif(pg_catalog.btrim(pg_catalog.left(coalesce(rec.answers->>'summary', ''), 200)), ''), 'Grievance from submitted form'),
        coalesce(case_kind, 'Other'),
        pg_catalog.btrim(pg_catalog.left(coalesce(rec.answers->>'articles', ''), 200)),
        'Intake',
        incident,
        case when assign then caller end,
        case when assign then steward_label end,
        case when assign then pg_catalog.now() end)
      returning id into new_case;
      exit;
    exception when unique_violation then
      get stacked diagnostics violated = constraint_name;
      if violated is distinct from 'member_cases_user_id_reference_key' then
        raise;
      end if;
      if attempts >= 5 then
        raise exception 'a case with this reference already exists for the member' using errcode = '23505';
      end if;
    end;
  end loop;

  update public.member_forms set case_id = new_case, updated_at = now() where id = p_form_id and private.member_form_case_readable(p_form_id);

  if assign then
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (new_case, caller, steward_label,
      pg_catalog.jsonb_build_object('stewardUserId', null, 'stewardName', null,
        'coordinatorUserId', null, 'coordinatorName', null),
      pg_catalog.jsonb_build_object('stewardUserId', caller, 'stewardName', steward_label,
        'coordinatorUserId', null, 'coordinatorName', null));
  end if;

  -- #15811 / #16423 r5g1: route through private.notify_case_opened -> private.notify_member
  -- so language, Cases setting, quiet hours, rate limit and copy key 'case.member.opened'
  -- (no case reference or content in the text) all apply, and the member is told once.
  perform private.notify_case_opened(new_case);

  perform private.learning_case_journal('case_create', new_case, null);
  return new_case;
end;
end;
end;
$function$;
revoke all on function public.open_form_as_case(uuid) from public, anon, authenticated, service_role;
grant execute on function public.open_form_as_case(uuid) to authenticated;

-- Refresh only the reviewed bodies that a lifecycle trigger can reach.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s where s.kind = 'function'
  and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
    ('private', 'notify_case_assignments'),
    ('private', 'notify_case_opened'),
    ('public', 'assign_member_case'),
    ('public', 'offboard_member'),
    ('private', 'open_member_case_once'),
    ('private', 'convert_member_intake_report_implementation'),
    ('public', 'open_form_as_case')
  ) on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete lifecycle review';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

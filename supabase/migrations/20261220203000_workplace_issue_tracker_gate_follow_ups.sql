-- BUG-UNIONGROUND-WORKPLACE-ISSUE-TRACKER-GATE-FOLLOW-UPS-20261220 (#15117):
-- the gate follow-ups of the steward workplace issue tracker (#14666 S1,
-- 20261218273000). Everything stays behind the held switch
-- features.steward.workplace_issues. Owner picks 3A to 10A are unchanged
--.
--
-- 1. (r1o1, r2o1) An edit's members list replaces only the members the
--    reader is shown. A member the reader cannot name (7A: not covered by
--    them, or no longer in the organization) stays on the issue, and the 20
--    cap counts them. The history names each member added and removed (a new
--    member_id on the history row, 'member_added' and 'member_removed'), shown
--    under the same 7A rule as the members list.
-- 2. and 7. (r2o2, r3o2) Turning an issue into a grievance never fills the
--    case description from the issue's staff-only description: an empty or
--    absent description opens the grievance with none. The forms prefill it
--    for the Steward to keep or clear.
-- 3. (r1o3, r2o3) Names follow coverage in the issue's own chapter
--    (private.workplace_issue_member_named), not the member's currently
--    selected chapter, which public.staff_can_see_user reads.
-- 4. (r1o2, r2o4) Tracking a member report turns control characters in its
--    title into spaces instead of failing with a raw 23514.
-- 5. (r1o4) An edit runs the gate before any field check.
-- 6. (r1o5, r2o5) A conversion retried after its grievance was deleted or its
--    task deleted gets a named answer (converted_case_removed,
--    converted_task_removed), never 23505, and a new conversion may then make
--    another, as it already could once the grievance was deleted. While the
--    task made from the issue is archived, every conversion to a task says so
--    (converted_task_archived): the issue's link stays on that task
--    (chapter_task_attachments_source_once_idx), so restoring it is the way
--    back.
-- 8. (r3o1) An issue tracked from a member's report keeps its title and
--    details (9A as built), but the details read only where the report reads:
--    intake staff of the chapter whose intake scope holds the reporter. Every
--    other reader gets no description and descriptionWithReport true, may
--    still edit the issue's other fields, and cannot overwrite the details
--    unseen. The mark (details_from_report) stays when the report is gone.
-- 9. (r7o1) Noted, nothing to fix: the seed case digest from 20261218273000
--    is unchanged here.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  -- Each function as 20261218273000_steward_workplace_issue_tracker.sql installed it.
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.workplace_issue_json(private.chapter_workplace_issues,boolean)'::regprocedure)) is distinct from 'b66bb519f4f1bb34c19b178e3f2edc25' then
    raise exception 'unreviewed predecessor: private.workplace_issue_json(private.chapter_workplace_issues,boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.workplace_issue_set_members(private.chapter_workplace_issues,uuid[])'::regprocedure)) is distinct from '2c8c2d6e9795ac9c69f8732b397cd1f4' then
    raise exception 'unreviewed predecessor: private.workplace_issue_set_members(private.chapter_workplace_issues,uuid[])' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_chapter_workplace_issue(uuid,jsonb,uuid[],integer,uuid)'::regprocedure)) is distinct from '282a01f6f972475cc08ed4bbccfe6b54' then
    raise exception 'unreviewed predecessor: public.save_chapter_workplace_issue(uuid,jsonb,uuid[],integer,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.convert_chapter_workplace_issue_to_case(uuid,uuid,jsonb,uuid)'::regprocedure)) is distinct from '25bec491f377c1bbe13be296a235e428' then
    raise exception 'unreviewed predecessor: public.convert_chapter_workplace_issue_to_case(uuid,uuid,jsonb,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.convert_chapter_workplace_issue_to_task(uuid,text,uuid)'::regprocedure)) is distinct from '4f1c4bc8bbad31d18257be3bf5d4f8c7' then
    raise exception 'unreviewed predecessor: public.convert_chapter_workplace_issue_to_task(uuid,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.track_member_intake_report_as_workplace_issue(uuid,uuid)'::regprocedure)) is distinct from '4cd3ae28efaa8009a7d1d31e4afb7f4f' then
    raise exception 'unreviewed predecessor: public.track_member_intake_report_as_workplace_issue(uuid,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.workplace_issue_member_named(uuid,text,uuid)') is not null
     or pg_catalog.to_regprocedure('private.workplace_issue_details_readable(private.chapter_workplace_issues)') is not null then
    raise exception 'unreviewed predecessor: a workplace issue helper already exists' using errcode = '55000';
  end if;
end;
$predecessor$;

-- 1. Who was added and removed: one history row per member, kept as "a former
-- member" once that account is gone.
alter table private.chapter_workplace_issue_events
  add column member_id uuid references auth.users(id) on delete set null,
  drop constraint chapter_workplace_issue_events_kind,
  add constraint chapter_workplace_issue_events_kind check (kind in (
    'logged', 'edited', 'status', 'update', 'closed', 'reopened', 'converted_case', 'converted_task', 'members',
    'member_added', 'member_removed')),
  add constraint chapter_workplace_issue_events_member check (member_id is null or kind in ('member_added', 'member_removed'));
create index chapter_workplace_issue_events_member_idx on private.chapter_workplace_issue_events(member_id) where member_id is not null;
drop trigger z99_case_graph_keys on private.chapter_workplace_issue_events;
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_workplace_issue_events
for each row execute function private.lock_case_graph_row_keys('{actor_id},{member_id}', '');

-- 8. The details of an issue tracked from a member's report read only where
-- the report reads, also after the report is gone.
alter table private.chapter_workplace_issues
  add column details_from_report boolean not null default false;
-- Only when a row matches: the table's statement trigger takes the global
-- locks even when nothing changes (#14781).
do $mark$
begin
  if exists (select 1 from private.chapter_workplace_issues
      where source_intake_report_id is not null and not details_from_report) then
    update private.chapter_workplace_issues set details_from_report = true
      where source_intake_report_id is not null and not details_from_report;
  end if;
end;
$mark$;

-- 3. and 1. Whether the reader is shown a member of an issue: the member is
-- still active in the organization, and the reader has chapter reach or
-- covers the member as a Steward in the issue's own chapter (project decision).
-- The Steward arms are public.staff_can_see_user's, with the issue's chapter
-- in place of the member's currently selected one.
create function private.workplace_issue_member_named(p_org uuid, p_chapter text, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null and p_org is not null and p_chapter is not null and p_member is not null
    and coalesce(private.mfa_satisfied(), false)
    and exists (select 1 from public.organization_memberships om
      where om.user_id = p_member and om.organization_id = p_org and om.status = 'active')
    and coalesce(private.workplace_issue_staff_reach(p_chapter)
      or private.chapter_organization_role_allowed(p_chapter, array['steward'])
      or private.organization_steward_scope_allows((select auth.uid()), p_chapter, p_member)
      or private.member_has_chapter_role(p_chapter, array['steward'])
      or exists (select 1 from private.steward_assignment_scopes((select auth.uid()), null) scope
        where not scope.legacy_chapter_coverage and scope.user_id = (select auth.uid())
          and scope.role = 'steward' and scope.chapter_id = p_chapter
          and private.chapter_scoped_role_allows(scope.chapter_id, 'steward', p_member, false)), false);
$function$;
revoke all on function private.workplace_issue_member_named(uuid, text, uuid) from public, anon, authenticated, service_role;

-- 8. Whether the reader reads an issue's details: always, unless they came
-- from a member's report; then only as public.member_intake_reports'
-- read policy reads that report for intake staff (the selected chapter, a
-- Steward or Grievance coordinator hat, the reporter in their intake scope).
create function private.workplace_issue_details_readable(p_issue private.chapter_workplace_issues)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select not p_issue.details_from_report
    or exists (select 1 from public.member_intake_reports r
      where r.id = p_issue.source_intake_report_id and r.chapter_id = p_issue.chapter_id
        and r.chapter_id = private.current_member_chapter()
        and public.member_has_role(array['steward', 'coordinator'])
        and private.intake_owner_in_actor_scope((select auth.uid()), r.reporter_id, r.chapter_id));
$function$;
revoke all on function private.workplace_issue_details_readable(private.chapter_workplace_issues) from public, anon, authenticated, service_role;

-- What a reader sees of one issue. Members who left the organization drop out
-- of the names and the count. Names only where the reader has chapter reach
-- or covers the member as a Steward in the issue's chapter (owner question
-- 7A), in the members list and in the history alike. The grievance's
-- reference only where the reader can open the grievance. Details tracked
-- from a member's report only where the report reads.
create or replace function private.workplace_issue_json(p_issue private.chapter_workplace_issues, p_detail boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  linked public.member_cases%rowtype;
  readable boolean;
  result jsonb;
begin
  select c.* into linked from public.member_cases c where c.id = p_issue.case_id;
  result := pg_catalog.jsonb_build_object(
    'id', p_issue.id, 'chapterId', p_issue.chapter_id, 'title', p_issue.title,
    'worksiteUnitId', p_issue.worksite_unit_id,
    'worksiteName', (select u.name from private.chapter_units u
      where u.id = p_issue.worksite_unit_id and u.chapter_id = p_issue.chapter_id),
    'worksiteOther', p_issue.worksite_other, 'raisedOn', p_issue.raised_on, 'status', p_issue.status,
    'closingNote', p_issue.closing_note, 'closedAt', p_issue.closed_at,
    'loggedByName', (select m.full_name from public.member_profiles m where m.id = p_issue.logged_by),
    'loggedByFormer', p_issue.logged_by is null, 'loggedByYou', p_issue.logged_by = caller,
    'membersCount', (select pg_catalog.count(*) from private.chapter_workplace_issue_members im
      join public.organization_memberships om on om.user_id = im.user_id
        and om.organization_id = p_issue.organization_id and om.status = 'active'
      where im.issue_id = p_issue.id),
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', im.user_id, 'name', p.full_name)
        order by p.full_name, im.user_id)
      from private.chapter_workplace_issue_members im
      left join public.member_profiles p on p.id = im.user_id
      where im.issue_id = p_issue.id
        and private.workplace_issue_member_named(p_issue.organization_id, p_issue.chapter_id, im.user_id)), '[]'::jsonb),
    'caseLinked', p_issue.case_id is not null,
    'caseId', case when linked.id is not null and coalesce(private.chapter_case_readable(linked), false) then linked.id end,
    'caseReference', case when linked.id is not null and coalesce(private.chapter_case_readable(linked), false) then linked.reference end,
    'taskId', (select t.id from public.chapter_tasks t where t.id = p_issue.task_id and t.deleted_at is null),
    'taskTitle', (select t.title from public.chapter_tasks t where t.id = p_issue.task_id and t.deleted_at is null),
    'sourceIntakeReportId', p_issue.source_intake_report_id,
    'revision', p_issue.revision, 'createdAt', p_issue.created_at, 'updatedAt', p_issue.updated_at);
  if p_detail then
    readable := coalesce(private.workplace_issue_details_readable(p_issue), false);
    result := result || pg_catalog.jsonb_build_object(
      'description', case when readable then p_issue.description end,
      'descriptionWithReport', not readable,
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', e.kind, 'fromStatus', e.from_status, 'toStatus', e.to_status, 'note', e.note, 'at', e.at,
          'actorName', (select m.full_name from public.member_profiles m where m.id = e.actor_id),
          'actorFormer', e.actor_id is null, 'byYou', e.actor_id = caller,
          'memberName', case when e.member_id is not null
            and private.workplace_issue_member_named(p_issue.organization_id, p_issue.chapter_id, e.member_id)
            then (select m.full_name from public.member_profiles m where m.id = e.member_id) end,
          'memberFormer', e.kind in ('member_added', 'member_removed') and e.member_id is null) order by e.at, e.id)
        from private.chapter_workplace_issue_events e where e.issue_id = p_issue.id), '[]'::jsonb));
  end if;
  return result;
end;
$function$;
revoke all on function private.workplace_issue_json(private.chapter_workplace_issues, boolean) from public, anon, authenticated, service_role;

-- Sets the members an issue shows the caller: distinct, at most 20 with the
-- members kept, each newly added one an active member of the issue's chapter
-- and organization. A member the caller is not shown (7A) stays as they are.
-- Every member added or removed is one history row. Answers whether the set
-- changed.
create or replace function private.workplace_issue_set_members(p_issue private.chapter_workplace_issues, p_members uuid[])
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Re-entrant: the calling tracker function already holds it.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  wanted uuid[];
  kept uuid[];
  removed integer;
  added integer;
begin
  wanted := coalesce((select pg_catalog.array_agg(distinct m) from pg_catalog.unnest(p_members) m where m is not null), array[]::uuid[]);
  kept := coalesce((select pg_catalog.array_agg(im.user_id) from private.chapter_workplace_issue_members im
    where im.issue_id = p_issue.id and not (im.user_id = any(wanted))
      and not private.workplace_issue_member_named(p_issue.organization_id, p_issue.chapter_id, im.user_id)), array[]::uuid[]);
  if pg_catalog.cardinality(wanted) + pg_catalog.cardinality(kept) > 20 then
    raise exception 'at most 20 members on an issue' using errcode = '22023', hint = 'members_limit';
  end if;
  if exists (select 1 from pg_catalog.unnest(wanted) w(user_id)
      where not exists (select 1 from private.chapter_workplace_issue_members im
          where im.issue_id = p_issue.id and im.user_id = w.user_id)
        and not exists (select 1 from public.member_chapter_memberships cm
          join public.organization_memberships om on om.user_id = cm.user_id
            and om.organization_id = p_issue.organization_id and om.status = 'active'
        where cm.user_id = w.user_id and cm.chapter_id = p_issue.chapter_id and cm.status = 'active')) then
    raise exception 'member outside the chapter' using errcode = '22023', hint = 'member_outside_chapter';
  end if;
  with gone as (
    delete from private.chapter_workplace_issue_members im
      where im.issue_id = p_issue.id and not (im.user_id = any(wanted)) and not (im.user_id = any(kept))
      returning im.user_id)
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, member_id)
    select p_issue.id, caller, 'member_removed', g.user_id from gone g order by g.user_id;
  get diagnostics removed = row_count;
  with joined as (
    insert into private.chapter_workplace_issue_members(issue_id, user_id, added_by)
      select p_issue.id, w.user_id, caller from pg_catalog.unnest(wanted) w(user_id)
      on conflict (issue_id, user_id) do nothing
      returning user_id)
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, member_id)
    select p_issue.id, caller, 'member_added', j.user_id from joined j order by j.user_id;
  get diagnostics added = row_count;
  return removed + added > 0;
end;
end;
$function$;
revoke all on function private.workplace_issue_set_members(private.chapter_workplace_issues, uuid[]) from public, anon, authenticated, service_role;

-- Logs a new issue (p_issue_id null) or edits one. p_fields: chapterId (a new
-- issue only; the caller's current chapter by default), title, description,
-- worksiteUnitId or worksiteOther (exactly one, owner question 4A) and
-- raisedOn (the chapter's day, never a future one). An edit runs the gate
-- before any field check; leaving description out keeps it, and a reader who
-- cannot read details tracked from a member's report cannot replace them.
-- p_members sets the members the caller is shown (null keeps them on an
-- edit); members the caller is not shown stay. A retried create with the
-- same key answers the issue it made; an edit names the revision it read.
create or replace function public.save_chapter_workplace_issue(
  p_issue_id uuid default null, p_fields jsonb default null, p_members uuid[] default null,
  p_expected_revision integer default null, p_idempotency_key uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue private.chapter_workplace_issues%rowtype;
  chapter text;
  org uuid;
  clean_title text;
  clean_description text;
  unit uuid;
  other text;
  raised date;
  today date;
  edited boolean;
  members_changed boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  members_changed := false;
  if p_issue_id is not null then
    select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
    perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  end if;
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_fields) k(name) where not (k.name = any(array[
       'chapterId', 'title', 'description', 'worksiteUnitId', 'worksiteOther', 'raisedOn']::text[]))) then
    raise exception 'invalid workplace issue fields' using errcode = '22023';
  end if;
  if p_issue_id is null then
    chapter := coalesce(nullif(pg_catalog.btrim(p_fields ->> 'chapterId'), ''), private.current_member_chapter());
    org := (select c.organization_id from public.chapters c where c.id = chapter);
    perform private.workplace_issue_gate(org, chapter);
  else
    if p_fields ? 'chapterId' and p_fields ->> 'chapterId' is distinct from issue.chapter_id then
      raise exception 'an issue stays in its chapter' using errcode = '22023';
    end if;
    chapter := issue.chapter_id;
    org := issue.organization_id;
  end if;
  if p_issue_id is null and p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  clean_title := pg_catalog.btrim(coalesce(p_fields ->> 'title', ''));
  if p_issue_id is not null and not (p_fields ? 'description') then
    clean_description := issue.description;
  elsif p_issue_id is not null and not coalesce(private.workplace_issue_details_readable(issue), false) then
    raise exception 'the details stay with the member''s report' using errcode = '22023', hint = 'description_with_report';
  else
    clean_description := pg_catalog.btrim(coalesce(p_fields ->> 'description', ''));
  end if;
  other := nullif(pg_catalog.btrim(coalesce(p_fields ->> 'worksiteOther', '')), '');
  begin
    unit := nullif(p_fields ->> 'worksiteUnitId', '')::uuid;
    raised := (p_fields ->> 'raisedOn')::date;
  exception when others then
    raise exception 'invalid workplace issue fields' using errcode = '22023';
  end;
  today := private.local_day(private.group_time_zone(org, chapter, null), pg_catalog.now());
  if pg_catalog.char_length(clean_title) not between 1 and 160 or clean_title ~ '[[:cntrl:]]' then
    raise exception 'workplace issue title invalid' using errcode = '22023', hint = 'title';
  end if;
  if pg_catalog.char_length(clean_description) not between 1 and 10000 then
    raise exception 'workplace issue description invalid' using errcode = '22023', hint = 'description';
  end if;
  if pg_catalog.num_nonnulls(unit, other) <> 1
     or (other is not null and (pg_catalog.char_length(other) > 120 or other ~ '[[:cntrl:]]'))
     or (unit is not null and not exists (select 1 from private.chapter_units u
       where u.id = unit and u.chapter_id = chapter and u.organization_id = org)) then
    raise exception 'workplace issue worksite invalid' using errcode = '22023', hint = 'worksite';
  end if;
  if raised is null or raised > today or raised < today - 3650 then
    raise exception 'workplace issue date invalid' using errcode = '22023', hint = 'raised_on';
  end if;

  if p_issue_id is null then
    select i.* into issue from private.chapter_workplace_issues i
      where i.logged_by = caller and i.request_key = p_idempotency_key;
    if found then
      if issue.chapter_id <> chapter or issue.title <> clean_title then
        raise exception 'idempotency key already used' using errcode = '22023';
      end if;
      return private.workplace_issue_json(issue, true);
    end if;
    insert into private.chapter_workplace_issues(organization_id, chapter_id, title, description,
        worksite_unit_id, worksite_other, raised_on, logged_by, request_key)
      values (org, chapter, clean_title, clean_description, unit, other, raised, caller, p_idempotency_key)
      returning * into issue;
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, to_status, request_key)
      values (issue.id, caller, 'logged', issue.status, p_idempotency_key);
    perform private.workplace_issue_set_members(issue, p_members);
    return private.workplace_issue_json(issue, true);
  end if;

  if p_expected_revision is distinct from issue.revision then
    raise exception 'workplace issue changed' using errcode = 'PT409';
  end if;
  edited := (issue.title, issue.description, issue.worksite_unit_id, issue.worksite_other, issue.raised_on)
    is distinct from (clean_title, clean_description, unit, other, raised);
  if p_members is not null then
    members_changed := private.workplace_issue_set_members(issue, p_members);
  end if;
  if edited or members_changed then
    update private.chapter_workplace_issues set title = clean_title, description = clean_description,
        worksite_unit_id = unit, worksite_other = other, raised_on = raised,
        revision = revision + 1, updated_at = pg_catalog.now()
      where id = issue.id returning * into issue;
  end if;
  if edited then
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind) values (issue.id, caller, 'edited');
  end if;
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- Opens the grievance through public.open_member_case and every check it
-- makes (the member must be one the caller covers in their Steward,
-- Grievance coordinator or Admin hat), links it, and moves an Open issue to
-- In progress (owner question 6A), all in one transaction. p_case: title,
-- caseType, articles, deadline, description, incidentDate, remedySought,
-- filingStatus, assignSelf; the issue's title and raised date fill those
-- gaps, never its staff-only description. A retry with the same key answers
-- the same grievance, or says it was deleted; a second, different conversion
-- is refused while the grievance stands.
create or replace function public.convert_chapter_workplace_issue_to_case(
  p_issue_id uuid, p_member_id uuid, p_case jsonb, p_idempotency_key uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue private.chapter_workplace_issues%rowtype;
  fields jsonb;
  created jsonb;
  previous text;
  deadline date;
  incident date;
  assign_self boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  fields := coalesce(p_case, '{}'::jsonb);
  select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
  perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  if p_idempotency_key is null or p_member_id is null or p_member_id = caller
     or pg_catalog.jsonb_typeof(fields) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(fields) k(name) where not (k.name = any(array[
       'title', 'caseType', 'articles', 'deadline', 'description', 'incidentDate', 'remedySought',
       'filingStatus', 'assignSelf']::text[]))) then
    raise exception 'invalid workplace issue conversion' using errcode = '22023';
  end if;
  if exists (select 1 from private.chapter_workplace_issue_events e where e.issue_id = issue.id
      and e.kind = 'converted_case' and e.request_key = p_idempotency_key) then
    if issue.case_id is not null then
      return private.workplace_issue_json(issue, true);
    end if;
    raise exception 'the grievance made from this issue was deleted' using errcode = '22023', hint = 'converted_case_removed';
  end if;
  if issue.case_id is not null then
    raise exception 'workplace issue already became a grievance' using errcode = '22023', hint = 'already_converted';
  end if;
  if issue.status = 'closed' then
    raise exception 'closed workplace issues cannot be converted' using errcode = '22023', hint = 'closed';
  end if;
  if not exists (select 1 from public.member_chapter_memberships cm
      where cm.user_id = p_member_id and cm.chapter_id = issue.chapter_id and cm.status = 'active') then
    raise exception 'member outside the chapter' using errcode = '22023', hint = 'member_outside_chapter';
  end if;
  begin
    deadline := (fields ->> 'deadline')::date;
    incident := coalesce((fields ->> 'incidentDate')::date, issue.raised_on);
    assign_self := coalesce((fields ->> 'assignSelf')::boolean, true);
  exception when others then
    raise exception 'invalid workplace issue conversion' using errcode = '22023';
  end;
  created := public.open_member_case(
    p_member_id,
    coalesce(nullif(pg_catalog.btrim(fields ->> 'title'), ''), issue.title),
    fields ->> 'caseType',
    fields ->> 'articles',
    deadline,
    nullif(pg_catalog.btrim(fields ->> 'description'), ''),
    incident,
    fields ->> 'remedySought',
    fields ->> 'filingStatus',
    assign_self);
  previous := issue.status;
  update private.chapter_workplace_issues set case_id = (created ->> 'caseId')::uuid,
      status = case when status = 'open' then 'in_progress' else status end,
      revision = revision + 1, updated_at = pg_catalog.now()
    where id = issue.id returning * into issue;
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, from_status, to_status, request_key)
    values (issue.id, caller, 'converted_case', previous, issue.status, p_idempotency_key);
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- Makes a task of the issue in the caller's current chapter through
-- public.create_chapter_task: the title only, never the description or names
-- (link, do not copy), with the issue as the task's source. An Open issue
-- moves to In progress. A retry with the same key answers the same task, or
-- says it was deleted; once it is deleted, a new conversion may make another.
-- While the task is archived, a conversion says so: restoring it is the way
-- back, as the issue's link stays on it.
create or replace function public.convert_chapter_workplace_issue_to_task(p_issue_id uuid, p_title text, p_idempotency_key uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue private.chapter_workplace_issues%rowtype;
  clean_title text;
  place text;
  task_key uuid;
  attachment_key uuid;
  learning_parent uuid;
  previous text;
  task_live boolean;
  task_archived boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  clean_title := nullif(pg_catalog.btrim(coalesce(p_title, '')), '');
  select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
  perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  if p_idempotency_key is null
     or pg_catalog.char_length(coalesce(clean_title, issue.title)) not between 1 and 160 then
    raise exception 'invalid workplace issue conversion' using errcode = '22023';
  end if;
  task_live := exists (select 1 from public.chapter_tasks t where t.id = issue.task_id and t.deleted_at is null);
  task_archived := exists (select 1 from public.chapter_tasks t where t.id = issue.task_id and t.deleted_at is not null);
  if exists (select 1 from private.chapter_workplace_issue_events e where e.issue_id = issue.id
      and e.kind = 'converted_task' and e.request_key = p_idempotency_key) then
    if task_live then
      return private.workplace_issue_json(issue, true);
    end if;
    if not task_archived then
      raise exception 'the task made from this issue was deleted' using errcode = '22023', hint = 'converted_task_removed';
    end if;
  end if;
  if task_live then
    raise exception 'workplace issue already became a task' using errcode = '22023', hint = 'already_converted';
  end if;
  if task_archived then
    raise exception 'the task made from this issue is archived' using errcode = '22023', hint = 'converted_task_archived';
  end if;
  if issue.status = 'closed' then
    raise exception 'closed workplace issues cannot be converted' using errcode = '22023', hint = 'closed';
  end if;
  -- Tasks are made in the caller's current chapter.
  if issue.chapter_id is distinct from private.current_member_chapter() then
    raise exception 'switch to the issue''s chapter first' using errcode = '22023', hint = 'other_chapter';
  end if;
  -- Same bootstrap as Tasks, including chapters where General was renamed.
  perform public.ensure_chapter_default_workstream();
  select w.name into place from public.chapter_workstreams w
    where w.chapter_id = issue.chapter_id and w.archived_at is null
    order by (w.name = 'General') desc, w.name, w.id limit 1;
  select t.id into task_key from public.create_chapter_task(
    pg_catalog.jsonb_build_object('title', coalesce(clean_title, issue.title), 'workstream', place)) t;
  -- The issue opens from the Steward desk until its own page ships (S2).
  insert into public.chapter_task_attachments(task_id, chapter_id, label, record_url, created_by, source_kind, source_id)
    values (task_key, issue.chapter_id, 'Workplace issue', '/m/steward?workplaceIssue=' || issue.id::text,
      caller, 'workplace_issue', issue.id::text)
    returning id into attachment_key;
  insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, to_value)
    values (task_key, issue.chapter_id, caller, 'attachment_added', attachment_key::text);
  -- The link is a step of the task's creation in a learning period, as in
  -- public.create_chapter_task_from_source: undoing the task undoes both.
  select j.id into learning_parent from private.learning_action_journal j
    where j.action_kind = 'task_create' and j.target_id = task_key::text and j.actor_user_id = caller
    order by j.created_at desc limit 1;
  perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_key::text, learning_parent,
    private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_key::text)), null, '{}'::jsonb);
  previous := issue.status;
  update private.chapter_workplace_issues set task_id = task_key,
      status = case when status = 'open' then 'in_progress' else status end,
      revision = revision + 1, updated_at = pg_catalog.now()
    where id = issue.id returning * into issue;
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, from_status, to_status, request_key)
    values (issue.id, caller, 'converted_task', previous, issue.status, p_idempotency_key);
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- Owner question 9A: tracks a member's own workplace issue or safety report
-- as a chapter issue, for intake staff who reach the report as
-- triage_member_intake_report reaches it and who read the chapter's issues.
-- The issue takes the report's title (control characters become spaces) and
-- details, which read only where the report reads (details_from_report), the
-- reporter as a member involved (while still in the chapter) and the
-- reporter's unit when they belong to exactly one; the report keeps its own
-- status. A report is tracked once: a second call answers the same issue.
create or replace function public.track_member_intake_report_as_workplace_issue(p_report_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  report public.member_intake_reports%rowtype;
  org uuid;
  issue private.chapter_workplace_issues%rowtype;
  unit uuid;
  raised date;
  today date;
  clean_title text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null then
    raise exception 'not signed in' using errcode = '28000', hint = 'auth';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501', hint = 'mfa';
  end if;
  select r.* into report
  from public.member_intake_reports r
  join public.member_profiles caller_profile on caller_profile.id = caller and caller_profile.chapter_id = r.chapter_id
  where r.id = p_report_id
    and public.member_has_role(array['steward', 'coordinator'])
    and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id)
  for update of r;
  org := (select c.organization_id from public.chapters c where c.id = report.chapter_id);
  perform private.workplace_issue_gate(org, report.chapter_id);
  if report.id is null then
    raise exception 'intake report unavailable' using errcode = '22023';
  end if;
  if report.category not in ('workplace_issue', 'safety') then
    raise exception 'only workplace issue and safety reports are tracked' using errcode = '22023', hint = 'category';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  select i.* into issue from private.chapter_workplace_issues i where i.source_intake_report_id = report.id;
  if found then
    return private.workplace_issue_json(issue, true);
  end if;
  clean_title := pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(
    pg_catalog.regexp_replace(report.title, '[[:cntrl:]]+', ' ', 'g')), 160));
  if clean_title = '' then
    raise exception 'workplace issue title invalid' using errcode = '22023', hint = 'title';
  end if;
  today := private.local_day(private.group_time_zone(org, report.chapter_id, null), pg_catalog.now());
  raised := least(private.local_day(private.group_time_zone(org, report.chapter_id, null), report.created_at), today);
  select pg_catalog.min(m.unit_id::text)::uuid into unit
    from private.chapter_unit_members m
    join private.chapter_units u on u.id = m.unit_id and u.chapter_id = report.chapter_id and u.organization_id = org
    where m.user_id = report.reporter_id and m.chapter_id = report.chapter_id
    having pg_catalog.count(*) = 1;
  insert into private.chapter_workplace_issues(organization_id, chapter_id, title, description,
      worksite_unit_id, raised_on, logged_by, request_key, source_intake_report_id, details_from_report)
    values (org, report.chapter_id, clean_title, pg_catalog.btrim(report.details),
      unit, greatest(raised, today - 3650), caller, p_idempotency_key, report.id, true)
    returning * into issue;
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, to_status, request_key)
    values (issue.id, caller, 'logged', issue.status, p_idempotency_key);
  if exists (select 1 from public.member_chapter_memberships cm
      join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = org and om.status = 'active'
      where cm.user_id = report.reporter_id and cm.chapter_id = report.chapter_id and cm.status = 'active') then
    perform private.workplace_issue_set_members(issue, array[report.reporter_id]);
  end if;
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- The member named on a history row is chapter business, as the actor is.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values
  ('private', 'chapter_workplace_issue_events', 'member_id', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Which member a Steward added to or removed from a chapter''s staff-only workplace issue; chapter business, shown only to staff who may name that member.',
   'The member becomes null on account deletion ("a former member"); the history row is kept.');

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private'
    and s.table_name in ('chapter_workplace_issues', 'chapter_workplace_issue_members', 'chapter_workplace_issue_events')
    and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (s.kind = 'function' and s.schema_name in ('public', 'private') and s.object_name like '%workplace\_issue%')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $guard$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the workplace issue follow-ups: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$guard$;

notify pgrst, 'reload schema';
commit;

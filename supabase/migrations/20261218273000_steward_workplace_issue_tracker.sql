-- REQ-UNIONGROUND-STEWARD-ISSUE-TRACKER-20261218 (#14666; project decision,
-- project decision), slice S1: the
-- database. Stewards log the workplace issues of their chapter (a broken
-- ladder, a schedule change, a supervisor's conduct), follow them through
-- Open, In progress and Closed, and turn one into a grievance or a task.
--
-- The project decision on the #14666 page, Dec 20, 2026 (1A to 9A,
-- project decision):
-- 3A staff only, members never read an issue; 4A the chapter's units and
-- worksites or a place typed in; 5A Open, In progress, Closed; 6A a
-- conversion moves Open to In progress and never closes the issue, and a
-- task gets the title and a link only; 7A every reader sees how many members
-- are involved, names only where the reader covers the member or has chapter
-- reach; 8A any reader of the chapter's issues may change them, with
-- history; 9A a member's own workplace issue or safety report can be tracked
-- as an issue, linked, leaving the report as it is.
--
-- 1. features.steward.workplace_issues, held with no date (release_at
--    'infinity', docs/contracts/staged-feature-releases.md). Every function
--    refuses while it is off.
-- 2. private.chapter_workplace_issues, private.chapter_workplace_issue_members
--    and private.chapter_workplace_issue_events (the history and audit, one
--    row for every write). Staff only: a new table, not member_intake_reports,
--    which its reporter reads and writes.
-- 3. private.workplace_issue_reader: a Steward of the chapter at any scope
--    (a unit-narrowed Steward sees the whole chapter's issues), or a Grievance
--    coordinator, Advisor, President or Admin of the chapter or of the whole
--    organization, with two-step verification where the organization asks.
-- 4. Functions: list_chapter_workplace_issues, get_chapter_workplace_issue,
--    save_chapter_workplace_issue, set_chapter_workplace_issue_status,
--    add_chapter_workplace_issue_update, convert_chapter_workplace_issue_to_case
--    (through public.open_member_case and every check it makes),
--    convert_chapter_workplace_issue_to_task (through public.create_chapter_task,
--    with a 'workplace_issue' task source) and
--    track_member_intake_report_as_workplace_issue.
-- 5. Account lifecycle: deleting a member removes them from every issue;
--    deleting a steward keeps the issue and its history ("a former steward").
--    A member who leaves the organization drops out of names and counts.
--    The member's own data export (project decision 10A) is its own slice, S5.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  -- The task source pair as 20261001020000_connected_workflow_shortcuts.sql left it.
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'public.chapter_task_attachments'::regclass
        and c.conname = 'chapter_task_attachments_source_pair_check')
     is distinct from 'ffa5faf9e756980dcdae1f4b4eef3955' then
    raise exception 'unreviewed constraint: chapter_task_attachments_source_pair_check' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.release_time_steward_in_chapter(text)') is null
     or pg_catalog.to_regprocedure('public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean)') is null
     or pg_catalog.to_regprocedure('public.create_chapter_task(jsonb)') is null
     or pg_catalog.to_regprocedure('private.intake_owner_in_actor_scope(uuid,uuid,text)') is null then
    raise exception 'missing workplace issue dependency' using errcode = '55000';
  end if;
end;
$predecessor$;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.steward.workplace_issues', 'boolean', 'Steward workplace issue tracker',
   'Stewards and staff who cover a chapter log its workplace issues, follow each one to a close and turn one into a grievance or a task. Members never see the tracker.',
   'false', null, null, null, 1537, 'casework', false, true, 'infinity');

create table private.chapter_workplace_issues (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null,
  chapter_id text not null,
  title text not null constraint chapter_workplace_issues_title check (
    pg_catalog.char_length(title) between 1 and 160 and title = pg_catalog.btrim(title) and title !~ '[[:cntrl:]]'),
  description text not null constraint chapter_workplace_issues_description check (
    pg_catalog.char_length(pg_catalog.btrim(description)) between 1 and 10000),
  worksite_unit_id uuid,
  worksite_other text constraint chapter_workplace_issues_worksite_other check (
    worksite_other is null or (pg_catalog.char_length(worksite_other) between 1 and 120
      and worksite_other = pg_catalog.btrim(worksite_other) and worksite_other !~ '[[:cntrl:]]')),
  raised_on date not null,
  status text not null default 'open' constraint chapter_workplace_issues_status check (status in ('open', 'in_progress', 'closed')),
  closing_note text constraint chapter_workplace_issues_closing_note check (
    closing_note is null or pg_catalog.char_length(pg_catalog.btrim(closing_note)) between 1 and 2000),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  logged_by uuid references auth.users(id) on delete set null,
  request_key uuid not null,
  case_id uuid references public.member_cases(id) on delete set null,
  task_id uuid references public.chapter_tasks(id) on delete set null,
  source_intake_report_id uuid unique references public.member_intake_reports(id) on delete set null,
  revision integer not null default 1,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint chapter_workplace_issues_chapter_fkey foreign key (organization_id, chapter_id)
    references public.chapters(organization_id, id) on update cascade on delete cascade,
  -- The save function takes only a unit of the issue's own chapter. As with
  -- release time, the issue keeps its chapter if the unit later moves, and an
  -- archived unit leaves the issue with no worksite (#12411), so the table
  -- allows at most one; the save function asks for exactly one (owner
  -- question 4A).
  constraint chapter_workplace_issues_unit_fkey foreign key (worksite_unit_id)
    references private.chapter_units(id) on delete set null,
  constraint chapter_workplace_issues_one_worksite check (pg_catalog.num_nonnulls(worksite_unit_id, worksite_other) <= 1),
  constraint chapter_workplace_issues_closed check (
    (status = 'closed') = (closing_note is not null) and (status = 'closed') = (closed_at is not null)
    and (status = 'closed' or closed_by is null)),
  constraint chapter_workplace_issues_request_once unique (logged_by, request_key)
);
create index chapter_workplace_issues_list_idx
  on private.chapter_workplace_issues(organization_id, chapter_id, status, raised_on desc, id desc);
create index chapter_workplace_issues_unit_idx on private.chapter_workplace_issues(worksite_unit_id) where worksite_unit_id is not null;
create index chapter_workplace_issues_case_idx on private.chapter_workplace_issues(case_id) where case_id is not null;
create index chapter_workplace_issues_task_idx on private.chapter_workplace_issues(task_id) where task_id is not null;
alter table private.chapter_workplace_issues enable row level security;
alter table private.chapter_workplace_issues force row level security;
revoke all on table private.chapter_workplace_issues from public, anon, authenticated, service_role;
comment on table private.chapter_workplace_issues is
  '#14666: a chapter''s workplace issues, logged and followed by its Stewards and the staff who cover the chapter. Staff only; written only through the workplace issue functions, each of which writes a history row.';

create table private.chapter_workplace_issue_members (
  issue_id uuid not null references private.chapter_workplace_issues(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default pg_catalog.now(),
  primary key (issue_id, user_id)
);
create index chapter_workplace_issue_members_user_idx on private.chapter_workplace_issue_members(user_id);
alter table private.chapter_workplace_issue_members enable row level security;
alter table private.chapter_workplace_issue_members force row level security;
revoke all on table private.chapter_workplace_issue_members from public, anon, authenticated, service_role;
comment on table private.chapter_workplace_issue_members is
  '#14666: the members involved in a workplace issue, at most 20, each an active member of its chapter when added.';

create table private.chapter_workplace_issue_events (
  id uuid primary key default extensions.gen_random_uuid(),
  issue_id uuid not null references private.chapter_workplace_issues(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  kind text not null constraint chapter_workplace_issue_events_kind check (kind in (
    'logged', 'edited', 'status', 'update', 'closed', 'reopened', 'converted_case', 'converted_task', 'members')),
  from_status text,
  to_status text,
  note text constraint chapter_workplace_issue_events_note check (
    note is null or pg_catalog.char_length(pg_catalog.btrim(note)) between 1 and 2000),
  request_key uuid,
  -- The step's own time, so steps taken in one transaction keep their order.
  at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint chapter_workplace_issue_events_request_once unique (issue_id, request_key)
);
create index chapter_workplace_issue_events_issue_idx on private.chapter_workplace_issue_events(issue_id, at);
alter table private.chapter_workplace_issue_events enable row level security;
alter table private.chapter_workplace_issue_events force row level security;
revoke all on table private.chapter_workplace_issue_events from public, anon, authenticated, service_role;
comment on table private.chapter_workplace_issue_events is
  '#14666: the history and audit of a workplace issue: who logged, edited, changed, updated, closed, reopened or converted it, and when.';

create trigger a00_case_graph_lock before insert or update or delete on private.chapter_workplace_issues
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_workplace_issues
for each row execute function private.lock_case_graph_row_keys('{closed_by},{logged_by}', '{case_id}');
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_workplace_issue_members
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_workplace_issue_members
for each row execute function private.lock_case_graph_row_keys('{added_by},{user_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_workplace_issue_events
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_workplace_issue_events
for each row execute function private.lock_case_graph_row_keys('{actor_id}', '');

-- A task made from an issue records the issue as its source.
alter table public.chapter_task_attachments
  drop constraint chapter_task_attachments_source_pair_check,
  add constraint chapter_task_attachments_source_pair_check
    check (
      (source_kind is null and source_id is null)
      or (
        source_kind in ('message', 'broadcast', 'notification', 'survey', 'case', 'channel_post', 'event', 'workplace_issue')
        and nullif(pg_catalog.btrim(source_id), '') is not null
      )
    );

-- Staff with reach over the whole chapter: a Grievance coordinator, Advisor,
-- President (vp) or Admin of the chapter, or of the whole organization.
create function private.workplace_issue_staff_reach(p_chapter text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(private.member_has_chapter_role(p_chapter, array['coordinator', 'advisor', 'vp', 'admin'])
    or private.chapter_organization_role_allowed(p_chapter, array['coordinator', 'advisor', 'vp', 'admin']), false);
$function$;
revoke all on function private.workplace_issue_staff_reach(text) from public, anon, authenticated, service_role;

-- Who reads, and (owner question 8A) changes, a chapter's workplace issues:
-- a Steward of the chapter at any scope, as release time counts one, or staff
-- with chapter reach, in the caller's current organization, with two-step
-- verification where the organization asks for it. Never a member as such.
create function private.workplace_issue_reader(p_org uuid, p_chapter text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null
    and coalesce(private.mfa_satisfied(), false)
    and p_org is not null
    and p_org = private.current_member_organization()
    and exists (select 1 from public.chapters c where c.id = p_chapter and c.organization_id = p_org)
    and (not private.staff_mfa_required(p_org) or private.has_second_factor((select auth.uid())))
    and coalesce(private.release_time_steward_in_chapter(p_chapter)
      or private.workplace_issue_staff_reach(p_chapter), false);
$function$;
revoke all on function private.workplace_issue_reader(uuid, text) from public, anon, authenticated, service_role;

-- The checks every function makes, in order, each refusal naming its reason
-- in the hint: signed in, a two-step session, a full (not PIN-only) session,
-- the switch on, two-step verification where the organization asks for it,
-- then a reader of the chapter.
create function private.workplace_issue_gate(p_org uuid, p_chapter text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000', hint = 'auth';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501', hint = 'mfa';
  end if;
  perform private.member_pin_require_full_session();
  if p_org is null or p_chapter is null or p_org is distinct from private.current_member_organization() then
    raise exception 'workplace issue not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if not private.organization_feature_enabled(p_org, 'features.steward.workplace_issues') then
    raise exception 'workplace issues off' using errcode = '42501', hint = 'switch_off';
  end if;
  if private.staff_mfa_required(p_org) and not private.has_second_factor(caller) then
    raise exception 'mfa required' using errcode = '42501', hint = 'mfa';
  end if;
  if not private.workplace_issue_reader(p_org, p_chapter) then
    raise exception 'workplace issue access required' using errcode = '42501', hint = 'other_chapter';
  end if;
end;
$function$;
revoke all on function private.workplace_issue_gate(uuid, text) from public, anon, authenticated, service_role;

-- What a reader sees of one issue. Members who left the organization drop out
-- of the names and the count. Names only where the reader has chapter reach
-- or covers the member as a Steward (owner question 7A). The grievance's
-- reference only where the reader can open the grievance.
create function private.workplace_issue_json(p_issue private.chapter_workplace_issues, p_detail boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  reach boolean := private.workplace_issue_staff_reach(p_issue.chapter_id);
  linked public.member_cases%rowtype;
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
      join public.organization_memberships om on om.user_id = im.user_id
        and om.organization_id = p_issue.organization_id and om.status = 'active'
      left join public.member_profiles p on p.id = im.user_id
      where im.issue_id = p_issue.id
        and (reach or coalesce(public.staff_can_see_user(im.user_id, 'steward'), false))), '[]'::jsonb),
    'caseLinked', p_issue.case_id is not null,
    'caseId', case when linked.id is not null and coalesce(private.chapter_case_readable(linked), false) then linked.id end,
    'caseReference', case when linked.id is not null and coalesce(private.chapter_case_readable(linked), false) then linked.reference end,
    'taskId', (select t.id from public.chapter_tasks t where t.id = p_issue.task_id and t.deleted_at is null),
    'taskTitle', (select t.title from public.chapter_tasks t where t.id = p_issue.task_id and t.deleted_at is null),
    'sourceIntakeReportId', p_issue.source_intake_report_id,
    'revision', p_issue.revision, 'createdAt', p_issue.created_at, 'updatedAt', p_issue.updated_at);
  if p_detail then
    result := result || pg_catalog.jsonb_build_object(
      'description', p_issue.description,
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', e.kind, 'fromStatus', e.from_status, 'toStatus', e.to_status, 'note', e.note, 'at', e.at,
          'actorName', (select m.full_name from public.member_profiles m where m.id = e.actor_id),
          'actorFormer', e.actor_id is null, 'byYou', e.actor_id = caller) order by e.at, e.id)
        from private.chapter_workplace_issue_events e where e.issue_id = p_issue.id), '[]'::jsonb));
  end if;
  return result;
end;
$function$;
revoke all on function private.workplace_issue_json(private.chapter_workplace_issues, boolean) from public, anon, authenticated, service_role;

-- Replaces an issue's members: distinct, at most 20, each an active member of
-- the issue's chapter and organization. Answers whether the set changed.
create function private.workplace_issue_set_members(p_issue private.chapter_workplace_issues, p_members uuid[])
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Re-entrant: the calling tracker function already holds it.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  wanted uuid[];
  removed integer;
  added integer;
begin
  wanted := coalesce((select pg_catalog.array_agg(distinct m) from pg_catalog.unnest(p_members) m where m is not null), array[]::uuid[]);
  if pg_catalog.cardinality(wanted) > 20 then
    raise exception 'at most 20 members on an issue' using errcode = '22023', hint = 'members_limit';
  end if;
  if exists (select 1 from pg_catalog.unnest(wanted) w(user_id)
      where not exists (select 1 from public.member_chapter_memberships cm
          join public.organization_memberships om on om.user_id = cm.user_id
            and om.organization_id = p_issue.organization_id and om.status = 'active'
        where cm.user_id = w.user_id and cm.chapter_id = p_issue.chapter_id and cm.status = 'active')) then
    raise exception 'member outside the chapter' using errcode = '22023', hint = 'member_outside_chapter';
  end if;
  delete from private.chapter_workplace_issue_members im
    where im.issue_id = p_issue.id and not (im.user_id = any(wanted));
  get diagnostics removed = row_count;
  insert into private.chapter_workplace_issue_members(issue_id, user_id, added_by)
    select p_issue.id, w.user_id, (select auth.uid()) from pg_catalog.unnest(wanted) w(user_id)
    on conflict (issue_id, user_id) do nothing;
  get diagnostics added = row_count;
  return removed + added > 0;
end;
end;
$function$;
revoke all on function private.workplace_issue_set_members(private.chapter_workplace_issues, uuid[]) from public, anon, authenticated, service_role;

create function public.list_chapter_workplace_issues(
  p_chapter_id text, p_status text[] default null, p_worksite_unit_id uuid default null,
  p_worksite_other boolean default false, p_before jsonb default null, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := (select c.organization_id from public.chapters c where c.id = p_chapter_id);
  page_size integer := coalesce(p_limit, 50);
  before_day date;
  before_id uuid;
  rows_found private.chapter_workplace_issues[];
  more boolean;
begin
  perform private.workplace_issue_gate(org, p_chapter_id);
  if page_size not between 1 and 100
     or (p_status is not null and exists (select 1 from pg_catalog.unnest(p_status) s
       where s is null or s not in ('open', 'in_progress', 'closed'))) then
    raise exception 'invalid workplace issue filter' using errcode = '22023';
  end if;
  if p_before is not null then
    begin
      before_day := (p_before ->> 'raisedOn')::date;
      before_id := (p_before ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid workplace issue page' using errcode = '22023';
    end;
    if before_day is null or before_id is null then
      raise exception 'invalid workplace issue page' using errcode = '22023';
    end if;
  end if;
  rows_found := array(
    select i from private.chapter_workplace_issues i
    where i.organization_id = org and i.chapter_id = p_chapter_id
      and (p_status is null or i.status = any(p_status))
      and (p_worksite_unit_id is null or i.worksite_unit_id = p_worksite_unit_id)
      and (not coalesce(p_worksite_other, false) or i.worksite_other is not null)
      and (before_day is null or (i.raised_on, i.id) < (before_day, before_id))
    order by i.raised_on desc, i.id desc
    limit page_size + 1);
  more := pg_catalog.cardinality(rows_found) > page_size;
  return pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'canWrite', true,
    -- True counts per status under the worksite filter, for the status chips.
    'counts', (select pg_catalog.jsonb_build_object(
        'open', pg_catalog.count(*) filter (where i.status = 'open'),
        'in_progress', pg_catalog.count(*) filter (where i.status = 'in_progress'),
        'closed', pg_catalog.count(*) filter (where i.status = 'closed'))
      from private.chapter_workplace_issues i
      where i.organization_id = org and i.chapter_id = p_chapter_id
        and (p_worksite_unit_id is null or i.worksite_unit_id = p_worksite_unit_id)
        and (not coalesce(p_worksite_other, false) or i.worksite_other is not null)),
    'worksites', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', u.id, 'name', u.name, 'kind', u.kind)
        order by pg_catalog.lower(u.name), u.id)
      from private.chapter_units u where u.chapter_id = p_chapter_id and u.organization_id = org), '[]'::jsonb),
    'issues', coalesce((select pg_catalog.jsonb_agg(private.workplace_issue_json(r, false) order by r.raised_on desc, r.id desc)
      from pg_catalog.unnest(rows_found[1:page_size]) r), '[]'::jsonb),
    'nextBefore', case when more then pg_catalog.jsonb_build_object(
      'raisedOn', (rows_found[page_size]).raised_on, 'id', (rows_found[page_size]).id) end);
end;
$function$;

-- One issue with its history. A refusal names its reason in the hint:
-- not_found (also for another organization's issue), other_chapter,
-- switch_off or mfa.
create function public.get_chapter_workplace_issue(p_issue_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  issue private.chapter_workplace_issues%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '28000', hint = 'auth';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501', hint = 'mfa';
  end if;
  select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id;
  if not found then
    perform private.member_pin_require_full_session();
    raise exception 'workplace issue not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- Logs a new issue (p_issue_id null) or edits one. p_fields: chapterId (a new
-- issue only; the caller's current chapter by default), title, description,
-- worksiteUnitId or worksiteOther (exactly one, owner question 4A) and
-- raisedOn (the chapter's day, never a future one). p_members replaces the
-- members involved; null keeps them on an edit. A retried create with the same
-- key answers the issue it made; an edit names the revision it read.
create function public.save_chapter_workplace_issue(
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
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_fields) k(name) where not (k.name = any(array[
       'chapterId', 'title', 'description', 'worksiteUnitId', 'worksiteOther', 'raisedOn']::text[]))) then
    raise exception 'invalid workplace issue fields' using errcode = '22023';
  end if;
  if p_issue_id is null then
    chapter := coalesce(nullif(pg_catalog.btrim(p_fields ->> 'chapterId'), ''), private.current_member_chapter());
    org := (select c.organization_id from public.chapters c where c.id = chapter);
  else
    select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
    if found and p_fields ? 'chapterId' and p_fields ->> 'chapterId' is distinct from issue.chapter_id then
      raise exception 'an issue stays in its chapter' using errcode = '22023';
    end if;
    chapter := issue.chapter_id;
    org := issue.organization_id;
  end if;
  perform private.workplace_issue_gate(org, chapter);
  if p_issue_id is null and p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  clean_title := pg_catalog.btrim(coalesce(p_fields ->> 'title', ''));
  clean_description := pg_catalog.btrim(coalesce(p_fields ->> 'description', ''));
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
    if private.workplace_issue_set_members(issue, p_members) then
      insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind) values (issue.id, caller, 'members');
    end if;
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
  if members_changed then
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind) values (issue.id, caller, 'members');
  end if;
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- Open, In progress or Closed (owner question 5A). Closing needs the closing
-- note; reopening clears the close and is recorded.
create function public.set_chapter_workplace_issue_status(
  p_issue_id uuid, p_status text, p_note text default null, p_expected_revision integer default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue private.chapter_workplace_issues%rowtype;
  previous text;
  clean_note text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  clean_note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
  perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  if p_status is null or p_status not in ('open', 'in_progress', 'closed')
     or pg_catalog.char_length(coalesce(clean_note, '')) > 2000 then
    raise exception 'invalid workplace issue status' using errcode = '22023';
  end if;
  if p_status = 'closed' and clean_note is null then
    raise exception 'a closing note is required' using errcode = '22023', hint = 'closing_note';
  end if;
  if p_expected_revision is distinct from issue.revision then
    raise exception 'workplace issue changed' using errcode = 'PT409';
  end if;
  if p_status = issue.status then
    return private.workplace_issue_json(issue, true);
  end if;
  previous := issue.status;
  update private.chapter_workplace_issues set status = p_status,
      closing_note = case when p_status = 'closed' then clean_note end,
      closed_at = case when p_status = 'closed' then pg_catalog.now() end,
      closed_by = case when p_status = 'closed' then caller end,
      revision = revision + 1, updated_at = pg_catalog.now()
    where id = issue.id returning * into issue;
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, from_status, to_status, note)
    values (issue.id, caller,
      case when p_status = 'closed' then 'closed' when previous = 'closed' then 'reopened' else 'status' end,
      previous, p_status, clean_note);
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- An update note in the issue's history. A retry with the same key adds
-- nothing. Notes do not change the revision an edit form holds.
create function public.add_chapter_workplace_issue_update(p_issue_id uuid, p_note text, p_idempotency_key uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue private.chapter_workplace_issues%rowtype;
  clean_note text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  clean_note := pg_catalog.btrim(coalesce(p_note, ''));
  select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
  perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  if p_idempotency_key is null or pg_catalog.char_length(clean_note) not between 1 and 2000 then
    raise exception 'invalid workplace issue update' using errcode = '22023', hint = 'note';
  end if;
  if not exists (select 1 from private.chapter_workplace_issue_events e
      where e.issue_id = issue.id and e.request_key = p_idempotency_key) then
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, note, request_key)
      values (issue.id, caller, 'update', clean_note, p_idempotency_key);
    update private.chapter_workplace_issues set updated_at = pg_catalog.now() where id = issue.id returning * into issue;
  end if;
  return private.workplace_issue_json(issue, true);
end;
$function$;

-- Opens the grievance through public.open_member_case and every check it
-- makes (the member must be one the caller covers in their Steward,
-- Grievance coordinator or Admin hat), links it, and moves an Open issue to
-- In progress (owner question 6A), all in one transaction. p_case: title,
-- caseType, articles, deadline, description, incidentDate, remedySought,
-- filingStatus, assignSelf; the issue's title, description and raised date
-- fill the first gaps. A retry with the same key answers the same grievance; a
-- second, different conversion is refused.
create function public.convert_chapter_workplace_issue_to_case(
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
  if issue.case_id is not null then
    if exists (select 1 from private.chapter_workplace_issue_events e where e.issue_id = issue.id
        and e.kind = 'converted_case' and e.request_key = p_idempotency_key) then
      return private.workplace_issue_json(issue, true);
    end if;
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
    coalesce(nullif(pg_catalog.btrim(fields ->> 'description'), ''), issue.description),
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
-- moves to In progress. A retry with the same key answers the same task.
create function public.convert_chapter_workplace_issue_to_task(p_issue_id uuid, p_title text, p_idempotency_key uuid)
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
  if issue.task_id is not null then
    if exists (select 1 from private.chapter_workplace_issue_events e where e.issue_id = issue.id
        and e.kind = 'converted_task' and e.request_key = p_idempotency_key) then
      return private.workplace_issue_json(issue, true);
    end if;
    raise exception 'workplace issue already became a task' using errcode = '22023', hint = 'already_converted';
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
-- The issue takes the report's title and details, the reporter as a member
-- involved (while still in the chapter) and the reporter's unit when they
-- belong to exactly one; the report keeps its own status. A report is tracked
-- once: a second call answers the same issue.
create function public.track_member_intake_report_as_workplace_issue(p_report_id uuid, p_idempotency_key uuid)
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
  today := private.local_day(private.group_time_zone(org, report.chapter_id, null), pg_catalog.now());
  raised := least(private.local_day(private.group_time_zone(org, report.chapter_id, null), report.created_at), today);
  select pg_catalog.min(m.unit_id::text)::uuid into unit
    from private.chapter_unit_members m
    join private.chapter_units u on u.id = m.unit_id and u.chapter_id = report.chapter_id and u.organization_id = org
    where m.user_id = report.reporter_id and m.chapter_id = report.chapter_id
    having pg_catalog.count(*) = 1;
  insert into private.chapter_workplace_issues(organization_id, chapter_id, title, description,
      worksite_unit_id, raised_on, logged_by, request_key, source_intake_report_id)
    values (org, report.chapter_id, pg_catalog.left(pg_catalog.btrim(report.title), 160), pg_catalog.btrim(report.details),
      unit, greatest(raised, today - 3650), caller, p_idempotency_key, report.id)
    returning * into issue;
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, to_status, request_key)
    values (issue.id, caller, 'logged', issue.status, p_idempotency_key);
  if exists (select 1 from public.member_chapter_memberships cm
      join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = org and om.status = 'active'
      where cm.user_id = report.reporter_id and cm.chapter_id = report.chapter_id and cm.status = 'active') then
    perform private.workplace_issue_set_members(issue, array[report.reporter_id]);
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind) values (issue.id, caller, 'members');
  end if;
  return private.workplace_issue_json(issue, true);
end;
$function$;

revoke all on function public.list_chapter_workplace_issues(text, text[], uuid, boolean, jsonb, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_chapter_workplace_issue(uuid) from public, anon, authenticated, service_role;
revoke all on function public.save_chapter_workplace_issue(uuid, jsonb, uuid[], integer, uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_chapter_workplace_issue_status(uuid, text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.add_chapter_workplace_issue_update(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.convert_chapter_workplace_issue_to_case(uuid, uuid, jsonb, uuid) from public, anon, authenticated, service_role;
revoke all on function public.convert_chapter_workplace_issue_to_task(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.track_member_intake_report_as_workplace_issue(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_chapter_workplace_issues(text, text[], uuid, boolean, jsonb, integer) to authenticated;
grant execute on function public.get_chapter_workplace_issue(uuid) to authenticated;
grant execute on function public.save_chapter_workplace_issue(uuid, jsonb, uuid[], integer, uuid) to authenticated;
grant execute on function public.set_chapter_workplace_issue_status(uuid, text, text, integer) to authenticated;
grant execute on function public.add_chapter_workplace_issue_update(uuid, text, uuid) to authenticated;
grant execute on function public.convert_chapter_workplace_issue_to_case(uuid, uuid, jsonb, uuid) to authenticated;
grant execute on function public.convert_chapter_workplace_issue_to_task(uuid, text, uuid) to authenticated;
grant execute on function public.track_member_intake_report_as_workplace_issue(uuid, uuid) to authenticated;

-- A workplace issue converted into a grievance ties its three tables to
-- public.member_cases (case_id, then issue_id), so a demo-seed case that a
-- person turned an issue into, or whose issue they changed, reads as touched.
-- Both functions are restated exactly as installed (20261214221500, section
-- 6b) with only the workplace_issues step and its three parts added.
do $seed_predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_graph_digest(uuid)'::pg_catalog.regprocedure))
     is distinct from 'acdcf4ae1b56d51922a6e284e60bd307' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_graph_digest(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_activity(uuid)'::pg_catalog.regprocedure))
     is distinct from '77e2ab110d0fe604acda8522ee3113bc' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_activity(uuid)' using errcode = '55000';
  end if;
end;
$seed_predecessor$;

CREATE OR REPLACE FUNCTION private.demo_seed_case_graph_digest(p_case_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'public.member_cases' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['updated_at', 'deadline_notice_7_sent_at', 'deadline_notice_3_sent_at', 'deadline_notice_1_sent_at'])::text,
      '|'), '')) as part
      from public.member_cases x
      where x.id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), ''))
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.casework_access_grants' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_access_grants x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alerts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alerts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alert_acknowledgements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alert_acknowledgements x
      where x.alert_id in (select id from alerts)
    union all
    select 'public.casework_audit_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_audit_events x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklists' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklists x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklist_items' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklist_items x
      where x.checklist_id in (select id from checklists)
    union all
    select 'public.casework_deadlines' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadlines x
      where x.case_id = p_case_id
    union all
    select 'public.casework_deadline_extensions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadline_extensions x
      where x.deadline_id in (select id from deadlines)
    union all
    select 'public.casework_entity_links' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_entity_links x
      where x.source_case_id = p_case_id or x.target_case_id = p_case_id
    union all
    select 'public.casework_intake_drafts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_intake_drafts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_entries x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_addenda' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_addenda x
      where x.entry_id in (select id from entries)
    union all
    select 'public.casework_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_reports x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_pattern_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_pattern_reports x
      where x.report_id in (select id from reports)
    union all
    select 'public.casework_step_transitions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_step_transitions x
      where x.case_id = p_case_id
    union all
    select 'public.casework_strength_analyses' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_strength_analyses x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_vp_case_reviews' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'private.member_draft_steward_shares' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_draft_steward_shares x
      where x.form_id in (select id from forms)
    union all
    select 'public.chapter_threads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_thread_reply_reads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_thread_reply_reads x
      where x.root_post_id in (select id from posts)
    union all
    select 'public.member_message_reactions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'private.member_notification_event_sources' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_event_sources x
      where x.notification_id in (select id from notices)
    union all
    select 'public.member_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.learning_held_meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.learning_held_meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_identity_privacy' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_identity_privacy x
      where x.case_id = p_case_id
    union all
    select 'private.case_row_topic_marks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_row_topic_marks x
      where x.case_id = p_case_id
    union all
    select 'private.casework_escalation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.casework_escalation_flags x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    -- Also sign the marker so a write still in flight during the census
    -- invalidates the plan even if its timestamp predates the census.
    select 'private.demo_seed_case_transient_activity' as tbl,
      coalesce((select extract(epoch from x.changed_at)::text
        from private.demo_seed_case_transient_activity x where x.case_id = p_case_id), '') as part
    union all
    select 'public.member_case_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'private.chapter_workplace_issues' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;
revoke all on function private.demo_seed_case_graph_digest(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.demo_seed_case_activity(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'versions:' || v.record_table as tbl, max(v.at) as at from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
      group by v.record_table
    union all
    select 'versions:other', max(v.at) from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table not in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
    union all
    select 'public.casework_retaliation_flags', max(greatest(x.created_at, x.updated_at, x.reviewed_at))
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates', max(x.created_at)
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts', max(x.created_at)
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes', max(greatest(x.recorded_at, x.updated_at))
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit', max(x.created_at)
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit', max(x.created_at)
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', max(x.created_at)
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.member_vp_case_reviews', max(x.reviewed_at)
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports', max(greatest(x.created_at, x.updated_at))
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes', max(greatest(x.created_at, x.reviewed_at))
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log', max(greatest(x.created_at, x.updated_at, x.archived_at))
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions', max(x.changed_at)
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms', max(greatest(x.created_at, x.updated_at, x.submitted_at, x.reviewed_at, x.filer_signed_at, x.artifact_approved_at))
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners', max(greatest(x.invited_at, x.responded_at, x.signed_at))
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files', max(greatest(x.created_at, x.confirmed_at, x.deletion_requested_at))
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures', max(greatest(x.created_at, x.consented_at))
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'public.chapter_threads', max(greatest(x.created_at, x.updated_at, x.resolved_at))
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts', max(greatest(x.created_at, x.edited_at, x.deleted_at))
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'public.member_message_reactions', max(x.created_at)
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages', max(x.saved_at)
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders', max(greatest(x.created_at, x.delivered_at))
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries', max(x.delivered_at)
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options', max(x.created_at)
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications', max(greatest(x.created_at, x.read_at))
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'public.member_notification_deliveries', max(greatest(x.created_at, x.updated_at, x.sent_at))
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts', max(x.delivered_at)
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries', max(greatest(x.created_at, x.updated_at))
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects', max(greatest(x.created_at, x.rolled_back_at))
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records', max(greatest(x.created_at, x.updated_at, x.archived_at, x.published_at, x.pinned_at))
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions', max(x.created_at)
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance', max(x.recorded_at)
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches', max(greatest(x.created_at, x.delivered_at))
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices', max(greatest(x.created_at, x.updated_at, x.processed_at))
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags', max(greatest(x.created_at, x.updated_at))
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states', max(x.updated_at)
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'public.casework_audit_events:actor', max(x.created_at) from public.casework_audit_events x
      where x.case_id = p_case_id and x.actor_user_id is not null
    union all
    select 'public.casework_entity_links:target', max(x.created_at) from public.casework_entity_links x where x.target_case_id = p_case_id
    union all
    select 'public.member_case_files:seed-file-removed', max(greatest(x.removal_requested_at, x.cleanup_requested_at)) from public.member_case_files x
      join private.demo_seed_case_files r on r.file_id = x.id and r.row_created_at = x.created_at
        and r.object_name = x.object_name and r.uploaded_by = x.uploaded_by
        and r.removal_id is null and r.closed_at is null where x.case_id = p_case_id
    union all
    select 'private.learning_action_journal:case', max(x.created_at) from private.learning_action_journal x
      where x.target_table = 'public.member_cases' and x.target_id = p_case_id::text and x.actor_user_id is not null
    union all
    select 'private.demo_seed_case_transient_activity', x.changed_at
      from private.demo_seed_case_transient_activity x where x.case_id = p_case_id
    union all
    select 'private.chapter_workplace_issues', max(greatest(x.created_at, x.updated_at, x.closed_at))
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members', max(x.added_at)
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events', max(x.at)
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
  )
  select coalesce(pg_catalog.jsonb_object_agg(tbl, at order by tbl) filter (where at is not null), '{}'::jsonb) from parts
$function$;
revoke all on function private.demo_seed_case_activity(uuid) from public, anon, authenticated, service_role;

-- A workplace issue is the chapter's business: deleting a steward's account
-- keeps the issue and its history and drops their name; deleting a member's
-- account removes them from every issue. Staff-only records, so none is in
-- the member's data export yet (owner question 10 decides that, separately).
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values
  ('private', 'chapter_workplace_issues', 'logged_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'A chapter''s workplace issue, read only by its Stewards and staff; chapter business, not the logger''s personal data.',
   'The logger becomes null on account deletion; the issue is kept.'),
  ('private', 'chapter_workplace_issues', 'closed_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Who closed a chapter''s workplace issue; chapter business.',
   'The closer becomes null on account deletion; the close is kept.'),
  ('private', 'chapter_workplace_issue_members', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
   'A member named on a staff-only workplace issue. The member''s own export of it (title, date and status only, owner answer 10A on #14666) is its own slice, S5.',
   'The member is removed from every issue on account deletion.'),
  ('private', 'chapter_workplace_issue_members', 'added_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Who named a member on a chapter''s workplace issue; chapter business.',
   'The steward becomes null on account deletion; the member stays on the issue.'),
  ('private', 'chapter_workplace_issue_events', 'actor_id', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'The history of a chapter''s workplace issue; chapter business.',
   'The actor becomes null on account deletion ("a former steward"); the history row is kept.');

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private'
    and s.table_name in ('chapter_workplace_issues', 'chapter_workplace_issue_members', 'chapter_workplace_issue_events')
    and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (s.kind = 'function' and s.schema_name in ('public', 'private') and s.object_name like '%workplace\_issue%')
  or (s.kind = 'function' and s.schema_name = 'private'
    and s.object_name in ('demo_seed_case_graph_digest(p_case_id uuid)', 'demo_seed_case_activity(p_case_id uuid)'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $guard$
begin
  if (select pg_catalog.count(*) from public.platform_setting_definitions
      where key = 'features.steward.workplace_issues' and release_at = 'infinity') <> 1 then
    raise exception 'expected the workplace issue switch held' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the workplace issue tracker: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$guard$;

notify pgrst, 'reload schema';
commit;

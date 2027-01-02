-- BUG-UNIONGROUND-STEWARD-DASHBOARD-DEADLINE-TILES-SKIP-CASE-DATE-20261126 (#10235).
--
-- The Case dashboards tiles "Deadlines due in the next 7 days"
-- (public.casework_dashboard_deadlines_due_soon) and "Overdue deadlines"
-- (public.casework_dashboard_overdue_deadlines) counted individual
-- casework_deadlines rows and left out the case's own date, so a chapter
-- whose active case is due on its case date six days out showed 0 on both
-- (demo Walk 69). The caseload and What to do next already read one next
-- deadline per case from private.case_next_deadline.
--
-- Each tile now counts that one deadline per active case: the deadline
-- private.case_next_deadline selects (the earliest open step deadline when it
-- comes first, else the case date), with its days counted on its own zone.
-- Due soon takes days 0 to lookahead - 1, bucketed by those days; overdue
-- takes days below 0. The scope is unchanged: private.casework_dashboard_open_cases()
-- (active cases the caller may read), and resolved cases stay out.
--
-- The overdue tile keeps its rows by deadline kind. private.case_next_deadline
-- gains one output column, deadline_kind: the selected step deadline's own
-- kind, null for the case date. The earliest civil-day offset wins even
-- across stored zones; absolute timestamp and UUID only break step ties.
-- A case date still wins a tie against a step. Both existing PL/pgSQL callers
-- (case queue and Steward attention queue) select the helper's columns by name.
--
-- Both consumers share the overdue aggregate. The staff dashboard receives
-- an explicit oldest_due_on date; oldest_due_at keeps its timestamptz shape.
-- Compass takes the largest age from the deadlines' own stored zones.
-- Output columns require two guarded drops and recreations. The migration
-- refuses dependencies and verifies both routines retain their exact grants,
-- owner, security, language, volatility and search_path.
-- The predecessor checks pin pg_get_functiondef after replaying Main through
-- 20261127170118. The last definitions are 20261123104000 (case_next_deadline),
-- 20261002017000 (due soon), 20261002143000 (overdue), and 20261109060229
-- (Compass). Abort if those installed definitions have changed.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
       where p.oid = 'private.case_next_deadline(uuid,date,text)'::regprocedure)
     is distinct from '25616a42230869f76f344b15013b6abe' then
    raise exception 'unreviewed predecessor: private.case_next_deadline(uuid,date,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
       where p.oid = 'public.casework_dashboard_deadlines_due_soon()'::regprocedure)
     is distinct from '73003484ed403094faf4e55128f91445' then
    raise exception 'unreviewed predecessor: public.casework_dashboard_deadlines_due_soon()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
       where p.oid = 'public.get_compass_staff_data_context(text[])'::regprocedure)
     is distinct from 'aaeb431276563d3271e6ef624b19e20b' then
    raise exception 'unreviewed predecessor: public.get_compass_staff_data_context(text[])' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
       where p.oid = 'public.casework_dashboard_overdue_deadlines()'::regprocedure)
     is distinct from 'f77ab2515d66f0ad18ff41aa29e42a06' then
    raise exception 'unreviewed predecessor: public.casework_dashboard_overdue_deadlines()' using errcode = '55000';
  end if;
end;
$preflight$;

-- Nothing may depend on the helper: a view, rule, default or SQL-standard
-- function body naming it would be dropped or broken with it.
do $dependents$
begin
  if exists (
    select 1 from pg_catalog.pg_depend d
     where d.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
       and d.refobjid = 'private.case_next_deadline(uuid,date,text)'::pg_catalog.regprocedure
  ) then
    raise exception 'objects depend on private.case_next_deadline(uuid,date,text)' using errcode = '2BP01';
  end if;
  if exists (
    select 1 from pg_catalog.pg_depend d
     where d.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
       and d.refobjid = 'public.casework_dashboard_overdue_deadlines()'::pg_catalog.regprocedure
  ) then
    raise exception 'objects depend on public.casework_dashboard_overdue_deadlines()' using errcode = '2BP01';
  end if;
end;
$dependents$;

create temporary table c10235_helper_before on commit drop as
select pg_catalog.pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.provolatile, p.proconfig,
       p.proacl::text as acl, l.lanname
  from pg_catalog.pg_proc p
  join pg_catalog.pg_language l on l.oid = p.prolang
 where p.oid = 'private.case_next_deadline(uuid,date,text)'::pg_catalog.regprocedure;

drop function private.case_next_deadline(uuid, date, text);


CREATE FUNCTION private.case_next_deadline(p_case_id uuid, p_case_deadline date, p_case_time_zone text)
 RETURNS TABLE(due_on date, days integer, kind text, label text, deadline_kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with step as (
    select private.local_day(d.time_zone, d.due_at) as due_on,
           private.local_day(d.time_zone, d.due_at) - private.local_day(d.time_zone, pg_catalog.now()) as days,
           d.label,
           d.kind as deadline_kind
      from public.casework_deadlines d
     where d.case_id = p_case_id and d.status in ('active', 'extended', 'missed')
     order by days, d.due_at, d.id
     limit 1
  ), own as (
    select p_case_deadline as due_on, p_case_deadline - private.local_day(p_case_time_zone, pg_catalog.now()) as days
     where p_case_deadline is not null
  )
  select s.due_on, s.days, 'step'::text, s.label, s.deadline_kind from step s
   where not exists (select 1 from own o where o.days <= s.days)
  union all
  select o.due_on, o.days, 'case'::text, null::text, null::text from own o
   where not exists (select 1 from step s where s.days < o.days);
$function$;

revoke all on function private.case_next_deadline(uuid, date, text) from public, anon, authenticated, service_role;

-- The recreated helper keeps exactly the owner (postgres, as recorded),
-- security, volatility, settings, language and grants it had; the check below
-- refuses if the recorded owner was anyone else.
alter function private.case_next_deadline(uuid, date, text) owner to postgres;

do $restated$
declare
  before_drop record;
  after_create record;
begin
  select * into strict before_drop from pg_temp.c10235_helper_before;
  select pg_catalog.pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.provolatile, p.proconfig,
         p.proacl::text as acl, l.lanname
    into strict after_create
    from pg_catalog.pg_proc p
    join pg_catalog.pg_language l on l.oid = p.prolang
   where p.oid = 'private.case_next_deadline(uuid,date,text)'::pg_catalog.regprocedure;
  if (after_create.owner, after_create.prosecdef, after_create.provolatile, after_create.proconfig, after_create.acl, after_create.lanname)
     is distinct from (before_drop.owner, before_drop.prosecdef, before_drop.provolatile, before_drop.proconfig, before_drop.acl, before_drop.lanname) then
    raise exception 'private.case_next_deadline(uuid,date,text) changed owner, settings or grants: % to %', before_drop, after_create
      using errcode = '55000';
  end if;
end;
$restated$;


CREATE OR REPLACE FUNCTION public.casework_dashboard_deadlines_due_soon()
 RETURNS TABLE(days_out integer, deadline_count bigint, case_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lookahead integer;
begin
  perform private.casework_dashboard_require_staff();
  lookahead := private.organization_limit(private.current_member_organization(), 'limits.casework.deadline_lookahead_days');
  return query
  with scoped as (
    select visible.case_id, next_deadline.days
    from private.casework_dashboard_open_cases() visible
    join public.member_cases c
      on c.id = visible.case_id
    cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
    where private.chapter_case_readable(c)
      and next_deadline.days >= 0
      and next_deadline.days < lookahead
  )
  select
    scoped.days as bucket,
    pg_catalog.count(*),
    pg_catalog.count(distinct scoped.case_id)
  from scoped
  group by bucket
  order by bucket;
end;
$function$;

-- Only the owning role can call this helper. Both entry points check staff access.
CREATE FUNCTION private.casework_dashboard_next_overdue()
 RETURNS TABLE(kind text, deadline_count bigint, case_count bigint, oldest_due_on date, oldest_days_overdue integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select
    coalesce(next_deadline.deadline_kind, 'case') as deadline_kind,
    pg_catalog.count(*),
    pg_catalog.count(distinct visible.case_id),
    pg_catalog.min(next_deadline.due_on),
    pg_catalog.max(-next_deadline.days)
  from private.casework_dashboard_open_cases() visible
  join public.member_cases c
    on c.id = visible.case_id
  cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
  where private.chapter_case_readable(c)
    and next_deadline.days < 0
  group by 1
  order by pg_catalog.count(*) desc, 1 asc;
$function$;
revoke all on function private.casework_dashboard_next_overdue() from public, anon, authenticated, service_role;

-- The legacy RPC exposed only a timestamp. Keep that column and add the
-- explicit civil date so a client can distinguish a legacy instant from noon.
create temporary table c10235_overdue_before on commit drop as
select p.proowner, p.prosecdef, p.provolatile, p.proconfig, p.prolang, p.proacl
  from pg_catalog.pg_proc p
 where p.oid = 'public.casework_dashboard_overdue_deadlines()'::pg_catalog.regprocedure;

drop function public.casework_dashboard_overdue_deadlines();

CREATE FUNCTION public.casework_dashboard_overdue_deadlines()
 RETURNS TABLE(kind text, deadline_count bigint, case_count bigint, oldest_due_at timestamp with time zone, oldest_due_on date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.casework_dashboard_require_staff();
  return query
  select o.kind, o.deadline_count, o.case_count,
    (o.oldest_due_on + time '12:00') at time zone 'UTC', o.oldest_due_on
  from private.casework_dashboard_next_overdue() o;
end;
$function$;

alter function public.casework_dashboard_overdue_deadlines() owner to postgres;
revoke all on function public.casework_dashboard_overdue_deadlines() from public, anon, authenticated, service_role;
grant execute on function public.casework_dashboard_overdue_deadlines() to authenticated;
comment on function public.casework_dashboard_overdue_deadlines() is
  'Missed casework deadlines by kind, with the oldest due date. Same tenant and per-case visibility bounds as casework_dashboard_open_cases_by_step.';

do $overdue_restated$
begin
  if not exists (
    select 1 from pg_temp.c10235_overdue_before saved
    join pg_catalog.pg_proc p on p.oid = 'public.casework_dashboard_overdue_deadlines()'::pg_catalog.regprocedure
    where (p.proowner, p.prosecdef, p.provolatile, p.proconfig, p.prolang, p.proacl)
      is not distinct from
      (saved.proowner, saved.prosecdef, saved.provolatile, saved.proconfig, saved.prolang, saved.proacl)
  ) then
    raise exception 'public.casework_dashboard_overdue_deadlines() changed owner, settings or grants' using errcode = '55000';
  end if;
end;
$overdue_restated$;

-- The deadline mark opens the same scoped cases the tile counts, not the
-- separately paged staff caseload. Match the tiles' case-detail authorization
-- so a summary-only staff role cannot read a reference it cannot open.
create function public.casework_dashboard_deadline_cases(p_bucket text, p_kind text, p_after uuid)
 returns table(case_id uuid, reference text, due_on date, deadline_kind text)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  lookahead integer;
begin
  perform private.casework_dashboard_require_staff();
  if p_bucket is null or p_bucket not in ('due', 'overdue')
     or (p_kind is not null and (p_bucket <> 'overdue'
       or p_kind not in ('case', 'filing', 'response', 'hearing', 'appeal', 'follow_up', 'procedure'))) then
    raise exception 'invalid dashboard deadline filter' using errcode = '22023';
  end if;
  lookahead := private.organization_limit(private.current_member_organization(), 'limits.casework.deadline_lookahead_days');
  return query
  select c.id, c.reference::text, next_deadline.due_on, coalesce(next_deadline.deadline_kind, 'case')
    from private.casework_dashboard_open_cases() visible
    join public.member_cases c on c.id = visible.case_id
    cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
   where private.chapter_case_readable(c)
     and (p_after is null or c.id > p_after)
     and (
       (p_bucket = 'due' and next_deadline.days >= 0 and next_deadline.days < lookahead)
       or (p_bucket = 'overdue' and next_deadline.days < 0
         and (p_kind is null or coalesce(next_deadline.deadline_kind, 'case') = p_kind))
     )
   order by c.id
   limit 51;
end;
$function$;

alter function public.casework_dashboard_deadline_cases(text, text, uuid) owner to postgres;
revoke all on function public.casework_dashboard_deadline_cases(text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.casework_dashboard_deadline_cases(text, text, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.get_compass_staff_data_context(p_topics text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  chapter text;
  topics text[];
  data jsonb;
  part jsonb;
  tally jsonb;
  snapshot jsonb;
  snapshot_read boolean;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  -- The Compass organization: the quota organization the dispatch gate binds.
  org := private.member_organization_for(caller);
  chapter := private.current_member_chapter();
  if org is null
     or not (
       private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
       or private.actor_has_chapter_staff_role(caller, chapter)
     ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.staff_data_answers') then
    raise exception 'staff data answers are turned off' using errcode = '55000';
  end if;
  data := '{}'::jsonb;
  snapshot_read := false;

  select coalesce(pg_catalog.array_agg(distinct topic order by topic), array[]::text[]) into topics
  from pg_catalog.unnest(coalesce(p_topics, array[]::text[])) topic;
  if pg_catalog.cardinality(topics) not between 1 and 5
     or not topics <@ array['caseload', 'outcomes', 'membership', 'health', 'bargaining'] then
    raise exception 'topics invalid' using errcode = '22023';
  end if;

  if 'caseload' = any(topics) then
    begin
      perform private.casework_dashboard_require_staff();
      select pg_catalog.jsonb_build_object(
        'openByStep', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'step', s.step, 'cases', s.case_count) order by s.case_count desc, s.step), '[]'::jsonb)
          from public.casework_dashboard_open_cases_by_step() s),
        'overdue', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'kind', o.kind, 'deadlines', o.deadline_count, 'cases', o.case_count,
            'oldestDaysOverdue', o.oldest_days_overdue
          ) order by o.kind), '[]'::jsonb)
          from private.casework_dashboard_next_overdue() o),
        'dueSoon', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'daysOut', d.days_out, 'deadlines', d.deadline_count, 'cases', d.case_count) order by d.days_out), '[]'::jsonb)
          from public.casework_dashboard_deadlines_due_soon() d),
        'medianDaysPerStep', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'step', m.step, 'medianDays', m.median_days, 'transitions', m.transition_count) order by m.step), '[]'::jsonb)
          from public.casework_dashboard_median_days_per_step() m)
      ) into part;
    exception when insufficient_privilege then
      part := pg_catalog.jsonb_build_object('unavailable', true);
    end;
    data := data || pg_catalog.jsonb_build_object('caseload', part);
  end if;

  if 'outcomes' = any(topics) then
    begin
      part := public.get_coordinator_kpis();
      part := pg_catalog.jsonb_build_object(
        'openCases', part -> 'openCases', 'resolved', part -> 'resolved',
        'resolutionRate', part -> 'resolutionRate', 'inArbitration', part -> 'inArbitration',
        'byStep', part -> 'byStep', 'byArticle', part -> 'byArticle');
      -- Recorded outcomes under get_coordinator_kpis' own two bounds (tenant:
      -- the caller's organization and chapter, or a case the caller holds an
      -- active grant for while staff_can_see_user admits them (20261022171901,
      -- #5748); visibility:
      -- private.casework_staff_can_access per case), reached only after that
      -- coordinator-only call succeeded. The bucket is the closed outcome
      -- vocabulary, never the summary.
      select coalesce(pg_catalog.jsonb_object_agg(counted.outcome, counted.total), '{}'::jsonb) into tally
      from (
        select outcome_row.outcome, pg_catalog.count(*) as total
        from public.member_case_outcomes outcome_row
        join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) case_row on case_row.id = outcome_row.case_id
        where (
            (case_row.organization_id = org and case_row.chapter_id = chapter)
            or (
              case_row.id in (
                select g.case_id
                from public.casework_access_grants g
                where g.grantee_user_id = (select auth.uid())
                  and g.revoked_at is null
              )
              and public.staff_can_see_user(case_row.user_id, 'coordinator')
            )
          )
          and private.casework_staff_can_read(case_row.id)
          and not private.organization_is_platform(case_row.organization_id)
        group by outcome_row.outcome
      ) counted;
      part := part || pg_catalog.jsonb_build_object('byOutcome', tally);
    exception when insufficient_privilege then
      part := pg_catalog.jsonb_build_object('unavailable', true);
    end;
    data := data || pg_catalog.jsonb_build_object('outcomes', part);
  end if;

  if 'membership' = any(topics) or 'health' = any(topics) then
    begin
      snapshot := public.get_organization_analytics_snapshot();
      snapshot_read := (snapshot ->> 'organizationId')::uuid is not distinct from org;
    exception when others then
      snapshot_read := false;
    end;
  end if;

  if 'membership' = any(topics) then
    data := data || pg_catalog.jsonb_build_object('membership', case when snapshot_read then
      pg_catalog.jsonb_build_object(
        'privacyThreshold', snapshot -> 'privacyThreshold',
        'chapters', snapshot -> 'chapters',
        'usageWindows', snapshot -> 'usageWindows')
      else pg_catalog.jsonb_build_object('unavailable', true) end);
  end if;

  if 'health' = any(topics) then
    begin
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', item ->> 'chapterId', 'label', item ->> 'chapterName',
          'memberCount', item -> 'memberCount', 'score', item -> 'score',
          'drivers', item -> 'drivers',
          'trend', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'measuredOn', point ->> 'measuredOn', 'score', point -> 'score')), '[]'::jsonb)
            from pg_catalog.jsonb_array_elements(coalesce(item -> 'trend', '[]'::jsonb)) point)
        )), '[]'::jsonb) into part
      from pg_catalog.jsonb_array_elements(coalesce(public.get_chapter_health_portfolio(), '[]'::jsonb)) item
      join public.chapters chapter on chapter.id = item ->> 'chapterId' and chapter.organization_id = org;
    exception when insufficient_privilege then
      part := null;
    end;
    data := data || pg_catalog.jsonb_build_object('health', pg_catalog.jsonb_build_object(
      'privacyThreshold', case when snapshot_read then snapshot -> 'privacyThreshold' else null end,
      'chapters', coalesce(part, '[]'::jsonb),
      'series', case when snapshot_read then snapshot -> 'series' else '[]'::jsonb end,
      'chapterLabels', case when snapshot_read then (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', chapter_row ->> 'id', 'label', chapter_row ->> 'label')), '[]'::jsonb)
        from pg_catalog.jsonb_array_elements(coalesce(snapshot -> 'chapters', '[]'::jsonb)) chapter_row
      ) else '[]'::jsonb end,
      'engagementCounts', case when snapshot_read then snapshot -> 'engagementCounts' else '[]'::jsonb end,
      'unavailable', part is null and not snapshot_read));
  end if;

  if 'bargaining' = any(topics) then
    -- Status counts over the workspaces the caller could read: the
    -- casework_bargaining_*_staff policy predicate (chapter staff of the
    -- workspace's chapter), applied explicitly. Titles and bodies are never read.
    select pg_catalog.jsonb_build_object(
      'workspacesByStatus', coalesce((
        select pg_catalog.jsonb_object_agg(counted.status, counted.total)
        from (
          select workspace.status, pg_catalog.count(*) as total
          from public.casework_bargaining_workspaces workspace
          where workspace.organization_id = org
            and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          group by workspace.status
        ) counted), '{}'::jsonb),
      'proposalsBySideAndStatus', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'side', counted.side, 'status', counted.status, 'proposals', counted.total)
          order by counted.side, counted.status)
        from (
          select proposal.side, proposal.status, pg_catalog.count(*) as total
          from public.casework_bargaining_proposals proposal
          join public.casework_bargaining_workspaces workspace
            on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
          where proposal.organization_id = org
            and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          group by proposal.side, proposal.status
        ) counted), '[]'::jsonb),
      'responsesDueWithin7Days', (
        select pg_catalog.count(*)
        from public.casework_bargaining_proposals proposal
        join public.casework_bargaining_workspaces workspace
          on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
        where proposal.organization_id = org
          and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          and proposal.status in ('proposed', 'countered')
          and proposal.response_due_at >= pg_catalog.now()
          and proposal.response_due_at < pg_catalog.now() + interval '7 days'),
      'responsesOverdue', (
        select pg_catalog.count(*)
        from public.casework_bargaining_proposals proposal
        join public.casework_bargaining_workspaces workspace
          on workspace.id = proposal.workspace_id and workspace.organization_id = proposal.organization_id
        where proposal.organization_id = org
          and private.member_has_chapter_staff_grant(workspace.chapter_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          and proposal.status in ('proposed', 'countered')
          and proposal.response_due_at < pg_catalog.now())
    ) into part;
    data := data || pg_catalog.jsonb_build_object('bargaining', part);
  end if;

  return pg_catalog.jsonb_build_object('organization_id', org, 'topics', pg_catalog.to_jsonb(topics), 'data', data);
end;
end;
$function$;

-- Grants are unchanged by create or replace. A function the account-lifecycle
-- trigger surface reaches keeps a current receipt; absent receipts stay absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = 'public.get_compass_staff_data_context(text[])'::regprocedure
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

-- Refresh the exposed RPC shape and its new drill-down route on commit.
notify pgrst, 'reload schema';

commit;

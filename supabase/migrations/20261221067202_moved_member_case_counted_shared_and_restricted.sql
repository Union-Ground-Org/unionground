-- BUG-UNIONGROUND-DESK-FIGURES-MISS-A-MOVED-MEMBERS-CASE-20261224 (#16112), lines 1 to 3, and
-- BUG-UNIONGROUND-SHARED-CASE-MISSING-FROM-THE-DESK-LIST-AND-FIGURES-20261224 (#16153).
--
-- 20261221034050 leaves a case with its own chapter when the member moves to
-- another chapter of the union. Four functions still asked about the member:
-- 1. public.get_coordinator_kpis and public.get_coordinator_desk_trends count
--    the cases the desk's list shows, a moved member's case included.
-- 2. private.casework_require_case_access_grantee lets a coordinator of the
--    case's own chapter be given a restricted case whichever chapter its
--    member has open, or none. It refuses a grant that would open nothing.
--    Undoing a revoked grant asks the same.
-- 3. private.casework_may_manage_case_access lets a coordinator over a group
--    restrict or share the case of a member who left the chapter, as the
--    chapter's own coordinator could already.
-- 4. A case shared from another chapter stood in the desk's list and figures
--    only while its member had a chapter of the coordinator's union open.
--    public.list_coordinator_cases, the two figures above and
--    public.casework_dashboard_median_days_per_step now ask about the case. The
--    dashboard's tiles (private.casework_dashboard_open_cases) get the same
--    condition in 20261221067103.
-- Schema only: no row is read or written, and signatures, owners and grants are
-- unchanged. It follows 20261221067108, whose get_coordinator_kpis and
-- list_coordinator_cases it carries; undo this file before that one.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.routine, ', ') into changed
  from (values
    ('public.get_coordinator_kpis()', 'aecb28088833c5c79b1189cfc861e5a0'),
    ('public.get_coordinator_desk_trends(text, integer)', 'cc4fc435040bf1ce1304b92e9e74ed65'),
    ('public.list_coordinator_cases(text, date, uuid, integer)', '0cb0bba671ac58a3e44f492240df5cf6'),
    ('public.casework_dashboard_median_days_per_step()', 'bda26946cbee13260fa317e71b083f61'),
    ('private.casework_require_case_access_grantee(uuid, uuid)', '0b9a8d0ee2d172561aa41e9f5fb68518'),
    ('private.casework_may_manage_case_access(uuid)', '7b9654165e721a180bbda4cecb68dd16')
  ) expected(routine, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.routine)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5;
  if changed is not null then
    raise exception 'reviewed predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

CREATE OR REPLACE FUNCTION public.get_coordinator_kpis()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  open_cases integer;
  due_week integer;
  in_arb integer;
  resolved_cases integer;
  open_ids jsonb;
  due_ids jsonb;
  arb_ids jsonb;
  resolved_ids jsonb;
  org uuid;
  group_chapter text;
  week_key text;
  by_step jsonb;
  by_article jsonb;
  floor_size integer;
begin
  if caller is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(private.current_member_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- Caller-only and chapter/organization authority is projected once.
  with active_grants as materialized (
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = (select auth.uid())
      and g.revoked_at is null
  ),
  union_organizations as materialized (
    select o.id from public.organizations o
    where private.organization_is_union(o.id)
  ),
  -- #14597: member_cases is read in this one step, joined to nothing, so no
  -- plan can scan it once per union organization; tenant applies the union
  -- organization bound to the rows kept here.
  tenant_cases as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id,
      c.steward_user_id, c.coordinator_user_id, c.is_restricted,
      c.status, c.step, c.articles, c.deadline, c.time_zone
    from public.member_cases c
    where (select private.mfa_satisfied())
      and c.chapter_id is not null
      and (
        (c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        -- #16153: a shared case, whichever chapter its member has open.
        or (c.id in (select case_id from active_grants)
          and private.coordinator_covers_case(c))
      )
  ),
  tenant as materialized (
    select t.* from tenant_cases t
    where t.organization_id in (select id from union_organizations)
  ),
  -- The canonical exceptional path only depends on this caller-wide fact,
  -- the chapter-wide unassigned status, and the row's own identity mark.
  actor_scope as materialized (
    select exists (
      select 1
      from private.steward_assignment_scopes(caller, null) scope
      where scope.user_id = caller and not scope.legacy_chapter_coverage
    ) as has_scoped_assignment
  ),
  chapter_scope as materialized (
    select chapters.chapter_id,
      private.actor_has_chapter_staff_role(caller, chapters.chapter_id) as staff,
      private.organization_steward_unassigned(caller, chapters.chapter_id) as unassigned_steward,
      private.actor_role_covers_member(caller, chapters.chapter_id, 'coordinator', null, true) as whole_chapter,
      coalesce((select p.steward_grievances from private.chapter_access_policies p
        where p.chapter_id = chapters.chapter_id), true) as steward_grievances
    from (select distinct chapter_id from tenant) chapters
  ),
  organization_scope as materialized (
    select organizations.organization_id,
      private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight,
      private.has_organization_role(organizations.organization_id, array['admin','vp']) as restricted_oversight
    from (select distinct organization_id from tenant) organizations
  ),
  access as materialized (
    select t.*, chapter_scope.steward_grievances, chapter_scope.unassigned_steward,
      (chapter_scope.staff
        and (t.steward_user_id = caller or t.coordinator_user_id = caller or organization_scope.oversight
          -- #16112: private.coordinator_covers_case, so a case stays counted when
          -- its member left the chapter. For a member of the union it comes to
          -- the whole chapter, asked once above, or to the unit test in base
          -- below; a shared case and one of somebody who left ask the rule itself.
          or case when t.organization_id = (select private.current_member_organization())
              and t.id not in (select case_id from active_grants)
              and exists (select 1 from public.organization_memberships union_member
                where union_member.organization_id = t.organization_id
                  and union_member.user_id = t.user_id and union_member.status = 'active')
            then chapter_scope.whole_chapter
            else private.coordinator_covers_case(t.case_row) end)
        and (not t.is_restricted or t.steward_user_id = caller or t.coordinator_user_id = caller
          or organization_scope.restricted_oversight or t.id in (select case_id from active_grants))) as direct_access
    from tenant t
    join chapter_scope on chapter_scope.chapter_id = t.chapter_id
    join organization_scope on organization_scope.organization_id = t.organization_id
  ),
  base as materialized (
    select t.id, t.status, t.step, t.articles, t.deadline, t.time_zone
    from access t
    where case
      when t.unassigned_steward is false
        and not (select has_scoped_assignment from actor_scope)
        -- Look up this case's primary key instead of scanning marks from other chapters.
        and (select privacy.case_id from private.case_identity_privacy privacy where privacy.case_id = t.id) is null
        then (t.case_row).learning_undone_at is null
      else private.case_scope_and_identity_allowed(t.case_row)
    end
      and case when t.direct_access then true else (
        t.organization_id = (select private.current_member_organization())
        and (
          (private.role_covers_case(caller, 'coordinator', t.chapter_id, t.user_id)
            and (not t.is_restricted or t.coordinator_user_id = caller
              or t.id in (select case_id from active_grants)))
          or (t.user_id <> caller and not t.is_restricted and t.steward_grievances
            and private.chapter_grievance_steward_scope(t.chapter_id, t.user_id))
        )
      ) end
  )
  select
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'), '[]'::jsonb),
    -- #15888: due by the deadline the case runs to next, an open step's or its
    -- own date (the shared rule since #10235).
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where case when b.status = 'active' then
      (select next_deadline.days between 0 and 6
       from private.case_next_deadline(b.id, b.deadline, b.time_zone) next_deadline) end), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'
      and (b.step ~* 'arb' or b.step = 'Step 4')), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'resolved'), '[]'::jsonb),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('step', s.step, 'count', s.n) order by s.n desc, s.step), '[]'::jsonb)
     from (
       select step, pg_catalog.count(*) as n
       from base
       where status = 'active'
       group by step
     ) s),
    (select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('articles', a.articles, 'count', a.n) order by a.n desc, a.articles), '[]'::jsonb)
     from (
       select articles, pg_catalog.count(*) as n
       from base
       where status = 'active' and articles <> ''
       group by articles
     ) a)
  into open_ids, due_ids, arb_ids, resolved_ids, by_step, by_article
  from base b;

  -- #13913: a count under the organization's small-group floor is not
  -- released (null, never 0); the rate only when both of its counts are.
  floor_size := private.organization_limit(private.current_member_organization(), 'limits.analytics.anonymity_floor');
  -- #13932: a count at or over the floor is released only when the
  -- partition-D guard (private.pulse_release_safe) accepts its set of case ids
  -- in the partition the Coordinator desk trends key the same figure counted
  -- now by (desk-coordinator-<figure>-now:<Monday of this week in the group's
  -- zone>), so the header, tiles, Dashboards tab and the trends release or
  -- withhold one figure together and a one-person change (26, then 27) is
  -- withheld in both. Resolved here counts every resolved case, not those
  -- resolved in a period, so it keeps its own partition in that family
  -- (desk-coordinator-resolved-now). Without a known organization the key is
  -- null and the guard refuses.
  org := private.current_member_organization();
  group_chapter := private.current_member_chapter();
  if org is not null and exists (select 1 from public.organizations o where o.id = org) then
    if group_chapter is not null and not exists (
      select 1 from public.chapters chapter where chapter.id = group_chapter and chapter.organization_id = org
    ) then
      group_chapter := null;
    end if;
    week_key := 'now:' || pg_catalog.date_trunc('week',
      private.local_day(private.group_time_zone(org, group_chapter), pg_catalog.now())::timestamp)::date::text;
  end if;
  open_cases := pg_catalog.jsonb_array_length(open_ids);
  if open_cases < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_ids), 'desk-coordinator-openCases-' || week_key) then
    open_cases := null;
  end if;
  due_week := pg_catalog.jsonb_array_length(due_ids);
  if due_week < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_ids), 'desk-coordinator-dueThisWeek-' || week_key) then
    due_week := null;
  end if;
  in_arb := pg_catalog.jsonb_array_length(arb_ids);
  if in_arb < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(arb_ids), 'desk-coordinator-inArbitration-' || week_key) then
    in_arb := null;
  end if;
  resolved_cases := pg_catalog.jsonb_array_length(resolved_ids);
  if resolved_cases < floor_size
    or not private.pulse_release_safe(org, pg_catalog.jsonb_build_array(resolved_ids), 'desk-coordinator-resolved-' || week_key) then
    resolved_cases := null;
  end if;
  return pg_catalog.jsonb_build_object(
    'openCases', open_cases,
    'dueThisWeek', due_week,
    'countsStepDeadlines', true,
    'inArbitration', in_arb,
    'resolved', resolved_cases,
    'resolutionRate', case when open_cases is null or resolved_cases is null
        or open_cases + resolved_cases = 0 then null
      else pg_catalog.round(100.0 * resolved_cases / (open_cases + resolved_cases)) end,
    'floor', floor_size,
    'byStep', by_step,
    'byArticle', by_article);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_coordinator_desk_trends(p_unit text DEFAULT 'month'::text, p_periods integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  zone text;
  floor_size integer;
  case_ids uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  open_set jsonb; due_set jsonb; arbitration_set jsonb; resolved_set jsonb;
  resolved_figure jsonb;
  open_figure jsonb;
begin
  if caller is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(private.current_member_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if org is null or caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(org, caller_chapter);
  floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');

  -- The KPI read's case set, CTE for CTE (20261203024031).
  with active_grants as materialized (
    select g.case_id
    from public.casework_access_grants g
    where g.grantee_user_id = (select auth.uid())
      and g.revoked_at is null
  ),
  union_organizations as materialized (
    select o.id from public.organizations o
    where private.organization_is_union(o.id)
  ),
  -- #14603: member_cases is read in this one step, joined to nothing, so no
  -- plan can scan it once per union organization; tenant applies the union
  -- organization bound to the rows kept here.
  tenant_cases as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id,
      c.steward_user_id, c.coordinator_user_id, c.is_restricted,
      c.status, c.step, c.articles, c.deadline, c.time_zone
    from public.member_cases c
    where (select private.mfa_satisfied())
      and c.chapter_id is not null
      and (
        (c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        -- #16153: a shared case, whichever chapter its member has open.
        or (c.id in (select case_id from active_grants)
          and private.coordinator_covers_case(c))
      )
  ),
  tenant as materialized (
    select t.* from tenant_cases t
    where t.organization_id in (select id from union_organizations)
  ),
  actor_scope as materialized (
    select exists (
      select 1
      from private.steward_assignment_scopes(caller, null) scope
      where scope.user_id = caller and not scope.legacy_chapter_coverage
    ) as has_scoped_assignment
  ),
  chapter_scope as materialized (
    select chapters.chapter_id,
      private.actor_has_chapter_staff_role(caller, chapters.chapter_id) as staff,
      private.organization_steward_unassigned(caller, chapters.chapter_id) as unassigned_steward,
      private.actor_role_covers_member(caller, chapters.chapter_id, 'coordinator', null, true) as whole_chapter,
      coalesce((select p.steward_grievances from private.chapter_access_policies p
        where p.chapter_id = chapters.chapter_id), true) as steward_grievances
    from (select distinct chapter_id from tenant) chapters
  ),
  organization_scope as materialized (
    select organizations.organization_id,
      private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight,
      private.has_organization_role(organizations.organization_id, array['admin','vp']) as restricted_oversight
    from (select distinct organization_id from tenant) organizations
  ),
  access as materialized (
    select t.*, chapter_scope.steward_grievances, chapter_scope.unassigned_steward,
      (chapter_scope.staff
        and (t.steward_user_id = caller or t.coordinator_user_id = caller or organization_scope.oversight
          -- #16112: private.coordinator_covers_case, so a case stays counted when
          -- its member left the chapter. For a member of the union it comes to
          -- the whole chapter, asked once above, or to the unit test in base
          -- below; a shared case and one of somebody who left ask the rule itself.
          or case when t.organization_id = (select private.current_member_organization())
              and t.id not in (select case_id from active_grants)
              and exists (select 1 from public.organization_memberships union_member
                where union_member.organization_id = t.organization_id
                  and union_member.user_id = t.user_id and union_member.status = 'active')
            then chapter_scope.whole_chapter
            else private.coordinator_covers_case(t.case_row) end)
        and (not t.is_restricted or t.steward_user_id = caller or t.coordinator_user_id = caller
          or organization_scope.restricted_oversight or t.id in (select case_id from active_grants))) as direct_access
    from tenant t
    join chapter_scope on chapter_scope.chapter_id = t.chapter_id
    join organization_scope on organization_scope.organization_id = t.organization_id
  ),
  base as materialized (
    select t.id, t.status, t.step, t.articles, t.deadline, t.time_zone
    from access t
    where case
      when t.unassigned_steward is false
        and not (select has_scoped_assignment from actor_scope)
        and (select privacy.case_id from private.case_identity_privacy privacy where privacy.case_id = t.id) is null
        then (t.case_row).learning_undone_at is null
      else private.case_scope_and_identity_allowed(t.case_row)
    end
      and case when t.direct_access then true else (
        t.organization_id = (select private.current_member_organization())
        and (
          (private.role_covers_case(caller, 'coordinator', t.chapter_id, t.user_id)
            and (not t.is_restricted or t.coordinator_user_id = caller
              or t.id in (select case_id from active_grants)))
          or (t.user_id <> caller and not t.is_restricted and t.steward_grievances
            and private.chapter_grievance_steward_scope(t.chapter_id, t.user_id))
        )
      ) end
  )
  select coalesce(pg_catalog.array_agg(b.id), '{}'::uuid[]) into case_ids from base b;

  -- One id set per figure and period; null where the period is unavailable.
  select pg_catalog.array_agg(case when p.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || p.end_day::text end order by p.ordinal),
    pg_catalog.array_agg(p_unit || ':' || p.start_day::text order by p.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', p.start_day, 'end', p.end_day) order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.due_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.arbitration_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by p.ordinal)
  into at_keys, unit_keys, periods, open_set, due_set, arbitration_set, resolved_set
  from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = p.ordinal;

  scope := 'desk-coordinator-%s-';
  open_figure := private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'openCases'), 'count', 'down', at_keys, open_set, floor_size);
  resolved_figure := private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'resolved'), 'count', 'up', unit_keys, resolved_set, floor_size);
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'openCases', open_figure,
      'dueThisWeek', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'dueThisWeek'), 'count', 'down', at_keys, due_set, floor_size),
      'inArbitration', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'inArbitration'), 'count', 'down', at_keys, arbitration_set, floor_size),
      'resolved', resolved_figure,
      'resolutionRate', private.staff_desk_trend_rate(resolved_figure, open_figure)));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_coordinator_cases(p_focus text DEFAULT 'all'::text, p_after_deadline date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 200), 1), 200);
  due_ids uuid[] := '{}'::uuid[];
begin
  if (select auth.uid()) is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if p_focus not in ('all', 'due', 'arbitration') then
    raise exception 'unknown focus' using errcode = '22023';
  end if;
  -- #15888: due by the deadline a case runs to next, an open step's or its own.
  -- The ids only narrow the rows this read may already return.
  if p_focus = 'due' then
    due_ids := private.coordinator_due_case_ids();
  end if;

  -- Tenant bound copied from private.casework_dashboard_open_cases
  -- (20260917142000) / public.get_coordinator_kpis (PR #2171) and MUST stay
  -- in sync with both. Applied before the remaining focus and keyset
  -- predicates so the RLS-visible read visits another chapter's case only
  -- when the caller holds an active grant for it and the case is theirs to
  -- work (private.coordinator_covers_case, #16153). Due window is seven days
  -- inclusive of today (#8568).
  -- #10112: the same rows as the single OR form, as two disjoint branches.
  -- Branch one is the caller's own chapter. Its equalities are leakproof, so
  -- PostgreSQL MAY apply them before the row-security policies and evaluate
  -- the policies on that chapter's active cases only (it did on a
  -- disposable database; leakproofness permits this order, no plan is
  -- forced). In the OR form it could not. Branch two is the grant
  -- branch (the same grant set, tested as an array below) minus the rows
  -- branch one already returns ("is not true": a null chapter or
  -- organization leaves branch one empty, exactly as it left the OR's first
  -- arm not true). Same policies, same order, same page limit and keyset.
  return query
  select c.*
  from (
    select c.*
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.chapter_id is not null
      and c.organization_id = (select private.current_member_organization())
      and c.chapter_id = (select private.current_member_chapter())
      and (p_focus <> 'due' or c.id = any(due_ids))
      and (p_focus <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
      and (
        p_after_id is null
        or (p_after_deadline is not null and (
          c.deadline > p_after_deadline
          or (c.deadline = p_after_deadline and c.id > p_after_id)
          or c.deadline is null))
        or (p_after_deadline is null and c.deadline is null and c.id > p_after_id)
      )
    union all
    -- The caller's open grants as one array, computed once: c.id = any(...)
    -- is leakproof, so PostgreSQL may apply it before the policies (it did on
    -- the disposable database), which c.id in (...) does not allow.
    -- No grant gives an empty array and no row, as the IN gave none.
    select c.*
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.chapter_id is not null
      and c.id = any(array(
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = (select auth.uid())
          and g.revoked_at is null
      ))
      and private.coordinator_covers_case_id(c.id)
      and private.casework_staff_can_access(c.id)
      and (c.organization_id = (select private.current_member_organization())
        and c.chapter_id = (select private.current_member_chapter())) is not true
      and (p_focus <> 'due' or c.id = any(due_ids))
      and (p_focus <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
      and (
        p_after_id is null
        or (p_after_deadline is not null and (
          c.deadline > p_after_deadline
          or (c.deadline = p_after_deadline and c.id > p_after_id)
          or c.deadline is null))
        or (p_after_deadline is null and c.deadline is null and c.id > p_after_id)
      )
  ) c
  order by c.deadline asc nulls last, c.id asc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_dashboard_median_days_per_step()
 RETURNS TABLE(step text, median_days numeric, transition_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.casework_dashboard_require_staff();
  return query
  with candidates as (
    select transition.case_id,
      (transition.organization_id = (select private.current_member_organization())
        and transition.chapter_id = (select private.current_member_chapter())) as in_chapter
    from public.casework_step_transitions transition
    where transition.created_at >= pg_catalog.now() - interval '90 days'
  ),
  -- Deduplicate before applying the staff predicate. An inlined visibility
  -- filter can otherwise run once per qualifying transition.
  recent_cases as materialized (
    select candidates.case_id, pg_catalog.bool_or(candidates.in_chapter) as in_chapter
    from candidates
    where candidates.in_chapter
      or candidates.case_id in (
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = (select auth.uid())
          and g.revoked_at is null
      )
    group by candidates.case_id
  ),
  visible as materialized (
    select c.id as case_id, c.created_at as opened_at
    from recent_cases
    join public.member_cases c on c.id = recent_cases.case_id
    -- #16153: a shared case, whichever chapter its member has open.
    where (recent_cases.in_chapter or private.coordinator_covers_case(c))
      and (private.chapter_case_staff_readable(c)
        or (c.organization_id is null and private.current_member_organization() is null))
      and private.casework_staff_can_read(c.id)
      and not private.organization_is_platform(c.organization_id)
  ),
  history as (
    select
      transition.case_id,
      transition.from_step,
      transition.created_at,
      visible.opened_at,
      lag(transition.created_at) over (
        partition by transition.case_id
        order by transition.created_at, transition.id
      ) as entered_at
    from public.casework_step_transitions transition
    join visible on visible.case_id = transition.case_id
  ),
  measured as (
    select
      history.from_step,
      extract(epoch from (
        history.created_at - coalesce(history.entered_at, history.opened_at)
      )) / 86400.0 as days_in_step
    from history
    where history.created_at >= pg_catalog.now() - interval '90 days'
  )
  select
    measured.from_step,
    pg_catalog.round(
      (pg_catalog.percentile_cont(0.5) within group (order by measured.days_in_step))::numeric,
      2
    ),
    pg_catalog.count(*)
  from measured
  group by measured.from_step
  order by pg_catalog.count(*) desc, measured.from_step asc;
end;
$function$
;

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
  -- #16112: whoever coordinates the case's own chapter and has its union open reads it through the
  -- grant (private.coordinator_covers_case), whichever chapter the member has open, or none.
  if private.member_organization_for(p_grantee_user_id) = v_case.organization_id
     and private.role_covers_case(p_grantee_user_id, 'coordinator', v_case.chapter_id, v_case.user_id)
  then return; end if;
  -- Anybody else reads the case only through staff_can_see_user's organization branch: the
  -- grantee's active organization is the organization of the member's profile chapter, and the
  -- grantee is a coordinator of that organization or of that chapter. Otherwise the grant would be
  -- saved and still open nothing.
  v_member_org := (select ch.organization_id from public.member_profiles mp join public.chapters ch on ch.id = mp.chapter_id
                    where mp.id = v_case.user_id);
  if v_member_org is null
     -- #15854: a grant opens a case only for a coordinator who still reaches its member.
     or not private.coordinator_reaches_person(p_grantee_user_id, v_case.user_id)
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

CREATE OR REPLACE FUNCTION private.casework_may_manage_case_access(p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.member_cases c
    where c.id = p_case_id
      and private.casework_staff_can_access(c.id)
      and (private.member_has_chapter_staff_grant(c.chapter_id, array['coordinator'])
           or private.has_organization_role(c.organization_id, array['coordinator','admin','vp'])
           -- #16112: also a group's coordinator, after the member left the case's chapter.
           or (c.organization_id = private.current_member_organization()
               and private.role_covers_case((select auth.uid()), 'coordinator', c.chapter_id, c.user_id))));
$function$;

notify pgrst, 'reload schema';
commit;

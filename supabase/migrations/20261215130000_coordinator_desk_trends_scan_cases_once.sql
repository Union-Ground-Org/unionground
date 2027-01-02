-- PERF-UNIONGROUND-COORDINATOR-DESK-TRENDS-SCANS-CASES-ONCE-PER-ORGANIZATION-20261218
-- (#14603): public.get_coordinator_desk_trends copied the case set of
-- public.get_coordinator_kpis, CTE for CTE, including its tenant step, which
-- bounded member_cases by `c.organization_id in (select id from
-- union_organizations)` beside the caller's chapter and grant bounds. The
-- planner pulls that IN up into a semi join between member_cases and the
-- union organizations, and when it underestimates the union organizations it
-- plans a Nested Loop whose inner side is a full sequential scan of
-- member_cases, so the read scanned every case once per union organization.
-- 20261215120000 (#14597) fixed the same step in get_coordinator_kpis; this
-- applies the same split here.
--
-- member_cases is now read in a step of its own (tenant_cases, MATERIALIZED
-- so it is never inlined back into a join) that is joined to nothing: its
-- bounds are the caller's chapter and grant bounds, unchanged, and every
-- subquery left in it sits inside the OR or is an InitPlan, neither of which
-- the planner turns into a join. The union-organization bound is then applied
-- to the rows that step kept, so whatever join the planner picks for it runs
-- over the materialized rows, never over member_cases. Periods, figures, case
-- sets, refusals, the floor, the partition-D guard, the read admission, the
-- security header, the comment and the grants are unchanged; only the order
-- in which the same conjunctive bounds are applied moves.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
begin
  -- 20261211041500_staff_desk_trends.sql, as installed.
  if pg_catalog.to_regprocedure('public.get_coordinator_desk_trends(text,integer)') is null
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_coordinator_desk_trends(text,integer)'::pg_catalog.regprocedure))
      is distinct from '7d4a2ec7ffd32f9f89170e6371a92ef3' then
    raise exception 'unreviewed predecessor: public.get_coordinator_desk_trends(text,integer)' using errcode = '55000';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p
      where p.oid = 'public.get_coordinator_desk_trends(text,integer)'::pg_catalog.regprocedure
        and p.proconfig is distinct from array['search_path=""']) then
    raise exception 'unreviewed predecessor settings' using errcode = '55000';
  end if;
end;
$predecessors$;

-- public.get_coordinator_desk_trends(text, integer): from
-- 20261211041500_staff_desk_trends.sql as installed (pg_get_functiondef);
-- only the tenant CTE is split in two (tenant_cases, then tenant).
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
  with coordinator_members as materialized (
    select private.staff_visible_member_ids('coordinator') as id
  ),
  active_grants as materialized (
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
        or (c.id in (select case_id from active_grants)
          and c.user_id in (select id from coordinator_members))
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
      coalesce((select p.steward_grievances from private.chapter_access_policies p
        where p.chapter_id = chapters.chapter_id), true) as steward_grievances
    from (select distinct chapter_id from tenant) chapters
  ),
  organization_scope as materialized (
    select organizations.organization_id,
      private.has_organization_role(organizations.organization_id, array['advisor','admin','vp']) as oversight
    from (select distinct organization_id from tenant) organizations
  ),
  access as materialized (
    select t.*, chapter_scope.steward_grievances, chapter_scope.unassigned_steward,
      (chapter_scope.staff
        and (t.steward_user_id = caller or t.coordinator_user_id = caller
          or t.user_id in (select id from coordinator_members) or organization_scope.oversight)
        and (not t.is_restricted or t.steward_user_id = caller or t.coordinator_user_id = caller
          or organization_scope.oversight or t.id in (select case_id from active_grants))) as direct_access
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
          (private.actor_role_covers_member(caller, t.chapter_id, 'coordinator', t.user_id, true)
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

-- The predecessor's grants, exactly: signed-in callers only.
revoke all on function public.get_coordinator_desk_trends(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_coordinator_desk_trends(text, integer) to authenticated;

-- Refresh only the reviewed hash of the function changed here (the account
-- lifecycle surface lists no row for it today; the inventory check stays exact).
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name='public'
  and pg_catalog.split_part(object_name,'(',1) = 'get_coordinator_desk_trends'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;

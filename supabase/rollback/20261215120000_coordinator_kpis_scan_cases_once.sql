-- Restore public.get_coordinator_kpis() exactly as
-- 20261211074500_coordinator_kpis_change_guard.sql left it, undoing
-- 20261215120000_coordinator_kpis_scan_cases_once.sql (#14597). No table,
-- policy or data was changed by that migration, so this is the whole undo.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $verify$
begin
  -- Refuse to undo anything but the definition 20261215120000 installed.
  if pg_catalog.to_regprocedure('public.get_coordinator_kpis()') is null
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_coordinator_kpis()'::pg_catalog.regprocedure))
      is distinct from '5560a955b13287804d8254946ffb8332' then
    raise exception 'unreviewed drift before #14597 rollback' using errcode = '55000';
  end if;
end;
$verify$;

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
  tenant as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id,
      c.steward_user_id, c.coordinator_user_id, c.is_restricted,
      c.status, c.step, c.articles, c.deadline, c.time_zone
    from public.member_cases c
    where (select private.mfa_satisfied())
      and c.organization_id in (select id from union_organizations)
      and c.chapter_id is not null
      and (
        (c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        or (c.id in (select case_id from active_grants)
          and c.user_id in (select id from coordinator_members))
      )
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
        -- Look up this case's primary key instead of scanning marks from other chapters.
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
  select
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(b.id) filter (where b.status = 'active'
      and b.deadline is not null
      and b.deadline between private.local_day(b.time_zone, pg_catalog.now()) and private.local_day(b.time_zone, pg_catalog.now()) + 6), '[]'::jsonb),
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

-- The predecessor's grants, exactly: signed-in callers only.
revoke all on function public.get_coordinator_kpis() from public, anon, authenticated, service_role;
grant execute on function public.get_coordinator_kpis() to authenticated;

-- Refresh only the reviewed hash of the function restored here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name='public'
  and pg_catalog.split_part(object_name,'(',1) = 'get_coordinator_kpis'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_coordinator_kpis()'::pg_catalog.regprocedure))
      is distinct from 'c994b1d664b5826e2201688929026fea' then
    raise exception 'rollback did not restore the 20261211074500 definition' using errcode = '55000';
  end if;
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;

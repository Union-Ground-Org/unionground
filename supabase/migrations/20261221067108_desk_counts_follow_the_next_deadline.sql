-- BUG-UNIONGROUND-OVERDUE-COUNTS-SKIP-STEP-DEADLINES-20261224 (#15888), the
-- Advisor's and the Grievance coordinator's parts (the President's is #15823), and
-- BUG-UNIONGROUND-ADVISOR-MEMBER-COUNT-VANISHES-WHEN-ONE-PERSON-JOINS-20261224 (#15883).
--
-- A case runs to its next deadline, an open step's or its own date, whichever
-- comes first (private.case_next_deadline, #10235). Three desk reads looked at
-- the case's own date only, so a missed step read as "Every open case is within
-- its deadline."
--   * public.get_advisor_overview: the overdue count.
--   * public.get_coordinator_kpis: due this week.
--   * private.staff_desk_case_trends: due this week in the Coordinator's trend,
--     for earlier periods too, from the step deadlines' recorded history.
--   * public.list_coordinator_cases: the list behind that figure.
-- The two desk answers say so with countsStepDeadlines, so the website shows its
-- "steps are not counted yet" sentence only until this is in place.
-- A due-this-week figure an organization already released can read Hidden
-- afterwards: a few cases more or fewer than the released set are what
-- private.pulse_release_safe holds back. This week's returns with the next
-- week; an earlier period can stay Hidden. No released figure is reset for it.
--
-- #15883: public.get_advisor_desk_trends
-- gives an Advisor who can open the members' names (private.advisor_reaches_chapter,
-- the test behind "Roles in the local") the current member count, from the
-- small-group floor up. An Advisor limited to a unit or committee, an Admin and
-- every other figure keep the guard against one-person changes.
-- Everything else in the five functions is their last definition; grants and
-- floors stay.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef prints a table type with or without its schema, by the
-- session's search_path. The live apply runs with an empty one, so both do.
set local search_path = '';

do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.get_advisor_overview()'))
     is distinct from '583a13e3278717e75eada091472ccefa' then
    raise exception 'unreviewed predecessor: public.get_advisor_overview()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.get_coordinator_kpis()'))
     is distinct from 'a74b54b00cf9d5df14149b53c3f6d8b0' then
    raise exception 'unreviewed predecessor: public.get_coordinator_kpis()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.list_coordinator_cases(text,date,uuid,integer)'))
     is distinct from 'f6a673b89dc378c4df7981beb0184031' then
    raise exception 'unreviewed predecessor: public.list_coordinator_cases(text,date,uuid,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('private.staff_desk_case_trends(uuid[],text,text,integer,timestamptz)'))
     is distinct from 'abed05c28dba926779739f86f6c9a575' then
    raise exception 'unreviewed predecessor: private.staff_desk_case_trends(uuid[],text,text,integer,timestamptz)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure('public.get_advisor_desk_trends(text,integer)'))
     is distinct from '7371c2e2c56aabbab1c23d065f7f0992' then
    raise exception 'unreviewed predecessor: public.get_advisor_desk_trends(text,integer)' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Which of the caller's queue is due within seven days, today included. Ids
-- only, over the same tenant bound as the queue; public.list_coordinator_cases
-- still returns only rows the caller's own access admits.
create function private.coordinator_due_case_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.array_agg(c.id), '{}'::uuid[])
  from public.member_cases c
  cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
  where (select public.member_has_role(array['coordinator']))
    and c.status = 'active'
    and ((c.organization_id = (select private.current_member_organization())
        and c.chapter_id = (select private.current_member_chapter()))
      or c.id in (
        select g.case_id from public.casework_access_grants g
        where g.grantee_user_id = (select auth.uid()) and g.revoked_at is null))
    and next_deadline.days between 0 and 6;
$function$;
revoke all on function private.coordinator_due_case_ids() from public, anon, authenticated, service_role;
grant execute on function private.coordinator_due_case_ids() to authenticated;
comment on function private.coordinator_due_case_ids() is
  '#15888: ids of the active cases in the signed-in Coordinator''s queue whose next deadline (private.case_next_deadline) is within seven days, today included. Called by public.list_coordinator_cases only, which returns just the rows the caller may read.';

CREATE OR REPLACE FUNCTION public.get_advisor_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid := private.current_member_organization();
  members_covered integer;
  open_cases integer;
  resolved_cases integer;
  overdue_cases integer;
  steward_count integer;
  organization_steward_assigned boolean := false;
  turnout jsonb;
  mfa_ok boolean := false;
  mobile_org uuid;
  elevated_org uuid;
  chapter_coverage_open boolean := false;
  caller_has_scopes boolean := false;
  staff_chapters text[] := '{}'::text[];
  coordinator_ids uuid[] := '{}'::uuid[];
begin
  if caller is null or not public.member_has_role(array['advisor', 'admin']) then
    raise exception 'advisor role required' using errcode = '42501';
  end if;
  -- A legacy advisor on an ownerless chapter resolves no organization; only a
  -- platform caller is refused, and only platform-owned rows leave the totals.
  if private.organization_is_platform(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- The selected workspace, never a NULL legacy role row, sets the scope.
  -- Keep an explicitly selected ownerless legacy chapter isolated as well.
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter
      and chapter.organization_id is not distinct from caller_org
  ) then
    raise exception 'organization or legacy chapter required' using errcode = '42501';
  end if;

  -- Caller-constant half of the staff case read. SQL CASE below stops before
  -- the coordinator and grievance branches when an elevated organization role
  -- already admits the row, which is the desk that was paying once per case.
  mfa_ok := private.mfa_satisfied();
  mobile_org := private.current_mobile_staff_organization();
  if mobile_org is not null
    and private.has_organization_role(mobile_org, array['advisor', 'admin', 'vp']) then
    elevated_org := mobile_org;
  end if;
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(chapter.id), '{}'::text[])
    into staff_chapters
  from public.chapters chapter
  where private.actor_has_chapter_staff_role(caller, chapter.id);
  select coalesce(pg_catalog.array_agg(visible.id), '{}'::uuid[])
    into coordinator_ids
  from private.staff_visible_member_ids('coordinator') visible(id);

  if caller_org is null then
    -- Retained ownerless chapters have no organization membership to join.
    select pg_catalog.count(*)
    into members_covered
    from (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p
    where p.chapter_id = caller_chapter
      and not private.chapter_belongs_to_platform(p.chapter_id);
  else
    -- The owned chapter roster uses the same active memberships as Admin.
    -- Full coverage opens for an elevated organization advisor, admin or vp
    -- admitted by the outer advisor/admin role check, or for an unscoped
    -- advisor or admin in the selected chapter. This includes active secondary
    -- memberships. A scoped caller counts only their own and visible members.
    chapter_coverage_open := coalesce(elevated_org = caller_org, false)
      or private.member_has_chapter_role(caller_chapter, array['advisor','admin']);
    select pg_catalog.count(distinct membership.user_id)
    into members_covered
    from public.member_chapter_memberships membership
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = caller_org
     and organization_membership.status = 'active'
    where membership.chapter_id = caller_chapter
      and membership.status = 'active'
      and (
        membership.user_id = caller
        or chapter_coverage_open
        or membership.user_id in (
          select private.staff_visible_member_ids(readable_role)
          from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
        )
      );
  end if;

  with base as materialized (
    select c.id, c.status, c.deadline, c.time_zone
    from public.member_cases c
    join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
    where c.organization_id is not distinct from caller_org
      and c.chapter_id = caller_chapter
      and not private.organization_is_platform(c.organization_id)
      and (
        (c.organization_id is null and caller_org is null)
        or (
          c.learning_undone_at is null
          and mfa_ok
          and case
            when c.user_id = caller then true
            when c.organization_id is not null
              and c.chapter_id is not null
              and case
                when c.user_id = caller then true
                when not caller_has_scopes
                  and not exists (
                    select 1 from private.case_identity_privacy privacy
                    where privacy.case_id = c.id
                  )
                  then true
                else private.actor_case_scope_and_identity_allowed(caller, c)
              end
              and case
                when c.chapter_id = any (staff_chapters)
                  and (
                    c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or c.user_id = any (coordinator_ids)
                  )
                  and (
                    not c.is_restricted
                    or c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                when c.organization_id = caller_org
                  and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
                  and (
                    not c.is_restricted
                    or c.coordinator_user_id = caller
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                else false
              end
              then true
            when c.user_id <> caller
              and not c.is_restricted
              and c.organization_id = caller_org
              and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
              and private.chapter_grievance_steward_scope(c.chapter_id, c.user_id)
              and private.member_case_row_visible(c)
              then true
            else false
          end
        )
      )
  )
  select
    pg_catalog.count(*) filter (where b.status = 'active'),
    pg_catalog.count(*) filter (where b.status = 'resolved'),
    -- #15888: overdue by the deadline the case runs to next, an open step's or
    -- its own date (the shared rule since #10235).
    pg_catalog.count(*) filter (where case when b.status = 'active' then
      (select next_deadline.days from private.case_next_deadline(b.id, b.deadline, b.time_zone) next_deadline) < 0 end)
  into open_cases, resolved_cases, overdue_cases
  from base b;

  -- Resolve chapter and organization grants through the same live scope
  -- projection as the staff roster. Membership in a second tenant never
  -- transfers a steward grant there. Count only active members of the
  -- selected chapter, as Admin does: an organization-wide grant held outside
  -- this chapter is not one of its stewards.
  if caller_org is not null then
    select pg_catalog.count(*) into steward_count
    from public.organization_memberships membership
    where membership.organization_id = caller_org and membership.status = 'active'
      and exists (
        select 1 from public.member_chapter_memberships chapter_membership
        where chapter_membership.user_id = membership.user_id
          and chapter_membership.chapter_id = caller_chapter
          and chapter_membership.status = 'active'
      )
      and private.organization_member_roles(membership.user_id, caller_org, caller_chapter) @> '["steward"]'::jsonb;
    -- A retained organization-backed steward assignment for this chapter is
    -- live coverage even without a chapter membership (20261113115000), so
    -- the chapter is not unstaffed. It is not one of the member stewards
    -- counted above.
    organization_steward_assigned := exists (
      select 1 from private.organization_steward_unit_assignments assignment
      join public.organization_role_grants steward_grant
        on steward_grant.organization_id = assignment.organization_id
       and steward_grant.user_id = assignment.user_id
       and steward_grant.role = 'steward'
      join public.organization_memberships assignee
        on assignee.organization_id = assignment.organization_id
       and assignee.user_id = assignment.user_id
       and assignee.status = 'active'
      where assignment.organization_id = caller_org
        and assignment.chapter_id = caller_chapter
        and assignment.role = 'steward'
    );
  else
    -- No organization-wide NULL role can be attributed to an ownerless
    -- chapter. Its exact chapter steward remains valid, including #6369.
    select pg_catalog.count(distinct r.user_id) into steward_count
    from public.member_roles r
    where r.role = 'steward' and r.chapter_id = caller_chapter;
  end if;

  select pg_catalog.jsonb_build_object(
      'title', b.title,
      'titleEs', b.title_es,
      'totalVotes', v.n,
      'quorumTarget', b.quorum_target)
  into turnout
  from public.member_ballots b
  left join lateral (
    select pg_catalog.count(*) as n
    from public.member_ballot_choices
    where ballot_id = b.id and counts_for_turnout
  ) v on true
  where (b.active = false or b.closes_at < pg_catalog.now())
    and b.organization_id is not distinct from caller_org
    and (b.chapter_id = caller_chapter or (caller_org is not null and b.chapter_id is null))
    and b.campaign_state <> 'draft'
    and not private.organization_is_platform(b.organization_id)
  order by b.closes_at desc, b.id
  limit 1;

  return pg_catalog.jsonb_build_object(
    'membersCovered', members_covered,
    'openGrievances', open_cases,
    'resolvedGrievances', resolved_cases,
    'stewardCount', steward_count,
    'coverageRatio', case when steward_count = 0 then null
      else pg_catalog.round(members_covered::numeric / steward_count) end,
    'resolutionRate', case when open_cases + resolved_cases = 0 then null
      else pg_catalog.round(100.0 * resolved_cases / (open_cases + resolved_cases)) end,
    'turnout', turnout,
    'atRisk', pg_catalog.jsonb_build_object(
      'overdueCases', overdue_cases, 'countsStepDeadlines', true,
      'unstaffed', steward_count = 0 and not organization_steward_assigned));
end;
$function$;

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
        or (c.id in (select case_id from active_grants)
          and c.user_id in (select id from coordinator_members))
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
        and (t.steward_user_id = caller or t.coordinator_user_id = caller
          or t.user_id in (select id from coordinator_members) or organization_scope.oversight)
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
  -- when the caller holds an active grant for it and staff_can_see_user
  -- admits them (20261022053100). Due window is seven days inclusive of today
  -- (#8568).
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
      and public.staff_can_see_user(c.user_id, 'coordinator')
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

CREATE OR REPLACE FUNCTION private.staff_desk_case_trends(p_case_ids uuid[], p_time_zone text, p_unit text, p_periods integer, p_at timestamptz)
returns table(ordinal integer, snapshot_unavailable boolean, period_unavailable boolean, open_ids uuid[], arbitration_ids uuid[], resolved_ids uuid[], due_ids uuid[])
language sql
stable
set search_path = ''
as $function$
  with periods as materialized (
    select p.* from private.staff_desk_trend_periods(p_time_zone, p_unit, p_periods, p_at) p
  ),
  capture as (
    select timestamptz '2026-09-17 14:30:00+00' as started_at
  ),
  cases as materialized (
    select c.id, c.created_at, c.status, c.step, c.deadline, c.time_zone
    from public.member_cases c
    where c.id = any (coalesce(p_case_ids, '{}'::uuid[]))
  ),
  states as (
    select p.ordinal, p.end_at, p.is_current, c.id as case_id,
      case
        when prior.op is not null then 'known'
        when following.op = 'INSERT' then 'absent'
        -- Created after the end: it did not exist then, even when its first
        -- captured version is a later update (a case first written by a later
        -- update, as a seed or import with capture off leaves it).
        when not p.is_current and c.created_at >= p.end_at then 'absent'
        when p.end_at <= (select started_at from capture) then 'unknown'
        when following.op = 'UPDATE' then 'known'
        when following.op is not null then 'unknown'
        else 'known'
      end as kind,
      case when prior.op is not null then prior.status
        when following.op = 'UPDATE' then following.status
        else c.status end as status,
      case when prior.op is not null then prior.step
        when following.op = 'UPDATE' then following.step
        else c.step end as step,
      case when prior.op is not null then prior.deadline
        when following.op = 'UPDATE' then following.deadline
        else c.deadline end as deadline,
      coalesce(case when prior.op is not null then prior.time_zone
        when following.op = 'UPDATE' then following.time_zone end, c.time_zone) as time_zone
    from periods p
    cross join cases c
    left join lateral (
      select v.op, v.new_row ->> 'status' as status, v.new_row ->> 'step' as step,
        (v.new_row ->> 'deadline')::date as deadline, v.new_row ->> 'time_zone' as time_zone
      from private.casework_record_versions v
      where v.case_id = c.id and v.record_table = 'member_cases'
        and v.op in ('INSERT', 'UPDATE')
        and (p.is_current or v.at < p.end_at)
      order by v.at desc, v.id desc
      limit 1
    ) prior on true
    left join lateral (
      select v.op, v.old_row ->> 'status' as status, v.old_row ->> 'step' as step,
        (v.old_row ->> 'deadline')::date as deadline, v.old_row ->> 'time_zone' as time_zone
      from private.casework_record_versions v
      where v.case_id = c.id and v.record_table = 'member_cases'
        and not p.is_current and v.at >= p.end_at
      order by v.at, v.id
      limit 1
    ) following on true
  ),
  dated as (
    select s.*,
      private.local_day(s.time_zone, case when s.is_current then p_at else s.end_at - interval '1 microsecond' end) as end_day_local
    from states s
  ),
  -- #15888: a case is due by the deadline it runs to next, an open step's or
  -- its own. Today that is private.case_next_deadline. For an earlier period the
  -- step deadlines are read as they were at its end, from the same history as
  -- the case: the last version before the end, else what the first version after
  -- it replaced, else the row that never changed.
  step_versions as materialized (
    select v.id, v.case_id, v.record_id, v.at, v.old_row, v.new_row
    from private.casework_record_versions v
    where v.case_id = any (coalesce(p_case_ids, '{}'::uuid[])) and v.record_table = 'casework_deadlines'
  ),
  step_before as materialized (
    select distinct on (p.ordinal, v.record_id) p.ordinal, v.case_id, v.record_id, v.new_row as state
    from periods p
    join step_versions v on v.at < p.end_at
    where not p.is_current
    order by p.ordinal, v.record_id, v.at desc, v.id desc
  ),
  step_after as materialized (
    select distinct on (p.ordinal, v.record_id) p.ordinal, v.case_id, v.record_id, v.old_row as state
    from periods p
    join step_versions v on v.at >= p.end_at
    where not p.is_current
    order by p.ordinal, v.record_id, v.at, v.id
  ),
  step_states as (
    select b.ordinal, b.case_id, b.state from step_before b
    union all
    select a.ordinal, a.case_id, a.state from step_after a
    join periods p on p.ordinal = a.ordinal
    where (a.state ->> 'created_at')::timestamptz < p.end_at
      and not exists (select 1 from step_before b where b.ordinal = a.ordinal and b.record_id = a.record_id)
    union all
    select p.ordinal, d.case_id, pg_catalog.to_jsonb(d) from periods p
    join public.casework_deadlines d on d.case_id = any (coalesce(p_case_ids, '{}'::uuid[])) and d.created_at < p.end_at
    where not p.is_current
      and not exists (select 1 from step_versions v where v.record_id = d.id::text)
  ),
  next_steps as materialized (
    select s.ordinal, s.case_id, pg_catalog.min(
      private.local_day(zoned.time_zone, (s.state ->> 'due_at')::timestamptz)
        - private.local_day(zoned.time_zone, p.end_at - interval '1 microsecond')) as days
    from step_states s
    join periods p on p.ordinal = s.ordinal
    cross join lateral (
      select coalesce(s.state ->> 'time_zone', 'America/New_York') as time_zone -- fixed-zone: a version recorded before zones were stored was set on New York's zone
    ) zoned
    where s.state ->> 'status' in ('active', 'extended', 'missed')
    group by s.ordinal, s.case_id
  ),
  due as (
    select s.ordinal, s.case_id,
      case when s.is_current then
        (select next_deadline.days from private.case_next_deadline(s.case_id, s.deadline, s.time_zone) next_deadline)
      else least(s.deadline - s.end_day_local, step.days) end as days
    from dated s
    left join next_steps step on step.ordinal = s.ordinal and step.case_id = s.case_id
    where s.kind = 'known' and s.status = 'active'
  ),
  due_sets as (
    select due.ordinal, pg_catalog.array_agg(due.case_id) as ids from due
    where due.days between 0 and 6
    group by due.ordinal
  ),
  resolutions as (
    select p.ordinal, pg_catalog.array_agg(distinct v.case_id) as ids
    from periods p
    join private.casework_record_versions v
      on v.case_id = any (coalesce(p_case_ids, '{}'::uuid[]))
     and v.record_table = 'member_cases' and v.op = 'UPDATE'
     and v.old_row ->> 'status' = 'active' and v.new_row ->> 'status' = 'resolved'
     and v.at >= p.start_at and (p.is_current or v.at < p.end_at)
    group by p.ordinal
  )
  select p.ordinal,
    coalesce(pg_catalog.bool_or(s.kind = 'unknown'), false),
    p.start_at < (select started_at from capture),
    coalesce(pg_catalog.array_agg(s.case_id) filter (where s.kind = 'known' and s.status = 'active'), '{}'::uuid[]),
    coalesce(pg_catalog.array_agg(s.case_id) filter (where s.kind = 'known' and s.status = 'active'
      and (s.step ~* 'arb' or s.step = 'Step 4')), '{}'::uuid[]),
    coalesce(r.ids, '{}'::uuid[]),
    coalesce(due_set.ids, '{}'::uuid[])
  from periods p
  left join dated s on s.ordinal = p.ordinal
  left join resolutions r on r.ordinal = p.ordinal
  left join due_sets due_set on due_set.ordinal = p.ordinal
  group by p.ordinal, p.start_at, r.ids, due_set.ids
  order by p.ordinal;
$function$;

CREATE OR REPLACE FUNCTION public.get_advisor_desk_trends(p_unit text DEFAULT 'month'::text, p_periods integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid := private.current_member_organization();
  zone text;
  floor_size integer;
  mfa_ok boolean := false;
  mobile_org uuid;
  elevated_org uuid;
  chapter_coverage_open boolean := false;
  caller_has_scopes boolean := false;
  staff_chapters text[] := '{}'::text[];
  coordinator_ids uuid[] := '{}'::uuid[];
  case_ids uuid[];
  stewards uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  member_set jsonb; steward_set jsonb; open_set jsonb; resolved_set jsonb;
  restricted_open integer;
  restricted_set jsonb;
  resolved_figure jsonb;
  open_figure jsonb;
begin
  if caller is null or not public.member_has_role(array['advisor', 'admin']) then
    raise exception 'advisor role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter
      and chapter.organization_id is not distinct from caller_org
  ) then
    raise exception 'organization or legacy chapter required' using errcode = '42501';
  end if;
  if caller_org is null then
    raise exception 'organization required for desk trends' using errcode = '42501';
  end if;
  mfa_ok := private.mfa_satisfied();
  if not mfa_ok then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(caller_org, caller_chapter);
  floor_size := private.organization_limit(caller_org, 'limits.analytics.anonymity_floor');

  -- Caller-constant half of the staff case read, as the overview computes it.
  mobile_org := private.current_mobile_staff_organization();
  if mobile_org is not null
    and private.has_organization_role(mobile_org, array['advisor', 'admin', 'vp']) then
    elevated_org := mobile_org;
  end if;
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(chapter.id), '{}'::text[])
    into staff_chapters
  from public.chapters chapter
  where private.actor_has_chapter_staff_role(caller, chapter.id);
  select coalesce(pg_catalog.array_agg(visible.id), '{}'::uuid[])
    into coordinator_ids
  from private.staff_visible_member_ids('coordinator') visible(id);
  chapter_coverage_open := coalesce(elevated_org = caller_org, false)
    or private.member_has_chapter_role(caller_chapter, array['advisor','admin']);

  -- The overview's case set, unchanged but for the columns it returns.
  with base as materialized (
    select c.id
    from public.member_cases c
    join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
    where c.organization_id is not distinct from caller_org
      and c.chapter_id = caller_chapter
      and not private.organization_is_platform(c.organization_id)
      and (
        (c.organization_id is null and caller_org is null)
        or (
          c.learning_undone_at is null
          and mfa_ok
          and case
            when c.user_id = caller then true
            when c.organization_id is not null
              and c.chapter_id is not null
              and case
                when c.user_id = caller then true
                when not caller_has_scopes
                  and not exists (
                    select 1 from private.case_identity_privacy privacy
                    where privacy.case_id = c.id
                  )
                  then true
                else private.actor_case_scope_and_identity_allowed(caller, c)
              end
              and case
                when c.chapter_id = any (staff_chapters)
                  and (
                    c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or c.user_id = any (coordinator_ids)
                  )
                  and (
                    not c.is_restricted
                    or c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                when c.organization_id = caller_org
                  and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
                  and (
                    not c.is_restricted
                    or c.coordinator_user_id = caller
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                else false
              end
              then true
            when c.user_id <> caller
              and not c.is_restricted
              and c.organization_id = caller_org
              and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
              and private.chapter_grievance_steward_scope(c.chapter_id, c.user_id)
              and private.member_case_row_visible(c)
              then true
            else false
          end
        )
      )
  )
  select coalesce(pg_catalog.array_agg(b.id), '{}'::uuid[]) into case_ids from base b;

  -- Today's stewards, exactly as the overview counts them.
  select coalesce(pg_catalog.array_agg(membership.user_id), '{}'::uuid[]) into stewards
  from public.organization_memberships membership
  where membership.organization_id = caller_org and membership.status = 'active'
    and exists (
      select 1 from public.member_chapter_memberships chapter_membership
      where chapter_membership.user_id = membership.user_id
        and chapter_membership.chapter_id = caller_chapter
        and chapter_membership.status = 'active'
    )
    and private.organization_member_roles(membership.user_id, caller_org, caller_chapter) @> '["steward"]'::jsonb;

  with periods as materialized (
    select p.*,
      case when p.is_current then pg_catalog.to_jsonb(stewards) end as steward_ids,
      not p.is_current as steward_unavailable,
      not p.is_current as members_unavailable,
      case when p.is_current then (select coalesce(pg_catalog.jsonb_agg(distinct membership.user_id), '[]'::jsonb)
       from public.member_chapter_memberships membership
       join public.organization_memberships organization_membership
         on organization_membership.user_id = membership.user_id
        and organization_membership.organization_id = caller_org
        and organization_membership.revoked_at is null
       where membership.chapter_id = caller_chapter
         and membership.revoked_at is null
         and (
           membership.user_id = caller
           or chapter_coverage_open
           or membership.user_id in (
             select private.staff_visible_member_ids(readable_role)
             from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
           )
         )) end as member_ids
    from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  )
  select pg_catalog.array_agg(case when p.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || p.end_day::text end order by p.ordinal),
    pg_catalog.array_agg(p_unit || ':' || p.start_day::text order by p.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', p.start_day, 'end', p.end_day) order by p.ordinal),
    pg_catalog.jsonb_agg(case when p.members_unavailable then null else p.member_ids end order by p.ordinal),
    pg_catalog.jsonb_agg(case when p.steward_unavailable then null else p.steward_ids end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by p.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by p.ordinal)
  into at_keys, unit_keys, periods, member_set, steward_set, open_set, resolved_set
  from periods p
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = p.ordinal;

  scope := 'desk-advisor-%s-';
  open_figure := private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'openGrievances'), 'count', 'down', at_keys, open_set, floor_size);
  resolved_figure := private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'resolvedGrievances'), 'count', 'up', unit_keys, resolved_set, floor_size);
  -- #14655: restricted cases are counted, never opened, on this desk. #14811:
  -- of the current period's open cases, the restricted ones this caller cannot
  -- open, released only when that set clears the small-group floor and the
  -- partition-D guard in its own partition (desk-advisor-restrictedOpen-now),
  -- and only beside a released open figure; otherwise null.
  if pg_catalog.jsonb_typeof(open_figure -> 'history' -> -1) = 'number' then
    select coalesce(pg_catalog.jsonb_agg(c.id order by c.id), '[]'::jsonb) into restricted_set
    from public.member_cases c
    where c.is_restricted
      and c.id in (select open_id::uuid from pg_catalog.jsonb_array_elements_text(open_set -> -1) open_id)
      and private.member_case_restriction_hides(c.id);
    if pg_catalog.jsonb_array_length(restricted_set) >= floor_size
      and private.pulse_release_safe(caller_org, pg_catalog.jsonb_build_array(restricted_set),
        pg_catalog.format(scope, 'restrictedOpen') || at_keys[pg_catalog.array_length(at_keys, 1)]) then
      restricted_open := pg_catalog.jsonb_array_length(restricted_set);
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'restrictedOpen', restricted_open,
    'figures', pg_catalog.jsonb_build_object(
      'membersCovered', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'membersCovered'), 'count', 'up', at_keys, member_set, floor_size)
        -- #15883: an Advisor who can open the
        -- members' names in this chapter reads the current count from the floor
        -- up, also after one person joined or left. The guarded figure above is
        -- still worked out and kept, so nobody else's answer changes.
        || case when private.advisor_reaches_chapter(caller_chapter) then (
          select pg_catalog.jsonb_build_object(
            'history', pg_catalog.jsonb_agg(case when counted.size >= floor_size then counted.size end order by counted.ordinal),
            'reasons', pg_catalog.jsonb_agg(case when counted.size is null then 'history_unavailable'
              when counted.size < floor_size then 'small_group' end order by counted.ordinal))
          from (
            select period.ordinal, case when pg_catalog.jsonb_typeof(period.ids) = 'array' then
              (select pg_catalog.count(distinct person.id)::integer from pg_catalog.jsonb_array_elements_text(period.ids) person(id)) end as size
            from pg_catalog.jsonb_array_elements(member_set) with ordinality period(ids, ordinal)
          ) counted) else '{}'::jsonb end,
      'openGrievances', open_figure,
      'resolvedGrievances', resolved_figure,
      'stewardCount', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'stewardCount'), 'count', 'up', at_keys, steward_set, floor_size),
      'resolutionRate', private.staff_desk_trend_rate(resolved_figure, open_figure)));
end;
end;
$function$;

notify pgrst, 'reload schema';
commit;

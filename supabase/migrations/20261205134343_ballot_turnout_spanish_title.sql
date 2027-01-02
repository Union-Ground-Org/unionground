-- BUG-UNIONGROUND-SPANISH-READER-STILL-SEES-ENGLISH-NOTICES-AND-STAFF-SCREENS-20261204
-- (#12331, line "Website Advisor, Last ballot turnout") and the VP desk's
-- Last vote card (#12439): the last closed ballot's turnout carries the
-- ballot's Spanish title (member_ballots.title_es, written beside the English
-- title by save_vote_campaign_draft) as titleEs, so the website shows the
-- title in the reader's language. A ballot with no Spanish title keeps
-- titleEs null and the reader sees the stored title. Only that one key is
-- added; every other key, predicate, setting and grant is unchanged. Both
-- functions are replaced from their live definitions (20261201072353).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_vp_overview()', '5000c4806405913528c857cae0cf58f2'),
    ('public.get_advisor_overview()', 'edc72e2606d00ebfdd23fedd8d2efb30')
  ) as checked(signature, hash) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

create or replace function public.get_vp_overview()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  caller_chapter text;
  member_count integer;
  new_this_year integer;
  active_grievances integer;
  turnout jsonb;
  attention jsonb;
  upcoming jsonb;
  priorities jsonb;
  trend jsonb;
  leadership_open boolean := false;
  caller_has_scopes boolean := false;
begin
  if caller is null or not public.member_has_role(array['vp', 'admin']) then
    raise exception 'vp role required' using errcode = '42501';
  end if;

  -- Fail closed: no selected organization or chapter means no tenant to
  -- report on, never a database-wide scan.
  caller_org := private.current_member_organization();
  caller_chapter := private.current_member_chapter();
  if caller_org is null or caller_chapter is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.organization_is_union(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- The leadership read's caller-constant gates, once for this statement. The
  -- outer reads already require the case organization and chapter to be the
  -- caller's, so the role and staff-factor checks do not vary per case. A
  -- closed gate is zero grievances and an empty attention list.
  leadership_open := private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and (not private.staff_mfa_required(caller_org) or private.has_second_factor(caller))
    and (
      private.member_has_chapter_role(caller_chapter, array['admin', 'vp'])
      or private.has_organization_role(caller_org, array['admin', 'vp'])
    );
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );

  -- #9533: the chapter's members are its active chapter memberships whose
  -- holder is an active member of the organization, the population Admin's
  -- Organization & chapters counts (public.get_admin_org_structure). A
  -- profile whose home chapter is this one without an active membership is
  -- not a member. The figures are counts and name no one; a closed
  -- leadership gate counts none, as it reports no grievances.
  if leadership_open then
    select
      pg_catalog.count(*),
      pg_catalog.count(*) filter (where p.member_since = pg_catalog.date_part('year', pg_catalog.now())::int)
    into member_count, new_this_year
    from (
      select distinct membership.user_id
      from public.member_chapter_memberships membership
      join public.organization_memberships organization_membership
        on organization_membership.user_id = membership.user_id
       and organization_membership.organization_id = caller_org
       and organization_membership.status = 'active'
      where membership.chapter_id = caller_chapter
        and membership.status = 'active'
    ) m
    left join public.member_profiles p on p.id = m.user_id;
  else
    member_count := 0;
    new_this_year := 0;
  end if;

  if leadership_open then
    select pg_catalog.count(*)
    into active_grievances
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.learning_undone_at is null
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
      and c.organization_id = caller_org
      and c.chapter_id = caller_chapter;

    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'title', s.title,
        'step', s.step,
        'deadline', s.deadline,
        'memberName', s.member_name) order by s.deadline, s.id), '[]'::jsonb)
    into attention
    from (
      select c.id, c.reference, c.title, c.step, c.deadline, p.full_name as member_name
      from public.member_cases c
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
      where c.status = 'active'
        and c.deadline is not null
        and c.deadline < private.local_day(c.time_zone, pg_catalog.now())
        and c.organization_id is not null
        and c.chapter_id is not null
        and c.learning_undone_at is null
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
        and c.organization_id = caller_org
        and c.chapter_id = caller_chapter
      order by c.deadline
      limit 6
    ) s;
  else
    active_grievances := 0;
    attention := '[]'::jsonb;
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
    and b.campaign_state <> 'draft'
    and b.organization_id = caller_org
    and (b.chapter_id is null or b.chapter_id = caller_chapter)
  order by b.closes_at desc
  limit 1;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', e.id,
      'title', e.title,
      'startsAt', e.starts_at,
      'location', e.location,
      'summary', e.summary) order by e.starts_at, e.id), '[]'::jsonb)
  into upcoming
  from (
    select ev.id, ev.title, ev.starts_at, ev.location, ev.summary
    from public.member_events ev
    join public.chapters event_chapter
      on event_chapter.id = ev.chapter_id
     and event_chapter.organization_id = caller_org
    where ev.starts_at >= pg_catalog.now()
      and ev.cancelled_at is null
      -- #9533: "Next on the chapter calendar" is the caller's chapter only;
      -- another chapter's public event is not on it.
      and ev.chapter_id = caller_chapter
      and private.member_event_scope_allows(
        (select private.member_event_caller_scope()),
        ev.chapter_id,
        ev.is_public,
        ev.is_public_across_agencies)
    order by ev.starts_at
    limit 5
  ) e;

  -- The aggregate-level ORDER BY is the guarantee; the subquery's ORDER BY
  -- only picks WHICH 8 survive the limit.
  select coalesce(pg_catalog.jsonb_agg(x.obj order by x.order_index), '[]'::jsonb)
  into priorities
  from (
    select pg_catalog.jsonb_build_object('id', id, 'title', title, 'kind', 'ballot') as obj, order_index
    from public.member_ballots
    where active = true
      and campaign_state <> 'draft'
      and organization_id = caller_org
      and (chapter_id is null or chapter_id = caller_chapter)
    union all
    select pg_catalog.jsonb_build_object('id', id, 'title', title, 'kind', 'survey'), order_index
    from public.member_surveys
    where active = true
      and campaign_state <> 'draft'
      and organization_id = caller_org
      and (chapter_id is null or chapter_id = caller_chapter)
    order by order_index
    limit 8
  ) x;

  -- #9533: the trend counts the same members, so its last point is the
  -- member count. A member with no year joined, or a year before the first
  -- year shown, counts from the first year shown, and one whose year is after
  -- this one counts in this year, so no member drops out and the trend is
  -- never empty while the count is not.
  if leadership_open then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'year', y.yr, 'count', y.cumulative) order by y.yr), '[]'::jsonb)
    into trend
    from (
      select g.yr, pg_catalog.sum(g.n) over (order by g.yr) as cumulative
      from (
        select greatest(least(coalesce(p.member_since, pg_catalog.date_part('year', pg_catalog.now())::int - 5),
            pg_catalog.date_part('year', pg_catalog.now())::int),
            pg_catalog.date_part('year', pg_catalog.now())::int - 5) as yr,
          pg_catalog.count(*) as n
        from (
          select distinct membership.user_id
          from public.member_chapter_memberships membership
          join public.organization_memberships organization_membership
            on organization_membership.user_id = membership.user_id
           and organization_membership.organization_id = caller_org
           and organization_membership.status = 'active'
          where membership.chapter_id = caller_chapter
            and membership.status = 'active'
        ) m
        left join public.member_profiles p on p.id = m.user_id
        group by 1
      ) g
    ) y
    where y.yr >= pg_catalog.date_part('year', pg_catalog.now())::int - 5;
  else
    trend := '[]'::jsonb;
  end if;

  return pg_catalog.jsonb_build_object(
    'memberCount', member_count,
    'newThisYear', new_this_year,
    'activeGrievances', active_grievances,
    'turnout', turnout,
    'attention', attention,
    'upcomingEvents', upcoming,
    'priorities', priorities,
    'membershipTrend', trend);
end;
$function$;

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
    select c.status, c.deadline, c.time_zone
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
    pg_catalog.count(*) filter (where b.status = 'active'
      and b.deadline is not null
      and b.deadline < private.local_day(b.time_zone, pg_catalog.now()))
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
      'overdueCases', overdue_cases,
      'unstaffed', steward_count = 0 and not organization_steward_assigned));
end;
$function$;

-- Refresh existing lifecycle receipts without creating new exceptions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.get_vp_overview()'::regprocedure,
     'public.get_advisor_overview()'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

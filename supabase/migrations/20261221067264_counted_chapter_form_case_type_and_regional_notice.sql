-- Seven function bodies; no table, trigger, grant, policy or index.
--
-- #16328, the Advisor's figures say which chapter they count, and the latest vote
-- is the one that really closed last:
-- 1. public.get_advisor_overview(): also returns chapterId, chapterName and
--    hasOtherChapters, and picks the latest vote by when it closed: the earlier
--    of closed_at and closes_at once that has passed, then closes_at, then id.
-- 2. public.get_advisor_desk_trends(text,integer): also returns chapterId,
--    chapterName and hasOtherChapters. Every other key is as before.
-- 3. public.get_advisor_local_overview(text): each chapter's latest vote by the
--    same order as 1.
-- #16426: 4. public.open_form_as_case(uuid) takes the organization's own active
--    type 'Grievance' first, then 'Other', then the first by name.
-- #16428: 5. private.channel_post_written_as_staff: for a post from before the
--    written_as_staff column, the undo of a role in another chapter no longer
--    counts as a role in the whole organization.
-- #15889, a regional notice names its region:
-- 6. public.publish_group_notice: a notice posted by the right of a Regional rep
--    (private.regional_group_covers, the rule that lets the rep post there) is
--    sent as "Regional rep · <region>". Everybody else posts as before, an Admin
--    or President who is also a rep included. Notices already sent keep their
--    sender. Who may post, who reads, the daily limit and the retry key stay.
-- 7. public.list_manageable_member_broadcasts: a notice to a group carries the
--    group's name (audienceName). It lists the same notices as before.
--
-- The bodies are those of 20261221067108, 20261221058000, 20261221067221,
-- 20261221067225, 20261218277000 and 20261221053000 with these edits; any other
-- predecessor is refused. No file from 20261221067238 to 20261221067263 defines one
-- of the seven; 20261221067254 adds a column to public.chapter_thread_posts, which
-- the fifth takes as its argument and does not read.
-- Undo: supabase/rollback/20261221067264_counted_chapter_form_case_type_and_regional_notice.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef prints a table type with or without its schema, by the
-- session's search_path. This one makes the hashes below the same everywhere.
set local search_path = pg_catalog;

do $predecessors$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_advisor_overview()', 'e5d08120b070ab5a27f097bbf18a2ff7'),
    ('public.get_advisor_desk_trends(text,integer)', '39c9b458a668c1a734394136fe769dae'),
    ('public.get_advisor_local_overview(text)', 'd8e3c4fe4e213938b6458f0f775b1a37'),
    ('public.open_form_as_case(uuid)', 'e38a4004f11ac14d4f98cc79659bbec1'),
    ('private.channel_post_written_as_staff(public.chapter_thread_posts)', '20404cc0bc42db9e52d2dfb6e6561072'),
    ('public.publish_group_notice(uuid,text,text,text,uuid)', '7e616b97ed4ed5f236e76d476740c5a6'),
    ('public.list_manageable_member_broadcasts(boolean,integer,timestamp with time zone,text)', '944517ba159f0235611584010d977d63')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
       is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

CREATE OR REPLACE FUNCTION public.get_advisor_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_chapter_name text;
  caller_org uuid := private.current_member_organization();
  other_chapters boolean := false;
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
  select chapter.name into caller_chapter_name
  from public.chapters chapter
  where chapter.id = caller_chapter
    and chapter.organization_id is not distinct from caller_org;
  if caller_chapter is null or not found then
    raise exception 'organization or legacy chapter required' using errcode = '42501';
  end if;

  if caller_org is not null then
    other_chapters := exists (
      select 1 from public.chapters other_chapter
      where other_chapter.organization_id = caller_org
        and other_chapter.id <> caller_chapter
    );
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

  -- #16328: order by actual closing time (an early close recorded in closed_at
  -- comes before its later scheduled closes_at; an unrecorded future close sorts
  -- after votes whose closing time is known).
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
  order by
    case when least(b.closed_at, b.closes_at) <= pg_catalog.now()
      then least(b.closed_at, b.closes_at) end desc nulls last,
    b.closes_at desc,
    b.id
  limit 1;

  return pg_catalog.jsonb_build_object(
    'membersCovered', members_covered,
    'openGrievances', open_cases,
    'resolvedGrievances', resolved_cases,
    'stewardCount', steward_count,
    'chapterId', caller_chapter,
    'chapterName', caller_chapter_name,
    'hasOtherChapters', other_chapters,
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
  caller_chapter_name text;
  caller_org uuid := private.current_member_organization();
  other_chapters boolean := false;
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
  select chapter.name into caller_chapter_name
  from public.chapters chapter
  where chapter.id = caller_chapter
    and chapter.organization_id is not distinct from caller_org;
  if caller_chapter is null or not found then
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
  other_chapters := exists (
    select 1 from public.chapters other_chapter
    where other_chapter.organization_id = caller_org
      and other_chapter.id <> caller_chapter
  );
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
    'chapterId', caller_chapter,
    'chapterName', caller_chapter_name,
    'hasOtherChapters', other_chapters,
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

CREATE OR REPLACE FUNCTION public.get_advisor_local_overview(p_chapter_id text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  -- The workload read below needs the shared admission taken first.
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  floor_size integer;
  chapters jsonb;
  workload jsonb;
begin
  if caller is null or private.mfa_satisfied() is not true or org is null
    or private.organization_is_union(org) is not true
    or private.has_organization_role(org, array['advisor']) is not true then
    raise exception 'organization advisor role required' using errcode = '42501';
  end if;
  if p_chapter_id is not null and not exists (
    select 1 from public.chapters chapter where chapter.id = p_chapter_id and chapter.organization_id = org
  ) then
    raise exception 'chapter outside your organization' using errcode = '42501';
  end if;

  floor_size := greatest(25, private.organization_limit(org, 'limits.analytics.anonymity_floor'),
    private.organization_limit(org, 'limits.analytics.chapter_health_cohort_floor'));

  with chapter_rows as materialized (
    select chapter.id, chapter.name from public.chapters chapter
    where chapter.organization_id = org and (p_chapter_id is null or chapter.id = p_chapter_id)
  ), active_members as materialized (
    select membership.chapter_id, membership.user_id
    from public.member_chapter_memberships membership
    join chapter_rows on chapter_rows.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = org
     and organization_membership.status = 'active'
    where membership.status = 'active'
  ), members as (
    select active_members.chapter_id, pg_catalog.count(*)::integer as total
    from active_members group by active_members.chapter_id
  ), overdue as (
    select distinct c.chapter_id
    from public.member_cases c
    join chapter_rows on chapter_rows.id = c.chapter_id
    where c.organization_id = org
      and c.status = 'active'
      and c.learning_undone_at is null
      -- The deadline the case runs to next, an open step's or its own (#10235).
      and (select next_deadline.days from private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline) < 0
      -- The people the Advisor's role shows: whoever has a chapter of this
      -- union selected, and the caller. The role covers every member of the
      -- union, so private.actor_case_scope_and_identity_allowed admits every
      -- one of these cases, a restricted or identity-private one included.
      and (c.user_id = caller or exists (
        select 1 from public.member_profiles profile
        join public.chapters home on home.id = profile.chapter_id and home.organization_id = org
        where profile.id = c.user_id))
  ), with_steward as (
    select active_members.chapter_id
    from active_members
    where exists (
        select 1 from public.organization_role_grants organization_role
        where organization_role.organization_id = org
          and organization_role.user_id = active_members.user_id and organization_role.role = 'steward')
      or exists (
        select 1 from public.member_role_chapters chapter_role
        where chapter_role.chapter_id = active_members.chapter_id
          and chapter_role.user_id = active_members.user_id and chapter_role.role = 'steward')
    union
    select assignment.chapter_id
    from private.organization_steward_unit_assignments assignment
    join public.organization_role_grants steward_grant
      on steward_grant.organization_id = assignment.organization_id
     and steward_grant.user_id = assignment.user_id
     and steward_grant.role = 'steward'
    join public.organization_memberships assignee
      on assignee.organization_id = assignment.organization_id
     and assignee.user_id = assignment.user_id
     and assignee.status = 'active'
    where assignment.organization_id = org and assignment.role = 'steward'
  ), figures as (
    select chapter_rows.id, chapter_rows.name,
      coalesce(members.total, 0) >= floor_size as shown,
      members.total as member_count,
      exists (select 1 from overdue where overdue.chapter_id = chapter_rows.id) as has_overdue_cases,
      not exists (select 1 from with_steward where with_steward.chapter_id = chapter_rows.id) as no_steward,
      case when latest.member_count >= floor_size then latest.score end as score,
      case when latest.member_count >= floor_size then latest.measured_on end as measured_on,
      vote.turnout
    from chapter_rows
    left join members on members.chapter_id = chapter_rows.id
    left join lateral (
      select snapshot.score, snapshot.measured_on, snapshot.member_count
      from public.chapter_health_snapshots snapshot
      where snapshot.chapter_id = chapter_rows.id
      order by snapshot.measured_on desc limit 1
    ) latest on true
    left join lateral (
      select pg_catalog.jsonb_build_object(
        'votes', (select pg_catalog.count(*) from public.member_ballot_choices choice
          where choice.ballot_id = ballot.id and choice.counts_for_turnout),
        'quorumTarget', ballot.quorum_target,
        -- A vote staff closed early keeps its later scheduled time, so the
        -- recorded closing comes first; a time still ahead is no day it closed.
        'closedOn', case when least(ballot.closed_at, ballot.closes_at) <= pg_catalog.now() then
          private.local_day(private.group_time_zone(org, chapter_rows.id), least(ballot.closed_at, ballot.closes_at)) end,
        'wholeUnion', ballot.chapter_id is null) as turnout
      from public.member_ballots ballot
      where ballot.organization_id = org
        and (ballot.chapter_id = chapter_rows.id or ballot.chapter_id is null)
        and (ballot.active = false or ballot.closes_at < pg_catalog.now())
        and ballot.campaign_state <> 'draft'
      -- #16328: order by actual closing time, matching get_advisor_overview.
      order by
        case when least(ballot.closed_at, ballot.closes_at) <= pg_catalog.now()
          then least(ballot.closed_at, ballot.closes_at) end desc nulls last,
        ballot.closes_at desc,
        ballot.id
      limit 1
    ) vote on true
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', figures.id,
      'name', figures.name,
      'hidden', not figures.shown,
      'memberCount', case when figures.shown then figures.member_count end,
      'hasOverdueCases', case when figures.shown then figures.has_overdue_cases end,
      'noSteward', figures.no_steward,
      'score', case when figures.shown then figures.score end,
      'measuredOn', case when figures.shown then figures.measured_on end,
      'latestVote', case when figures.shown then figures.turnout end
    ) order by figures.name, figures.id), '[]'::jsonb)
  into chapters from figures;

  -- One chapter's quarterly averages, by public.get_workload_stats's own rules:
  -- nothing while the caller owes the quarterly survey, then its floor. A
  -- chapter whose figures are hidden gives none of these either, though the
  -- floor of its own that hides it may be higher than the workload's.
  if p_chapter_id is not null then
    if private.quarterly_survey_gate_locks_caller() then
      workload := pg_catalog.jsonb_build_object('enoughData', false, 'reason', 'quarterly_survey_gate', 'locked', true,
        'minSubmitters', floor_size);
    elsif (chapters #>> '{0,hidden}')::boolean then
      workload := pg_catalog.jsonb_build_object('enoughData', false, 'reason', 'anonymity_floor', 'minSubmitters', floor_size);
    else
      -- Without its clock stamp, equal facts give equal answers.
      workload := private.workload_calendar(p_chapter_id, 'quarter', null) - 'generatedAt';
    end if;
  end if;

  return pg_catalog.jsonb_build_object('organizationId', org, 'floor', floor_size, 'chapters', chapters)
    || case when p_chapter_id is null then '{}'::jsonb else pg_catalog.jsonb_build_object('workload', workload) end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.open_form_as_case(p_form_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- #16426: a type the organization calls 'Grievance' comes before 'Other', so the
  -- steps and deadlines it set for Grievance reach a case opened from a form.
  assign := private.chapter_case_intake_role_allows(rec.user_id, 'steward');
  select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Steward') into steward_label
  from public.member_profiles p where p.id = caller;
  select t.type_key into case_kind from public.organization_case_types t
  where t.organization_id = private.member_organization_for(rec.user_id) and t.active
    and t.type_key not in ('Account shut off', 'Legal threat')
  order by t.type_key <> 'Grievance', t.type_key <> 'Other', t.type_key limit 1;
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

CREATE OR REPLACE FUNCTION private.channel_post_written_as_staff(p_post public.chapter_thread_posts)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- PL/pgSQL keeps the plan of this query from post to post; as SQL it is planned
  -- anew for each, which a page of the reader's own posts feels.
  return (
  with place as (
    select chapter.organization_id from public.chapters chapter where chapter.id = p_post.chapter_id
  ), held as (
    select roles.role, roles.chapter_id = p_post.chapter_id as here from private.effective_chapter_roles roles
      where roles.user_id = p_post.author_id and roles.granted_at <= p_post.created_at
        and roles.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    union all
    select grants.role, grants.organization_id is not distinct from (select place.organization_id from place)
      from public.organization_role_grants grants
      where grants.user_id = p_post.author_id and grants.granted_at <= p_post.created_at
        and grants.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    union all
    -- A Coordinator or President of one chapter whose group covers this one. An
    -- assignment carries no date, so it counts as it stands today.
    select above.role, private.group_anchor_covers(above.user_id, above.role, p_post.chapter_id, null)
      from private.organization_group_steward_roots above
      join private.effective_chapter_roles home on home.user_id = above.user_id and home.role = above.role and home.chapter_id = above.chapter_id
      where above.user_id = p_post.author_id and above.role in ('coordinator', 'vp') and home.granted_at <= p_post.created_at
  ), told as (
    -- For each role here the last change before the post, or else the first after it.
    select distinct on (change.scope, change.role) change.granted, change.changed, change.at <= p_post.created_at as earlier
    from (
      select 'chapter' as scope, entry.detail ->> 'role' as role, entry.action = 'grant_role' as granted,
          coalesce(entry.detail ->> 'changed', 'true') <> 'false' as changed, entry.created_at as at, entry.id
        from public.member_admin_audit entry
        where entry.target_user = p_post.author_id and entry.action in ('grant_role', 'revoke_role') and entry.detail ->> 'chapterId' = p_post.chapter_id
      union all
      select 'organization', entry.metadata ->> 'role', entry.event_type = 'organization_role_granted', true, entry.created_at, entry.id
        from public.organization_audit_events entry
        where entry.organization_id = (select place.organization_id from place)
          and entry.event_type in ('organization_role_granted', 'organization_role_revoked') and entry.metadata ->> 'userId' = p_post.author_id::text
          -- The undo of a chapter's role writes here too and names its chapter. Its
          -- line in member_admin_audit, above, already counts it for that chapter.
          and not entry.metadata ? 'chapterId'
    ) change
    where change.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    order by change.scope, change.role, change.at <= p_post.created_at desc,
      pg_catalog.abs(extract(epoch from change.at - p_post.created_at)), change.id
  )
  select case
    when p_post.written_as_staff is not null then p_post.written_as_staff
    when exists (select 1 from held where held.here) then true
    -- After the post: an ended role was held until then, and one that was given
    -- without changing anything was held already.
    when exists (select 1 from told where case when told.earlier then told.granted else told.granted <> told.changed end) then true
    when exists (select 1 from private.acting_officer_terms term
      where term.user_id = p_post.author_id and term.chapter_id = p_post.chapter_id and term.starts_at <= p_post.created_at
        and p_post.created_at < least(term.ends_at, coalesce(term.ended_at, term.ends_at))) then true
    when p_post.author_role is null then false
    else not (
      exists (select 1 from held where held.role = case p_post.author_role when 'president' then 'vp' else p_post.author_role end)
      and exists (select 1 from public.member_admin_audit entry where entry.created_at <= p_post.created_at)
      -- Leaving the chapter ends its roles without an entry for each of them.
      and exists (select 1 from public.member_chapter_memberships membership where membership.user_id = p_post.author_id
        and membership.chapter_id = p_post.chapter_id and membership.status = 'active' and membership.joined_at <= p_post.created_at)
      and not exists (select 1 from public.member_admin_audit entry where entry.target_user = p_post.author_id
        and entry.action = 'revoke_chapter_membership' and entry.detail ->> 'chapterId' = p_post.chapter_id and entry.created_at > p_post.created_at))
  end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_group_notice(p_group uuid, p_title text, p_body text, p_locale text DEFAULT 'en'::text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  publisher_chapter text := private.current_member_chapter();
  group_chapter text;
  notice_chapter text;
  clean_scope text;
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  clean_locale text := coalesce(nullif(pg_catalog.btrim(coalesce(p_locale, '')), ''), 'en');
  recent integer;
  new_id text;
  next_index integer;
  attempts integer := 0;
  sender_label text;
  request_payload jsonb;
  replayed jsonb;
  published jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'group notice access required' using errcode = '42501';
  end if;
  if publisher_chapter is null then
    -- #15018: a Regional rep with no chapter on the
    -- profile posts in its one active organization, and the notice is filed
    -- under the first chapter of the group it is sent to, by the chapter
    -- list's order, so the same group always gives the same chapter. The
    -- publisher check below admits only a Regional rep whose region covers
    -- the group.
    publisher_org := private.current_mobile_staff_organization();
    if publisher_org is null or p_group is null or not private.notice_group_publisher_allows(publisher_org, p_group) then
      raise exception 'organization required' using errcode = '42501';
    end if;
    -- A group inside a chapter is filed under that chapter (gate r2o1);
    -- a group above the chapters under the first chapter below it.
    publisher_chapter := private.organization_group_chapter(publisher_org, p_group);
    if publisher_chapter is null then
    with recursive subtree as (
      select g.id, g.chapter_id, 0 as depth from private.organization_groups g
        where g.organization_id = publisher_org and g.id = p_group
      union all
      select child.id, child.chapter_id, subtree.depth + 1 from subtree
        join private.organization_groups child on child.organization_id = publisher_org and child.parent_id = subtree.id
        where subtree.depth < 64
    )
    select c.id into publisher_chapter
      from subtree join public.chapters c on c.id = subtree.chapter_id and c.organization_id = publisher_org
      order by c.order_index, c.id limit 1;
    end if;
    if publisher_chapter is null then
      raise exception 'This group has no chapter yet, so a notice to it has nowhere to be filed.' using errcode = '22023';
    end if;
  elsif publisher_org is null or not exists (
    select 1 from public.chapters c where c.id = publisher_chapter and c.organization_id = publisher_org
  ) then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if p_group is null or not private.notice_group_publisher_allows(publisher_org, p_group) then
    raise exception 'group notice access required' using errcode = '42501';
  end if;
  group_chapter := private.organization_group_chapter(publisher_org, p_group);
  clean_scope := case when group_chapter is null then 'organization' else 'chapter' end;
  notice_chapter := coalesce(group_chapter, publisher_chapter);
  sender_label := case
    -- #15889: a notice posted by the right of a Regional rep says so and names
    -- the region, for its readers. An Admin or President who is also a rep
    -- posts as before.
    when private.regional_group_covers(publisher_org, p_group)
      and not private.has_organization_role(publisher_org, array['admin','vp']) then
      (select 'Regional rep · ' || pg_catalog.btrim(g.name) from private.organization_groups g
        where g.organization_id = publisher_org and g.id = p_group)
    when private.has_organization_role(publisher_org, array['steward']) then 'Chapter steward'
    else 'Union officers'
  end;

  if clean_title = '' or pg_catalog.char_length(clean_title) > 120 then
    raise exception 'title must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if clean_title ~ '[[:cntrl:]]' then
    raise exception 'title contains unsupported control characters' using errcode = '22023';
  end if;
  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'body must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'body contains unsupported control characters' using errcode = '22023';
  end if;
  if not private.is_language(clean_locale) then
    raise exception 'locale must be en or es' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-broadcast-publish:' || caller::text, 509));

  if p_idempotency_key is not null then
    request_payload := pg_catalog.jsonb_build_object('title', clean_title, 'body', clean_body,
      'locale', clean_locale, 'group', p_group);
    replayed := private.member_operations_replay(publisher_org, 'publish_notice', p_idempotency_key, request_payload);
    if replayed is not null then
      return replayed;
    end if;
  end if;

  select count(*) into recent
  from public.member_broadcasts
  where created_by = caller
    and published_at >= now() - interval '24 hours';
  if recent >= 5 then
    raise exception 'broadcast limit reached: 5 per steward per day' using errcode = '54000';
  end if;

  loop
    begin
      new_id := 'bc-' || extensions.gen_random_uuid();
      select coalesce(min(order_index), 1) - 1 into next_index from public.member_broadcasts;
      insert into public.member_broadcasts (
        id, sender, title, body, published_at, order_index, created_by, locale,
        organization_id, chapter_id, audience_scope, access_group_id
      )
      values (
        new_id, sender_label, clean_title, clean_body, now(), next_index, caller, clean_locale,
        publisher_org, notice_chapter, clean_scope, p_group
      );
      exit;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 3 then
        raise;
      end if;
    end;
  end loop;

  published := pg_catalog.jsonb_build_object('broadcastId', new_id);
  if p_idempotency_key is not null then
    perform private.member_operations_store_receipt(publisher_org, 'publish_notice', p_idempotency_key, request_payload, published);
  end if;
  return published;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_manageable_member_broadcasts(p_archived boolean, p_limit integer, p_before_published timestamp with time zone, p_before_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  can_read_own_receipts boolean;
  page jsonb;
  counted text[];
  counts jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;
  -- #15155 (r1o1 of #15151): a caller with no active organization at all is
  -- refused, as before #15132; any other caller lists what it may manage.
  if org is null and not exists (select 1 from public.organization_memberships m
      join public.organizations o on o.id = m.organization_id and o.status = 'active'
      where m.user_id = caller and m.status = 'active') then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;
  if (p_before_published is null) <> (p_before_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  if p_archived is null then
    raise exception 'archive filter required' using errcode = '22023';
  end if;

  -- Keep the publisher role and audience checks from get_member_notice_receipts.
  -- Managing another author's notice never grants access to its receipts.
  can_read_own_receipts := not p_archived and chapter is not null and (
    private.member_has_chapter_role(chapter, array['steward', 'admin', 'vp'])
    or private.chapter_office_role_present(chapter, 'notices')
    or exists (
      select 1 from private.organization_steward_unit_assignments assignment
      where assignment.user_id = caller and assignment.chapter_id = chapter
        and private.chapter_notice_scope_allowed(chapter, assignment.unit_id, null)
    )
  );

  with candidates as (
    select b.id, b.title, b.body, b.locale, b.audience_scope, b.chapter_id, b.published_at, b.retracted_at,
      b.created_by, b.access_unit_id, b.access_committee_id, b.access_group_id, b.organization_id
    from public.member_broadcasts b
    where (b.retracted_at is not null) = p_archived
      -- #15155: the caller's own notices in every organization where it holds an
      -- active membership, whatever its profile chapter, and what it manages
      -- through its profile organization, as before.
      and ((b.organization_id = org and private.member_broadcast_manageable(b, caller))
        or (b.created_by = caller and exists (select 1 from public.organization_memberships m
        join public.organizations o on o.id = m.organization_id and o.status = 'active'
        where m.organization_id = b.organization_id and m.user_id = caller and m.status = 'active')))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    limit page_limit + 1
  ), numbered as (
    select candidates.*, row_number() over (order by published_at desc, id desc) as position,
      -- Receipts stay with the profile organization's publisher rules.
      can_read_own_receipts and created_by = caller and organization_id = org and (
        (access_group_id is null and ((audience_scope = 'chapter' and private.chapter_notice_scope_allowed(chapter_id, access_unit_id, access_committee_id))
        or (audience_scope = 'organization' and private.has_organization_role(org, array['admin','vp']))))
        -- #9491 S4: a group notice is checked by the one publisher rule.
        or (access_group_id is not null and private.notice_group_publisher_allows(org, access_group_id))
      ) as can_read_receipts
    from candidates
  ), counting as (
    -- #15717: a Regional rep also reads the counts, never the reader names, of
    -- a notice it wrote to a group that its region covers now.
    select numbered.*, can_read_receipts or (not p_archived and created_by = caller
      and access_group_id is not null
      and private.regional_group_covers(organization_id, access_group_id)) as can_read_counts
    from numbered
  )
  select pg_catalog.jsonb_build_object(
    'notices', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', id, 'title', title, 'body', body, 'locale', locale, 'audience', audience_scope,
      -- #15889: the group a notice went to, by its name now.
      'audienceName', (select g.name from private.organization_groups g
        where g.organization_id = counting.organization_id and g.id = counting.access_group_id),
      'chapterId', chapter_id, 'publishedAt', published_at, 'retractedAt', retracted_at,
      'readCount', null, 'audienceCount', null, 'countsFailed', false, 'readersAvailable', can_read_receipts
    ) order by published_at desc, id desc) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit
  ), pg_catalog.array_agg(id) filter (where position <= page_limit and can_read_counts)
  into page, counted from counting;
  if counted is null then
    return page;
  end if;

  -- #15717: only the counts may fail, or meet the statement limit, and leave
  -- the notices listed. The audience is read once per destination, by the one
  -- recipient rule: member_notice_read_count and
  -- member_scoped_notice_audience_count ask it again for every notice.
  begin
    with notice as materialized (
      select b.id, pg_catalog.min(b.id) over (partition by b.organization_id, b.chapter_id,
        b.audience_scope, b.access_unit_id, b.access_committee_id, b.access_group_id) as destination
      from public.member_broadcasts b where b.id = any(counted)
    ), audience as materialized (
      select d.id as destination, m.user_id
      from public.member_broadcasts d
      join public.organization_memberships m on m.organization_id = d.organization_id and m.status = 'active'
      where d.id in (select notice.destination from notice)
        and private.member_scoped_notice_in_audience(m.user_id, d)
    ), size as (
      select audience.destination, pg_catalog.count(*) as people from audience group by audience.destination
    ), reads as (
      select notice.id, pg_catalog.count(*) as people
      from notice
      join public.member_broadcast_receipts r on r.broadcast_id = notice.id
      join audience on audience.destination = notice.destination and audience.user_id = r.user_id
      group by notice.id
    )
    select pg_catalog.jsonb_object_agg(notice.id, pg_catalog.jsonb_build_object(
      'readCount', coalesce(reads.people, 0), 'audienceCount', coalesce(size.people, 0)))
    into counts
    from notice
    left join size on size.destination = notice.destination
    left join reads on reads.id = notice.id;
  exception when query_canceled or others then
    raise warning 'notice counts could not be read: %', sqlstate;
    counts := null;
  end;

  return pg_catalog.jsonb_set(page, '{notices}', (
    select pg_catalog.jsonb_agg(case when item->>'id' = any(counted)
      then item || coalesce(counts->(item->>'id'), pg_catalog.jsonb_build_object('countsFailed', true)) else item end order by place)
    from pg_catalog.jsonb_array_elements(page->'notices') with ordinality as listed(item, place)));
end;
$function$;

-- Project decision, grants and comments stay with create or replace. A function the
-- account-lifecycle trigger surface reaches keeps a current receipt; an absent
-- receipt stays absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('public.open_form_as_case(uuid)'::regprocedure,
                 'private.channel_post_written_as_staff(public.chapter_thread_posts)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

notify pgrst, 'reload schema';
commit;

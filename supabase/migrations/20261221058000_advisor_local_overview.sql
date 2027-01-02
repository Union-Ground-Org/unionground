-- BUG-UNIONGROUND-ADVISOR-DESK-COVERS-ONE-CHAPTER-OF-THE-LOCAL-20261224 (#15813).
-- An organization-wide Advisor reaches the whole local,
-- but the desk's reads answer for the selected chapter, so an overdue case
-- elsewhere showed nowhere. One read gives counts for every chapter of the
-- Advisor's own union, and the workload averages of one of them.
--
-- It follows public.regional_chapter_views: the role decides the reach, never
-- the selected chapter, and nothing is selected or joined. No person, case
-- title, appointment, ballot title or choice. Whether a chapter has overdue
-- cases is a yes or a no, never a number: one
-- overdue case and thirty give the same answer. A case is overdue when the
-- deadline it runs to next has passed, an open step's or its own
-- (private.case_next_deadline). The people and cases counted and the missing
-- Steward follow public.get_advisor_overview's rules, restricted and
-- identity-private cases included (W15).
-- A chapter under the small-group floor gives no member count, health score,
-- turnout or word on overdue cases, whether it has any or none: an Advisor
-- cannot open those cases (#15855). That it has no Steward is still said.
-- The turnout is the latest closed vote's, picked and counted exactly as
-- public.get_advisor_overview does for the chapter an Advisor has open: how
-- many voted, the quorum target, the day it closed and whether the vote was the
-- whole union's. An open vote is never read.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.get_advisor_local_overview(p_chapter_id text default null)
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
      order by ballot.closes_at desc, ballot.id limit 1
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
revoke all on function public.get_advisor_local_overview(text) from public, anon, authenticated, service_role;
grant execute on function public.get_advisor_local_overview(text) to authenticated;

notify pgrst, 'reload schema';
commit;

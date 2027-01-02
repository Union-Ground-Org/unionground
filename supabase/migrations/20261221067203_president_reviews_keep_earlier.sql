-- REQ-UNIONGROUND-PRESIDENT-REVIEWS-KEEP-EARLIER-REVIEWS-20261224 (#16232).
-- public.member_vp_case_reviews held one row for each case. When another
-- deadline of a case had passed, Mark reviewed renewed that row, and the name
-- and time of the earlier review were gone from President reviews. So was the
-- evidence private.learning_undo_case looks for: it refuses to undo a case's
-- creation once somebody else has reviewed the case.
--
-- Each review is now its own row. The one-row rule comes off the table, and
-- public.mark_vp_case_reviewed adds a row where it used to renew one. When a
-- review still counts, pressing the button again adds nothing, as before.
--
-- BUG-UNIONGROUND-PRESIDENT-REVIEW-STANDS-FOR-A-DEADLINE-ENTERED-LATE-20261224.
-- Only a deadline's day was compared with the day of the review. One entered,
-- moved or opened again after the review, with a day before it, counted as
-- reviewed although no President had seen it. private.president_review_counts
-- is now the one rule, used by the President's list and by Mark reviewed. It
-- reads the case history, which a trigger writes for every change: not every
-- writer sets a deadline's updated_at, and the sweep that marks a passed step
-- missed does. History an organization's retention policy has removed (180
-- days at the least) no longer opens a review again.
--
-- public.list_vp_case_reviews already sends every row, newest first, with the
-- case reference, step, reviewer and time only, and does not change. Table
-- rights, row policies, triggers and both functions' signatures and grants
-- are unchanged, and no stored review is touched.
--
-- Order: after 20261221067079 (#15823), whose two functions this one replaces.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- The case writers' own lock first, then the table, the order they use.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table public.member_vp_case_reviews in access exclusive mode;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.get_vp_overview()')))
      is distinct from 'c21a961d70edaed88cec89ed99553b5a' then
    raise exception 'unreviewed predecessor: public.get_vp_overview()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.mark_vp_case_reviewed(uuid)')))
      is distinct from '260c28ee8c01f13f41a9c38dce79ac7a' then
    raise exception 'unreviewed predecessor: public.mark_vp_case_reviewed(uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table public.member_vp_case_reviews
  drop constraint member_vp_case_reviews_chapter_id_case_id_key;

-- Reads by case, and the removal of a case's reviews with the case.
create index member_vp_case_reviews_case_id_chapter_id_reviewed_at_idx
  on public.member_vp_case_reviews (case_id, chapter_id, reviewed_at desc);

-- Whether a review made at p_reviewed_at still covers every passed deadline
-- of the case. No API role may call it.
CREATE OR REPLACE FUNCTION private.president_review_counts(p_case_id uuid, p_case_deadline date, p_case_time_zone text, p_reviewed_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The case's own date: open again when it passed since the review, or was
  -- set or moved since the review and has passed.
  select not (
    p_case_deadline is not null
    and p_case_deadline < private.local_day(p_case_time_zone, pg_catalog.now())
    and (p_case_deadline >= private.local_day(p_case_time_zone, p_reviewed_at)
      or exists (
        select 1 from private.casework_record_versions v
        where v.case_id = p_case_id and v.at > p_reviewed_at
          and v.record_table = 'member_cases' and v.op = 'UPDATE'
          and v.old_row ->> 'deadline' is distinct from v.new_row ->> 'deadline'
      ))
  )
  -- An open step whose day has passed: the same, and also when it was entered
  -- or opened again since the review. The sweep that marks a passed step
  -- missed changes nothing a President has not seen.
  and not exists (
    select 1 from public.casework_deadlines d
    where d.case_id = p_case_id
      and d.status in ('active', 'extended', 'missed')
      and private.local_day(d.time_zone, d.due_at) < private.local_day(d.time_zone, pg_catalog.now())
      and (private.local_day(d.time_zone, d.due_at) >= private.local_day(d.time_zone, p_reviewed_at)
        or d.created_at > p_reviewed_at
        or exists (
          select 1 from private.casework_record_versions v
          where v.case_id = p_case_id and v.at > p_reviewed_at
            and v.record_table = 'casework_deadlines' and v.record_id = d.id::text and v.op = 'UPDATE'
            and (v.old_row ->> 'due_at' is distinct from v.new_row ->> 'due_at'
              or (v.old_row ->> 'status' in ('met', 'waived') and v.new_row ->> 'status' in ('active', 'extended', 'missed')))
        ))
  );
$function$;
revoke all on function private.president_review_counts(uuid, date, text, timestamptz) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_vp_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  caller_chapter text;
  member_count integer;
  new_this_year integer;
  active_grievances integer;
  turnout jsonb;
  attention jsonb;
  attention_queue jsonb;
  attention_total bigint := 0;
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

    -- #14656 (owner pick 14A): an overdue row is the case reference, its
    -- step and its deadline. No member name, case title or other identifying
    -- field leaves the server, for restricted and unrestricted cases alike.
    -- The profile join stays as the row filter it always was (the case's
    -- member must be a profile this leader may see); it selects nothing.
    -- attentionTotal counts every overdue row the same filter admits.
    -- #15823: attentionQueue is all of those rows, the ones no President has
    -- reviewed first, each with whether it was reviewed, so every overdue case
    -- can be reached. A review counts until another deadline of the case, a
    -- step's or its own, passes; then the case is to be reviewed again.
    -- attention stays the six earliest deadlines, whatever was reviewed:
    -- installed phone apps say exactly that beside it.
    -- A case is overdue by the shared rule, private.case_next_deadline: its
    -- earliest open step or its own date, whichever comes first, and that is
    -- the deadline a row shows. The first condition only narrows the cases
    -- the rule is asked about.
    select
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'step', s.step,
        'deadline', s.deadline) order by s.deadline, s.id) filter (where s.place <= 6), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'step', s.step,
        'deadline', s.deadline,
        'reviewed', s.reviewed) order by s.reviewed, s.deadline, s.id), '[]'::jsonb),
      pg_catalog.count(*)
    into attention, attention_queue, attention_total
    from (
      select c.id, c.reference, c.step, next_deadline.due_on as deadline,
        pg_catalog.row_number() over (order by next_deadline.due_on, c.id) as place,
        exists (
          select 1 from public.member_vp_case_reviews review
          where review.chapter_id = caller_chapter and review.case_id = c.id
            and private.president_review_counts(c.id, c.deadline, c.time_zone, review.reviewed_at)
        ) as reviewed
      from public.member_cases c
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
      cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
      where c.status = 'active'
        and (c.deadline < private.local_day(c.time_zone, pg_catalog.now())
          or exists (
            select 1 from public.casework_deadlines step_deadline
            where step_deadline.case_id = c.id
              and step_deadline.status in ('active', 'extended', 'missed')
              and step_deadline.due_at < pg_catalog.now()
          ))
        and next_deadline.days < 0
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
    ) s;
  else
    active_grievances := 0;
    attention := '[]'::jsonb;
    attention_queue := '[]'::jsonb;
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
    'attentionQueue', attention_queue,
    'attentionTotal', attention_total,
    'upcomingEvents', upcoming,
    'priorities', priorities,
    'membershipTrend', trend);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mark_vp_case_reviewed(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  -- #8311: the selected workspace, never the first legacy role row.
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  result_row public.member_vp_case_reviews%rowtype;
begin
  if caller is null or not public.member_has_role(array['vp']) or not (select private.mfa_satisfied()) then
    raise exception 'president role with MFA required' using errcode = '42501';
  end if;

  -- The case's own stored chapter, never its owner's selected one, which
  -- the owner can switch after the case was opened.
  if caller_chapter is null or not exists (
    select 1
    from public.member_cases c
    join public.chapters ch on ch.id = c.chapter_id
    where c.id = p_case_id and c.learning_undone_at is null
      and c.chapter_id = caller_chapter
      and c.organization_id is not distinct from caller_org
      and ch.organization_id is not distinct from caller_org
      and c.status = 'active'
      -- Overdue by the rule the President's list uses (#15823).
      and exists (
        select 1 from private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
        where next_deadline.days < 0
      )
  ) then
    raise exception 'attention case not found' using errcode = 'P0002';
  end if;

  -- Every review keeps its own row (#16232). One is added when the case has
  -- none, or when the newest no longer counts; otherwise the newest keeps its
  -- reviewer and time. A review that counts makes every later one count, so
  -- "no review counts" is "the newest does not", the rule of the list.
  insert into public.member_vp_case_reviews (chapter_id, case_id, reviewed_by)
  select caller_chapter, c.id, caller
    from public.member_cases c
   where c.id = p_case_id
     and not exists (
       select 1 from public.member_vp_case_reviews earlier
       where earlier.chapter_id = caller_chapter and earlier.case_id = c.id
         and private.president_review_counts(c.id, c.deadline, c.time_zone, earlier.reviewed_at)
     );

  select * into strict result_row
  from public.member_vp_case_reviews r
  where r.chapter_id = caller_chapter and r.case_id = p_case_id
  order by r.reviewed_at desc, r.id desc
  limit 1;

  return pg_catalog.jsonb_build_object(
    'caseId', result_row.case_id,
    'reviewedAt', result_row.reviewed_at,
    'reviewedBy', result_row.reviewed_by);
end;
end;
$function$;

-- Refresh the existing lifecycle receipts without creating a new exception.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('public.get_vp_overview()'::regprocedure, 'public.mark_vp_case_reviewed(uuid)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

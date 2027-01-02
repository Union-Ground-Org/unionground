-- Leadership and handoff rows name the step.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_vp_overview()', '787a49377b5d164eed425d813b96d44e'),
    ('public.list_vp_case_reviews()', '03088737f20176c8e34e5fb77062344c'),
    ('public.list_case_handoff_offers()', 'c0a552dacc81012a0a43d939b6c2473d'),
    ('private.casework_resolve_procedure(uuid,text,text)', '084fdd6a7cc72e61c224bd81e52a62bd')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.case_step_name(uuid,boolean)') is not null then
    raise exception 'already installed: private.case_step_name(uuid,boolean)' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.chapter_has_separate_procedures(uuid,text)') is not null then
    raise exception 'already installed: private.chapter_has_separate_procedures(uuid,text)' using errcode = '55000';
  end if;
end;
$preflight$;

create function private.chapter_has_separate_procedures(p_organization_id uuid, p_chapter_id text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from public.casework_procedures separate
    where separate.organization_id = p_organization_id and separate.active and separate.case_type is not null
      and (separate.chapter_id = p_chapter_id or separate.chapter_id is null));
$function$;
revoke all on function private.chapter_has_separate_procedures(uuid,text) from public, anon, authenticated, service_role;
comment on function private.chapter_has_separate_procedures(uuid,text) is
  '#16739: whether a chapter has an active procedure for one kind of case only, its own or the whole union''s. Where it has, a step or its name can tell the kind of a case.';

create function private.case_step_name(p_case_id uuid, p_only_when_same_for_every_kind boolean)
returns text language sql stable security definer set search_path = '' as $function$
  select named.label
  from public.member_cases c
  join public.casework_procedure_steps named
    on named.procedure_id = private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type)
   and named.key = c.step
  where c.id = p_case_id and c.status = 'active'
    and (not p_only_when_same_for_every_kind or not private.chapter_has_separate_procedures(c.organization_id, c.chapter_id));
$function$;
revoke all on function private.case_step_name(uuid,boolean) from public, anon, authenticated, service_role;
comment on function private.case_step_name(uuid,boolean) is
  '#15869: the name the procedure of an open case gives the step it stands on, or null. With true, for lists that must not tell the kind of a case, null as soon as the chapter has a separate procedure for any kind. The caller decides who sees the case.';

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
        'stepName', s.step_name,
        'deadline', s.deadline) order by s.deadline, s.id) filter (where s.place <= 6), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'step', s.step,
        'stepName', s.step_name,
        'deadline', s.deadline,
        'reviewed', s.reviewed) order by s.reviewed, s.deadline, s.id), '[]'::jsonb),
      pg_catalog.count(*)
    into attention, attention_queue, attention_total
    from (
      select c.id, c.reference,
        case when private.chapter_has_separate_procedures(c.organization_id, c.chapter_id) then null else c.step end as step,
        private.case_step_name(c.id, true) as step_name, next_deadline.due_on as deadline,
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
  -- By when it really ended, as the Advisor's overview picks it (#16328): the recorded end
  -- before a later planned one. A vote with no end so far comes last.
  order by
    case when least(b.closed_at, b.closes_at) <= pg_catalog.now()
      then least(b.closed_at, b.closes_at) end desc nulls last,
    b.closes_at desc,
    b.id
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

CREATE OR REPLACE FUNCTION public.list_vp_case_reviews()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  -- #8311: the selected workspace, never the first legacy role row.
  caller_chapter text := private.current_member_chapter();
  payload jsonb;
begin
  if caller is null or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role with MFA required' using errcode = '42501';
  end if;

  -- #14656 (owner pick 14A): a review row names the overdue case by its
  -- reference and step only; no case title, topic or case type.
  -- #16420: a review whose reviewer has no profile the reader may see (a deleted
  -- account, for one) stays in the list without a name. Left out, it let an
  -- earlier review of the same case pass for the newest.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'caseId', v.case_id,
    'reviewedAt', v.reviewed_at,
    'reviewedBy', p.id,
    'reviewerName', p.full_name,
    'stepName', private.case_step_name(v.case_id, true),
    'caseReference', c.reference,
    'caseStep', case when private.chapter_has_separate_procedures(c.organization_id, c.chapter_id) then null else c.step end
  ) order by v.reviewed_at desc, v.id desc), '[]'::jsonb)
  into payload
  from public.member_vp_case_reviews v
  left join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = v.reviewed_by
  join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c on c.id = v.case_id
  where v.chapter_id = caller_chapter;

  return payload;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_case_handoff_offers()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  org uuid := private.current_member_organization();
begin
  perform private.member_pin_require_full_session();
  if actor is null or org is null or private.mfa_satisfied() is not true
    or public.member_has_role(array['steward']) is not true then
    raise exception 'steward role required' using errcode = '42501', detail = 'case_handoff_scope';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', offer.id, 'from', offer.giver, 'caseType', offer.case_type,
      'step', offer.step, 'stepName', offer.step_name, 'dueOn', offer.due_on, 'sentAt', offer.created_at) order by offer.created_at, offer.id)
    from (
      select h.id, giver.full_name as giver, c.case_type, c.step, private.case_step_name(c.id, false) as step_name, h.created_at, (
        select min(due.day) from (
          select c.deadline as day
          union all select private.local_day(d.time_zone, d.due_at) from public.casework_deadlines d
            where d.case_id = c.id and d.status in ('active', 'extended', 'missed')
        ) due) as due_on
      from private.case_handoffs h
      join public.member_cases c on c.id = h.case_id
      join public.member_profiles giver on giver.id = h.from_steward_id
      where h.to_steward_id = actor and h.organization_id = org and private.case_handoff_open(h)
        and private.case_handoff_eligible(c.id, actor)
      order by h.created_at, h.id limit 50
    ) offer), '[]'::jsonb);
end;
$function$;

commit;

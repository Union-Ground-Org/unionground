-- REQ-UNIONGROUND-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218
-- (#14680, part b): the President desk's period read. One read,
-- public.get_vp_desk_trends, returns five figures for up to twelve weeks,
-- months or years in the chapter's time zone, over the helpers the three staff
-- desks already use (20261211041500, #13252):
--   openCases      cases open at the period's end
--   resolvedCases  cases resolved in the period
--   votesCast      votes counted in ballots that closed in the period
--   membersJoined  people who joined the chapter in the period
--   membersLeft    people who left the chapter in the period
-- "Membership change" is joined and left in each period, the project decision of
-- December 19, 2026, never the members
-- at a period's end.
--
-- Privacy: the picks of #13252 are unchanged.
-- Every figure is the size of one set of ids; private.staff_desk_trend_figure
-- withholds a set under the organization's floor (never under 25), and a set
-- private.pulse_release_safe refuses in the figure's own partition, as
-- "small_group", never 0. The trust model and the residuals named in
-- 20261211041500 apply word for word. The guard and the partitions table's
-- check are replaced only to accept this desk's scopes; the floor, the
-- refinement and every other scope are the live definition's.
--
-- Scope: the caller's own selected organization and chapter, the President
-- role there, a full two-step session. The case set is
-- public.get_vp_overview's (20261218192000), without its active-only filter,
-- since a past period needs the cases resolved since. The ballots are the ones
-- that read's turnout looks at: the chapter's and the whole organization's.
--
-- What a period can prove. The records start on August 22, 2026, when
-- organization memberships and their audit began; a period that starts earlier
-- is "history_unavailable" for votes, joined and left (cases keep their own
-- rule, private.staff_desk_case_trends).
--   Votes: a vote is one anonymous choice row that counts for turnout. It
-- names no member and outlives the voter's account, so a closed ballot's count
-- never changes. No record keeps who could vote when a ballot closed, so there
-- is no turnout rate: a share of eligible voters would be a guess.
--   Joined and left: the membership row keeps a person's first join and only
-- their latest removal, so both are replayed from every record of a change:
-- the row, accepted invitations, and the audited grants and removals. Reading a
-- person's records in order, a move in counts when they were out, and a move
-- out when they were in; a repeated grant counts nothing.
--   Deleted accounts: deleting an account removes the membership row, and the
-- records above keep the event without the person. A join that lost its person
-- cannot be told from a repeated grant, so joined is unavailable for the
-- periods that hold one. Nothing in this organization says when the account
-- was deleted, and deleting it ended the membership, so left is unavailable
-- for every period that ends after that person's first record.
--   Residual, accepted by name: "history_unavailable" on these two figures
-- says that some account that was once in the chapter has been deleted, and
-- about when it joined. It names nobody and gives no count.
--
-- Locks: ACCESS EXCLUSIVE on private.pulse_release_partitions for the check
-- (one validation scan of a small table).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
declare
  pin record;
begin
  for pin in
    select * from (values
      ('private.pulse_release_safe(uuid,jsonb,text)', '84b454a4c6411cc5923b7494c76a14ef'),
      ('private.staff_desk_trend_periods(text,text,integer,timestamp with time zone)', '98b0c05fd0c8a2a7e44fd4625c036b2e'),
      ('private.staff_desk_case_trends(uuid[],text,text,integer,timestamp with time zone)', 'abed05c28dba926779739f86f6c9a575'),
      ('private.staff_desk_trend_figure(uuid,text,text,text,text[],jsonb,integer)', 'a2c9763ed5b6a487c036b8dcabecce0f'),
      ('public.get_vp_overview()', '54b1f8ebfd441b7e42a86215d25730f1')
    ) as pins(signature, digest)
  loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
        and c.conname = 'pulse_release_partitions_scope_check') is distinct from '2c0ac198a8de7e5461b1d64679cdf1b4' then
    raise exception 'unreviewed predecessor: pulse_release_partitions_scope_check' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table private.pulse_release_partitions drop constraint pulse_release_partitions_scope_check;
alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check
  check (scope = '' or scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount)|vp-openCases)-(at|now)|desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions)|vp-(resolvedCases|votesCast|membersJoined|membersLeft))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$');

CREATE OR REPLACE FUNCTION private.pulse_release_safe(p_org uuid, p_groups jsonb, p_scope text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  floor_value integer;
  salt bytea;
  prior jsonb;
  working jsonb;
  refined jsonb;
  source_group jsonb;
  atom jsonb;
  tokens jsonb;
  token_set jsonb;
  known_set jsonb;
  inside_group jsonb;
  outside_group jsonb;
  newcomers jsonb;
begin
  -- Only authenticated server reads call this helper, after their source gate.
  if (select auth.uid()) is null or not private.mfa_satisfied()
    or p_org is distinct from private.current_member_organization()
    or not private.is_organization_member(p_org)
    or not private.organization_is_union(p_org) then return false; end if;
  -- '' is the organization-wide partition every other Pulse chart keeps;
  -- a Casework read names its chart and the Monday of its week (#12669).
  -- A staff desk trend names its desk and figure, then at:<end day> or
  -- now:<Monday> for a figure counted at an instant, or <unit>:<first day>
  -- for one counted within a period, in the group's zone (#13252).
  -- get_coordinator_kpis' resolved, every resolved case counted now, is
  -- desk-coordinator-resolved-now:<Monday> (#13932). The Advisor desk's
  -- restricted count is desk-advisor-restrictedOpen-now:<Monday> (#14811).
  -- The President desk's trends are desk-vp-<figure>, keyed the same way (#14680).
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount)|vp-openCases)-(at|now)|desk-coordinator-resolved-now|desk-advisor-restrictedOpen-now|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions)|vp-(resolvedCases|votesCast|membersJoined|membersLeft))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false; end if;
  floor_value := private.organization_limit(p_org,'limits.analytics.anonymity_floor');
  if floor_value is null or floor_value<1 or pg_catalog.jsonb_typeof(p_groups) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_groups)>32 then return false; end if;
  if exists(select 1 from pg_catalog.jsonb_array_elements(p_groups) g where pg_catalog.jsonb_typeof(g) is distinct from 'array') then return false; end if;
  if (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(p_groups) g cross join lateral pg_catalog.jsonb_array_elements(g) person)>60000 then return false; end if;
  insert into private.pulse_release_partitions(organization_id,scope) values(p_org,p_scope) on conflict do nothing;
  select s.secret,s.atoms into salt,prior from private.pulse_release_partitions s where s.organization_id=p_org and s.scope=p_scope for update;
  working:=prior;
  if exists(select 1 from pg_catalog.jsonb_array_elements(working) a where pg_catalog.jsonb_array_length(a)<floor_value) then return false; end if;
  for source_group in select value from pg_catalog.jsonb_array_elements(p_groups) loop
    select coalesce(pg_catalog.jsonb_agg(t order by t),'[]'::jsonb) into tokens from (
      select distinct pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(person::uuid::text,'UTF8'),salt,'sha256'),'hex') t
      from pg_catalog.jsonb_array_elements_text(source_group) person
    ) hashed;
    if pg_catalog.jsonb_array_length(tokens)=0 then continue; end if;
    if pg_catalog.jsonb_array_length(tokens)<floor_value then return false; end if;
    select pg_catalog.jsonb_object_agg(t,true) into token_set from pg_catalog.jsonb_array_elements_text(tokens) t;
    select coalesce(pg_catalog.jsonb_object_agg(t,true),'{}'::jsonb) into known_set
      from pg_catalog.jsonb_array_elements(working) a cross join lateral pg_catalog.jsonb_array_elements_text(a) t;
    refined:='[]'::jsonb;
    for atom in select value from pg_catalog.jsonb_array_elements(working) loop
      select coalesce(pg_catalog.jsonb_agg(t order by t) filter(where token_set ? t),'[]'::jsonb),
        coalesce(pg_catalog.jsonb_agg(t order by t) filter(where not (token_set ? t)),'[]'::jsonb)
      into inside_group,outside_group from pg_catalog.jsonb_array_elements_text(atom) t;
      if (pg_catalog.jsonb_array_length(inside_group)>0 and pg_catalog.jsonb_array_length(inside_group)<floor_value)
        or (pg_catalog.jsonb_array_length(outside_group)>0 and pg_catalog.jsonb_array_length(outside_group)<floor_value) then return false; end if;
      if pg_catalog.jsonb_array_length(inside_group)>0 then refined:=refined||pg_catalog.jsonb_build_array(inside_group); end if;
      if pg_catalog.jsonb_array_length(outside_group)>0 then refined:=refined||pg_catalog.jsonb_build_array(outside_group); end if;
    end loop;
    select coalesce(pg_catalog.jsonb_agg(t order by t),'[]'::jsonb) into newcomers
    from pg_catalog.jsonb_array_elements_text(tokens) t
    where not (known_set ? t);
    if pg_catalog.jsonb_array_length(newcomers)>0 then
      if pg_catalog.jsonb_array_length(newcomers)<floor_value then return false; end if;
      refined:=refined||pg_catalog.jsonb_build_array(newcomers);
    end if;
    working:=refined;
    if pg_catalog.jsonb_array_length(working)>2048 or pg_catalog.pg_column_size(working)>4194304 then return false; end if;
  end loop;
  if working is distinct from prior then update private.pulse_release_partitions set atoms=working where organization_id=p_org and scope=p_scope; end if;
  return true;
end;
end;
$function$;
revoke all on function private.pulse_release_safe(uuid, jsonb, text) from public, anon, authenticated, service_role;

create function public.get_vp_desk_trends(p_unit text default 'month', p_periods integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  history_start constant timestamptz := timestamptz '2026-08-22 00:00:00+00';
  zone text;
  floor_size integer;
  caller_has_scopes boolean := false;
  case_ids uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  open_set jsonb; resolved_set jsonb; vote_set jsonb; joined_set jsonb; left_set jsonb;
begin
  if caller is null or not public.member_has_role(array['vp']) then
    raise exception 'president role required' using errcode = '42501';
  end if;
  if org is null or caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  -- get_vp_overview's leadership gate for a President. There a closed gate
  -- counts nothing; here it refuses, so a hidden desk never reads as a trend.
  if not (private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and (not private.staff_mfa_required(org) or private.has_second_factor(caller))
    and (private.member_has_chapter_role(caller_chapter, array['vp'])
      or private.has_organization_role(org, array['vp']))) then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(org, caller_chapter);
  floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');

  -- The overview's open-case filter, unchanged but for its status.
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(c.id), array[]::uuid[]) into case_ids
  from public.member_cases c
  where c.learning_undone_at is null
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
    and c.organization_id = org
    and c.chapter_id = caller_chapter;

  with periods as materialized (
    select p.* from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  ),
  -- A ballot closed when an officer closed it or at its closing time,
  -- whichever came first. One closed with no recorded time was closed before
  -- closing was recorded (August 12, 2026), so in none of these periods.
  closed_ballots as materialized (
    select b.id, case when b.campaign_state = 'open' or b.closed_at is not null
      then least(b.closes_at, b.closed_at) end as closed_at
    from public.member_ballots b
    where b.campaign_state <> 'draft'
      and b.organization_id = org
      and (b.chapter_id is null or b.chapter_id = caller_chapter)
  ),
  -- Every record of a person entering or leaving this chapter. A null person
  -- is an account deleted since.
  records as materialized (
    select m.user_id as person, m.joined_at as at, true as inside
    from public.member_chapter_memberships m
    where m.chapter_id = caller_chapter
    union all
    select m.user_id, m.revoked_at, false
    from public.member_chapter_memberships m
    where m.chapter_id = caller_chapter and m.revoked_at is not null
    union all
    select i.auth_user_id, i.accepted_at, true
    from public.member_invitations i
    where i.chapter_id = caller_chapter and i.status = 'accepted'
    union all
    select a.target_user, a.created_at, a.action = 'grant_chapter_membership'
    from public.member_admin_audit a
    where a.action in ('grant_chapter_membership', 'revoke_chapter_membership')
      and a.detail ->> 'chapterId' = caller_chapter
    union all
    -- An organization's directory sync removes a person from every chapter
    -- they are in; one who was not in this chapter then is already out here.
    select l.entity_id::uuid, l.occurred_at, false
    from public.organization_audit_ledger l
    where l.organization_id = org and l.event_type = 'membership.scim_deprovisioned'
    union all
    -- Creating a chapter or an organization makes its creator a member with no
    -- invitation or grant.
    select a.actor, a.created_at, true
    from public.member_admin_audit a
    where a.action = 'create_chapter' and a.detail ->> 'chapterId' = caller_chapter and a.actor is null
    union all
    select l.actor_user_id, l.occurred_at, true
    from public.organization_audit_ledger l
    where l.organization_id = org and l.event_type = 'organization_self_created'
      and l.metadata ->> 'chapterId' = caller_chapter and l.actor_user_id is null
  ),
  moves as materialized (
    select r.person, r.at, r.inside,
      pg_catalog.lag(r.inside) over (partition by r.person order by r.at, r.inside desc) as was_inside
    from records r
    where r.person is not null
  ),
  sets as materialized (
    select p.ordinal, p.start_day, p.end_day, p.is_current,
      case when p.start_at >= history_start then
        (select coalesce(pg_catalog.jsonb_agg(choice.id), '[]'::jsonb)
         from closed_ballots b
         join public.member_ballot_choices choice on choice.ballot_id = b.id and choice.counts_for_turnout
         where b.closed_at >= p.start_at and b.closed_at < p.end_at) end as vote_ids,
      case when p.start_at >= history_start and not exists (
          select 1 from records lost
          where lost.person is null and lost.inside and lost.at >= p.start_at and (p.is_current or lost.at < p.end_at)) then
        (select coalesce(pg_catalog.jsonb_agg(distinct m.person), '[]'::jsonb)
         from moves m
         where m.inside and m.was_inside is not true
           and m.at >= p.start_at and (p.is_current or m.at < p.end_at)) end as joined_ids,
      case when p.start_at >= history_start and not exists (
          select 1 from records lost where lost.person is null and (p.is_current or lost.at < p.end_at)) then
        (select coalesce(pg_catalog.jsonb_agg(distinct m.person), '[]'::jsonb)
         from moves m
         where not m.inside and m.was_inside
           and m.at >= p.start_at and (p.is_current or m.at < p.end_at)) end as left_ids
    from periods p
  )
  select pg_catalog.array_agg(case when s.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || s.end_day::text end order by s.ordinal),
    pg_catalog.array_agg(p_unit || ':' || s.start_day::text order by s.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', s.start_day, 'end', s.end_day) order by s.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by s.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by s.ordinal),
    pg_catalog.jsonb_agg(s.vote_ids order by s.ordinal),
    pg_catalog.jsonb_agg(s.joined_ids order by s.ordinal),
    pg_catalog.jsonb_agg(s.left_ids order by s.ordinal)
  into at_keys, unit_keys, periods, open_set, resolved_set, vote_set, joined_set, left_set
  from sets s
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = s.ordinal;

  scope := 'desk-vp-%s-';
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'openCases', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'openCases'), 'count', 'down', at_keys, open_set, floor_size),
      'resolvedCases', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'resolvedCases'), 'count', 'up', unit_keys, resolved_set, floor_size),
      'votesCast', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'votesCast'), 'count', 'up', unit_keys, vote_set, floor_size),
      'membersJoined', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'membersJoined'), 'count', 'up', unit_keys, joined_set, floor_size),
      'membersLeft', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'membersLeft'), 'count', 'down', unit_keys, left_set, floor_size)));
end;
end;
$function$;

revoke all on function public.get_vp_desk_trends(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_vp_desk_trends(text, integer) to authenticated;
comment on function public.get_vp_desk_trends(text, integer) is
  'REQ-UNIONGROUND-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218 (#14680): the President desk''s openCases, resolvedCases, votesCast (votes counted in ballots that closed in the period), membersJoined and membersLeft per week, month or year in the chapter''s zone, for the selected chapter. A value under the organization''s small-group floor, or one the partition guard refuses, is null with reason small_group; a period the records cannot prove, a deleted account''s join or departure included, is null with reason history_unavailable. President role, full two-step session, an organization and its chapter required (42501); other units 22023.';

commit;

-- REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): the
-- staff desks' period reads. The Coordinator, Advisor and Admin desks each get
-- one read that returns their figures for up to twelve periods (a week that
-- starts on Monday, a month or a year, in the group's own time zone), oldest
-- first, the last being the period that holds today. Owner picks 1B 2B 3A 4A
--:
--   1B  p_unit is week, month (the default) or year; anything else is 22023.
--   2B  every value under the organization's small-group floor
--       (limits.analytics.anonymity_floor, never under 25) is null with the
--       reason "small_group", zero included, never 0. A resolution rate is
--       null with that reason when its base, or either count it is made of,
--       is under the floor, so a hidden count can never be worked out from
--       the rate and a shown count.
--   3A  the Admin desk counts events held and admin actions recorded in
--       each period; staff roles granted reads History unavailable in every
--       period, since no audited grant can be proved a real change.
--   4A  a period the records cannot prove is null with the reason
--       "history_unavailable". The Advisor's members covered and steward
--       count cannot be proved for any earlier period (see that read), so
--       only today's is shown.
-- Case state at a period's end comes from private.casework_record_versions,
-- kept for each case's life since 20260917143000. Each read repeats its
-- desk's role, MFA, platform-organization and chapter checks and takes its
-- case set from the desk read's own visibility rule, copied unchanged
-- (get_coordinator_kpis 20261203024031, get_advisor_overview 20261205134343,
-- get_admin_audit 20261113131000). Every helper called is pinned below.
--
-- Partition D (controller ruling, Thu Dec 10, 2026, 5:57 PM ET): a history of
-- floored counts can still show a one-person change (26, then 27). Every
-- value the reads release is the size of one set of ids, and that set goes
-- to Pulse's guard, private.pulse_release_safe (20261206094000, latest
-- 20261206104030), in its own partition. A figure counted at an instant
-- (open cases and grievances, in arbitration, due this week, members covered,
-- stewards) is keyed by that instant, not by the unit (C956, after the
-- controller's ruling): a past period by its end day (desk-<desk>-<figure>-at:
-- <end day>), so every unit whose period ends that day shares the partition,
-- and the current period, counted now, by the Monday of the current week in
-- the group's zone (desk-<desk>-<figure>-now:<Monday>) for every unit, as
-- Pulse's Open and overdue keys its live snapshot. A figure counted within a
-- period (resolved, events held, role grants, admin actions) keeps one
-- partition per unit and period (desk-<desk>-<figure>-<unit>:<first day>).
-- A set the guard refuses is null with the reason "small_group". The guard
-- is re-emitted here only to accept those scopes, in its regular expression
-- and in the partitions table's check; its floor and refinement are
-- unchanged. The reads write privacy state through it, so they are volatile
-- and take the shared case-graph read admission first, as the Pulse reads do.
-- The sets: members covered and stewards are people. Case figures are case
-- ids, because their labels count cases (Open cases, Resolved, Due this
-- week): a set of distinct owners would be a count of members, a different
-- figure. The resolution rate has no partition of its own; it is released
-- only when both counts it is made of were released in that period. Admin
-- figures are records, not people: events by a uuid made from the event's
-- text id (md5), role grants and admin actions by their audit rows' ids.
--
-- Trust model (as 20261206094000 states it for Casework). The floor and the
-- partition protect each figure and each later release of that same figure
-- for that same instant or period, in any unit for a figure counted at an
-- instant, nothing more. Across figures and periods the partitions check
-- nothing and there is no size bound: a sum or difference
-- of figures may isolate a group as small as one case or one person. What
-- bounds it is the row filter alone: every set is computed on the read itself
-- from the rows the caller's own desk read admits today (the case CTEs of
-- get_coordinator_kpis and get_advisor_overview, the overview's roster, the
-- Admin desk's own organization and chapter). Residuals accepted by name:
--  (a) access that shrinks between reads: a set read before the reader loses
--      a case, a chapter or a role, compared with one read after, can isolate
--      cases or people the reader can no longer open;
--  (b) the withheld/shown bit across readers: partitions are keyed by
--      organization and scope, not by reader, so a narrower reader's figure
--      can be withheld because of a wider reader's earlier release of the same
--      figure and period;
--  (c) the weekly reset of the figures counted now: their current-period
--      partition is the current week in the group's zone, so each Monday it
--      starts empty and a refresh across the week boundary is checked against
--      the floor only, not against the previous week's releases; within the
--      week, once a set is released a later set differing from it by fewer
--      than the floor stays withheld, in every unit;
--  (d) units, for the figures counted within a period (resolved, events held,
--      role grants, admin actions): a week, the month holding it and the year
--      holding both are separate partitions, so across units the partitions
--      check nothing and there is no size bound: a difference of such figures
--      (the month less the weeks shown inside it, or one unit's current period
--      read before and after a change against another's) may isolate a group
--      as small as one case, grant, action or event;
--  (e) case counts are case ids, not people: one member with several cases
--      can make a released case set, and its changes, rest on fewer people than
--      the floor (the 2B floor already counts cases on these figures).
-- Nothing is cached or shared across readers; payloads carry counts, the
-- period's dates and the zone only.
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
      ('private.local_day(text,timestamp with time zone)', 'afc71dbface7294d486c13426a178206'),
      ('private.local_day_start(text,date)', '633259fe93d6393db70822141412de8d'),
      ('private.group_time_zone(uuid,text,uuid)', '6ff98afe7f975eb91bb4782dc8e52704'),
      ('private.organization_limit(uuid,text)', '951edfe3a6dcbde5eb3755d715365e4d'),
      ('private.mfa_satisfied()', '89459ac3c9875981727e0aed757bbb74'),
      ('public.member_has_role(text[])', 'b04a677b715ff977d3b52f2c1086e6d2'),
      ('private.member_has_chapter_role(text,text[])', '298a27f39862fd41dd7f83db18c2c8e2'),
      ('private.organization_is_platform(uuid)', '489637b1c116ba72ca127a2e527a1249'),
      ('private.organization_is_union(uuid)', '73c661841dd9a4b947010042dfd063c0'),
      ('private.current_member_organization()', '9a06766b8d950d021194ff4036486894'),
      ('private.current_member_chapter()', '595e2964be2b09a287b4a051789808bb'),
      ('private.current_mobile_staff_organization()', 'e6d93ebf2e4ea3ada7a77f6c82cbbb07'),
      ('private.has_organization_role(uuid,text[])', '5830bf262644ea5a26ff496f38f89551'),
      ('private.staff_visible_member_ids(text)', 'c6aca59686f07cb9a278dac5453c85ae'),
      ('private.steward_assignment_scopes(uuid,text)', '3ccf7d7d226ad858ec349d5e3dc6953d'),
      ('private.actor_has_chapter_staff_role(uuid,text)', '260b3e038016a752fdf3522b797145a7'),
      ('private.organization_steward_unassigned(uuid,text)', '4a8d263cf24e31a5089bf961c3748aa3'),
      ('private.case_scope_and_identity_allowed(public.member_cases)', '78c074dbdf8160bce2147ad3d62aa16a'),
      ('private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)', '140108958d226303c8da585911e6bdc6'),
      ('private.actor_role_covers_member(uuid,text,text,uuid,boolean)', '9697b44091d72ea445067ad755892e27'),
      ('private.chapter_grievance_steward_scope(text,uuid)', '9bad4054f8743d77fd0e105d437dc6d8'),
      ('private.casework_actor_has_active_grant(uuid)', 'bc54b72a8024fe5516a927cf3db0db39'),
      ('private.member_case_row_visible(public.member_cases)', '25268911e4badb1645939107bc99c630'),
      ('private.organization_member_roles(uuid,uuid,text)', 'e6100dc5e543b4e90b4849a2a2e0499d'),
      ('private.pulse_release_safe(uuid,jsonb,text)', 'eceb19437f3fecc0082cefdd77501032'),
      ('private.lock_case_graph_read()', 'deb6a731eed8a9210ba16284f58cc057')
    ) as pins(signature, digest)
  loop
    if pg_catalog.to_regprocedure(pin.signature) is null
      or pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regprocedure('public.get_coordinator_desk_trends(text,integer)') is not null
    or pg_catalog.to_regprocedure('public.get_advisor_desk_trends(text,integer)') is not null
    or pg_catalog.to_regprocedure('public.get_admin_desk_trends(text,integer)') is not null
    or pg_catalog.to_regprocedure('private.staff_desk_trend_periods(text,text,integer,timestamp with time zone)') is not null
    or pg_catalog.to_regprocedure('private.staff_desk_case_trends(uuid[],text,text,integer,timestamp with time zone)') is not null
    or pg_catalog.to_regprocedure('private.staff_desk_trend_figure(uuid,text,text,text,text[],jsonb,integer)') is not null
    or pg_catalog.to_regprocedure('private.staff_desk_trend_rate(jsonb,jsonb)') is not null then
    raise exception 'staff desk trend reads already exist' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.pulse_release_partitions'::pg_catalog.regclass
        and c.conname = 'pulse_release_partitions_scope_check') is distinct from '4b2e794c14faa8cfeb9e552b6d454339' then
    raise exception 'unreviewed predecessor: pulse_release_partitions_scope_check' using errcode = '55000';
  end if;
  -- The guard carries no setting beyond its search_path; keep it that way.
  if (select p.proconfig from pg_catalog.pg_proc p
      where p.oid = 'private.pulse_release_safe(uuid,jsonb,text)'::pg_catalog.regprocedure) is distinct from array['search_path=""'] then
    raise exception 'unreviewed predecessor settings: private.pulse_release_safe(uuid,jsonb,text)' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Partition D for the staff desk trends: the partitions table and the guard
-- accept two more families of scopes, desk-<desk>-<figure>-(at|now):<day> and
-- desk-<desk>-<figure>-<unit>:<first day>.
-- Every existing scope, and every byte of the guard but its regular
-- expression and one comment, is the latest definition (20261206104030).
alter table private.pulse_release_partitions drop constraint pulse_release_partitions_scope_check;
alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check
  check (scope = '' or scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount))-(at|now)|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$');
comment on table private.pulse_release_partitions is '#8927, #12669, #13252: RPC-only privacy comparison state. Scope '''' is the organization-wide partition every Pulse chart but Casework uses; a Casework read keeps one partition per chart and week (scope chart:YYYY-MM-DD); a staff desk trend keeps one per desk and figure and, for a figure counted at an instant, per end day (desk-<desk>-<figure>-at:YYYY-MM-DD) or current week (desk-<desk>-<figure>-now:<Monday>), else per unit and period (desk-<desk>-<figure>-<unit>:YYYY-MM-DD). Salted per row, unlinkable outside this table; no account UUIDs, raw votes, source identifiers or figures. All nonempty Boolean atoms must meet the current floor. Never prune or reset a partition: doing so would forget previously disclosed intersections.';

create or replace function private.pulse_release_safe(p_org uuid, p_groups jsonb, p_scope text)
returns boolean language plpgsql security definer set search_path = '' as $function$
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
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status|desk-(coordinator-(openCases|dueThisWeek|inArbitration)|advisor-(membersCovered|openGrievances|stewardCount))-(at|now)|desk-(coordinator-resolved|advisor-resolvedGrievances|admin-(eventsHeld|roleGrants|adminActions))-(week|month|year)):[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false; end if;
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
revoke all on function private.pulse_release_safe(uuid,jsonb,text) from public,anon,authenticated,service_role;

-- The periods of a desk trend, oldest first. A week starts on Monday. Bounds
-- are instants in the named zone: a period starts at the first instant of its
-- first local day and ends at the first instant of the next period's first
-- day, except the current period, which ends at p_at (its end day is today).
-- A first day the zone skipped altogether starts at the next day's start.
create function private.staff_desk_trend_periods(p_time_zone text, p_unit text, p_periods integer, p_at timestamptz)
returns table(ordinal integer, start_day date, end_day date, start_at timestamptz, end_at timestamptz, is_current boolean)
language plpgsql
stable
set search_path = ''
as $function$
declare
  today date;
  span interval;
  current_start date;
  total integer := greatest(1, least(coalesce(p_periods, 12), 12));
begin
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  if p_time_zone is null or p_at is null then
    raise exception 'time zone and instant required' using errcode = '22023';
  end if;
  today := private.local_day(p_time_zone, p_at);
  span := case p_unit when 'week' then interval '7 days' when 'month' then interval '1 month' else interval '1 year' end;
  current_start := pg_catalog.date_trunc(p_unit, today::timestamp)::date;
  return query
    select (total - back.k)::integer,
      bounds.first_day,
      case when back.k = 0 then today else bounds.next_day - 1 end,
      coalesce(private.local_day_start(p_time_zone, bounds.first_day),
        private.local_day_start(p_time_zone, bounds.first_day + 1)),
      case when back.k = 0 then p_at
        else coalesce(private.local_day_start(p_time_zone, bounds.next_day),
          private.local_day_start(p_time_zone, bounds.next_day + 1)) end,
      back.k = 0
    from pg_catalog.generate_series(total - 1, 0, -1) as back(k)
    cross join lateral (
      select (current_start - back.k * span)::date as first_day,
        (current_start - (back.k - 1) * span)::date as next_day
    ) bounds
    order by back.k desc;
end;
$function$;

-- Case figures per period for a case set the caller's desk already admits.
-- A case's state at a period's end is its newest captured version before
-- that end; with none, the old row of its first later update, or its
-- current row when it was never written since (capture has kept every
-- write since 20260917143000). A case first inserted after the end did not
-- exist then. A case whose state at a period's end cannot be read that way
-- leaves the figures counted at that end (open, in arbitration, due)
-- unavailable for the period (snapshot_unavailable); a period that starts
-- before capture began leaves resolved-in-period unavailable
-- (period_unavailable), since a resolution before capture left no version.
-- Each figure is a set of case ids; its count is the set's size.
-- Resolved is the cases moved from active to resolved inside the period.
-- Due this week is the cases active at the end whose deadline, as the
-- case had it then, falls in the seven local days (in the case's own zone, as
-- get_coordinator_kpis counts) that start on the day the period ends.
create function private.staff_desk_case_trends(p_case_ids uuid[], p_time_zone text, p_unit text, p_periods integer, p_at timestamptz)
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
    coalesce(pg_catalog.array_agg(s.case_id) filter (where s.kind = 'known' and s.status = 'active' and s.deadline is not null
      and s.deadline between s.end_day_local and s.end_day_local + 6), '{}'::uuid[])
  from periods p
  left join dated s on s.ordinal = p.ordinal
  left join resolutions r on r.ordinal = p.ordinal
  group by p.ordinal, p.start_at, r.ids
  order by p.ordinal;
$function$;

-- One figure of a desk trend. p_sets holds one entry per period, oldest
-- first: null when the records cannot prove the period, else the ids behind
-- the value. p_keys names each period's partition after p_scope: at:<end
-- day> or now:<Monday> for a figure counted at an instant, <unit>:<first
-- day> for one counted within the period. A set under the floor, or one the
-- guard refuses in that partition, is null with the reason small_group; a
-- released value is the set's size.
create function private.staff_desk_trend_figure(p_org uuid, p_scope text, p_measure text, p_good_when text,
  p_keys text[], p_sets jsonb, p_floor integer)
returns jsonb
language plpgsql
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  history jsonb := '[]'::jsonb;
  reasons jsonb := '[]'::jsonb;
  members jsonb;
  size integer;
begin
  for position in 1 .. coalesce(pg_catalog.array_length(p_keys, 1), 0) loop
    members := p_sets -> (position - 1);
    if members is null or pg_catalog.jsonb_typeof(members) <> 'array' then
      history := history || 'null'::jsonb;
      reasons := reasons || '"history_unavailable"'::jsonb;
      continue;
    end if;
    select pg_catalog.count(distinct m) into size from pg_catalog.jsonb_array_elements_text(members) m;
    if size < p_floor or not private.pulse_release_safe(p_org, pg_catalog.jsonb_build_array(members),
        p_scope || p_keys[position]) then
      history := history || 'null'::jsonb;
      reasons := reasons || '"small_group"'::jsonb;
    else
      history := history || pg_catalog.to_jsonb(size);
      reasons := reasons || 'null'::jsonb;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('unit', p_measure, 'goodWhen', p_good_when, 'history', history, 'reasons', reasons);
end;
end;
$function$;

-- A resolution rate from two released figures: shown only where both
-- counts were released, unavailable where either period is.
create function private.staff_desk_trend_rate(p_resolved jsonb, p_open jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object('unit', 'percent', 'goodWhen', 'up',
    'history', coalesce(pg_catalog.jsonb_agg(case
      when r.value = 'null'::jsonb or o.value = 'null'::jsonb then null
      else pg_catalog.round(100.0 * (r.value)::integer / ((r.value)::integer + (o.value)::integer))::integer end order by r.n), '[]'::jsonb),
    'reasons', coalesce(pg_catalog.jsonb_agg(case
      when p_resolved -> 'reasons' ->> (r.n::integer - 1) = 'history_unavailable'
        or p_open -> 'reasons' ->> (r.n::integer - 1) = 'history_unavailable' then 'history_unavailable'
      when r.value = 'null'::jsonb or o.value = 'null'::jsonb then 'small_group' end order by r.n), '[]'::jsonb))
  from pg_catalog.jsonb_array_elements(p_resolved -> 'history') with ordinality r(value, n)
  join pg_catalog.jsonb_array_elements(p_open -> 'history') with ordinality o(value, n) on o.n = r.n;
$function$;

-- The Coordinator desk's figures per period (openCases, dueThisWeek,
-- inArbitration, resolved, resolutionRate). The case set is the one
-- public.get_coordinator_kpis counts today (its CTEs, unchanged).
create function public.get_coordinator_desk_trends(p_unit text default 'month', p_periods integer default 12)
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

-- The Advisor desk's figures per period. Members covered and the case set
-- follow public.get_advisor_overview (20261205134343) for an organization's
-- chapter; an ownerless legacy chapter has no zone or floor and is refused.
-- Members covered and the steward count are today's only; every earlier
-- period reads History unavailable (pick 4A, failing closed): account
-- deletion removes memberships and roles with no record by organization,
-- a re-joined membership keeps its first join, and the role writers have
-- audited grants that changed nothing, so no earlier count can be proved
--.
create function public.get_advisor_desk_trends(p_unit text default 'month', p_periods integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'membersCovered', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'membersCovered'), 'count', 'up', at_keys, member_set, floor_size),
      'openGrievances', open_figure,
      'resolvedGrievances', resolved_figure,
      'stewardCount', private.staff_desk_trend_figure(caller_org, pg_catalog.format(scope, 'stewardCount'), 'count', 'up', at_keys, steward_set, floor_size),
      'resolutionRate', private.staff_desk_trend_rate(resolved_figure, open_figure)));
end;
end;
$function$;


-- The Admin desk's figures per period (pick 3A): events held in the
-- selected chapter (the events list's scope), staff roles granted (History
-- unavailable in every period, see below), and the admin actions the
-- Recent admin activity list reads for the organization. The audit trail
-- reaches every source from August 22, 2026; earlier periods are unavailable.
create function public.get_admin_desk_trends(p_unit text default 'month', p_periods integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  audit_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  audit_history_start constant timestamptz := timestamptz '2026-08-22 00:00:00+00';
  zone text;
  floor_size integer;
  scope text;
  unit_keys text[];
  periods jsonb;
  event_set jsonb; grant_set jsonb; action_set jsonb;
begin
  if caller is null
     or audit_org is null
     or not private.member_has_chapter_role(private.current_member_chapter(), array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(audit_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = audit_org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(audit_org, caller_chapter);
  floor_size := private.organization_limit(audit_org, 'limits.analytics.anonymity_floor');

  with periods as materialized (
    select p.* from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  ),
  actions as materialized (
    select m.id, m.created_at from public.member_admin_audit m
    where m.organization_id is not null and m.organization_id = audit_org
    union all
    select c.id, c.created_at from public.organization_configuration_audit c
    where c.organization_id = audit_org and c.action in ('setting_updated', 'setting_reset')
    union all
    select e.id, e.created_at from public.organization_audit_events e
    where e.organization_id = audit_org
      and e.event_type in ('organization_role_granted', 'organization_role_revoked')
      and not (e.metadata ? 'chapterId')
  ),
  -- One id set per figure and period. An event's id is text; its set holds a
  -- uuid made from it (md5), one per event. Audit rows keep their own ids.
  sets as materialized (
    select p.ordinal, p.start_day, p.end_day,
      (select coalesce(pg_catalog.jsonb_agg(distinct pg_catalog.md5(e.id)::uuid), '[]'::jsonb) from public.member_events e
        where e.chapter_id = caller_chapter and e.cancelled_at is null
          and coalesce(e.starts_at, private.local_day_start(zone, e.event_date)) >= p.start_at
          and coalesce(e.starts_at, private.local_day_start(zone, e.event_date)) < p.end_at) as event_ids,
      -- Staff roles granted cannot be proved from the audit rows: an
      -- invitation assigns roles with no audit row, and the role writers
      -- audit a grant or a revoke even when it changed nothing, so no
      -- grant can be told to be a real change. Every period is unavailable
      -- until grants are recorded with what they changed (ledger 1620;
      -- #13918).
      null::jsonb as grant_ids,
      case when p.start_at < audit_history_start then null else
        (select coalesce(pg_catalog.jsonb_agg(distinct a.id), '[]'::jsonb) from actions a
          where a.created_at >= p.start_at and (p.is_current or a.created_at < p.end_at)) end as action_ids
    from periods p
  )
  select pg_catalog.array_agg(p_unit || ':' || f.start_day::text order by f.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', f.start_day, 'end', f.end_day) order by f.ordinal),
    pg_catalog.jsonb_agg(f.event_ids order by f.ordinal),
    pg_catalog.jsonb_agg(f.grant_ids order by f.ordinal),
    pg_catalog.jsonb_agg(f.action_ids order by f.ordinal)
  into unit_keys, periods, event_set, grant_set, action_set
  from sets f;

  scope := 'desk-admin-%s-';
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'eventsHeld', private.staff_desk_trend_figure(audit_org, pg_catalog.format(scope, 'eventsHeld'), 'count', 'up', unit_keys, event_set, floor_size),
      'roleGrants', private.staff_desk_trend_figure(audit_org, pg_catalog.format(scope, 'roleGrants'), 'count', null, unit_keys, grant_set, floor_size),
      'adminActions', private.staff_desk_trend_figure(audit_org, pg_catalog.format(scope, 'adminActions'), 'count', null, unit_keys, action_set, floor_size)));
end;
end;
$function$;

revoke all on function private.staff_desk_trend_periods(text, text, integer, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.staff_desk_case_trends(uuid[], text, text, integer, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.staff_desk_trend_figure(uuid, text, text, text, text[], jsonb, integer) from public, anon, authenticated, service_role;
revoke all on function private.staff_desk_trend_rate(jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.get_coordinator_desk_trends(text, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_advisor_desk_trends(text, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_admin_desk_trends(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_coordinator_desk_trends(text, integer) to authenticated;
grant execute on function public.get_advisor_desk_trends(text, integer) to authenticated;
grant execute on function public.get_admin_desk_trends(text, integer) to authenticated;

comment on function private.staff_desk_trend_periods(text, text, integer, timestamptz) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): one to twelve periods of a week (from Monday), month or year in a named zone, oldest first; the last holds the local day of p_at and ends at p_at. Other units refuse with 22023. Called by the staff desk trend reads only.';
comment on function private.staff_desk_case_trends(uuid[], text, text, integer, timestamptz) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): open, in-arbitration, resolved-in-period and due-within-seven-days-of-the-end case id sets per period for a case set a desk read already admits, from private.casework_record_versions; a period whose case state cannot be read from the captured history is marked unavailable. Called by the staff desk trend reads only.';
comment on function private.staff_desk_trend_figure(uuid, text, text, text, text[], jsonb, integer) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): one desk trend figure from one id set per period: null with history_unavailable where the set is null, null with small_group where it is under the floor or private.pulse_release_safe refuses it in the figure''s partition for that period (partition D), else the set''s size. Takes the shared case-graph read admission first. Called by the staff desk trend reads only.';
comment on function private.staff_desk_trend_rate(jsonb, jsonb) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): a resolution rate from a released resolved figure and a released open figure: shown only where both counts were released, history_unavailable where either period is. Called by the staff desk trend reads only.';
comment on function public.get_coordinator_desk_trends(text, integer) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): the Coordinator desk''s openCases, dueThisWeek, inArbitration, resolved and resolutionRate per week, month or year in the group''s zone, over get_coordinator_kpis'' case set. A value under the organization''s small-group floor, or one the partition-D guard refuses in its partition (the instant counted, or the unit and period), is null with reason small_group; a period the case history cannot prove is null with reason history_unavailable. Coordinator role, two-step sign-in, an organization and its chapter required (42501); other units 22023.';
comment on function public.get_advisor_desk_trends(text, integer) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): the Advisor desk''s membersCovered, openGrievances, resolvedGrievances, stewardCount and resolutionRate per week, month or year in the group''s zone, over get_advisor_overview''s scope. Members covered and the steward count are today''s only: every earlier period is null with reason history_unavailable, since account deletion, re-joined memberships and grant audits that changed nothing leave no provable earlier count. Values under the small-group floor, or refused by the partition-D guard, are null with reason small_group. Advisor or admin role, two-step sign-in and an organization required (42501); other units 22023.';
comment on function public.get_admin_desk_trends(text, integer) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252): the Admin desk''s eventsHeld (the selected chapter), roleGrants and adminActions (the organization) per week, month or year in the group''s zone. roleGrants is null with reason history_unavailable in every period, since the audit rows cannot prove that a grant changed anything (invitations assign roles unaudited; the writers audit grants and revokes that changed nothing); periods before the audit trail reached every source (August 22, 2026) are null with reason history_unavailable; values under the small-group floor, or refused by the partition-D guard, are null with reason small_group. Admin role, two-step sign-in, an organization and its chapter required (42501); other units 22023.';

commit;

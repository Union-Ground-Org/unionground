-- BUG-UNIONGROUND-PULSE-CASEWORK-CHARTS-WITHHELD-BY-EXACT-TOTAL-GROUPING-20261206
-- (#12669): the phone Chapter Pulse Casework charts count members, not cases.
--
-- Before: 20261123141000 grouped case owners by exactly how many cases each
-- contributed (private.pulse_contribution_groups), and Days to resolve by case
-- count and total days together (private.pulse_total_groups). Every such group
-- had to reach the organization floor, so a single owner with two cases, or
-- one owner with a different day total, withheld a whole figure, and Days to
-- resolve was withheld nearly always.
--
-- Now (the rule the maintainers accepted for Weekly activity on #8927, option C, Sun
-- Dec 6, 2026, 7:16 PM ET, applied here at the maintainers order of 7:34 PM ET): each
-- released figure is the number of distinct case owners in its bucket, each
-- owner counted once however many cases they have, and each bucket sends its
-- one set of owners to the shared guard private.pulse_release_safe
-- (20261121035100), whose floor and refinement are unchanged. Because a
-- figure is now the size of the very set the guard checks, a figure can change
-- between two releases of it only when the partition admits the change: the
-- floor of people moved together (#9476 r1s1, r2s1, r3s1, r4s1 keep their
-- property for every refresh of the same figure).
--
-- Partition D (owner, about 10:00 PM ET Sun Dec 6, 2026): the guard's running
-- partition, organization-wide and never reset, refused almost every later
-- Casework set once one had been released (record comment 7468084395). These
-- four reads now keep one partition per organization, chart and week (scope
-- chart:YYYY-MM-DD); every other Pulse chart keeps the organization-wide one.
--
-- * Open and overdue: members with an open grievance, members with an overdue
--   one, members with a grievance first resolved this month.
-- * Resolution rate: for each week, members with a case whose sixtieth day
--   after recorded intake fell in it, and of them the members every one of
--   whose such cases was resolved by that day. Both are people counts.
-- * Days to resolve: no mean is released. For each week, the members with a
--   case first resolved in it under 30 days, from 30 to 60 days, and over 60
--   days after recorded intake, each band one set of people; no per-owner day
--   total enters a released figure. The earlier-and-later comparison of means
--   is gone with the mean.
-- * Casework: for each week, members with a recorded intake and members with a
--   first resolution in it; the eight weeks' status names the members who
--   opened a grievance in those weeks, the members with one first resolved in
--   them, and of the members who opened one, those with one still open and
--   those with one now resolved. The status is still released only when every
--   week is released.
--
-- Rows, gates, Eastern periods, states and keys are otherwise unchanged; each
-- answer adds counts:'members' so a client can tell people from cases. The
-- two grouping helpers have no other caller and are dropped.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_pulse_open_overdue(text)', '3b9c2ceafc895b013594e31111d371f5'),
    ('public.get_pulse_resolution_rate(text)', '06821070d440f932684b682f750899ff'),
    ('public.get_pulse_days_to_resolve(text)', '81e751ca8241d4e78ca84dfa5e573a56'),
    ('public.get_pulse_casework(text)', '2c9446c58316b2d4035010372cb85e8d'),
    ('private.pulse_contribution_groups(jsonb)', 'fb91314adee12d1da381edee9647905a'),
    ('private.pulse_total_groups(jsonb)', '995c38f4989ab9dfb9c7939af007557e'),
    ('private.pulse_release_safe(uuid,jsonb)', '861c73861c4b237c0e54e8ee6ce1fd69')
  ) as checked(signature, hash) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- Partition D (owner, Sun Dec 6, 2026, about 10:00 PM ET,
-- project decision): the four
-- Casework reads keep their running partition per organization, chart and
-- week, so a refresh of the same figure within its week is still checked
-- against everything that figure released that week (one person's change
-- stays withheld), while different weeks and different charts no longer split
-- each other's sets.
-- The floor is unchanged, and every other Pulse chart keeps the one
-- organization-wide partition (scope ''), with its rows as they are. Each
-- scope has its own secret.
--
-- Trust model (#12669 design, independent read R-OPUS-PLAN-12669, conditions
-- 1 to 4). For Casework the floor protects each figure and each refresh of
-- that figure, nothing more. Across Casework figures (different weeks, or
-- different charts) the partition no longer checks anything, and there is no
-- size bound: a sum or difference of figures may isolate a group as small as
-- one owner. What bounds it is the row filter alone. Every figure is computed
-- on the read itself from private.pulse_casework_rows, which counts only rows
-- the reader can select under private.chapter_case_readable (the member_cases
-- read rule, the case owner included) and leaves out the reader's own case, so
-- such a group is made of owners of readable cases, with a coarse derived
-- date (intake week and first-resolution week, from the trigger history).
-- Three residuals are accepted by name, not hidden:
--  (a) access that shrinks between reads: a figure read before the reader is
--      moved to a unit, the assigned steward changes, a case is restricted or
--      sealed (public.set_grievance_identity_private), steward_grievances is
--      turned off or a role is revoked, compared with one read after, can
--      isolate owners the reader can no longer open;
--  (b) the withheld/shown bit across readers: a partition is keyed by
--      organization and scope, not by reader, so a narrower reader's figure can
--      be withheld because of a wider reader's earlier release. That exposure
--      already exists under the organization-wide partition, more broadly;
--  (c) the weekly reset of Open and overdue: it is a live snapshot (open now,
--      overdue now, resolved this month), but its scope is the current Eastern
--      week, so each Monday its partition starts empty and a refresh across the
--      week boundary is checked against the floor only, not against the
--      previous week's releases. The owner's rule is one partition per chart
--      and week; this is that rule applied to a "now" figure.
-- Nothing here is cached, frozen or shared across readers, and payloads carry
-- only owner counts, the three Days to resolve bands and Eastern week dates.
-- Any later freeze of completed weeks (#12684) must be keyed per reader (or
-- per readable set): serving one reader's figure to another would break the
-- row-filter bound above.
alter table private.pulse_release_partitions add column scope text not null default '';
alter table private.pulse_release_partitions add constraint pulse_release_partitions_scope_check
  check (scope = '' or scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status):[0-9]{4}-[0-9]{2}-[0-9]{2}$');
alter table private.pulse_release_partitions drop constraint pulse_release_partitions_pkey;
alter table private.pulse_release_partitions add constraint pulse_release_partitions_pkey primary key (organization_id, scope);
comment on table private.pulse_release_partitions is '#8927, #12669: RPC-only privacy comparison state. Scope '''' is the organization-wide partition every Pulse chart but Casework uses; a Casework read keeps one partition per chart and week (scope chart:YYYY-MM-DD). Salted per row, unlinkable outside this table; no account UUIDs, raw votes, source identifiers or figures. All nonempty Boolean atoms must meet the current floor. Never prune or reset a partition: doing so would forget previously disclosed intersections.';

-- The guard, unchanged but for the scope it reads and writes.
create function private.pulse_release_safe(p_org uuid, p_groups jsonb, p_scope text)
returns boolean language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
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
  if p_scope is null or not (p_scope = ''
    or p_scope ~ '^(open-overdue|resolution-rate|days-to-resolve|casework|casework-status):[0-9]{4}-[0-9]{2}-[0-9]{2}$') then return false; end if;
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

-- Every existing caller keeps the organization-wide partition.
create or replace function private.pulse_release_safe(p_org uuid, p_groups jsonb)
returns boolean language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  return private.pulse_release_safe(p_org, p_groups, '');
end;
$function$;
revoke all on function private.pulse_release_safe(uuid,jsonb) from public,anon,authenticated,service_role;

-- 01. Open and overdue grievances, in members: open, overdue and resolved this
-- month (so far, Eastern) released together or withheld together.
create or replace function public.get_pulse_open_overdue(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  month_start date := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  open_people jsonb; overdue_people jsonb; resolved_people jsonb;
  safe boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One set of distinct owners per figure; each figure is its set's size.
  select coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open and r.overdue), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.trusted and r.resolved_on >= month_start), '[]'::jsonb)
  into open_people, overdue_people, resolved_people
  from private.pulse_casework_rows(org, chapter) r;
  safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_people, overdue_people, resolved_people),
    'open-overdue:' || pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date::text);  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  return pg_catalog.jsonb_build_object(
    'state', case when not safe then 'withheld'
      when pg_catalog.jsonb_array_length(open_people) = 0 and pg_catalog.jsonb_array_length(resolved_people) = 0 then 'no_eligible_records' else 'ready' end,
    'counts', 'members',
    'open', case when safe then pg_catalog.jsonb_array_length(open_people) end,
    'overdue', case when safe then pg_catalog.jsonb_array_length(overdue_people) end,
    'resolvedThisMonth', case when safe then pg_catalog.jsonb_array_length(resolved_people) end,
    'monthStart', month_start,
    'inReview', pg_catalog.jsonb_build_object('state','unavailable','reason','no_review_stage_mapping'));
end;
end;
$function$;

-- 02. Resolution rate (decision B), in members: for each of the last eight
-- completed Eastern weeks, the members with a case whose sixtieth calendar day
-- after recorded intake fell in that week, still-open cases included, and of
-- them the members every one of whose such cases had a verified first
-- resolution on or before that day. Both sets are checked together; no
-- eight-week total is released.
create or replace function public.get_pulse_resolution_rate(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  due_people jsonb; ontime_people jsonb; cohort bigint; resolved bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(m.person), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.person) filter (where m.on_time), '[]'::jsonb),
      pg_catalog.count(*), pg_catalog.count(*) filter (where m.on_time)
    into due_people, ontime_people, cohort, resolved
    from (
      select s.person::text as person,
        pg_catalog.bool_and(s.resolved_on is not null and s.resolved_on <= s.intake_on + 60) as on_time
      from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
      where s.trusted and s.intake_on + 60 >= week_start and s.intake_on + 60 < week_start + 7
      group by s.person
    ) m;
    if cohort = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_people, ontime_people), 'resolution-rate:' || week_start::text); end if;
    weeks := weeks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cohort = 0 then 'no_eligible_records' else 'ready' end,
      'cohort', case when safe and cohort > 0 then cohort end,
      'resolved', case when safe and cohort > 0 then resolved end,
      'percentage', case when safe and cohort > 0 then pg_catalog.round(100.0 * resolved / cohort, 1) end));
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','days',60,'weeks',weeks);
end;
end;
$function$;

-- 15. Days to resolve a grievance (decision L), in members and bands: for
-- cases first resolved in each of the last eight completed Eastern weeks
-- (cases open now, including one reopened after that resolution, are not in
-- it), the members with such a case resolved under 30 calendar days, from 30
-- to 60 days, and over 60 days after recorded intake. A member with cases in
-- two bands is in both. The three sets are checked together; no mean, day
-- total or comparison across weeks is released.
create or replace function public.get_pulse_days_to_resolve(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  quick jsonb; middle jsonb; slow jsonb; cases bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on < 30), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on between 30 and 60), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on > 60), '[]'::jsonb),
      pg_catalog.count(*)
    into quick, middle, slow, cases
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
    where s.trusted and not s.is_open and s.resolved_on >= week_start and s.resolved_on < week_start + 7;
    if cases = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(quick, middle, slow), 'days-to-resolve:' || week_start::text); end if;
    weeks := weeks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cases = 0 then 'no_eligible_records' else 'ready' end,
      'under30', case when safe and cases > 0 then pg_catalog.jsonb_array_length(quick) end,
      'from30to60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(middle) end,
      'over60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(slow) end));
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks);
end;
end;
$function$;

-- 14. Casework, in members: for each of the last eight completed Eastern
-- weeks, the members with a recorded intake and the members with a first
-- resolution in it, checked together per week; and the eight weeks' status,
-- released only when every week is released: the members who opened a
-- grievance in the eight weeks, the members with one first resolved in them,
-- and of the members who opened one, those with one still open and those with
-- one now resolved. Tags need an approved broad taxonomy the product does not
-- record: unavailable.
create or replace function public.get_pulse_casework(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  opened_people jsonb; resolved_people jsonb;
  cohort_people jsonb; finished_people jsonb; active_people jsonb; closed_people jsonb;
  safe boolean; every_week boolean := true; status_safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= week_start and s.intake_on < week_start + 7), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= week_start and s.resolved_on < week_start + 7), '[]'::jsonb)
    into opened_people, resolved_people
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date) where s.trusted;
    safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(opened_people, resolved_people), 'casework:' || week_start::text);
    every_week := every_week and safe;
    weeks := weeks || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when safe then 'ready' else 'withheld' end,
      'opened', case when safe then pg_catalog.jsonb_array_length(opened_people) end,
      'resolved', case when safe then pg_catalog.jsonb_array_length(resolved_people) end));
  end loop;
  select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= this_week - 56 and s.resolved_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and s.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and not s.is_open), '[]'::jsonb)
  into cohort_people, finished_people, active_people, closed_people
  from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
  where s.trusted;
  status_safe := false;
  if every_week then status_safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(cohort_people, finished_people, active_people, closed_people),
    'casework-status:' || this_week::text); end if;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks,
    'status', pg_catalog.jsonb_build_object(
      'state', case when not status_safe then 'withheld'
        when pg_catalog.jsonb_array_length(cohort_people) = 0 and pg_catalog.jsonb_array_length(finished_people) = 0 then 'no_eligible_records' else 'ready' end,
      'cohortStart', this_week - 56,
      'opened', case when status_safe then pg_catalog.jsonb_array_length(cohort_people) end,
      'resolvedInWeeks', case when status_safe then pg_catalog.jsonb_array_length(finished_people) end,
      'open', case when status_safe then pg_catalog.jsonb_array_length(active_people) end,
      'resolved', case when status_safe then pg_catalog.jsonb_array_length(closed_people) end),
    'tags', pg_catalog.jsonb_build_object('state','unavailable','reason','no_approved_taxonomy'));
end;
end;
$function$;

-- Retired with the exact-total rule; nothing else calls them.
drop function private.pulse_contribution_groups(jsonb);
drop function private.pulse_total_groups(jsonb);
commit;

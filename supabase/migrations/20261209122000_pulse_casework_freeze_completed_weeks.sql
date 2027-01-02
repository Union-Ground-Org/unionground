-- REQ-UNIONGROUND-PULSE-CASEWORK-FREEZE-COMPLETED-WEEKS-20261206 (#12684):
-- freeze each completed week's Casework figure, so a closed week always shows
-- the same number.
--
-- Project decision, about 10:00 PM ET Sun Dec 6, 2026: "add-on after: freeze completed
-- weeks, so a closed week always shows the same number. It pairs well with D
-- but needs a new table, so it would be a separate, larger change." Unparked
-- by the owner at about 12:11 PM ET Wed Dec 9, 2026.
--
-- Before: each read of the three weekly Casework charts (Resolution rate, Days
-- to resolve, Casework) recomputed all eight completed Eastern weeks from the
-- live case rows and asked the release guard again. Later activity, a case
-- deleted or reopened, or a person's account deleted could change a closed
-- week's figure, or withhold it (partition D, 20261206094000, withholds a
-- one-person change to the same chart and week).
--
-- Now:
-- 1. private.pulse_casework_frozen_weeks keeps, per organization, chapter,
--    reader, chart and completed week, the week exactly as it was first served
--    to that reader: its release state (ready, withheld, no_eligible_records)
--    and its figures. It holds no counted person, case or token.
-- 2. The three reads serve a stored week unchanged; Resolution rate and Days
--    to resolve ask the guard nothing for it. A week not yet stored is computed live under partition D, as
--    before, stored, and served as stored (two concurrent first reads serve
--    the one that committed first). A withheld week stays withheld.
-- 3. Only completed weeks are stored. Open and overdue (open now, overdue now,
--    resolved this month) and the Casework eight-weeks status (open now and
--    resolved now) are "now" figures, not completed weeks: they stay live,
--    and the status is released only when every week, as served, is ready
--    AND every week's own live guard would release it now, exactly as
--    before: Casework still runs each week's guard, stored or not, so a
--    member removed after their week was stored withholds the status
--    (#13554 r4o1) while the stored week keeps its figure.
--    The latest week is stored only once it has been over for five minutes:
--    a case write records its history time when its transaction starts, so
--    one that began before the week ended has committed by then.
-- 4. The organization's anonymity floor in force is part of each stored
--    week's key. When the floor changes, either way, a stored week no longer
--    matches, so the read recomputes it under the live guard and stores it
--    under the new floor; a figure shown under one floor is never served
--    under another.
-- 5. A learning-period undo (private.learning_undo_case, apply) erases
--    practice data, so it removes the organization's stored weeks under the
--    exclusive graph lock it already holds; the next reads recompute them.
--
-- Keyed per reader. #12669's trust model bounds Casework figures by the
-- reader's own row filter (private.pulse_casework_rows under
-- private.chapter_case_readable), and that PR committed that any freeze "must
-- be keyed per reader": a stored week is never served to anyone but the
-- reader it was computed for. A reader whose access later widens keeps the
-- narrower figures for weeks already shown until they leave the eight-week
-- window; access is still checked first on every read, so a reader who loses
-- Casework access is served nothing.
--
-- Deletion and retention.
-- * A person counted in a stored figure is deleted: the figure stays as it
--   was. It is a count of people that met the floor when it was released; no
--   identifier, token or case of theirs is stored. Recomputing it live would
--   have withheld it, and that change itself is what partition D treats as a
--   one-person disclosure, so freezing releases nothing new.
-- * The reader's own account is deleted: their stored weeks go with it
--   (reader_id references auth.users on delete cascade; manifest disposition
--   cascade, export excluded with a reason: derived aggregate counts about
--   other people).
-- * The chapter or organization is removed: its stored weeks go with it.
-- * A learning-period undo: the organization's stored weeks are removed (5).
-- * Weeks older than the eight shown, and weeks stored under an earlier
--   floor, are never served again unless that floor returns; no read prunes
--   them (DELETE keeps the exclusive graph protocol).
--
-- Rollback: restore the six function bodies this migration replaces from
-- the migrations named above each one, then drop
-- private.pulse_casework_frozen_weeks and its manifest row.
--
-- Concurrency: the reads hold the shared read admission
-- (private.lock_case_graph_read(), #12895). An INSERT here would otherwise
-- reach the a00/z99 gates, whose exclusive request is refused while another
-- reader holds the shared gate, so both gates skip an admitted read's INSERT
-- on this table, as they do for the other Pulse period rows; the row-key gate
-- skips it only when the row's one account key is the caller.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_pulse_resolution_rate(text)', '8ea993a0010ee5244a4d70d0438bf46f'),
    ('public.get_pulse_days_to_resolve(text)', '706b69104b30c9b771e5505670aec6ae'),
    ('public.get_pulse_casework(text)', '1da723180c12fcd2b8451e40ba989b08'),
    ('private.lock_case_graph_statement()', 'b31441cb6a1eca5642a31c5ce3ce2c71'),
    ('private.lock_case_graph_row_keys()', 'c1a252a6fef501dd53d775a4d1feb3c9'),
    ('private.learning_undo_case(text,jsonb)', 'cde9836a99aec1174fa4921ca316d8a8')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

create table private.pulse_casework_frozen_weeks (
  organization_id uuid not null,
  chapter_id text not null,
  reader_id uuid not null references auth.users(id) on delete cascade,
  chart text not null constraint pulse_casework_frozen_weeks_chart
    check (chart in ('resolution-rate', 'days-to-resolve', 'casework')),
  week_starts_on date not null constraint pulse_casework_frozen_weeks_monday
    check (extract(isodow from week_starts_on) = 1),
  anonymity_floor integer not null constraint pulse_casework_frozen_weeks_anonymity_floor
    check (anonymity_floor > 0),
  state text not null constraint pulse_casework_frozen_weeks_state
    check (state in ('ready', 'withheld', 'no_eligible_records')),
  figure jsonb not null constraint pulse_casework_frozen_weeks_figure
    check (jsonb_typeof(figure) = 'object' and figure ->> 'state' = state
      and (figure - array['weekStart', 'state', 'cohort', 'resolved', 'percentage',
        'under30', 'from30to60', 'over60', 'opened']) = '{}'::jsonb),
  frozen_at timestamptz not null default pg_catalog.now(),
  constraint pulse_casework_frozen_weeks_pkey
    primary key (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor),
  constraint pulse_casework_frozen_weeks_organization_id_chapter_id_fkey
    foreign key (organization_id, chapter_id)
    references public.chapters(organization_id, id) on update cascade on delete cascade
);
create index pulse_casework_frozen_weeks_reader_id_idx on private.pulse_casework_frozen_weeks (reader_id);
alter table private.pulse_casework_frozen_weeks enable row level security;
alter table private.pulse_casework_frozen_weeks force row level security;
revoke all on table private.pulse_casework_frozen_weeks from public, anon, authenticated, service_role;
comment on table private.pulse_casework_frozen_weeks is
  '#12684: RPC-only. Each completed Eastern week of the Resolution rate, Days to resolve and Casework charts as first served to one reader under one anonymity floor (release state and figures), served unchanged to that reader while that floor is in force. Holds no counted person, case or token; removed with the reader''s account, the chapter or the organization, and for the organization by a learning-period undo.';

create trigger a00_case_graph_lock before insert or update or delete on private.pulse_casework_frozen_weeks
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.pulse_casework_frozen_weeks
for each row execute function private.lock_case_graph_row_keys('{reader_id}', '');

-- The data-rights inventory: derived counts about other people, kept for the
-- reader and removed with the reader's account.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'pulse_casework_frozen_weeks', 'reader_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Derived Pulse Casework counts about other members, already released to the reader under the anonymity floor; contains nothing the reader wrote and no person but the reader.',
  'Frozen Casework weeks removed with the reader''s account.');

-- public.get_pulse_resolution_rate(text): from 20261206104030_pulse_reads_shared_case_graph_admission.sql; each completed week is
-- served frozen once shown (#12684), otherwise unchanged.
create or replace function public.get_pulse_resolution_rate(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  due_people jsonb; ontime_people jsonb; cohort bigint; resolved bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer; settled boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- A case write takes its history time when its transaction starts; the
  -- latest week waits five minutes after it ends so one that began before
  -- then has committed before the week is stored.
  settled := pg_catalog.now() >= ((this_week + time '00:05') at time zone 'America/New_York');  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    -- #12684: a completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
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
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cohort = 0 then 'no_eligible_records' else 'ready' end,
      'cohort', case when safe and cohort > 0 then cohort end,
      'resolved', case when safe and cohort > 0 then resolved end,
      'percentage', case when safe and cohort > 0 then pg_catalog.round(100.0 * resolved / cohort, 1) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week. The latest week is stored only once it
    -- has been over for five minutes (see settled).
    if ago > 1 or settled then
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'resolution-rate', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','days',60,'weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_days_to_resolve(text): from 20261206104030_pulse_reads_shared_case_graph_admission.sql; each completed week is
-- served frozen once shown (#12684), otherwise unchanged.
create or replace function public.get_pulse_days_to_resolve(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  quick jsonb; middle jsonb; slow jsonb; cases bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer; settled boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- A case write takes its history time when its transaction starts; the
  -- latest week waits five minutes after it ends so one that began before
  -- then has committed before the week is stored.
  settled := pg_catalog.now() >= ((this_week + time '00:05') at time zone 'America/New_York');  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    -- #12684: a completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on < 30), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on between 30 and 60), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on - s.intake_on > 60), '[]'::jsonb),
      pg_catalog.count(*)
    into quick, middle, slow, cases
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
    where s.trusted and not s.is_open and s.resolved_on >= week_start and s.resolved_on < week_start + 7;
    if cases = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(quick, middle, slow), 'days-to-resolve:' || week_start::text); end if;
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cases = 0 then 'no_eligible_records' else 'ready' end,
      'under30', case when safe and cases > 0 then pg_catalog.jsonb_array_length(quick) end,
      'from30to60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(middle) end,
      'over60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(slow) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week. The latest week is stored only once it
    -- has been over for five minutes (see settled).
    if ago > 1 or settled then
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'days-to-resolve', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_casework(text): from 20261206104030_pulse_reads_shared_case_graph_admission.sql; each completed week is served
-- frozen once shown (#12684); the status still needs every week's live guard,
-- and no week served withheld.
create or replace function public.get_pulse_casework(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  opened_people jsonb; resolved_people jsonb;
  cohort_people jsonb; finished_people jsonb; active_people jsonb; closed_people jsonb;
  safe boolean; every_week boolean := true; status_safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer; settled boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- A case write takes its history time when its transaction starts; the
  -- latest week waits five minutes after it ends so one that began before
  -- then has committed before the week is stored.
  settled := pg_catalog.now() >= ((this_week + time '00:05') at time zone 'America/New_York');  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= week_start and s.intake_on < week_start + 7), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= week_start and s.resolved_on < week_start + 7), '[]'::jsonb)
    into opened_people, resolved_people
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date) where s.trusted;
    safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(opened_people, resolved_people), 'casework:' || week_start::text);
    -- #12684: each week's own live guard still runs, stored or not, and the
    -- eight-weeks status is released only when every week's partition would
    -- release that week now, as before (#13554 r4o1): a member removed after
    -- their week was stored withholds the status, not just the live week.
    every_week := every_week and safe;
    -- A completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when safe then 'ready' else 'withheld' end,
      'opened', case when safe then pg_catalog.jsonb_array_length(opened_people) end,
      'resolved', case when safe then pg_catalog.jsonb_array_length(resolved_people) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week. The latest week is stored only once it
    -- has been over for five minutes (see settled).
    if ago > 1 or settled then
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'casework', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    end if;
    -- A week served withheld, frozen or live, also withholds the status.
    every_week := every_week and figure->>'state' = 'ready';
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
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

-- private.lock_case_graph_statement(): from 20261206104030_pulse_reads_shared_case_graph_admission.sql; the admitted-read INSERT
-- list gains private.pulse_casework_frozen_weeks.
CREATE OR REPLACE FUNCTION private.lock_case_graph_statement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' and tg_table_schema = 'public'
     and tg_table_name in ('organization_audit_events', 'organization_network_access_events')
     and private.lifecycle_read_admitted() then
    return null;
  end if;
  -- #12895: an admitted Pulse read keeps its privacy partition and its frozen
  -- month and week rows without upgrading to the exclusive graph lock.
  if tg_table_schema = 'private' and (
      (tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'pulse_casework_frozen_weeks')))
     and private.lifecycle_read_admitted() then
    return null;
  end if;
  if tg_table_schema='public' and (
      (tg_op='INSERT' and tg_table_name in ('organization_engagement_events','organization_page_views','organization_failed_login_attempts'))
      or (tg_op='UPDATE' and tg_table_name='organization_page_views'))
      and private.lifecycle_telemetry_admitted() then
    return null;
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  return null;
end;
$function$;

-- private.lock_case_graph_row_keys(): from 20261206104030_pulse_reads_shared_case_graph_admission.sql; one exemption block is
-- added after the Pulse one.
CREATE OR REPLACE FUNCTION private.lock_case_graph_row_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare auth_ids uuid[]; case_ids uuid[]; row_data jsonb; column_name text; key_count integer; locks_taken text;
begin
  if tg_op = 'INSERT' and tg_table_schema = 'public'
     and tg_table_name in ('organization_audit_events', 'organization_network_access_events')
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  -- #12895: an admitted Pulse read keeps its privacy partition and its frozen
  -- month and week rows without upgrading to the exclusive graph lock.
  if tg_table_schema = 'private' and (
      (tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks')))
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  -- #12684: an admitted Casework read freezes a completed week for its own
  -- reader only; the row's one account key is the caller, whom the admitted
  -- read already holds against deletion.
  if tg_table_schema = 'private' and tg_op = 'INSERT' and tg_table_name = 'pulse_casework_frozen_weeks'
     and (pg_catalog.to_jsonb(new) ->> 'reader_id') = auth.uid()::text
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE')
      and tg_table_name in ('organization_engagement_events','organization_page_views','organization_failed_login_attempts')
      and private.lifecycle_telemetry_admitted() then
    row_data := pg_catalog.to_jsonb(new);
    if tg_op='INSERT' and tg_table_name='organization_engagement_events'
        and row_data->>'event_type'='page_view' and row_data->>'user_id'=auth.uid()::text
        and (row_data->>'occurred_at')::timestamptz=pg_catalog.now() then
      return new;
    elsif tg_op='INSERT' and tg_table_name='organization_failed_login_attempts'
        and (select auth.role())='service_role' and row_data->>'member_user_id' is not null
        and row_data->>'status'='open' and row_data->>'reviewed_by' is null
        and row_data->>'reviewed_at' is null and row_data->>'disposition_note' is null
        and (row_data->>'occurred_at')::timestamptz=pg_catalog.now() then
      return new;
    elsif tg_table_name='organization_page_views' and auth.uid() is not null then
      if tg_op='INSERT' and (row_data->>'view_count')::bigint=1 then return new; end if;
      if tg_op='UPDATE' and (row_data-'view_count') is not distinct from (pg_catalog.to_jsonb(old)-'view_count')
          and (row_data->>'view_count')::bigint=(pg_catalog.to_jsonb(old)->>'view_count')::bigint+1 then return new; end if;
    end if;
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  auth_ids := array[]::uuid[];
  case_ids := array[]::uuid[];
  for row_data in select value from pg_catalog.jsonb_array_elements(
    pg_catalog.jsonb_build_array(case when tg_op <> 'INSERT' then pg_catalog.to_jsonb(old) end,
      case when tg_op <> 'DELETE' then pg_catalog.to_jsonb(new) end)) loop
    -- An argument lists bare columns ('user_id') or catalogue foreign-key
    -- column lists ('{created_by},{case_id,organization_id,chapter_id}'). A
    -- braced list names the column that references the parent's id first.
    for column_name in select coalesce(m[1], m[2]) from pg_catalog.regexp_matches(
        coalesce(tg_argv[0], ''), '\{([^,{}]+)[^{}]*\}|([^,{}]+)', 'g') m loop
      auth_ids := pg_catalog.array_append(auth_ids, (row_data ->> column_name)::uuid);
    end loop;
    for column_name in select coalesce(m[1], m[2]) from pg_catalog.regexp_matches(
        coalesce(tg_argv[1], ''), '\{([^,{}]+)[^{}]*\}|([^,{}]+)', 'g') m loop
      case_ids := pg_catalog.array_append(case_ids, (row_data ->> column_name)::uuid);
    end loop;
  end loop;
  auth_ids := array(select distinct id from pg_catalog.unnest(auth_ids) id where id is not null);
  case_ids := array(select distinct id from pg_catalog.unnest(case_ids) id where id is not null);
  key_count := pg_catalog.cardinality(auth_ids) + pg_catalog.cardinality(case_ids);
  -- At most 256 row-key acquisitions per transaction. Every key is taken under
  -- the exclusive (509, 700) graph lock held above until commit, so past the
  -- budget a bulk statement stays serialized and only stops adding lock-table
  -- entries. A malformed or negative counter spends the budget.
  locks_taken := coalesce(pg_catalog.current_setting('private.case_graph_row_key_locks', true), '');
  if locks_taken = '' then locks_taken := '0'; end if;
  if key_count > 0 and locks_taken ~ '^[0-9]{1,6}$' and locks_taken::integer + key_count <= 256 then
    perform private.lock_case_graph(auth_ids, case_ids);
    perform pg_catalog.set_config('private.case_graph_row_key_locks', (locks_taken::integer + key_count)::text, true);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$;

-- private.learning_undo_case(text,jsonb): from 20261206104270_archived_form_file_deletion_and_undo_detail.sql; an applied undo
-- also removes the organization's frozen Casework weeks, otherwise unchanged.
CREATE OR REPLACE FUNCTION private.learning_undo_case(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  case_row public.member_cases%rowtype;
  earlier jsonb;
  blocking_file text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'case_create' then return null; end if;
    return private.learning_case_state_from(
      (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  end if;
  select c.* into case_row from public.member_cases c where c.id = target;
  if p_mode = 'check' then
    -- Today's rule for changing the case: its owner, or staff who can work on it.
    if case_row.id is null or not private.mfa_satisfied() or not (
        (case_row.user_id = caller and private.chapter_case_readable(case_row))
        or private.casework_staff_can_access(case_row.id)
        -- Whoever opened the case at intake may undo that, under the same
        -- intake rule open_member_case applies, assigned or not.
        or (p_entry ->> 'action_kind' = 'case_create' and (
          private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')))) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Undoing a member's own edit is still the member changing status,
    -- deadline and step: refused once a steward, a coordinator or an
    -- organization procedure holds the case, as update_my_member_case refuses
    -- the edit itself (#7980). Staff who can work on the case keep their undo,
    -- and so does an undo whose chain also undoes the caller's own creation of
    -- this case: the case goes as a whole, under the case_create checks below.
    if p_entry ->> 'action_kind' = 'case_edit' and not private.casework_staff_can_access(case_row.id)
       and not exists (
         select 1 from private.learning_action_journal created
         where created.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and created.action_kind = 'case_create'
           and created.target_table = 'public.member_cases'
           and created.target_id = target::text
           and created.actor_user_id = caller)
       and private.member_case_managed(case_row) then
      raise exception 'case is managed by its representative' using errcode = '42501';
    end if;
    -- A step this edit moved cannot go back by hand once a procedure governs
    -- the case: the procedure's own transition is the only way to move it.
    -- The step is the one the newer undos in this chain leave (projected).
    if p_entry ->> 'action_kind' = 'case_edit'
       and coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) is distinct from (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)
       and private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null
       -- A step the caller's own transition moved goes back by the reverse
       -- transition (20261104123000); any other step change still does not.
       and not exists (select 1 from public.casework_step_transitions st
         where st.case_id = target and st.to_step = coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) and st.transitioned_by = caller
           and st.from_step = (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)) then
      raise exception 'this case now follows a procedure; move its step there' using errcode = '55000';
    end if;
    -- #13080: another person's archived upload blocks undoing the case's
    -- creation (20261206104190), because the case would go and the file
    -- with it, where no restore reaches. The refusal keeps its message and
    -- names the file in its detail.
    if p_entry ->> 'action_kind' = 'case_create' then
      select f.filename into blocking_file from public.member_case_files f
        where f.case_id = target and f.removal_requested_at is null
          and f.archived_at is not null and f.uploaded_by is distinct from caller
        order by f.archived_at, f.id limit 1;
      if blocking_file is not null then
        raise exception 'someone else has changed this since' using errcode = 'PT409',
          detail = pg_catalog.format('archived file: %s', blocking_file);
      end if;
    end if;
    -- Opening a case is undone only while nobody else has worked on it:
    -- no one else's note, contact, file, outcome, audited action or change
    -- in its history.
    if p_entry ->> 'action_kind' = 'case_create' and (
        exists (select 1 from public.member_case_updates u
          where u.case_id = target and u.learning_undone_at is null and u.author_user_id is distinct from caller)
        or exists (select 1 from public.member_case_files f
          where f.case_id = target and f.removal_requested_at is null and f.uploaded_by is distinct from caller)
        or exists (select 1 from public.member_case_outcomes o where o.case_id = target and o.recorded_by is distinct from caller)
        or exists (select 1 from public.member_case_contacts k where k.case_id = target and k.coordinator_id is distinct from caller)
        or exists (select 1 from public.coordinator_case_audit a where a.case_id = target and a.actor_id is distinct from caller)
        -- A President's review and a steward's identity-privacy decision
        -- leave no case history row, so they are checked here (#7000 r2s2, r2g1).
        or exists (select 1 from public.member_vp_case_reviews r where r.case_id = target and r.reviewed_by is distinct from caller)
        -- An administrator's Action Lab action on the case (#7000 r3s3).
        or exists (select 1 from public.organization_object_action_runs a
          where a.target_kind = 'member_case' and a.target_id = target and a.actor_user_id is distinct from caller)
        or exists (select 1 from public.member_admin_audit a
          where a.action = 'grievance_identity_visibility_updated' and a.detail ->> 'caseId' = target::text
            and a.actor is distinct from caller)
        or exists (select 1 from private.casework_record_versions v
          where v.case_id = target and v.actor is not null and v.actor is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id
             -- #12830: and convert's unit scope.
             and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id))) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    if p_entry ->> 'action_kind' = 'case_create' then
      -- Ordinary staff intake uses open_member_case's current predicate.
      -- Conversion, import and approved forms have their own gates instead;
      -- none acquires an unrelated intake requirement from this handler.
      if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is null
         and not exists (select 1 from public.member_forms f where f.case_id = target)
         and not exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and case_row.user_id is distinct from caller
         and not (private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')) then
        raise exception 'case intake authority required' using errcode = '42501';
      end if;
      -- Freeing an approved form is open_form_as_case's steward-only action,
      -- even when an admin or coordinator could otherwise open a case.
      -- Evaluate the unlinked form the forward writer saw, without changing
      -- its stored row: linked-case readability is not form-opening authority.
      if exists (select 1 from public.member_forms f where f.case_id = target)
         and (not public.member_has_role(array['steward']) or exists (
           select 1 from public.member_forms f where f.case_id = target
             and (f.user_id = caller or not private.member_form_scope_and_identity_allowed(
                 pg_catalog.jsonb_populate_record(f, '{"case_id": null}'::jsonb))
               or not public.staff_can_see_user(f.user_id, 'steward')))) then
        raise exception 'steward role and form scope required' using errcode = '42501';
      end if;
      -- Import children retain the parent's provenance. A broad case role
      -- must not stand in for the import writer's current organization admin.
      if exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and private.require_member_operations_admin() is distinct from case_row.organization_id then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  -- #12684: an undo erases practice data, so no frozen Casework week of the
  -- organization keeps counting it; each reader's next read recomputes the
  -- weeks under the live guard. The exclusive graph lock is already held.
  delete from private.pulse_casework_frozen_weeks w where w.organization_id = case_row.organization_id;

  if p_entry ->> 'action_kind' = 'case_create' then
    update public.member_cases c set learning_undone_at = pg_catalog.clock_timestamp()
    where c.id = target and c.learning_undone_at is null;
    -- A form the case was opened from can be opened as a case again.
    update public.member_forms f set case_id = null, updated_at = pg_catalog.now() where f.case_id = target;
    -- An intake report converted into the case goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;
  earlier := private.learning_case_state_from(
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  if earlier is null then
    raise exception 'this practice action can no longer be undone' using errcode = '55000';
  end if;
  perform private.restore_case_deadline_zone('member_cases', target,
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  update public.member_cases c
  set title = earlier ->> 'title', deadline = (earlier ->> 'deadline')::date, case_type = earlier ->> 'case_type',
      articles = earlier ->> 'articles', status = earlier ->> 'status', description = earlier ->> 'description',
      filing_status = earlier ->> 'filing_status', incident_date = (earlier ->> 'incident_date')::date,
      remedy_sought = earlier ->> 'remedy_sought'
  where c.id = target;
  -- An unused restore never outlives its statement.
  perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
  -- The step guard fires only on a real change; a step the edit did not
  -- move is left alone.
  if case_row.step is distinct from earlier ->> 'step' then
    if private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null then
      perform private.learning_reverse_transition(target, case_row.step, earlier ->> 'step');
    end if;
    update public.member_cases c set step = earlier ->> 'step' where c.id = target;
  end if;
  return null;
end;
end;
$function$;

-- Review the new table's gates and refresh only the reviewed hashes of the
-- functions changed or added here.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'pulse_casework_frozen_weeks'
     and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
    or (s.kind = 'function' and s.table_name = '' and (
     (s.schema_name = 'private' and pg_catalog.split_part(s.object_name, '(', 1) in
       ('lock_case_graph_statement', 'lock_case_graph_row_keys', 'learning_undo_case'))
     or (s.schema_name = 'public' and pg_catalog.split_part(s.object_name, '(', 1) in
       ('get_pulse_resolution_rate', 'get_pulse_days_to_resolve', 'get_pulse_casework'))))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;

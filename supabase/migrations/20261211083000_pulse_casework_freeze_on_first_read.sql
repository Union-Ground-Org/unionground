-- Tooling ledger 1489 (from the extra final round 8 of #13554, P2), a
-- follow-up to 20261209122000_pulse_casework_freeze_completed_weeks.sql
-- (REQ-UNIONGROUND-PULSE-CASEWORK-FREEZE-COMPLETED-WEEKS-20261206, #12684).
--
-- Before: the three weekly Casework reads (Resolution rate, Days to resolve,
-- Casework) did not store the newest completed week until five minutes after
-- it ended. A figure served in those five minutes could change once before
-- it froze, which is what the freeze exists to prevent.
--
-- The five minutes guarded against a case write whose history time was taken
-- when its transaction started. That is not how the history time is taken:
-- private.casework_record_versions.at defaults to clock_timestamp() at the
-- insert, and the history trigger leaves it to that default. A case writer
-- takes the exclusive case-graph lock before it writes, and each of these
-- reads takes the shared case-graph read admission first
-- (private.lock_case_graph_read()). So a write either commits before the read
-- looks at the rows (and the read sees it) or waits for the read to finish
-- and records a time after the week the read served. Intake and resolution
-- dates in private.pulse_casework_rows come only from those history times.
--
-- Now: every completed week, the latest one too, is stored on its first
-- served read and served unchanged after. Nothing else changes: each body is
-- its 20261209122000 body with the five-minute test, its variable and its
-- comments removed. Grants and comments on the functions are unchanged
-- (create or replace keeps them).
--
-- Rollback: restore the three bodies from 20261209122000.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_pulse_resolution_rate(text)', '1c3ea2d34614bfb8986f521af89e4f9c'),
    ('public.get_pulse_days_to_resolve(text)', '40738b5bc759cc75b49d8417de14d411'),
    ('public.get_pulse_casework(text)', '650b081762cdd6624256b1ff067c210e')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

-- public.get_pulse_resolution_rate(text): from 20261209122000_pulse_casework_freeze_completed_weeks.sql; the latest
-- completed week is stored on its first served read (tooling ledger 1489), otherwise unchanged.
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
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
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
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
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
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'resolution-rate', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','days',60,'weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_days_to_resolve(text): from 20261209122000_pulse_casework_freeze_completed_weeks.sql; the latest
-- completed week is stored on its first served read (tooling ledger 1489), otherwise unchanged.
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
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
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
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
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
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'days-to-resolve', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_casework(text): from 20261209122000_pulse_casework_freeze_completed_weeks.sql; the latest
-- completed week is stored on its first served read (tooling ledger 1489), otherwise unchanged.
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
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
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
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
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
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'casework', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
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

commit;

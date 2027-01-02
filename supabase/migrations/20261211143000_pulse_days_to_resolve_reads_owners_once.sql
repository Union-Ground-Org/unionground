-- LEDGER-1664: Days to resolve answers without checking every case of the
-- chapter against the case read rule.
--
-- Before: public.get_pulse_days_to_resolve read every case of the chapter
-- through private.pulse_casework_rows, which runs the member_cases read rule
-- (private.chapter_case_readable) and the deadline checks for each case, ever,
-- before the eight weekly loops looked at a single date. At 625 cases one
-- read took about 2.8 seconds, and it paid that cost again on a read whose
-- eight weeks were all already stored (#12684).
--
-- Now the read asks for owners only when a week is not served stored, and only
-- for the weeks still to come in this read that are not stored. The new helper
-- private.pulse_days_to_resolve_owners takes the same case rows, the same
-- intake and first-resolution history and the same filters as
-- private.pulse_casework_rows (copied from 20261202042836, guarded below),
-- keeps only cases first resolved inside one of the weeks asked for, and puts
-- each case in its band. It then answers, for each week, band and owner, whether
-- at least one of that owner's cases there passes the procedure check and the
-- read rule, stopping at the first that does. A week's three bands are still
-- the sets of distinct owners the old read built, so the guard
-- (private.pulse_release_safe) receives the same three groups under the same
-- scope and records the same partition, and the payload is byte for byte the
-- old one. The figure is withheld, stored and served exactly as before.
--
-- Unchanged: the read rule, the guard, the anonymity floor, the stored weeks,
-- what is stored and when, the payload, and the other three Casework reads.
--
-- Rollback: restore public.get_pulse_days_to_resolve(text) from
-- 20261211083000_pulse_casework_freeze_on_first_read.sql, then drop
-- private.pulse_days_to_resolve_owners(uuid,text,date[]).
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_pulse_days_to_resolve(text)', '59425483cf9fd467c919c9fca2bc280b'),
    ('private.pulse_casework_rows(uuid,text)', 'c4059c9a904119d58fd892d267fe3398')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

-- For each week asked for, band (1 under 30 days, 2 from 30 to 60, 3 over 60)
-- and owner: one row when at least one of the owner's cases first resolved in
-- that week, in that band, is a counted Casework row this caller may read.
-- The rows and filters are those of private.pulse_casework_rows with
-- trusted and not is_open, which is all Days to resolve ever read from it.
create function private.pulse_days_to_resolve_owners(p_org uuid, p_chapter text, p_weeks date[])
returns table(week_starts_on date, band integer, person uuid)
language sql stable security definer set search_path = '' as $function$
  with resolved as materialized (
    select c as case_row, c.user_id as person, w.week_starts_on,
      case when r.resolved_on - r.intake_on < 30 then 1
        when r.resolved_on - r.intake_on <= 60 then 2 else 3 end as band
    from public.member_cases c
    left join lateral (
      select v.at as recorded_at from private.casework_record_versions v
      where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
        and v.new_row->>'status' = 'active'
      order by v.id limit 1
    ) intake on true
    left join lateral (
      select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
      where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
        and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
    ) resolution on true
    cross join lateral (
      select (intake.recorded_at at time zone 'America/New_York')::date as intake_on,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
        (resolution.resolved_at at time zone 'America/New_York')::date as resolved_on  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    ) r
    join pg_catalog.unnest(p_weeks) as w(week_starts_on)
      on r.resolved_on >= w.week_starts_on and r.resolved_on < w.week_starts_on + 7
    where c.organization_id = p_org and c.chapter_id = p_chapter
      and c.learning_undone_at is null
      and c.user_id is distinct from (select auth.uid())
      and c.status <> 'active'
      and intake.recorded_at is not null
  )
  select k.week_starts_on, k.band, k.person
  from (select distinct x.week_starts_on, x.band, x.person from resolved x) k
  cross join lateral (
    -- LIMIT 1 keeps this a per-owner probe that stops at the first readable case.
    select 1 from resolved x
    where x.week_starts_on = k.week_starts_on and x.band = k.band and x.person = k.person
      and private.casework_resolve_procedure((x.case_row).organization_id, (x.case_row).chapter_id, (x.case_row).case_type) is not null
      and private.chapter_case_readable(x.case_row)
    limit 1
  ) readable;
$function$;
revoke all on function private.pulse_days_to_resolve_owners(uuid,text,date[]) from public, anon, authenticated, service_role;
comment on function private.pulse_days_to_resolve_owners(uuid,text,date[]) is
  'LEDGER-1664: read-only. For public.get_pulse_days_to_resolve only: per week asked for, band and owner, whether one of the owner''s cases first resolved there is a counted Casework row the caller may read (private.casework_resolve_procedure and private.chapter_case_readable, as private.pulse_casework_rows). Owner ids never leave the database; the read hands them only to the release guard.';

-- public.get_pulse_days_to_resolve(text): from 20261211083000_pulse_casework_freeze_on_first_read.sql;
-- owners are read only for weeks not served stored (LEDGER-1664), otherwise unchanged.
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
  weeks jsonb := '[]'::jsonb; scope jsonb := '[]'::jsonb; scoped date[] := '{}'::date[]; pending date[];
  figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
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
    -- LEDGER-1664: one snapshot of the readable owners, taken the first time a
    -- week needs it, for this week and every later week of this read not stored.
    if not (week_start = any(scoped)) then
      pending := array(select this_week - 7 * later from pg_catalog.generate_series(ago, 1, -1) later
        where later = ago or (not ((this_week - 7 * later) = any(scoped)) and not exists(select 1 from private.pulse_casework_frozen_weeks f
          where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
            and f.chart = 'days-to-resolve' and f.week_starts_on = this_week - 7 * later and f.anonymity_floor = floor_value)));
      select scope || coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o)), '[]'::jsonb)
      into scope from private.pulse_days_to_resolve_owners(org, chapter, pending) o;
      scoped := scoped || pending;
    end if;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 1), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 2), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 3), '[]'::jsonb),
      pg_catalog.count(*)
    into quick, middle, slow, cases
    from pg_catalog.jsonb_to_recordset(scope) as s(week_starts_on date, band integer, person uuid)
    where s.week_starts_on = week_start;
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
revoke execute on function public.get_pulse_days_to_resolve(text) from service_role;

commit;

-- DEBT-UNIONGROUND-EVERY-DATABASE-WRITE-SERIALIZED-BEHIND-TWO-GLOBAL-ADVISORY-LOCKS-20261219
-- (#14781), stage 1, slice 1: the Steward desk's workload read leaves the
-- exclusive database-wide gate.
--
-- public.get_steward_workload_intelligence is one of the Steward desk's
-- immediate loads. It took private.lock_case_graph, the exclusive
-- message-lifecycle gate and the exclusive (509, 700) graph lock, for the rest
-- of its transaction, so every desk load in every union waited for every
-- other desk load and every writer, and a wait over 3 s failed with 55P03.
--
-- It is not a pure read: through private.workload_calendar it freezes
-- completed periods into private.workload_report_periods. That is the shape
-- #12895 (20261206104030) already moved for Pulse, and this follows it:
-- 1. get_steward_workload_intelligence takes private.lock_case_graph_read()
--    in place of private.lock_case_graph(...). Every other byte of its body is
--    the latest definition on Main.
-- 2. private.workload_calendar keeps the exclusive gate for every caller that
--    is not already admitted on the shared one (public.get_workload_stats is
--    unchanged), and does not ask for it inside an admitted read, where the
--    request would be an upgrade that lock_message_lifecycle refuses with
--    40001 while another reader holds the shared gate.
-- 3. private.lock_case_graph_statement() and private.lock_case_graph_row_keys()
--    skip the graph lock for an admitted reader's INSERT on
--    private.workload_report_periods, beside the Pulse frozen-row tables.
--    These rows carry no account or case id (a chapter key and an anonymous
--    figure only); UPDATE, DELETE and every other table keep the exclusive
--    protocol, and lifecycle_read_admitted() is true only inside
--    lock_case_graph_read(), which no API role can execute.
-- 4. Concurrent freezes of one chapter stay serialized by the per-chapter
--    pg_advisory_xact_lock('workload-report:' || chapter) that
--    workload_calendar already takes before it reads the newest period, so
--    a second read waits for the first to commit and finds its row.
--
-- Not here (later slices on #14781): the other stage-1 reads, and stage 2.
-- Measured before this change (owned disposable stack, 20 cores, Main
-- 7b0edcab9a4): small gated writes reach about 445 a second at 16 writers and
-- 406 at 50 (p95 40.6 ms and 198.9 ms); removing lock 2 alone changes neither.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('private.lock_case_graph_statement()', '7c400f25e23ef885ea505aaa2a36475e'),
    ('private.lock_case_graph_row_keys()', '2fe6920f27754fba2a7e73fe0170b7e2'),
    ('private.workload_calendar(text,text,integer)', 'f37ea3baa00ee62bb6d7d0eb91ef12bf'),
    ('public.get_steward_workload_intelligence(integer)', 'e5a8cea6893326083d30ea402685e56d')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
          from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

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
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'pulse_casework_frozen_weeks', 'workload_report_periods')))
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
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'workload_report_periods')))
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

CREATE OR REPLACE FUNCTION private.workload_calendar(p_chapter text, p_cadence text, p_weeks integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- #14781: a steward's workload read admitted on the shared gate keeps it;
  -- every other caller takes the exclusive gate as before. The period rows
  -- are serialized below by the per-chapter workload-report key either way.
  if not private.lifecycle_read_admitted() then
    perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  end if;
declare
  org uuid;
  zone text;
  released boolean;
  moment timestamptz;
  step interval := case when p_cadence = 'week' then interval '7 days' else interval '3 months' end;
  tail private.workload_report_periods%rowtype;
  next_on date;
  stop_at timestamptz;
  start_at timestamptz;
  fence timestamptz;
  floor_value integer;
  phase_name text;
  epoch_on date;
  label_on date;
  answer jsonb;
  adjusted jsonb;
  trends jsonb;
  eligible integer;
  reason text;
  unavailable jsonb := '{"reason":"history_unavailable","available":false,"enoughData":false,"categories":[],"eligibleWeeks":0,"comparable":false}'::jsonb;
begin
  select organization_id into org from public.chapters where id = p_chapter;
  if org is null then return null; end if; -- preserve the legacy ownerless reader
  -- Serialize both readers with each other, including a second request that
  -- began before the first one committed. The graph gate protects placements.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('workload-report:' || p_chapter, 0));
  moment := pg_catalog.clock_timestamp();
  released := private.group_time_zones_released(org);
  zone := private.group_time_zone(org, p_chapter, null);
  if zone is null or released is null or not pg_catalog.isfinite(moment) then return unavailable; end if;
  floor_value := greatest(25, private.organization_limit(org, 'limits.analytics.anonymity_floor'));
  unavailable := unavailable || pg_catalog.jsonb_build_object('minSubmitters',floor_value);
  select * into tail from private.workload_report_periods r
   where r.organization_id = org and r.chapter_id = p_chapter and r.cadence = p_cadence
   order by r.end_on desc limit 1;
  if not released then
    -- Never resume an overlapping old calculation after a rollback of the switch.
    if tail.phase is not null and tail.phase <> 'legacy' then return unavailable; end if;
    if p_cadence = 'week' then return null; end if;
    next_on := pg_catalog.date_trunc('quarter', private.local_day(zone, moment)::timestamp)::date;
    if tail.end_on is null or tail.end_on < next_on then
      start_at := private.local_day_start(zone, (next_on - step)::date);
      stop_at := private.local_day_start(zone, next_on);
      insert into private.workload_report_periods values
        (org,p_chapter,p_cadence,next_on,start_at,stop_at,zone,'legacy',next_on,floor_value,
         private.workload_period_figure(org,p_chapter,start_at,stop_at,floor_value) - 'points')
      returning * into tail;
    end if;
  else
    if tail.end_on is null then
      if p_cadence = 'quarter' then
        -- The previous reader only showed completed New York quarters.
        -- Protect its last possible end without reconstructing any result.
        next_on := pg_catalog.date_trunc('quarter', moment at time zone 'America/New_York')::date; -- fixed-zone: predecessor's published boundary
        stop_at := private.local_day_start('America/New_York', next_on); -- fixed-zone: predecessor's published boundary
      else
        -- The old query included the open week with no recorded session zone.
        -- Bound its end by the latest possible local Monday + a day on each
        -- side for civil offsets. Never infer a particular session zone.
        if exists (select 1 from public.member_workload_logs w join public.member_profiles p on p.id = w.user_id
                   where p.chapter_id = p_chapter and w.created_at > moment) then return unavailable; end if;
        fence := (pg_catalog.date_trunc('week', (moment at time zone 'UTC') + interval '1 day')
          + interval '8 days') at time zone 'UTC';
        next_on := pg_catalog.date_trunc('week', private.local_day(zone, fence)::timestamp)::date;
        if private.local_day_start(zone,next_on) < fence then next_on := next_on + 7; end if;
        stop_at := private.local_day_start(zone,next_on);
      end if;
      if stop_at is null or not pg_catalog.isfinite(stop_at) then return unavailable; end if;
      insert into private.workload_report_periods values
        (org,p_chapter,p_cadence,next_on,null,stop_at,zone,'gap',next_on,floor_value,'{}')
      returning * into tail;
    end if;

    -- The start always comes from the frozen previous end. Advance the
    -- numbered date, not a duration or the civil date of a westbound start.
    loop
      next_on := (tail.end_on + step)::date;
      stop_at := private.local_day_start(zone,next_on);
      if stop_at is null or stop_at <= tail.ends_at then return unavailable; end if;
      exit when stop_at > moment;
      start_at := tail.ends_at;
      phase_name := case when private.local_day_start(zone,tail.end_on) = start_at then 'regular' else 'adjusted' end;
      epoch_on := case when zone <> tail.time_zone or phase_name = 'adjusted' then tail.end_on else tail.generation end;
      answer := private.workload_period_figure(org,p_chapter,start_at,stop_at,floor_value);
      if phase_name = 'adjusted' then
        -- Publish only the approved standalone total. Older readers must
        -- not be able to build comparison bars from a shortened period.
        answer := answer - 'points' - 'categories' - 'tiles';
      elsif p_cadence = 'quarter' then
        answer := answer - 'points';
      else
        answer := answer - 'categories' - 'tiles';
      end if;
      insert into private.workload_report_periods values
        (org,p_chapter,p_cadence,next_on,start_at,stop_at,zone,phase_name,epoch_on,floor_value,answer)
      returning * into tail;
    end loop;
  end if;

  if p_cadence = 'quarter' then
    if tail.phase = 'gap' then return unavailable; end if;
    label_on := (tail.end_on - step)::date;
    answer := case when tail.privacy_floor < floor_value then '{"enoughData":false,"reason":"anonymity_floor"}'::jsonb else tail.figure end;
    if tail.phase = 'adjusted' then
      return pg_catalog.jsonb_build_object('enoughData',false,'reason',case when answer->>'enoughData' = 'true'
        then 'adjusted_period' else 'anonymity_floor' end, 'minSubmitters',floor_value, 'comparable',false,
        'adjusted',case when answer->>'enoughData' = 'true' then pg_catalog.jsonb_build_object(
          'startsAt',tail.starts_at,'endsAt',tail.ends_at,'timeZone',tail.time_zone,
          'submittersBand',answer->>'submittersBand','comparable',false) end);
    end if;
    return answer || pg_catalog.jsonb_build_object(
      'period', pg_catalog.to_char(label_on, 'YYYY-"Q"Q'), 'minSubmitters', floor_value,
      'startsAt', tail.starts_at, 'endsAt', tail.ends_at, 'timeZone', tail.time_zone,
      'comparable', true, 'generatedAt', moment);
  end if;

  if tail.phase = 'gap' or tail.time_zone <> zone then return unavailable; end if;
  -- One released transition summary, never an input to the regression.
  select pg_catalog.jsonb_build_object('startsAt',r.starts_at,'endsAt',r.ends_at,'timeZone',r.time_zone,
         'submittersBand',r.figure->>'submittersBand','comparable',false) into adjusted
    from private.workload_report_periods r
    where r.organization_id = org and r.chapter_id = p_chapter and r.cadence = 'week'
      and r.generation = tail.generation and r.phase = 'adjusted' and r.privacy_floor >= floor_value
      and r.end_on > tail.end_on - 7 * p_weeks and r.figure->>'enoughData' = 'true'
    order by r.end_on desc limit 1;
  with weeks as materialized (
    select r.end_on, r.figure from private.workload_report_periods r
    where r.organization_id = org and r.chapter_id = p_chapter and r.cadence = 'week'
      and r.generation = tail.generation and r.phase = 'regular' and r.privacy_floor >= floor_value
      and r.end_on > tail.end_on - 7 * p_weeks and r.figure->>'enoughData' = 'true'
  ), per_category as (
    select item.key, item.ord, pg_catalog.count(*) as points,
      pg_catalog.regr_slope(item.value, (w.end_on - date '2000-01-03') / 7)::numeric as slope,
      (pg_catalog.array_agg(item.value order by w.end_on desc))[1] as latest
    from weeks w cross join lateral pg_catalog.jsonb_to_recordset(w.figure->'points') item(key text, ord integer, value numeric)
    group by item.key, item.ord having pg_catalog.count(*) >= 2
  )
  select (select pg_catalog.count(*) from weeks), pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key',key,'points',points,'slope',pg_catalog.round(slope,2),'latest',pg_catalog.round(latest,1),
    'forecast4Weeks',pg_catalog.round(greatest(latest + slope * 4,0),1)) order by ord)
  into eligible,trends from per_category;
  if trends is null then
    reason := case when tail.end_on <= tail.generation + 7 then 'history_unavailable'
                   when eligible = 0 then 'anonymity_floor' else 'insufficient_weeks' end;
  end if;
  return pg_catalog.jsonb_build_object('available',trends is not null,'reason',reason,
    'eligibleWeeks',eligible,'categories',coalesce(trends,'[]'::jsonb),'adjusted',adjusted,'generatedAt',moment);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_steward_workload_intelligence(p_weeks integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  frozen jsonb;
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  weeks integer := greatest(2, least(coalesce(p_weeks, 12), 52));
  held_floor integer;
  eligible_points integer := 0;
  trends jsonb := '[]'::jsonb;
  balancing jsonb;
  reason text;
begin
  if caller is null or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if caller_chapter is null then
    return pg_catalog.jsonb_build_object(
      'available', false, 'reason', 'chapter_unavailable', 'eligibleWeeks', 0,
      'categories', '[]'::jsonb, 'rebalancing', pg_catalog.jsonb_build_object('stewards', '[]'::jsonb, 'suggestions', '[]'::jsonb));
  end if;
  if not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  if private.chapter_belongs_to_platform(caller_chapter) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  balancing := private.workload_rebalancing(caller_chapter);

  frozen := private.workload_calendar(caller_chapter, 'week', weeks);
  if frozen is not null then return frozen || pg_catalog.jsonb_build_object('rebalancing',balancing); end if;

  -- The original calculation remains for ownerless chapters and held weeks.
  select case when organization_id is null then 25 else
    greatest(25, private.organization_limit(organization_id,'limits.analytics.anonymity_floor')) end
    into held_floor from public.chapters where id = caller_chapter;
  with latest_weekly as materialized (
    select distinct on (pg_catalog.date_trunc('week', w.created_at), w.user_id)
      pg_catalog.date_trunc('week', w.created_at)::date as week_start, w.user_id,
      w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
      w.ce_activities, w.assistance_requests, w.aged_cases
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= pg_catalog.date_trunc('week', pg_catalog.now()) - pg_catalog.make_interval(weeks => weeks)
    order by pg_catalog.date_trunc('week', w.created_at), w.user_id, w.created_at desc
  ), eligible_weeks as materialized (
    select week_start
    from latest_weekly
    group by week_start
    having pg_catalog.count(distinct user_id) >= 25
       and pg_catalog.count(distinct user_id) >= held_floor
  )
  select pg_catalog.count(*) into eligible_points from eligible_weeks;

  if eligible_points >= 2 then
    with latest_weekly as materialized (
      select distinct on (pg_catalog.date_trunc('week', w.created_at), w.user_id)
        pg_catalog.date_trunc('week', w.created_at)::date as week_start, w.user_id,
        w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
        w.ce_activities, w.assistance_requests, w.aged_cases
      from public.member_workload_logs w
      join public.member_profiles p on p.id = w.user_id
      where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
        and w.created_at >= pg_catalog.date_trunc('week', pg_catalog.now()) - pg_catalog.make_interval(weeks => weeks)
      order by pg_catalog.date_trunc('week', w.created_at), w.user_id, w.created_at desc
    ), eligible as (
      select week_start from latest_weekly group by week_start
      having pg_catalog.count(distinct user_id) >= 25
         and pg_catalog.count(distinct user_id) >= held_floor
    ), weekly_categories as (
      -- least() ignores NULL, so unknown values are removed before the cap.
      select l.week_start, v.key, v.ord, pg_catalog.avg(least(v.value, 150))::numeric as value
      from latest_weekly l join eligible e using (week_start)
      cross join lateral (values
        ('priority', 1, l.priority), ('pending', 2, l.pending),
        ('unread_docs', 3, l.unread_docs), ('todos', 4, l.todos),
        ('referrals', 5, l.referrals), ('ce_activities', 6, l.ce_activities),
        ('assistance_requests', 7, l.assistance_requests), ('aged_cases', 8, l.aged_cases)
      ) v(key, ord, value)
      where v.value is not null
      group by l.week_start, v.key, v.ord
      having pg_catalog.count(*) >= 25
         and pg_catalog.count(*) >= held_floor
    ), regression as (
      select key, ord, pg_catalog.count(*)::integer as points,
        pg_catalog.regr_slope(value, extract(epoch from week_start) / 604800.0)::numeric as slope,
        (pg_catalog.array_agg(value order by week_start desc))[1] as latest
      from weekly_categories group by key, ord
      having pg_catalog.count(*) >= 2
    )
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key', key, 'points', points,
      'slope', pg_catalog.round(slope, 2),
      'latest', pg_catalog.round(latest, 1),
      'forecast4Weeks', pg_catalog.round(greatest(latest + slope * 4, 0), 1)) order by ord)
    into trends from regression;
    -- Weeks can each clear the floor while no single category has two
    -- publishable weekly points; that is still too few weeks for a trend.
    if trends is null then reason := 'insufficient_weeks'; end if;
  else
    reason := case when eligible_points = 0 then 'anonymity_floor' else 'insufficient_weeks' end;
  end if;

  return pg_catalog.jsonb_build_object(
    'available', reason is null,
    'reason', reason,
    'eligibleWeeks', eligible_points,
    'categories', coalesce(trends, '[]'::jsonb),
    'rebalancing', balancing,
    'generatedAt', pg_catalog.now());
end;
end;
$function$;

-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'private.lock_case_graph_statement()'::regprocedure,
     'private.lock_case_graph_row_keys()'::regprocedure,
     'private.workload_calendar(text,text,integer)'::regprocedure,
     'public.get_steward_workload_intelligence(integer)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;

-- REQ-UNIONGROUND-PHONE-PLUS-FAN-CHOOSER-SCREEN-STRIP-20261210 (#13762, area 7):
-- the weekly check-in's client surface over the private foundation of
-- 20261214122000 ( project decision item 8 project decision project decision).
--
-- 1. Registers features.analytics.weekly_checkin: off by default, an
--    organization administrator may turn it on, and HELD ('infinity') from its
--    creation, so nothing here is visible or active until its release. It also
--    needs the group time zones of #9446, held on their own switch.
-- 2. public.get_weekly_checkin(p_hat): one read for the website and both
--    phones. Under the Member hat, this week's open check-in with the caller's
--    own answers; under any hat the caller may read Pulse with, the closed weeks
--    of the caller's current chapter that are under 90 days old, each with its
--    fixed rounded figures or withheld, with no reason (pick 9A). Nobody else's
--    answers, no live count and no participation figure for an open week.
-- 3. public.save_weekly_checkin(...): send, edit, resend, withdraw, and delete
--    for the caller's own retained answers of a closed week. The private
--    dispatcher still decides everything; this function only says what
--    happened to the caller's own row, under the same lock.
-- 4. private.weekly_checkin_tick(p_work, p_limit): bounded maintenance for the
--    scheduled job weekly-checkin-tick (erase, retire, publish, prepare, check),
--    each part in its own transaction. An idle part takes no lock.
--    private.weekly_roster keeps its rule and reads the demo lists once, and
--    private.weekly_member answers for one person in the summary reader. The
--    dispatcher itself is unchanged.
-- 5. Registers that job with the job health mirror, catalog, alert claim and
--    name check. The bodies are otherwise word for word their predecessors,
--    which are those of 20261221067053 (civic-photo-cleanup-weekly, #15632).
--
-- Answers never enter a log, an error message, a notification or a job run.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.weekly_dispatch()','6192ab4c2515fecaecc43f590103ee38'),
    ('private.weekly_roster(uuid,text)','da9eecefd0daef67560ac46fb8d132a6'),
    ('private.weekly_summary(text,date)','de09e10dbbda96e42aee0a7f736e0eed'),
    ('private.weekly_policy(uuid)','94fb46e0c54c0cf91cb2a8716b8be3bd'),
    ('private.sync_organization_job_runs_from_cron_history()','8b9f1b08dc724f00eb8afa63685ed2b6'),
    ('public.list_organization_job_health()','8afc20e18b3ba22099921b77f946275b'),
    ('public.claim_scheduled_job_alerts(jsonb)','265d732a71f8b4958e1f707daa21f4b0')
  ) as r(signature,source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = reviewed.signature::regprocedure)
      is distinct from reviewed.source_md5 then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.analytics.weekly_checkin', 'boolean', 'Weekly check-in',
   'Members can answer two confidential questions each week about workload and safety at work. Chapters see only rounded totals, and only when enough people answer. The first check-in opens the Monday after this is turned on.',
   'false', null, null, null, 2420, 'analytics', false, true, 'infinity');

-- The roster with the same rule as before. The two demo checks were made by a
-- function call for every member; as joins the planner reads each list once,
-- so sending and publishing no longer hold the lifecycle gate for them.
create or replace function private.weekly_roster(p_org uuid,p_chapter text)
returns table(person uuid) language sql stable security definer set search_path = '' as $function$
  select m.user_id from public.member_chapter_memberships m
    join public.organization_memberships o on o.user_id=m.user_id and o.organization_id=p_org
    join public.chapters c on c.id=m.chapter_id and c.organization_id=o.organization_id
  where m.chapter_id=p_chapter and m.status='active' and o.status='active'
    and not exists (select from private.demo_personas d where d.user_id=m.user_id)
    and not exists (select from auth.users u where u.id=m.user_id and private.is_shared_demo_persona_email(u.email));
$function$;
revoke all on function private.weekly_roster(uuid,text) from public,anon,authenticated,service_role;

-- One person's place on it, for the readers, which ask once for each week.
create function private.weekly_member(p_org uuid,p_chapter text,p_person uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select p_person is not null and exists (
    select from public.member_chapter_memberships m
      join public.organization_memberships o on o.user_id=m.user_id and o.organization_id=p_org
      join public.chapters c on c.id=m.chapter_id and c.organization_id=o.organization_id
    where m.user_id=p_person and m.chapter_id=p_chapter and m.status='active' and o.status='active')
    and not private.user_is_demo_persona(p_person)
    and not private.is_shared_demo_persona_user(p_person);
$function$;
revoke all on function private.weekly_member(uuid,text,uuid) from public,anon,authenticated,service_role;

create or replace function private.weekly_summary(p_hat text,p_monday date)
returns integer[] language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; chapter text; result integer[];
begin
  perform private.lock_case_graph_read();
  org:=private.pulse_chart_context(p_hat);
  chapter:=private.current_member_chapter();
  if private.quarterly_survey_gate_locks_caller() is not false
    or not private.weekly_member(org,chapter,auth.uid()) then
    return null;
  end if;
  select p.counts into result from private.weekly_period p
    join private.weekly_guard g using(organization_id,chapter_id)
    join private.weekly_permit a on a.period_id=p.id
    where p.organization_id=org and p.chapter_id=chapter and p.monday=p_monday
      and p.state='published' and private.weekly_policy(org)<=p.minimum
      and private.weekly_summary_visible(p.withheld or g.compromised,p.closes);
  return result;
end;
$function$;
revoke all on function private.weekly_summary(text,date) from public,anon,authenticated,service_role;

-- The organization whose check-in the caller may see now, or null. A held or
-- switched-off check-in answers here, before any chapter lock is taken.
create function private.weekly_checkin_organization(p_hat text)
returns uuid language plpgsql stable security definer set search_path = '' as $function$
declare org uuid;
begin
  begin
    org := private.pulse_chart_context(p_hat);
  exception when insufficient_privilege then
    return null;
  end;
  if private.weekly_policy(org) is null or not private.group_time_zones_released(org)
    or private.quarterly_survey_gate_locks_caller() is not false then return null; end if;
  return org;
end;
$function$;
revoke all on function private.weekly_checkin_organization(text) from public,anon,authenticated,service_role;

create function public.get_weekly_checkin(p_hat text default 'member')
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  off constant jsonb := '{"released":false,"checkIn":null,"weeks":[]}'::jsonb;
  caller uuid := auth.uid(); org uuid; chapter text; asked timestamptz;
  p private.weekly_period; r private.weekly_response;
  check_in jsonb; weeks jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if private.weekly_checkin_organization(p_hat) is null then return off; end if;
  perform private.lock_case_graph_read();
  -- Again under the lock: a change that came first is seen here.
  org := private.weekly_checkin_organization(p_hat);
  chapter := private.current_member_chapter();
  if org is null or chapter is null
    or not private.weekly_member(org,chapter,caller) then return off; end if;
  asked := pg_catalog.clock_timestamp();

  if p_hat = 'member' then
    select w.* into p from private.weekly_period w
      join private.weekly_guard g using (organization_id,chapter_id)
      join private.weekly_permit a on a.period_id = w.id
      where w.organization_id = org and w.chapter_id = chapter and w.state = 'collecting'
        and not w.withheld and not g.compromised and w.opens <= asked and w.closes > asked
      order by w.monday desc limit 1;
    if found then
      select x.* into r from private.weekly_response x where x.period_id = p.id and x.author_id = caller;
      check_in := pg_catalog.jsonb_build_object(
        'period',p.id,'chapter',p.chapter_id,'monday',p.monday,'closes',p.closes,'minimum',p.minimum,
        'answer',case
          when r.author_id is null then pg_catalog.jsonb_build_object('kind','empty','revision',p.id)
          when r.workload is null then pg_catalog.jsonb_build_object('kind','withdrawn','revision',r.revision)
          else pg_catalog.jsonb_build_object('kind','answered','revision',r.revision,'workload',r.workload,'safety',r.safety) end);
    end if;
  end if;

  -- A week that has closed and is under 90 days old keeps its place. Its
  -- figures come only from the private summary reader; a week without them
  -- says nothing more, whatever the cause (picks 1A and 9A).
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'monday',w.monday,'figures',pg_catalog.to_jsonb(private.weekly_summary(p_hat,w.monday)),
      'own',case when p_hat = 'member' and x.workload is not null then pg_catalog.jsonb_build_object(
        'period',w.id,'revision',x.revision,'workload',x.workload,'safety',x.safety) end)
      order by w.monday desc) into weeks
    from private.weekly_period w
    left join private.weekly_response x on x.period_id = w.id and x.author_id = caller
    where w.organization_id = org and w.chapter_id = chapter
      and w.closes <= asked and w.closes > asked - interval '2160 hours';
  return pg_catalog.jsonb_build_object('released',true,'checkIn',check_in,'weeks',coalesce(weeks,'[]'::jsonb));
end;
$function$;

create function public.save_weekly_checkin(
  p_period uuid,p_operation text,p_expected uuid,p_workload text default null,p_safety text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  caller uuid; p private.weekly_period; before_revision uuid; after_revision uuid;
begin
  -- Serializes with every other check-in, erasure and publication until this
  -- transaction ends, so the two reads below differ only by this command.
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  caller := auth.uid();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_period is null or p_expected is null or p_operation is null
    or p_operation not in ('send','edit','resend','withdraw','delete')
    or (p_operation in ('send','edit','resend') and (p_workload is null or p_safety is null
      or p_workload not in ('lighter','same','heavier') or p_safety not in ('yes','no','skip')))
    or (p_operation in ('withdraw','delete') and (p_workload is not null or p_safety is not null)) then
    raise exception 'invalid check-in' using errcode = '22023';
  end if;
  select w.* into p from private.weekly_period w where w.id = p_period;
  if not found then return '{"status":"unavailable"}'::jsonb; end if;
  select x.revision into before_revision from private.weekly_response x
    where x.period_id = p.id and x.author_id = caller;
  -- Deleting is for a closed week; while a week is open, withdrawing is the
  -- way to take answers back. An unknown week and one without the caller's
  -- answers read alike.
  if p_operation = 'delete' and (before_revision is null or p.closes > pg_catalog.clock_timestamp()) then
    return '{"status":"unavailable"}'::jsonb;
  end if;
  begin
    insert into private.weekly_command(operation,organization_id,chapter_id,monday,expected,workload,safety,hat)
      values(p_operation,p.organization_id,p.chapter_id,p.monday,p_expected,p_workload,p_safety,'member');
  exception when insufficient_privilege then
    return '{"status":"unavailable"}'::jsonb;
  end;
  select x.revision into after_revision from private.weekly_response x
    where x.period_id = p.id and x.author_id = caller;
  if after_revision is not distinct from before_revision then return '{"status":"stale"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status','confirmed','revision',after_revision);
end;
$function$;

revoke all on function public.get_weekly_checkin(text) from public,anon,authenticated,service_role;
revoke all on function public.save_weekly_checkin(uuid,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_weekly_checkin(text) to authenticated;
grant execute on function public.save_weekly_checkin(uuid,text,uuid,text,text) to authenticated;
comment on function public.get_weekly_checkin(text) is
  '#13762: this week''s check-in with the caller''s own answers (Member hat only) and the closed weeks'' rounded figures for the caller''s current chapter. Never another person''s answers or a live count.';
comment on function public.save_weekly_checkin(uuid,text,uuid,text,text) is
  '#13762: sends, edits, withdraws or answers again this week, or deletes the caller''s own retained answers of a closed week. Returns only confirmed, stale or unavailable.';

-- Chapters whose next local week has no period yet. A chapter that is ready
-- costs one index probe; zones are read only for the others. A week keeps the
-- clock it was prepared with: after a move to a more westerly zone it has begun
-- while the new zone still has Sunday, and the last condition keeps that chapter
-- from being named again. The limit counts only chapters that need a week.
create function private.weekly_checkin_unprepared(p_limit integer)
returns table(organization_id uuid,chapter_id text,monday date,opens timestamptz)
language sql volatile security definer set search_path = '' as $function$
  with enabled as materialized (
    select s.organization_id from public.organization_setting_values s
      join public.platform_setting_definitions d on d.key = s.setting_key
        and (d.release_at is null or d.release_at <= pg_catalog.statement_timestamp())
    where s.setting_key = 'features.analytics.weekly_checkin' and s.value = 'true'::jsonb
      and private.weekly_policy(s.organization_id) is not null
      and private.group_time_zones_released(s.organization_id)
  ), missing as materialized (
    select c.organization_id,c.id from enabled e
    join public.chapters c on c.organization_id = e.organization_id
    where not exists (select from private.weekly_guard g
        where g.organization_id = c.organization_id and g.chapter_id = c.id and g.compromised)
      and not exists (select from private.weekly_period w
        where w.organization_id = c.organization_id and w.chapter_id = c.id and w.opens > pg_catalog.clock_timestamp())
    order by c.organization_id,c.id
  )
  select z.organization_id,z.id,next.monday,private.local_day_start(z.zone,next.monday)
  from (select m.organization_id,m.id,private.group_time_zone(m.organization_id,m.id,null) as zone from missing m offset 0) z
  cross join lateral (
    select (pg_catalog.date_trunc('week',pg_catalog.clock_timestamp() at time zone z.zone))::date + 7 as monday
  ) next
  where not exists (select from private.weekly_period w
      where w.organization_id = z.organization_id and w.chapter_id = z.id and w.monday = next.monday)
  limit p_limit;
$function$;
revoke all on function private.weekly_checkin_unprepared(integer) from public,anon,authenticated,service_role;

-- One bounded part of the job. Each call is one transaction: an answer's
-- erasure and its week's retirement never share one. The dispatcher contains
-- a failed week and moves on; this loop only stops at its limit or after two
-- seconds, because the lifecycle gate is held from the first command.
create function private.weekly_checkin_tick(p_work text,p_limit integer default 200)
returns integer language plpgsql volatile security definer set search_path = '' as $function$
declare
  started constant timestamptz := pg_catalog.clock_timestamp();
  done integer := 0; missing record;
begin
  if p_work is null or p_work not in ('erase','retire','publish','prepare','check')
    or p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'unknown weekly check-in work' using errcode = '22023';
  end if;

  if p_work = 'check' then
    -- A failed run is the operator's alert. Every cause clears itself: late
    -- erasure and retirement when they catch up, a week that cannot be
    -- published after one day, and a chapter without its next week once it is
    -- prepared or that week has begun. No chapter, person or count is named.
    if exists (select from private.weekly_response r join private.weekly_period w on w.id = r.period_id
          where w.closes <= started - interval '648 hours')
      or exists (select from private.weekly_period w where w.cleanup_error
          or w.closes <= started - interval '2184 hours')
      or exists (select from private.weekly_period w join private.weekly_permit a on a.period_id = w.id
          where w.state in ('collecting','fault') and not w.withheld
            and w.closes between started - interval '48 hours' and started - interval '24 hours')
      or exists (select from private.weekly_checkin_unprepared(1000) u
          where u.opens between started and started + interval '12 hours') then
      raise exception 'weekly check-in maintenance is behind' using errcode = '55000';
    end if;
    return 0;
  end if;

  if p_work = 'prepare' then
    for missing in select u.* from private.weekly_checkin_unprepared(p_limit) u loop
      if done = 0 then perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]); end if;
      begin
        insert into private.weekly_command(operation,organization_id,chapter_id,monday)
          values('prepare',missing.organization_id,missing.chapter_id,missing.monday);
      exception when others then
        -- One chapter never stops the rest; the check part reports it if it lasts.
        raise warning 'weekly check-in was not prepared for one chapter [%]', sqlstate;
      end;
      done := done + 1;
      exit when pg_catalog.clock_timestamp() > started + interval '2 seconds';
    end loop;
    return done;
  end if;

  while done < p_limit and pg_catalog.clock_timestamp() <= started + interval '2 seconds'
    and exists (select from private.weekly_period w where case p_work
      when 'publish' then w.state in ('collecting','fault') and w.next_attempt <= pg_catalog.clock_timestamp()
        and w.closes <= pg_catalog.clock_timestamp() and w.closes > pg_catalog.clock_timestamp() - interval '624 hours'
      when 'erase' then w.closes <= pg_catalog.clock_timestamp() - interval '624 hours' and w.cleanup_after <= pg_catalog.clock_timestamp()
        and exists (select from private.weekly_response x where x.period_id = w.id)
      else w.closes <= pg_catalog.clock_timestamp() - interval '2160 hours' and w.cleanup_after <= pg_catalog.clock_timestamp()
        and w.last_erasure is distinct from pg_catalog.pg_current_xact_id()
        and not exists (select from private.weekly_response x where x.period_id = w.id) end) loop
    if done = 0 then perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]); end if;
    insert into private.weekly_command(operation) values('next_' || p_work);
    done := done + 1;
  end loop;
  return done;
end;
$function$;
revoke all on function private.weekly_checkin_tick(text,integer) from public,anon,authenticated,service_role;

-- The three job-health functions, unchanged except for the one job name.
do $job_names$
declare previous_check text; previous_names text[];
begin
  select pg_catalog.pg_get_expr(c.conbin, c.conrelid) into previous_check from pg_catalog.pg_constraint c
    where c.conrelid='public.organization_job_runs'::regclass and c.conname='organization_job_runs_job_name_check' and c.convalidated;
  if previous_check is null then raise exception 'Missing previously registered organization job name' using errcode='55000'; end if;
  select array_agg(found.parts[1]) into previous_names from regexp_matches(previous_check, '''([^'']+)''', 'g') as found(parts);
  if not coalesce(previous_names <@ array['account-deletion-reconcile-tick','analytics-usage-digest','appointment-reminders-tick','ballot-choices-mix','ballot-choices-mix-recent','ballot-notices-tick','calendar-sync-tick','casework-alert-escalation-tick','casework-deadline-reminder-tick','casework-reminder-delivery-tick','casework-retaliation-timing-tick','casework-ulp-deadline-tick','chapter-leadership-claims-tick','civic-photo-cleanup-weekly','constant-contact-sync-tick','coordinator-people-timeline-archive','deadline-notices-tick','dues-reminders-dispatch-tick','dues-stripe-reconcile-tick','engagement-delivery-tick','event-checkin-token-retention','event-notices-tick','google-activations-tick','intake-topic-send-dispatch-tick','integration-webhooks-dispatch-tick','issue-intelligence-weekly-digest','knowledge-source-health-tick','learning-period-end-tick','live-poll-schedule-tick','member-messaging-dispatch','mesh-agency-usage-aggregate-tick','mi1-analytics-receipt-retention','mi1-job-health-sync','mi1-public-rsvp-retention','minutes-pre-event-notices-tick','notifications-dispatch-tick','notifications-expiry-sweep','organization-automation-tick','organization-claim-retention','organization-exports-tick','platform-announcements-dispatch-tick','private-upload-signature-observer-tick','pulse-weekly-snapshots','scheduled-job-alerts-tick','sso-identity-link-sweep','survey-operations-sweep','task-files-reconcile-tick','task-maintenance-daily','union-ground-organization-retention','weekly-checkin-tick','weekly-question-selection-tick','workload-reminders-tick']::text[], false) then
    raise exception 'Missing previously registered organization job name' using errcode='55000';
  end if;
end;
$job_names$;

create or replace function private.sync_organization_job_runs_from_cron_history()
returns integer
language plpgsql
security definer
set search_path = ''
-- Generic plans overestimate the moving cron window; compiling that estimate
-- costs more than the indexed work. This setting is local to this routine.
set jit = off
as $function$
declare
  changed_count integer;
  window_start timestamptz;
  open_runs bigint[];
  pending_rows jsonb;
  runid_floor bigint;
  floor_started_at timestamptz;
  mirror_state private.cron_job_health_mirror_state%rowtype;
  full_read boolean;
  reconcile boolean;
  lower_runid bigint;
  next_checked bigint;
  next_free pg_catalog.int8multirange;
  deleted_now bigint;
  lowest_now bigint;
begin
  -- Everything up to the upsert only reads: the mirror's own watermark, the
  -- extension-owned cron history and the matching mirror rows. Those reads
  -- take no tuple lock, so they run before the lifecycle gate. The one write
  -- before it is the mirror's own accounting row, a private row outside the
  -- case graph that only this routine touches. The scan of
  -- cron.job_run_details costs seconds once the retained history is large;
  -- holding the global gate through it cancelled every gated writer that
  -- arrived meanwhile (other cron ticks, and GoTrue's auth.mfa_factors
  -- challenge and verify statements through a00_case_graph_lock, at the
  -- 3 s lock_timeout the gate forces).

  -- Incremental window: the newest cron start already mirrored, minus a
  -- fixed two-hour look-back, bounded below by the fourteen-day floor.
  select greatest(
      coalesce(pg_catalog.max(mirrored.started_at), pg_catalog.now() - interval '14 days')
        - interval '2 hours',
      pg_catalog.now() - interval '14 days')
    into window_start
  from public.organization_job_runs mirrored
  where mirrored.organization_id is null
    and mirrored.run_id like 'cron:%';

  -- Runs still mirrored as in progress are re-read whatever their start, so a
  -- completion later than the look-back still lands.
  select coalesce(pg_catalog.array_agg(pg_catalog.substr(open_run.run_id, 6)::bigint), array[]::bigint[])
    into open_runs
  from public.organization_job_runs open_run
  where open_run.organization_id is null
    and open_run.status = 'in_progress'
    and open_run.run_id like 'cron:%';

  -- The history is filtered on start_time, which cron.job_run_details does not
  -- index; its only index is the runid primary key, and the table belongs to
  -- the extension owner. pg_cron takes a run's id when it launches the run and
  -- records start_time once the run's connection is up, seconds later, so run
  -- ids follow start order to within seconds. The newest mirrored run that
  -- started more than six hours before the window therefore has a lower id
  -- than every run that started inside the window, and bounding the scan by it
  -- lets the primary key serve the window instead of reading every retained
  -- page. The bound counts only while the history still holds that exact run
  -- (same id, same start) and the run-id sequence has reached the highest run
  -- id in the history (one primary key lookup): if the history was emptied or
  -- purged past the anchor, or the sequence was restarted below any retained
  -- run (new runs then take ids among or under the retained ones, possibly
  -- under the anchor), there is no bound and the scan reads everything, as
  -- before. Open runs stay re-read whatever their id. The upper bound below is
  -- the bigint ceiling and removes nothing; with both ends a cached generic
  -- plan also estimates the run id range as narrow and keeps the index scan.
  select pg_catalog.substr(anchor.run_id, 6)::bigint, anchor.started_at
    into runid_floor, floor_started_at
  from public.organization_job_runs anchor
  where anchor.organization_id is null
    and anchor.run_id like 'cron:%'
    and anchor.started_at < window_start - interval '6 hours'
  order by anchor.started_at desc
  limit 1;

  select state.* into mirror_state
  from private.cron_job_health_mirror_state state
  where state.singleton;

  -- Two cheap signs of deleted history: the cumulative delete count of the
  -- table (null when statistics are off) and its oldest run id (one primary
  -- key lookup).
  deleted_now := case when pg_catalog.current_setting('track_counts') = 'on'
    then pg_catalog.pg_stat_get_tuples_deleted('cron.job_run_details'::pg_catalog.regclass) end;
  select pg_catalog.min(oldest.runid) into lowest_now from cron.job_run_details oldest;

  full_read := runid_floor is null or not exists (
    select 1 from cron.job_run_details floor_run
    where floor_run.runid = runid_floor and floor_run.start_time = floor_started_at
  ) or coalesce(private.cron_run_id_high_water(), 0) < (
    select coalesce(pg_catalog.max(newest.runid), 0) from cron.job_run_details newest
  ) or mirror_state.checked_through is null;

  -- The hourly reconciliation. A restart that climbed past every retained id
  -- before a tick can only have logged runs at ids no run held, so the state
  -- keeps every such id up to checked_through in free_runids; ids above it
  -- are read by the bound below. A run already in the history leaves the
  -- list only once it is mirrored or started before the window, which only
  -- moves forward (the old routine could never mirror it then). A run without
  -- a start yet
  -- (pg_cron logs a run first and sets its start later), or started inside
  -- the window but not mirrored, stays listed. The probe reads only rows that
  -- now sit in those free ranges, one primary key range probe per free range
  -- (lateral, so no plan can turn it into a scan), and flags only runs that
  -- started inside the window; there are none in normal running. Such runs,
  -- or any deleted history (which frees ids the state does not list), make
  -- this a full read, and the reconciliation stays due until a full read
  -- drains.
  reconcile := not full_read and (mirror_state.reconciled_at is null
    or mirror_state.reconciled_at < pg_catalog.now() - interval '60 minutes');
  if reconcile and (
    deleted_now is null
    or deleted_now is distinct from mirror_state.deleted_baseline
    or lowest_now is distinct from mirror_state.lowest_baseline
    or exists (
      select 1
      from pg_catalog.unnest(mirror_state.free_runids) as free(ids)
      cross join lateral (
        select 1 from cron.job_run_details refilled
        where refilled.runid >= pg_catalog.lower(free.ids) and refilled.runid < pg_catalog.upper(free.ids)
          and refilled.start_time >= window_start
        limit 1
      ) hit
    )
  ) then
    full_read := true;
  end if;

  if full_read then
    lower_runid := 0;
  else
    -- Ids between the watermark and the bound are read this tick; a clean
    -- reconciliation then records which of them no run holds, before the
    -- read, so a run logged there later is found by the next probe.
    lower_runid := least(runid_floor, mirror_state.checked_through);
    next_checked := mirror_state.checked_through;
    next_free := mirror_state.free_runids;
    -- Ids under the oldest retained run are left out: a run logged there
    -- moves the oldest id, which the reconciliation compares. Only runs that
    -- started before the window (no mirror lookup then) or are mirrored come
    -- off the list.
    if reconcile and runid_floor > mirror_state.checked_through then
      select next_free + (
          pg_catalog.int8multirange(pg_catalog.int8range(
            greatest(mirror_state.checked_through, lowest_now - 1), runid_floor, '(]'))
          - coalesce(pg_catalog.range_agg(pg_catalog.int8range(held.runid, held.runid, '[]'))
              filter (where held.start_time < window_start or exists (
                select 1 from public.organization_job_runs held_mirror
                where held_mirror.job_name = held_job.jobname
                  and held_mirror.run_id = 'cron:' || held.runid::text
                  and held_mirror.organization_id is null)),
              '{}'::pg_catalog.int8multirange))
        into next_free
      from cron.job_run_details held
      left join cron.job held_job on held_job.jobid = held.jobid
      where held.runid > greatest(mirror_state.checked_through, lowest_now - 1) and held.runid <= runid_floor;
      next_checked := runid_floor;
    end if;
  end if;

  -- Candidates are the eligible cron rows inside the window plus the still-open
  -- runs. Only a candidate whose mirrored outcome is missing or different
  -- reaches the insert, so the BEFORE INSERT row trigger fires for new or
  -- changed runs alone; the ON CONFLICT guard remains for a concurrent tick.
  --
  -- One tick mirrors at most 2,000 pending runs, oldest start first (ties by
  -- run id), so a cold or lagging mirror catches up across ticks instead of
  -- writing fourteen days of history in one transaction under the lifecycle
  -- gate. Taking the oldest first keeps the newest-start watermark honest:
  -- this tick's newest mirrored start is no later than any run it left
  -- pending, so every left-over run stays inside the next tick's window. Open
  -- runs are re-read whatever their start, so late completions still land.
  -- Each tick is one transaction and one batch; nothing loops here.
  -- A failed run whose error is the lock-timeout cancellation waited past
  -- its lock_timeout for a lock held elsewhere, most often by a planned
  -- migration apply or rehearsal (ledger 1141). It is mirrored as skipped,
  -- code lock_busy, with no summary: a deferral, not a failure. Only the
  -- message's fixed prefix is compared; no part of it is copied.
  with candidate as (
    select j.jobname as job_name,
      d.runid as cron_runid,
      'cron:' || d.runid::text as run_id,
      case when lock_wait.busy then 'skipped'
        else case d.status when 'succeeded' then 'completed' when 'failed' then 'failed' else 'in_progress' end end as status,
      coalesce(d.start_time, pg_catalog.now()) as started_at,
      d.end_time as finished_at,
      case when lock_wait.busy then 'lock_busy' when d.status = 'failed' then 'cron_failed' end as failure_code,
      case when d.status = 'failed' and not lock_wait.busy then 'Scheduled command failed.' end as redacted_summary
    from cron.job_run_details d join cron.job j on j.jobid = d.jobid
    cross join lateral (
      select d.status = 'failed' and coalesce(d.return_message like 'ERROR:  canceling statement due to lock timeout%', false) as busy
    ) lock_wait
    where j.jobname in ('civic-photo-cleanup-weekly', 'weekly-checkin-tick', 'coordinator-people-timeline-archive', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick') and ((d.runid > lower_runid and d.runid <= 9223372036854775807 and d.start_time >= window_start)
      or d.runid = any(open_runs))
  ), pending as (
    select c.*
    from candidate c
    left join lateral (
      -- The unique (job_name, run_id, organization_id) identity admits at
      -- most one row. Keep this a candidate lookup: a merge/hash join may read
      -- the entire retained mirror on every tick.
      select existing.*
      from public.organization_job_runs existing
      where existing.job_name = c.job_name
        and existing.run_id = c.run_id
        and existing.organization_id is null
      limit 1
    ) mirrored on true
    where mirrored.id is null
       or mirrored.status is distinct from c.status
       or mirrored.finished_at is distinct from c.finished_at
       or mirrored.failure_code is distinct from c.failure_code
       or mirrored.redacted_summary is distinct from c.redacted_summary
    order by c.started_at, c.cron_runid
    limit 2000
  )
  select coalesce(
      pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) order by p.started_at, p.cron_runid),
      '[]'::jsonb)
    into pending_rows
  from pending p;

  -- The state moves only when this tick drained: fewer than the 2,000-run
  -- batch left to mirror. A capped tick leaves everything as it was, so the
  -- next tick reads the same ids again (and a due reconciliation stays due)
  -- until the backlog is gone. A drained full read starts the accounting
  -- over with nothing listed: the next tick reconciles, reading everything
  -- once more while it lists the free ids up to the bound. These are the
  -- only writes before the gate, to a private row outside the case graph,
  -- and they commit only with the rest of the tick.
  if pg_catalog.jsonb_array_length(pending_rows) < 2000 then
    if full_read then
      insert into private.cron_job_health_mirror_state as state (
        singleton, last_full_read_at, checked_through, free_runids, reconciled_at, deleted_baseline, lowest_baseline)
      values (true, pg_catalog.now(), 0, '{}'::pg_catalog.int8multirange, null, deleted_now, lowest_now)
      on conflict (singleton) do update set
        last_full_read_at = excluded.last_full_read_at, checked_through = excluded.checked_through,
        free_runids = excluded.free_runids, reconciled_at = excluded.reconciled_at,
        deleted_baseline = excluded.deleted_baseline, lowest_baseline = excluded.lowest_baseline;
    elsif reconcile then
      update private.cron_job_health_mirror_state state
        set checked_through = next_checked, free_runids = next_free, reconciled_at = pg_catalog.now()
      where state.singleton;
    end if;
  end if;

  -- An idle tick never touches the gate.
  if pg_catalog.jsonb_array_length(pending_rows) = 0 then
    return 0;
  end if;

  -- The reviewed lock-order preamble still precedes the first statement that
  -- can lock a mirror tuple. The upsert re-checks every staged row against
  -- the row it would change, so a run mirrored by a concurrent tick between
  -- the read and the gate changes nothing.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

  insert into public.organization_job_runs (
    organization_id, job_name, run_id, status, started_at, finished_at,
    failure_code, redacted_summary
  )
  select null, p.job_name, p.run_id, p.status, p.started_at, p.finished_at,
    p.failure_code, p.redacted_summary
  from pg_catalog.jsonb_to_recordset(pending_rows) as p(
    job_name text, run_id text, status text, started_at timestamptz,
    finished_at timestamptz, failure_code text, redacted_summary text)
  on conflict (job_name, run_id, organization_id) do update
    set status = excluded.status, finished_at = excluded.finished_at,
        failure_code = excluded.failure_code,
        redacted_summary = excluded.redacted_summary
    where organization_job_runs.status is distinct from excluded.status
       or organization_job_runs.finished_at is distinct from excluded.finished_at
       or organization_job_runs.failure_code is distinct from excluded.failure_code
       or organization_job_runs.redacted_summary is distinct from excluded.redacted_summary;
  get diagnostics changed_count = row_count;
  return changed_count;
end;
$function$;
revoke all on function private.sync_organization_job_runs_from_cron_history() from public,anon,authenticated,service_role;

create or replace function public.list_organization_job_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare org uuid := private.mi1_require_selected_organization();
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'jobName', catalog.job_name, 'organizationId', org,
      'lastRunId', r.run_id, 'lastStatus', r.status,
      'lastStartedAt', r.started_at, 'lastFinishedAt', r.finished_at,
      'durationMs', case when r.finished_at is null then null else
        pg_catalog.floor(pg_catalog.date_part('epoch', r.finished_at - r.started_at) * 1000)::bigint end,
      'failureCode', r.failure_code, 'redactedSummary', r.redacted_summary,
      'acknowledged', a.run_id is not null, 'remediation', a.remediation
    ) order by catalog.job_name)
    from (select pg_catalog.unnest(array['civic-photo-cleanup-weekly', 'weekly-checkin-tick', 'coordinator-people-timeline-archive', 'account-deletion-reconcile-tick', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'dues-reminders-dispatch-tick', 'dues-stripe-reconcile-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mi1-job-health-sync', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick']) as job_name) catalog
    left join lateral (
      select * from public.organization_job_runs run
      where run.job_name = catalog.job_name
        and (run.organization_id is null or run.organization_id = org)
      order by run.started_at desc limit 1
    ) r on true
    left join public.organization_job_acknowledgements a
      on a.organization_id = org and a.job_name = catalog.job_name and a.run_id = r.run_id
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.list_organization_job_health() from public,anon,authenticated,service_role;
grant execute on function public.list_organization_job_health() to authenticated;

create or replace function public.claim_scheduled_job_alerts(p_stale_after_seconds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_jobs text[];
  v_opt_in_jobs constant text[] := array[
    'intake-topic-send-dispatch-tick', 'constant-contact-sync-tick',
    'calendar-sync-tick', 'google-activations-tick',
    'engagement-delivery-tick', 'organization-exports-tick',
    'platform-announcements-dispatch-tick', 'private-upload-signature-observer-tick'
  ];
  v_overdue_since timestamptz;
  v_finished_at timestamptz;
  v_first_unfinished timestamptz;
  v_unfinished_since timestamptz;
  v_overdue_reported boolean;
  v_now timestamptz;
  v_job text;
  v_state private.scheduled_job_alert_state;
  v_latest public.organization_job_runs;
  v_stale integer;
  v_window_open boolean;
  v_claim uuid;
  v_kind text;
  v_failures integer;
  v_first timestamptz;
  v_last timestamptz;
  v_alerts jsonb;
  v_expired uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  v_jobs := array['civic-photo-cleanup-weekly', 'weekly-checkin-tick', 'coordinator-people-timeline-archive', 'account-deletion-reconcile-tick', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'dues-reminders-dispatch-tick', 'dues-stripe-reconcile-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mi1-job-health-sync', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick'];
  -- Separate checks and a CASE, because SQL does not promise to evaluate OR
  -- left to right: jsonb_each and the numeric cast see only what they accept.
  if p_stale_after_seconds is null or pg_catalog.jsonb_typeof(p_stale_after_seconds) <> 'object' then
    raise exception 'invalid scheduled job alert thresholds' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_each(p_stale_after_seconds) e
    where not (e.key = any (v_jobs) or e.key = any (v_opt_in_jobs))
      or case when pg_catalog.jsonb_typeof(e.value) = 'number' then
           (e.value)::numeric <> pg_catalog.trunc((e.value)::numeric)
           or (e.value)::numeric < 60
           or (e.value)::numeric > 1209600
         else true end
  ) then
    raise exception 'invalid scheduled job alert thresholds' using errcode = '22023';
  end if;

  -- Operator-only cron jobs begin monitoring only at explicit enrollment.
  foreach v_job in array v_opt_in_jobs loop
    if p_stale_after_seconds ? v_job then
      v_jobs := pg_catalog.array_append(v_jobs, v_job);
    end if;
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scheduled-job-alerts', 0));
  v_now := pg_catalog.now();
  v_alerts := '[]'::jsonb;

  insert into private.scheduled_job_alert_state (job_name, watched_since)
  select j.job_name,
         case when j.job_name = any (v_opt_in_jobs) then v_now else v_now - interval '30 minutes' end
  from pg_catalog.unnest(v_jobs) as j(job_name)
  on conflict (job_name) do nothing;

  delete from private.scheduled_job_alert_reported
  where started_at < v_now - interval '2 days';

  -- A claim still unconfirmed after 30 minutes was never known to arrive:
  -- undo it, so the same failure or stall is offered again below.
  for v_expired in
    select s.claim_id from private.scheduled_job_alert_state s
    where s.claim_pending and s.claimed_at <= v_now - interval '30 minutes'
  loop
    perform private.undo_scheduled_job_alert_claim(v_expired);
  end loop;

  foreach v_job in array v_jobs loop
    select * into v_state from private.scheduled_job_alert_state s
    where s.job_name = v_job for update;
    -- A pending claim younger than 30 minutes holds the job until it is
    -- confirmed, released or undone.
    continue when v_state.claim_pending;
    v_latest := null;
    -- A skipped run did not do the job's work (for a cron or minute task:
    -- a lock wait deferred it, ledger 1141), so it is not the job's latest
    -- run: a job that only skips becomes overdue at its stale threshold,
    -- counted from its newest non-skipped run or, with none, its first skip.
    select * into v_latest from public.organization_job_runs r
    where r.job_name = v_job
      and r.status <> 'skipped'
    order by r.started_at desc limit 1;
    v_stale := (p_stale_after_seconds ->> v_job)::integer;
    v_overdue_since := v_latest.started_at;
    if v_latest.id is null and v_job = any (v_opt_in_jobs) then
      v_overdue_since := v_state.watched_since;
    elsif v_latest.id is null then
      -- Only skipped runs: the job is overdue from its first deferral the
      -- monitor watched (#12631 r1g2). A job with no run at all stays quiet.
      select case when pg_catalog.min(r.started_at) is null then null
                  else greatest(pg_catalog.min(r.started_at), v_state.watched_since) end
        into v_overdue_since
      from public.organization_job_runs r
      where r.job_name = v_job
        and r.status = 'skipped';
    end if;
    -- A run still in progress is the newest non-skipped run. If more runs
    -- started after the job last finished one (completed or failed) and none
    -- of them has finished, the clock runs from the first of them, not the
    -- newest: a job that starts every few minutes but never finishes becomes
    -- overdue at its threshold instead of never (#14225). Both reads use
    -- single-row ordered index probes (ledger 1810). A run that finished late
    -- still counts as the job finishing. With no finished run at all, the
    -- clock starts no earlier than watched_since (first-run enrollment).
    v_finished_at := null;
    v_first_unfinished := null;
    v_unfinished_since := null;
    if v_latest.status = 'in_progress' then
      select coalesce(r.finished_at, r.started_at) into v_finished_at
      from public.organization_job_runs r
      where r.job_name = v_job
        and r.status in ('completed', 'failed')
      order by coalesce(r.finished_at, r.started_at) desc
      limit 1;
      if v_finished_at is null then
        select r.started_at into v_first_unfinished
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'in_progress'
        order by r.started_at asc
        limit 1;
      else
        select r.started_at into v_first_unfinished
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'in_progress'
          and r.started_at > v_finished_at
        order by r.started_at asc
        limit 1;
      end if;
      v_unfinished_since := v_first_unfinished;
      if v_finished_at is null then
        v_unfinished_since := greatest(v_unfinished_since, v_state.watched_since);
      end if;
      if v_unfinished_since < v_latest.started_at then
        v_overdue_since := v_unfinished_since;
      else
        v_unfinished_since := null;
      end if;
    end if;
    -- Ledgers 1808 and 1811: an overdue alert already confirmed for any start
    -- inside the current open unfinished series [v_first_unfinished,
    -- v_latest.started_at] covers the same stall across pre-enrollment starts
    -- and #14225 upgrade states; a later completed or failed run advances
    -- v_finished_at (and therefore v_first_unfinished) past every prior alert.
    v_overdue_reported := v_state.overdue_for is not distinct from v_overdue_since
      or (
        v_latest.status = 'in_progress'
        and v_state.overdue_for is not null
        and v_first_unfinished is not null
        and v_state.overdue_for >= v_first_unfinished
        and v_state.overdue_for <= v_latest.started_at
      );
    v_window_open := v_state.alerted_at is null or v_now - v_state.alerted_at >= interval '30 minutes';
    v_claim := extensions.gen_random_uuid();
    v_kind := null;
    v_failures := 0;
    v_first := null;
    v_last := null;

    if v_window_open then
      with fresh as (
        insert into private.scheduled_job_alert_reported (run_row_id, job_name, started_at, claim_id)
        select r.id, r.job_name, r.started_at, v_claim
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'failed'
          and r.started_at > greatest(v_state.watched_since, v_now - interval '1 day')
          and not exists (
            select 1 from private.scheduled_job_alert_reported p where p.run_row_id = r.id
          )
        returning started_at
      )
      select pg_catalog.count(*)::integer, pg_catalog.min(fresh.started_at), pg_catalog.max(fresh.started_at)
        into v_failures, v_first, v_last
      from fresh;
    end if;

    if v_failures > 0 then
      v_kind := 'failed';
    elsif v_window_open
        and v_stale is not null
        and v_overdue_since is not null
        and v_now - v_overdue_since > pg_catalog.make_interval(secs => v_stale)
        and not v_overdue_reported then
      v_kind := 'overdue';
    elsif v_state.open
        and v_latest.status = 'completed'
        and coalesce(v_latest.finished_at, v_latest.started_at) > v_state.alerted_at
        and not exists (
          select 1 from public.organization_job_runs r
          where r.job_name = v_job
            and r.status = 'failed'
            and r.started_at > greatest(v_state.watched_since, v_now - interval '1 day')
            and not exists (
              select 1 from private.scheduled_job_alert_reported p where p.run_row_id = r.id
            )
        ) then
      v_kind := 'recovered';
    end if;

    if v_kind is not null then
      update private.scheduled_job_alert_state s set
        claim_id = v_claim,
        claim_previous = pg_catalog.to_jsonb(v_state) - 'claim_id' - 'claim_previous' - 'claimed_at' - 'claim_pending',
        claimed_at = v_now,
        claim_pending = true,
        alerted_at = case when v_kind = 'recovered' then s.alerted_at else v_now end,
        alert_kind = case when v_kind = 'recovered' then s.alert_kind else v_kind end,
        overdue_for = case when v_kind = 'overdue' then v_overdue_since else s.overdue_for end,
        open = v_kind <> 'recovered'
      where s.job_name = v_job;
      v_alerts := v_alerts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'claimId', v_claim,
        'jobName', v_job,
        'kind', v_kind,
        'failures', v_failures,
        'firstFailureAt', v_first,
        'lastFailureAt', v_last,
        'lastStartedAt', v_latest.started_at
      ) || case when v_kind = 'overdue' and v_latest.id is null then
        pg_catalog.jsonb_build_object('watchedSince', v_overdue_since)
      when v_kind = 'overdue' and v_unfinished_since is not null then
        pg_catalog.jsonb_build_object('unfinishedSince', v_unfinished_since)
      else '{}'::jsonb end);
    end if;
  end loop;

  return v_alerts;
end;
$function$;
revoke all on function public.claim_scheduled_job_alerts(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.claim_scheduled_job_alerts(jsonb) to service_role;

alter table public.organization_job_runs drop constraint organization_job_runs_job_name_check;
alter table public.organization_job_runs add constraint organization_job_runs_job_name_check
  check (job_name in ('account-deletion-reconcile-tick','analytics-usage-digest','appointment-reminders-tick','ballot-choices-mix','ballot-choices-mix-recent','ballot-notices-tick','calendar-sync-tick','casework-alert-escalation-tick','casework-deadline-reminder-tick','casework-reminder-delivery-tick','casework-retaliation-timing-tick','casework-ulp-deadline-tick','chapter-leadership-claims-tick','civic-photo-cleanup-weekly','constant-contact-sync-tick','coordinator-people-timeline-archive','deadline-notices-tick','dues-reminders-dispatch-tick','dues-stripe-reconcile-tick','engagement-delivery-tick','event-checkin-token-retention','event-notices-tick','google-activations-tick','intake-topic-send-dispatch-tick','integration-webhooks-dispatch-tick','issue-intelligence-weekly-digest','knowledge-source-health-tick','learning-period-end-tick','live-poll-schedule-tick','member-messaging-dispatch','mesh-agency-usage-aggregate-tick','mi1-analytics-receipt-retention','mi1-job-health-sync','mi1-public-rsvp-retention','minutes-pre-event-notices-tick','notifications-dispatch-tick','notifications-expiry-sweep','organization-automation-tick','organization-claim-retention','organization-exports-tick','platform-announcements-dispatch-tick','private-upload-signature-observer-tick','pulse-weekly-snapshots','scheduled-job-alerts-tick','sso-identity-link-sweep','survey-operations-sweep','task-files-reconcile-tick','task-maintenance-daily','union-ground-organization-retention','weekly-checkin-tick','weekly-question-selection-tick','workload-reminders-tick'));

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and (
  (s.schema_name = 'private' and (s.object_name in ('weekly_roster(p_org uuid, p_chapter text)','sync_organization_job_runs_from_cron_history()')
    or s.object_name like 'weekly_member(%' or s.object_name like 'weekly_checkin_%'))
  or (s.schema_name = 'public' and (s.object_name in ('list_organization_job_health()','get_weekly_checkin(p_hat text)')
    or s.object_name like 'claim_scheduled_job_alerts(%' or s.object_name like 'save_weekly_checkin(%')))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

do $scheduler$
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name', true), 'postgres') <> pg_catalog.current_database() then return; end if;
  perform cron.schedule('weekly-checkin-tick', '2-52/10 * * * *', $command$
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.weekly_checkin_tick('erase'); commit;
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.weekly_checkin_tick('retire'); commit;
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.weekly_checkin_tick('publish'); commit;
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.weekly_checkin_tick('prepare'); commit;
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.weekly_checkin_tick('check'); commit;
$command$);
end;
$scheduler$;

notify pgrst, 'reload schema';
commit;

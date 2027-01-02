-- Rollback for supabase/migrations/20261221067087_deadline_alerts_have_their_own_limit.sql.
-- Puts the five bodies of before back and removes the three helpers. An alert that
-- waits for its free time keeps it and still goes out; until then it counts in
-- the hour and day of other notices, because its created_at lies ahead. No row changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('private.enqueue_notification_deliveries()', 'e67bff368804b79fdad3c1fcc3da6813'),
    ('private.case_deadline_notice_sweep(integer)', '6a42b7f8fe6bc8b56cc5bf12b407e40b'),
    ('private.staff_deadline_notice_sweep(integer)', 'd5f3c06402a830081b625eb4aa72949d'),
    ('private.casework_sweep_ulp_deadlines(integer)', 'ddc95b466edefa163dceef22dd6ad7a1'),
    ('private.casework_flag_escalations(integer)', '441a6bb30337f78232fd3f07ded302bb')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'deadline alert function changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create or replace function private.enqueue_notification_deliveries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  prefs jsonb;
  pref_value jsonb;
  delivery_kind text := case when new.kind = 'general' then private.general_notice_outbound_topic(new.copy_key) else new.kind end;
  outbound_on boolean;
  recent_hour integer;
  recent_day integer;
  recent_week integer := 0;
  org_today integer;
  limit_reason text;
  transactional_receipt boolean := new.kind = 'workload' and new.workload_event = 'receipt';
  notification_org uuid;
  max_per_recipient_hour integer;
  max_per_recipient_day integer;
  max_per_recipient_week integer;
  max_org_day integer;
begin
  -- Only a receipt created/locked by this very transaction can suppress task
  -- transport. A caller-set GUC alone, an old receipt, or another backend's
  -- pending receipt grants nothing. In-app notifications and audit still run.
  if new.kind='tasks' and exists(
    select 1 from public.organization_automation_effects e
    join public.organization_automation_runs r on r.id=e.run_id and r.organization_id=e.organization_id and r.status='in_progress'
    join public.organization_automation_definitions d on d.id=e.definition_id and d.schema_version=2
    where e.id::text=current_setting('app.automation_task_receipt',true)
    and e.status='pending' and e.mutation_xid=pg_current_xact_id()
    and e.action_kind in ('create_standard_task','assign_task','raise_task_priority')
    and (d.version=r.definition_version or e.rollback_target is not null)
  ) then return new; end if;
  if delivery_kind is null or delivery_kind not in (
    'deadlines', 'cases', 'forms', 'votes', 'events', 'tasks',
    'appointments', 'workload', 'dues', 'messages'
  ) then
    return new;
  end if;
  if exists (
    select 1 from private.member_stress_ledger l
    where l.user_id = new.user_id
  ) then
    return new;
  end if;
  begin
    select controls.outbound_enabled into outbound_on
    from private.notification_controls controls where controls.id;
    if not coalesce(outbound_on, false) then return new; end if;
    select p.notification_prefs into prefs
    from public.member_profiles p where p.id = new.user_id;
    pref_value := prefs -> delivery_kind;
    -- The recipient's active primary chapter is the durable tenant for this
    -- legacy notification row, which itself has no organization_id column.
    select c.organization_id into notification_org
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships cm
      on cm.chapter_id = c.id and cm.user_id = p.id and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p.id and om.status = 'active'
    where p.id = new.user_id;
    if new.kind = 'general' and new.copy_key in ('member_qa.official_reply','digital_action.published') then
      notification_org := new.organization_id;
    end if;
    max_per_recipient_hour := private.organization_limit(notification_org, 'limits.notifications.member_hourly');
    max_per_recipient_day := private.organization_limit(notification_org, 'limits.notifications.member_daily');
    max_per_recipient_week := private.organization_limit(notification_org, 'limits.notifications.member_weekly_nudges');
    max_org_day := private.organization_limit(notification_org, 'limits.notifications.organization_daily');
    if pref_value = 'false'::jsonb then return new; end if;

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_notification_rate:' || new.user_id::text, 0)
    );
    select pg_catalog.count(*) into recent_hour
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '1 hour';
    select pg_catalog.count(*) into recent_day
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '24 hours';
    if delivery_kind not in ('deadlines', 'cases') and not transactional_receipt then
      select pg_catalog.count(*) into recent_week
      from public.member_notification_deliveries d
      join public.member_notifications n2 on n2.id = d.notification_id
      where d.user_id = new.user_id
        and d.channel = 'email'
        and d.status <> 'skipped'
        and d.created_at > pg_catalog.now() - interval '7 days'
        and coalesce(case when n2.kind = 'general' then private.general_notice_outbound_topic(n2.copy_key) end, n2.kind)
          not in ('deadlines', 'cases')
        and not (
          n2.kind = 'workload' and n2.workload_event = 'receipt'
      );
    end if;
    -- Serialize the organization total across counter shards. Every enqueue
    -- takes the member lock first, then this tenant lock, in the same order.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'organization_notification_rate:' || coalesce(notification_org::text, 'legacy'), 0
      )
    );
    select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
    from private.notification_outbound_counters c
    -- The operator's bucket, read and written on one day.
    where c.day = (select private.eastern_day()) and notification_org is null; -- fixed-zone: the platform's own cap for mail with no organization is the operator's (contract, platform operator screens)
    if notification_org is not null then
      select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
      from private.organization_notification_outbound_counters c
      -- An organization's bucket is its own day, read and written alike (#9446).
      where c.organization_id = notification_org and c.day = (select private.local_day(private.record_time_zone(notification_org, null, null)));
    end if;
    if recent_hour >= max_per_recipient_hour then
      limit_reason := 'rate limited: recipient hour';
    elsif recent_day >= max_per_recipient_day then
      limit_reason := 'rate limited: recipient day';
    elsif delivery_kind not in ('deadlines', 'cases') and not transactional_receipt
      and recent_week >= max_per_recipient_week then
      limit_reason := 'rate limited: weekly nudge cap';
    elsif org_today >= max_org_day then
      limit_reason := 'rate limited: org day';
    end if;
    if limit_reason is not null then
      insert into public.member_notification_deliveries (
        notification_id, user_id, channel, status, last_error
      ) values (
        new.id, new.user_id, case when new.kind = 'general' and new.copy_key in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published') then 'push' else 'email' end, 'skipped', limit_reason
      ) on conflict (notification_id, channel) do nothing;
      return new;
    end if;
    if notification_org is null then
      insert into private.notification_outbound_counters (day, shard, enqueued)
      -- The operator's bucket, read and written on one day.
      values ((select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1) -- fixed-zone: the platform's own cap for mail with no organization is the operator's (contract, platform operator screens)
      on conflict (day, shard) do update
        set enqueued = private.notification_outbound_counters.enqueued + 1;
    else
      insert into private.organization_notification_outbound_counters
        (organization_id, day, shard, enqueued)
      -- An organization's bucket is its own day, read and written alike (#9446).
      values (notification_org, (select private.local_day(private.record_time_zone(notification_org, null, null))), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (organization_id, day, shard) do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + 1;
    end if;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'email'
    where not (new.kind = 'general' and coalesce(new.copy_key, '') in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published'))
    on conflict (notification_id, channel) do nothing;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'push'
    where exists (
      select 1 from public.member_push_subscriptions s
      where s.user_id = new.user_id
    ) or exists (
      select 1 from public.member_native_push_installations i
      where i.user_id = new.user_id
    )
    on conflict (notification_id, channel) do nothing;
  exception
    when query_canceled then
      raise warning 'enqueue_notification_deliveries cancelled for notification %', new.id;
    when others then
      raise warning 'enqueue_notification_deliveries failed for notification %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;
  return new;
end;
end;
$function$;

create or replace function private.case_deadline_notice_sweep(p_local_hour integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  r record;
begin
  for r in
    select c.id, c.user_id, (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) as days_left
    from public.member_cases c
    where c.status = 'active' and c.learning_undone_at is null
      and c.deadline is not null
      -- An outer range a day wider than any zone keeps the deadline index.
      and c.deadline between (pg_catalog.now() at time zone 'UTC')::date - 1 and (pg_catalog.now() at time zone 'UTC')::date + 8 -- utc-day: outer index bound only, a day wider than any zone
      -- From the job a notice goes in the first quarter hour of its
      -- recipient's own morning, one run a day. A deadline set or changed
      -- after it waits for the next morning.
      and (p_local_hour is null or pg_catalog.date_bin('15 minutes', pg_catalog.now() at time zone private.person_time_zone(c.user_id), timestamp '2000-01-01')::time = pg_catalog.make_time(p_local_hour, 0, 0))
      and (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 0 and 7
      and (
        ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) <= 1 and c.deadline_notice_1_sent_at is null)
        or ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 2 and 3 and c.deadline_notice_3_sent_at is null)
        or ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 4 and 7 and c.deadline_notice_7_sent_at is null)
      )
    for update skip locked
  loop
    if r.days_left <= 1 then
      update public.member_cases
        set deadline_notice_1_sent_at = now(),
            deadline_notice_3_sent_at = coalesce(deadline_notice_3_sent_at, now()),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member(
        r.user_id,
        case when r.days_left <= 0 then 'deadline.case.today' else 'deadline.case.tomorrow' end,
        '{}'::jsonb, 'deadlines');
    elsif r.days_left <= 3 then
      update public.member_cases
        set deadline_notice_3_sent_at = now(),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), 'deadlines');
    else
      update public.member_cases
        set deadline_notice_7_sent_at = now()
        where id = r.id;
      perform private.notify_member(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), 'deadlines');
    end if;
  end loop;
  begin
    perform private.staff_deadline_notice_sweep(p_local_hour);
  exception
    when query_canceled then
      raise;
    when others then
      raise warning 'staff_deadline_notice_sweep failed: % (%)', sqlerrm, sqlstate;
  end;
end;
end;
$function$;

create or replace function private.staff_deadline_notice_sweep(p_local_hour integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline record;
  v_today date;
  v_recipient uuid;
  v_cover uuid;
  v_sent integer;
  v_read integer;
  v_batch_rows integer;
  v_batch_size integer;
  v_max_rows integer;
  v_after_due date;
  v_after_source text;
  v_after_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Only the clean-up of old marks and the outer bound on a case's
  -- deadline read one day for everyone; their margins (a week, two days)
  -- cover every zone's day, which is never more than one day from it.
  v_today := (pg_catalog.now() at time zone 'America/New_York')::date; -- fixed-zone: clean-up horizon and outer index bound only, with margins past any zone's day
  v_sent := 0;
  v_read := 0;
  -- The case-graph lock is held for this transaction, so one run reads at
  -- most v_max_rows due deadlines in keyset batches. Only work that is due
  -- (inside the organization's window and not yet announced at today's
  -- stage) is read; switched-off organizations never enter the scan. Nearer
  -- deadlines come first and the remainder is reached on the next run.
  v_batch_size := 100;
  v_max_rows := 500;
  v_after_due := '-infinity'::date;
  v_after_source := '';
  v_after_id := '00000000-0000-0000-0000-000000000000'::uuid;
  delete from private.staff_deadline_notice_marks mark
   where mark.due_on < v_today - 7;
  loop
    v_batch_rows := 0;
    for v_deadline in
      select candidate.source, candidate.deadline_id, candidate.case_id,
             candidate.organization_id, candidate.owner_id,
             candidate.steward_user_id, candidate.coordinator_user_id,
             candidate.due_on, stage.days, stage.stage
        from (
          select 'member_case'::text as source, c.id as deadline_id, c.id as case_id,
                 c.organization_id, c.user_id as owner_id,
                 c.steward_user_id, c.coordinator_user_id, c.deadline as due_on,
                 private.local_day(c.time_zone, pg_catalog.now()) as today, c.time_zone
            from public.member_cases c
           where c.status = 'active'
             -- A constant range keeps the (status, deadline) index (#9678
             -- round 1); the day in the case's own zone decides.
             and c.deadline between v_today - 2 and v_today + 32
             and c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          select 'casework_deadline', d.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, private.local_day(d.time_zone, d.due_at),
                 private.local_day(d.time_zone, pg_catalog.now()), d.time_zone
            from public.casework_deadlines d
            join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id
           where d.status in ('active', 'extended')
             and c.status = 'active'
             -- A wide window on the moment keeps the index; the day in the
             -- deadline's own zone decides.
             and d.due_at >= pg_catalog.now() - interval '2 days'
             and d.due_at < pg_catalog.now() + interval '33 days'
             and private.local_day(d.time_zone, d.due_at) between private.local_day(d.time_zone, pg_catalog.now()) and private.local_day(d.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          -- #14674: an open information request to the employer, due on a day
          -- of its own zone; the same window, stages and notice copy.
          select 'information_request', r.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, r.due_on,
                 private.local_day(r.time_zone, pg_catalog.now()), r.time_zone
            from public.casework_information_requests r
            join public.member_cases c on c.id = r.case_id and c.organization_id = r.organization_id
           where r.status = 'open'
             and c.status = 'active'
             -- A constant range keeps the (organization, chapter, status,
             -- due_on) index; the day in the request's own zone decides.
             and r.due_on between v_today - 2 and v_today + 32
             and r.due_on between private.local_day(r.time_zone, pg_catalog.now()) and private.local_day(r.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
        ) candidate
        cross join lateral (
          select candidate.due_on - candidate.today as days,
                 (case
                    when candidate.due_on - candidate.today <= 0 then 3
                    when candidate.due_on - candidate.today = 1 then 2
                    when candidate.due_on - candidate.today <= least(greatest(coalesce(private.organization_limit(
                      candidate.organization_id, 'limits.notifications.steward_deadline_reminder_days'), 3), 1), 30) then 1
                  end)::smallint as stage
        ) stage
       where stage.stage is not null
         -- One mark serves the steward and the coordinator, so from the job a
         -- staff notice waits for the morning on the deadline's own clock.
         and (p_local_hour is null or pg_catalog.date_bin('15 minutes', pg_catalog.now() at time zone candidate.time_zone, timestamp '2000-01-01')::time = pg_catalog.make_time(p_local_hour, 0, 0))
         and (candidate.due_on, candidate.source, candidate.deadline_id)
             > (v_after_due, v_after_source, v_after_id)
         and not exists (
           select 1 from private.staff_deadline_notice_marks mark
            where mark.source = candidate.source
              and mark.deadline_id = candidate.deadline_id
              and mark.due_on = candidate.due_on
              and mark.eastern_day
              and mark.stage >= stage.stage
         )
       order by candidate.due_on, candidate.source, candidate.deadline_id
       limit least(v_batch_size, v_max_rows - v_read)
    loop
      v_batch_rows := v_batch_rows + 1;
      v_read := v_read + 1;
      v_after_due := v_deadline.due_on;
      v_after_source := v_deadline.source;
      v_after_id := v_deadline.deadline_id;
      insert into private.staff_deadline_notice_marks as mark (source, deadline_id, due_on, stage, marked_at, eastern_day)
      values (v_deadline.source, v_deadline.deadline_id, v_deadline.due_on, v_deadline.stage, pg_catalog.clock_timestamp(), true)
      on conflict (source, deadline_id, due_on) do update
        set stage = excluded.stage, marked_at = pg_catalog.clock_timestamp(), eastern_day = true
        where not mark.eastern_day or mark.stage < excluded.stage;
      if not found then
        continue;
      end if;
      v_cover := private.steward_away_deadline_cover(v_deadline.case_id);
      for v_recipient in
        select distinct assignee.user_id
          from (values (coalesce(v_cover,v_deadline.steward_user_id)), (v_deadline.coordinator_user_id)) as assignee(user_id)
         where assignee.user_id is not null
           -- The case owner already gets the member deadline notice.
           and not (v_deadline.source = 'member_case' and assignee.user_id = v_deadline.owner_id)
      loop
        if v_recipient = v_cover or private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
          perform private.notify_member(
            v_recipient,
            case v_deadline.stage when 3 then 'deadline.staff.today' when 2 then 'deadline.staff.tomorrow' else 'deadline.staff.days' end,
            case when v_deadline.stage = 1 then pg_catalog.jsonb_build_object('days', v_deadline.days::text) else '{}'::jsonb end,
            'deadlines');
          v_sent := v_sent + 1;
        end if;
      end loop;
    end loop;
    exit when v_batch_rows < v_batch_size or v_read >= v_max_rows;
  end loop;
  return v_sent;
end;
$function$;

create or replace function private.casework_sweep_ulp_deadlines(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_limit integer;
  v_count integer;
  v_report record;
  v_flag public.casework_retaliation_flags%rowtype;
  v_case public.member_cases%rowtype;
  v_warning integer;
  v_critical integer;
  v_days integer;
  v_level text;
  v_staff uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_count := 0;

  -- 1. A member's retaliation report attached to a case is a flagged incident.
  for v_report in
    select r.id, r.case_id, r.organization_id, r.chapter_id, r.incident_at, c.time_zone
    from public.casework_retaliation_reports r
    -- A report is dated on its case's zone, the zone its flag is set in.
    join public.member_cases c on c.id = r.case_id
    where r.case_id is not null
      and r.status <> 'withdrawn'
      and private.member_case_is_live(r.case_id)
      and not exists (
        select 1 from public.casework_retaliation_flags f
        where f.source = 'member_report' and f.source_id = r.id)
      and private.organization_feature_enabled(r.organization_id, 'features.casework.ulp_deadline')
    order by r.created_at, r.id
    limit v_limit
  loop
    insert into public.casework_retaliation_flags
      (case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days)
    values (v_report.case_id, v_report.organization_id, v_report.chapter_id, 'member_report', v_report.id,
      private.local_day(v_report.time_zone, v_report.incident_at),
      private.organization_limit(v_report.organization_id, 'limits.casework.ulp_window_days'))
    on conflict (case_id, source, source_id) where source_id is not null do nothing
    returning * into v_flag;
    if v_flag.id is not null then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_flag.organization_id, v_flag.chapter_id, v_flag.case_id, null,
        'pattern_detected', 'retaliation_flag', v_flag.id,
        pg_catalog.jsonb_build_object('source', 'member_report', 'ulpWindowDays', v_flag.ulp_window_days));
      v_count := v_count + 1;
    end if;
    v_flag := null;
  end loop;

  -- 2. A withdrawn report withdraws its flag.
  with withdrawn as (
    select f.id from public.casework_retaliation_flags f
    join public.casework_retaliation_reports r on r.id = f.source_id
    where f.source = 'member_report' and r.status = 'withdrawn' and f.status <> 'withdrawn'
    order by f.id
    limit v_limit
    for update of f skip locked
  )
  update public.casework_retaliation_flags f
    set status = 'withdrawn', updated_at = pg_catalog.now()
    from withdrawn w where f.id = w.id;

  -- 3. Warn once at the first threshold and once more at the urgent one.
  for v_flag in
    select f.* from public.casework_retaliation_flags f
    where f.status in ('open', 'confirmed')
      and private.member_case_is_live(f.case_id)
      -- Constant outer bounds keep the deadline index; each flag's own zone decides.
      and f.ulp_deadline >= (pg_catalog.now() at time zone 'UTC')::date - 1 -- utc-day: outer index bound only, a day wider than any zone
      and f.urgent_sent_at is null
      and f.ulp_deadline <= (pg_catalog.now() at time zone 'UTC')::date + 121 -- utc-day: outer index bound only, a day wider than any zone
      and f.ulp_deadline >= private.local_day(f.time_zone)
      and f.ulp_deadline <= private.local_day(f.time_zone) + 120
    order by f.ulp_deadline, f.id
    for update of f skip locked
    limit v_limit
  loop
    if not private.organization_feature_enabled(v_flag.organization_id, 'features.casework.ulp_deadline') then
      continue;
    end if;
    select t.warning_days, t.critical_days into v_warning, v_critical
    from private.casework_ulp_thresholds(v_flag.organization_id) t;
    v_days := v_flag.ulp_deadline - private.local_day(v_flag.time_zone);
    v_level := case
      when v_days <= v_critical then 'urgent'
      when v_days <= v_warning and v_flag.warning_sent_at is null then 'warning'
    end;
    continue when v_level is null;
    select * into v_case from public.member_cases where id = v_flag.case_id and learning_undone_at is null;
    continue when not found;
    perform private.notify_member(v_case.user_id, 'casework.ulp.member_' || v_level, '{}'::jsonb, 'deadlines');
    for v_staff in
      select distinct u from unnest(array[v_case.steward_user_id, v_case.coordinator_user_id]) u
      where u is not null and u is distinct from v_case.user_id
    loop
      if private.casework_reminder_owner_can_read(v_staff, v_case.id) then
        perform private.notify_member(v_staff, 'casework.ulp.staff_' || v_level, '{}'::jsonb, 'deadlines');
      end if;
    end loop;
    update public.casework_retaliation_flags
      set warning_sent_at = coalesce(warning_sent_at, pg_catalog.now()),
        urgent_sent_at = case when v_level = 'urgent' then pg_catalog.now() else urgent_sent_at end,
        updated_at = pg_catalog.now()
      where id = v_flag.id;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

create or replace function private.casework_flag_escalations(p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid escalation limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  flag record;
  recipient uuid;
  changed integer := 0;
begin
  -- Clear every flag whose deadline no longer qualifies (met, extended,
  -- waived, removed, case no longer active, switch off, or out of window).
  delete from private.casework_escalation_flags f
  where not exists (
    select 1
    from public.casework_deadlines d
    join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id and c.status = 'active'
    where d.id = f.deadline_id
      and d.status in ('active', 'missed')
      and (d.due_at < pg_catalog.now()
        or (d.kind <> 'follow_up'
          and d.due_at <= pg_catalog.now() + pg_catalog.make_interval(hours => private.organization_limit(d.organization_id, 'limits.casework.gc_escalation_due_hours'))))
      and private.organization_feature_enabled(d.organization_id, 'features.casework.gc_escalation_flags')
  );

  -- Raise or escalate flags (old gc_flag_escalations: overdue first, then
  -- high/urgent within the window, which today are the contractual kinds).
  insert into private.casework_escalation_flags as f (deadline_id, organization_id, chapter_id, case_id, reason)
  select d.id, d.organization_id, d.chapter_id, d.case_id,
         case when d.due_at < pg_catalog.now() then 'overdue' else 'critical_deadline' end
  from public.casework_deadlines d
  join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id and c.status = 'active'
  join public.organizations o on o.id = d.organization_id and o.status = 'active'
  where d.status in ('active', 'missed')
    and d.due_at <= pg_catalog.now() + interval '336 hours'
    and (d.due_at < pg_catalog.now()
      or (d.kind <> 'follow_up'
        and d.due_at <= pg_catalog.now() + pg_catalog.make_interval(hours => private.organization_limit(d.organization_id, 'limits.casework.gc_escalation_due_hours'))))
    and private.organization_feature_enabled(d.organization_id, 'features.casework.gc_escalation_flags')
    and not exists (
      select 1 from private.casework_escalation_flags existing
      where existing.deadline_id = d.id
        and existing.reason = case when d.due_at < pg_catalog.now() then 'overdue' else 'critical_deadline' end
    )
  order by d.due_at, d.id
  limit p_limit
  on conflict (deadline_id) do update
    set reason = excluded.reason, flagged_at = pg_catalog.now();

  -- Notify once per new or escalated reason.
  for flag in
    select f.*
    from private.casework_escalation_flags f
    where f.notified_reason is distinct from f.reason
    order by f.flagged_at, f.deadline_id
    limit p_limit
    for update of f skip locked
  loop
    if private.organization_feature_enabled(flag.organization_id, 'features.casework.gc_escalation_notify') then
      for recipient in
        select distinct candidate.user_id
        from (
          select c.coordinator_user_id as user_id, 0 as rank
          from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null
          union all
          select g.user_id, 1
          from public.member_role_chapters g
          join public.member_chapter_memberships cm
            on cm.user_id = g.user_id and cm.chapter_id = g.chapter_id and cm.status = 'active'
          where g.chapter_id = flag.chapter_id and g.role = 'coordinator'
            and not exists (select 1 from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null)
          union all
          select g.user_id, 1
          from public.organization_role_grants g
          where g.organization_id = flag.organization_id and g.role = 'coordinator'
            and not exists (select 1 from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null)
        ) candidate
        where private.casework_reminder_owner_can_read(candidate.user_id, flag.case_id)
        order by candidate.user_id
        limit 10
      loop
        perform private.notify_member(recipient,
          case flag.reason when 'overdue' then 'casework.escalation.overdue' else 'casework.escalation.critical' end,
          '{}'::jsonb, 'deadlines');
      end loop;
    end if;
    update private.casework_escalation_flags
       set notified_reason = flag.reason, notified_at = pg_catalog.now()
     where deadline_id = flag.deadline_id;
    changed := changed + 1;
  end loop;
  return changed;
end;
end;
$function$;

drop function private.notify_member_of_deadline(uuid, text, jsonb, timestamptz);
drop function private.deadline_alert_slot(uuid, timestamptz, uuid, text);
drop function private.is_deadline_alert(text, text);
delete from private.account_lifecycle_trigger_review
where kind = 'function' and schema_name = 'private' and object_name in ('deadline_alert_slot(p_user_id uuid, p_until timestamp with time zone, p_organization_id uuid, p_copy_key text)', 'is_deadline_alert(p_kind text, p_copy_key text)');

-- The account lifecycle review follows the trigger function and what it calls.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.object_name in ('enqueue_notification_deliveries()')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i) using errcode = '55000';
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';
commit;

-- PERF-UNIONGROUND-ONE-NOTICE-THAT-ALWAYS-FAILS-KEEPS-THE-REST-OF-THAT-VOTE-WAITING-20261224 (#16124)
-- BUG-UNIONGROUND-WAITING-DEADLINE-ALERTS-IGNORE-A-LATER-CHOICE-20261224 (#16228)
--
-- Vote notices (#16124). People are told of a vote in a fixed order. If the
-- notice of one person failed every time, nobody after them was told.
-- 1. A turn that fails is taken back as before. The next one tells the people
--    before the one who failed, and the one after that begins with that person.
--    If the notice fails again, the person goes on the vote's list
--    (private.ballot_notice_misses, with the reason) and the others are told.
-- 2. The place always moves on, so nobody is kept waiting by the people before
--    them, however many those are. After five in a row, which may be a general
--    fault, the vote rests until the next run and then goes on behind them.
-- 3. When nobody else is left, the people on the list are tried again, each
--    alone, after asking again whether the notice is still for them. The vote is
--    marked as told only when its list is empty, so no fault, however wide,
--    leaves anybody out unseen. Until then every run of ballot-notices-tick ends
--    as failed and says how many people are waiting.
-- 4. A vote whose notice was marked as sent by hand or by the demo seed no longer
--    keeps the run failed.
-- The same rule holds for events, polls and minutes since 20261221067246. Votes
-- keep a list of their own, because their job and their mark are their own.
--
-- Waiting deadline alerts (#16228). Since 20261221067087 a deadline alert past its
-- own bound waits for hours or days instead of being dropped.
-- 1. A person who switched deadline alerts off still got the ones that waited,
--    because the choice was read only when the notice was made. It is now read
--    again when the email or push goes out, and once more before a push goes to
--    a phone. Nothing is deleted: after switching them on again, an alert less
--    than 48 hours past its time still goes out.
-- 2. Deadline alerts filled the organization's daily total, which stops all other
--    notices. A job that ran away for one person could so silence a whole union.
--    They have a bound of their own and are no longer in that total.
-- 3. The operators' record of a job that ran away counted the alerts that still
--    wait, so one more alert could raise it again hours later. It now counts the
--    alerts made within the last hour.
--
-- Unchanged: who is told, the wording, signatures, owners, grants and schedules.
-- No row of a member, a case, a vote or a notice changes.
-- private.enqueue_notification_deliveries stands on 20261221067246, which must be applied first.
-- api/notifications-dispatch.js of the same change must be live before this file.
-- Rollback: supabase/rollback/20261221067275_vote_notices_pass_one_failure_and_waiting_alerts_ask_the_choice.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('public.claim_notification_deliveries(text,integer)', '294cb46d3007652553428756578ed9f0'),
    ('private.deadline_alert_slot(uuid,timestamptz,uuid,text)', '405d9c4bb6f724ba5fa4b0d704560cac'),
    ('private.enqueue_notification_deliveries()', '33878b41883d2e04556dedd43bf30433'),
    ('public.authorize_native_push_dispatch(uuid,integer,bigint,uuid,text,text,text,text)', '094c5fbc35327abc08a7ab5f4c4723f5'),
    ('private.send_ballot_notice_portion(text,text,uuid,text,timestamptz)', 'ab88d329d07003780ca974b980dada62')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

-- #16228: a waiting deadline alert follows the person's choice.

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_channel text, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_channel is null or p_channel not in ('email', 'push', 'sms') then
    raise exception 'unknown channel' using errcode = '22023';
  end if;
  -- Preserve the installed case-graph wrapper before any defaults or row locks.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  cap integer := greatest(1, least(coalesce(p_limit, 200), 500));
  max_subscriptions constant integer := 10;
  max_native_installations constant integer := 10;
  outbound_on boolean;
  claimed jsonb;
begin
  select c.outbound_enabled into outbound_on from private.notification_controls c where c.id;
  if not coalesce(outbound_on, false) then return '[]'::jsonb; end if;

  with candidates as (
    select d.id from public.member_notification_deliveries d
    join public.member_notifications n on n.id = d.notification_id
    left join public.member_profiles recipient on recipient.id = d.user_id
    cross join lateral (
      select case when n.kind = 'general' then private.general_notice_outbound_topic(n.copy_key) else n.kind end as kind
    ) transport
    where transport.kind is not null
      and (n.kind <> 'general' or n.copy_key is distinct from 'member_support.steward_changed' or p_channel = 'push')
      -- A deadline alert can wait here for hours or days, so the choice counts when it goes out.
      and (n.kind not in ('general', 'deadlines') or (recipient.notification_prefs -> transport.kind) is distinct from 'false'::jsonb)
      and (n.kind <> 'general' or n.copy_key is distinct from 'member_qa.official_reply'
        or (p_channel = 'push' and n.user_id = d.user_id and exists (
          select 1 from public.organization_memberships om
          join public.organizations o on o.id = om.organization_id and o.status = 'active'
          join public.member_chapter_memberships cm on cm.user_id = om.user_id
          where om.user_id = d.user_id and om.organization_id = n.organization_id
            and cm.chapter_id = n.source_chapter_id and om.status = 'active' and cm.status = 'active')))
      and (n.kind <> 'general' or n.copy_key is distinct from 'digital_action.published'
        or (p_channel='push' and n.user_id=d.user_id
          and private.collective_action_push_allowed(n.id,d.user_id,n.organization_id,n.source_chapter_id)))
      and d.channel = p_channel and (d.attempts < 6 or (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours'))
      and d.created_at >= pg_catalog.now() - interval '48 hours'
      and ((d.status = 'pending' and d.next_attempt_at <= pg_catalog.now())
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
      and ((n.kind = 'workload' and n.workload_event = 'receipt')
        or not private.member_focus_blocks(d.user_id, case when n.kind = 'general' and n.copy_key = 'member_support.steward_changed' then 'general' else transport.kind end))
    order by d.next_attempt_at limit cap for update of d skip locked
  ), flipped as (
    update public.member_notification_deliveries d set
      status = 'sending', attempts = d.attempts + 1,
      delivery_lease_epoch = d.delivery_lease_epoch + 1,
      updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.attempts, d.delivery_lease_epoch
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'deliveryId', f.id,
    'kind', n.kind,
    'lang', coalesce(pr.language, 'en'),
    -- Keys select fixed code-owned templates; never project source data or
    -- the rendered notification. A key for another kind grants nothing.
    'copyKey', case
      when n.kind = 'general' and private.general_notice_outbound_topic(n.copy_key) is not null then n.copy_key
      when p_channel = 'email' and n.kind = 'votes' and n.copy_key in
        ('vote.opened', 'vote.closing', 'vote.results', 'poll.results') then n.copy_key
      when p_channel = 'email' and n.kind = 'messages' and n.peer_conversation_id is null and n.member_conversation_id is null and n.copy_key in
        ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword', 'reminder.here') then n.copy_key
    end,
    'attempt', f.attempts,
    'leaseEpoch', f.delivery_lease_epoch,
    'event', n.workload_event,
    'receiptCode', n.workload_receipt_code,
    'source', case when n.peer_conversation_id is not null or n.member_conversation_id is not null then 'peer' end,
    -- #9507: the producing organization's own office address for the email
    -- footer; null when the notice has no organization or none is on file.
    'postalAddress', case when p_channel = 'email' then (
      select lp.office_address from private.organization_local_profiles lp
      where lp.organization_id = n.organization_id) end,
    'email', case when p_channel = 'email' then u.email end,
    'subscriptions', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_key,
        'targetKey', s.target_key))
      from (select s2.endpoint, s2.p256dh, s2.auth_key,
          'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex') as target_key
        from public.member_push_subscriptions s2 where s2.user_id = f.user_id
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex')
          )
        order by s2.last_seen_at desc limit max_subscriptions) s
    ) end,
    'nativeInstallations', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'installationId', i.installation_id,
        'provider', i.provider,
        'environment', i.environment,
        'token', i.device_token,
        'tokenHash', i.token_hash,
        'sessionHandle', i.session_handle,
        'targetKey', i.target_key))
      from (select i2.installation_id, i2.provider, i2.environment, i2.device_token, i2.token_hash, i2.session_handle,
          'native:' || i2.installation_id::text as target_key
        from public.member_native_push_installations i2 where i2.user_id = f.user_id
          and private.native_push_session_eligible(i2.user_id, i2.session_handle)
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'native:' || i2.installation_id::text
          )
        order by i2.last_seen_at desc limit max_native_installations) i
    ) end)), '[]'::jsonb)
  into claimed from flipped f
  join public.member_notifications n on n.id = f.notification_id
  left join public.member_profiles pr on pr.id = f.user_id
  left join auth.users u on u.id = f.user_id;
  return claimed;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.deadline_alert_slot(p_user_id uuid, p_until timestamp with time zone, p_organization_id uuid, p_copy_key text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  goes_out timestamptz[];
  last_hour integer;
  last_day integer;
  since_an_hour integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Emails and pushes of deadline alerts, the newest first and the waiting ones at
  -- their planned time.
  select pg_catalog.array_agg(d.created_at order by d.created_at desc),
      pg_catalog.count(*) filter (where d.created_at <= pg_catalog.now() and d.created_at > pg_catalog.now() - interval '1 hour'),
      pg_catalog.count(*) filter (where d.created_at <= pg_catalog.now()),
      -- Counted by when they were made, not by when they go out.
      pg_catalog.count(distinct d.notification_id) filter (where n.created_at > pg_catalog.now() - interval '1 hour')
    into goes_out, last_hour, last_day, since_an_hour
  from public.member_notification_deliveries d
  join public.member_notifications n on n.id = d.notification_id
  where d.user_id = p_user_id and d.status <> 'skipped'
    and d.created_at > pg_catalog.now() - interval '24 hours'
    and private.is_deadline_alert(n.kind, n.copy_key);

  if since_an_hour >= 60 then
    -- An email and a push count once. So many alerts for one person mean that a job
    -- has run away. The failed run raises an operator alert,
    -- one an hour for a union: the kind of the
    -- latest alert, how many went out or wait, and nobody's name. An error here
    -- never costs the alert.
    begin
      insert into public.organization_job_runs as run (organization_id, job_name, run_id, status, started_at, finished_at, failure_code, redacted_summary)
      values (p_organization_id, 'deadline-notices-tick', 'deadline-alert-overrun:' || pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24'), -- utc-day: names the hour of the record, shown to nobody
        'failed', pg_catalog.now(), pg_catalog.now(), 'deadline_alert_overrun',
        pg_catalog.left((since_an_hour + 1)::text || ' for one person, latest ' || coalesce(p_copy_key, 'deadlines'), 80))
      on conflict (job_name, run_id, organization_id) do update
        set redacted_summary = excluded.redacted_summary, finished_at = excluded.finished_at;
    exception
      when query_canceled then raise;
      when others then
        raise warning 'deadline alert overrun not recorded: % (%)', sqlerrm, sqlstate;
    end;
  end if;

  -- An alert for a deadline within 24 hours does not wait behind the others: it goes
  -- out at once while fewer than 120 went out in the last hour and 400 in the day.
  if p_until > pg_catalog.now() and p_until <= pg_catalog.now() + interval '24 hours' and last_hour < 120 and last_day < 400 then
    return pg_catalog.now();
  end if;
  -- Any other goes behind the waiting ones, at most 60 in an hour and 200 in a day.
  -- Never dropped: without a free time it goes out at its deadline, or 24 hours from
  -- now when the deadline is past or unknown.
  return least(
    greatest(pg_catalog.now(), goes_out[60] + interval '1 hour', goes_out[200] + interval '24 hours'),
    case when p_until > pg_catalog.now() then p_until else pg_catalog.now() + interval '24 hours' end);
end;
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_notification_deliveries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- private.notify_event_audience sends the email and push of its own rows.
  if new.kind = 'events' and pg_catalog.current_setting('private.event_audience_notice', true)
      = pg_catalog.pg_current_xact_id()::text then return new; end if;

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
  rate_locks integer;
  -- When this notice goes out: now, or a deadline alert's next free time.
  send_at timestamptz := pg_catalog.now();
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
    -- #16077: the organization the notice is about, not the one its reader has open.
    notification_org := private.notice_organization(new);
    max_per_recipient_hour := private.organization_limit(notification_org, 'limits.notifications.member_hourly');
    max_per_recipient_day := private.organization_limit(notification_org, 'limits.notifications.member_daily');
    max_per_recipient_week := private.organization_limit(notification_org, 'limits.notifications.member_weekly_nudges');
    max_org_day := private.organization_limit(notification_org, 'limits.notifications.organization_daily');
    if pref_value = 'false'::jsonb then return new; end if;

    -- One lock for each recipient filled the lock table at about 6,000
    -- recipients, and then nobody was told. Every sender already holds the
    -- exclusive case-graph lock taken above until it commits, so after 256
    -- recipients (the budget of private.lock_case_graph_row_keys) no more are taken.
    rate_locks := coalesce(nullif(pg_catalog.current_setting('private.notification_rate_locks', true), '')::integer, 0);
    if rate_locks < 256 then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('member_notification_rate:' || new.user_id::text, 0)
      );
      perform pg_catalog.set_config('private.notification_rate_locks', (rate_locks + 1)::text, true);
    end if;
    -- Deadline alerts count only against each other (private.deadline_alert_slot).
    select pg_catalog.count(*) into recent_hour
    from public.member_notification_deliveries d
    left join public.member_notifications n2 on n2.id = d.notification_id
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '1 hour'
      and (notification_org is null or d.organization_id is null or d.organization_id = notification_org)
      and not private.is_deadline_alert(n2.kind, n2.copy_key);
    select pg_catalog.count(*) into recent_day
    from public.member_notification_deliveries d
    left join public.member_notifications n2 on n2.id = d.notification_id
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '24 hours'
      and (notification_org is null or d.organization_id is null or d.organization_id = notification_org)
      and not private.is_deadline_alert(n2.kind, n2.copy_key);
    if delivery_kind not in ('deadlines', 'cases') and not transactional_receipt then
      select pg_catalog.count(*) into recent_week
      from public.member_notification_deliveries d
      join public.member_notifications n2 on n2.id = d.notification_id
      where d.user_id = new.user_id
        and d.channel = 'email'
        and d.status <> 'skipped'
        and d.created_at > pg_catalog.now() - interval '7 days'
        and (notification_org is null or d.organization_id is null or d.organization_id = notification_org)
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
    if private.is_deadline_alert(new.kind, new.copy_key) then
      -- No limit of other notices and no daily total of the organization holds
      -- a deadline alert back. Past its own bound it waits for a free time.
      send_at := private.deadline_alert_slot(new.user_id,
        nullif(pg_catalog.current_setting('private.deadline_alert_until', true), '')::timestamptz,
        notification_org, coalesce(new.copy_key, new.kind));
    elsif recent_hour >= max_per_recipient_hour then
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
        notification_id, user_id, channel, status, last_error, organization_id
      ) values (
        new.id, new.user_id, case when new.kind = 'general' and new.copy_key in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published') then 'push' else 'email' end, 'skipped', limit_reason, notification_org
      ) on conflict (notification_id, channel) do nothing;
      return new;
    end if;
    -- Deadline alerts have a bound of their own and are not in the daily total: a job
    -- that has run away for one person must not use up the day of everybody else.
    if private.is_deadline_alert(new.kind, new.copy_key) then
      null;
    elsif notification_org is null then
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
      notification_id, user_id, channel, created_at, next_attempt_at, organization_id
    )
    select new.id, new.user_id, 'email', send_at, send_at, notification_org
    where not (new.kind = 'general' and coalesce(new.copy_key, '') in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published'))
    on conflict (notification_id, channel) do nothing;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel, created_at, next_attempt_at, organization_id
    )
    select new.id, new.user_id, 'push', send_at, send_at, notification_org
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

CREATE OR REPLACE FUNCTION public.authorize_native_push_dispatch(p_delivery_id uuid, p_attempt integer, p_lease_epoch bigint, p_installation_id uuid, p_provider text, p_environment text, p_token_hash text, p_session_handle text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.member_notification_deliveries delivery
    join public.member_notifications notification on notification.id=delivery.notification_id
      and notification.user_id=delivery.user_id
    join public.member_native_push_installations installation on installation.user_id=delivery.user_id
    join private.notification_controls controls on controls.id and controls.outbound_enabled
    -- Apply the same topic as the claim at the provider boundary.
    cross join lateral (
      select case when notification.kind = 'general'
        then private.general_notice_outbound_topic(notification.copy_key)
        else notification.kind end as kind
    ) transport
    where transport.kind is not null
      and (notification.kind <> 'general' or notification.copy_key is distinct from 'member_support.steward_changed'
        or (select p.notification_prefs -> 'cases' from public.member_profiles p where p.id = delivery.user_id) is distinct from 'false'::jsonb)
      and (notification.kind <> 'general' or notification.copy_key is distinct from 'member_qa.official_reply'
        or exists (
          select 1 from public.member_profiles p
          join public.organization_memberships om on om.user_id = p.id
          join public.organizations o on o.id = om.organization_id and o.status = 'active'
          join public.member_chapter_memberships cm on cm.user_id = p.id
          where p.id = delivery.user_id and (p.notification_prefs -> 'messages') is distinct from 'false'::jsonb
            and om.organization_id = notification.organization_id and cm.chapter_id = notification.source_chapter_id
            and om.status = 'active' and cm.status = 'active'))
      and (notification.kind <> 'general' or notification.copy_key is distinct from 'digital_action.published'
        or private.collective_action_push_allowed(notification.id,delivery.user_id,notification.organization_id,notification.source_chapter_id))
      -- #16228: as the claim does, ask for the choice about deadline alerts now.
      and (not private.is_deadline_alert(notification.kind, notification.copy_key)
        or (select p.notification_prefs -> 'deadlines' from public.member_profiles p where p.id = delivery.user_id) is distinct from 'false'::jsonb)
      and delivery.id=p_delivery_id and delivery.channel='push' and delivery.status='sending'
      and delivery.attempts=p_attempt and delivery.delivery_lease_epoch=p_lease_epoch
      and delivery.updated_at > pg_catalog.statement_timestamp() - interval '15 minutes'
      and delivery.created_at >= pg_catalog.statement_timestamp() - interval '48 hours'
      and installation.installation_id=p_installation_id and installation.provider=p_provider
      and installation.environment=p_environment and installation.token_hash=p_token_hash
      and installation.session_handle=p_session_handle
      and private.native_push_session_eligible(installation.user_id,installation.session_handle)
      and ((notification.kind='workload' and notification.workload_event='receipt')
        or not private.member_focus_blocks(delivery.user_id,case when notification.kind = 'general' and notification.copy_key = 'member_support.steward_changed' then 'general' else transport.kind end))
      and not exists(select 1 from private.member_notification_push_target_receipts receipt
        where receipt.delivery_id=delivery.id and receipt.target_key='native:' || installation.installation_id::text)
  );
$function$;

-- #16124: one person's failing notice no longer keeps the others of that vote waiting.

alter table private.ballot_notice_progress
  add column portion integer not null default 500 check (portion between 1 and 500),
  add column misses_in_a_row integer not null default 0 check (misses_in_a_row between 0 and 5);
comment on table private.ballot_notice_progress is
  '#15974: a vote whose members are being told in portions. told_through is the place of the last person told or put on the list of misses, in the order of a hash of vote and person, so no person is named here. A vote that failed stays with its reason; waited_at says when a turn last gave up on a lock. The row goes when everybody is told.';

create table private.ballot_notice_misses (
  ballot_id text not null,
  notice text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (pg_catalog.char_length(reason) <= 300),
  tries integer not null default 1 check (tries > 0),
  next_try_at timestamptz not null default pg_catalog.clock_timestamp() + interval '5 minutes',
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (ballot_id, notice, user_id),
  foreign key (ballot_id, notice) references private.ballot_notice_progress(ballot_id, notice) on delete cascade
);
create index ballot_notice_misses_user_idx on private.ballot_notice_misses (user_id);
alter table private.ballot_notice_misses enable row level security;
alter table private.ballot_notice_misses force row level security;
revoke all on table private.ballot_notice_misses from public, anon, authenticated, service_role;
comment on table private.ballot_notice_misses is
  '#16124: people whose own notice of a vote failed, with the reason. The others are told; these are tried again, each alone. A vote is not marked as told while somebody is here, and every run of ballot-notices-tick ends as failed. The row goes when the person is told or the notice is no longer for them. A vote that is over keeps its rows, as the record of who was never told.';

create trigger a00_case_graph_lock before insert or update or delete on private.ballot_notice_misses
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.ballot_notice_misses
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values
  ('private', 'ballot_notice_misses', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
   'A notice of a vote that could not be written for this person yet and is tried again; it holds no text and no choice, and goes when they are told or with their account.');

create or replace function private.send_ballot_notice_portion(
  p_ballot_id text, p_chapter_id text, p_created_by uuid, p_notice text, p_until timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  progress private.ballot_notice_progress;
  people uuid[];
  places text[];
  wanted integer := 0;
  reached integer := 0;
  -- True while the notice of people[reached + 1] is being written.
  telling boolean := false;
  stop_at timestamptz;
  missed uuid;
  next_miss timestamptz;
  failure text;
  lock_wait boolean := false;
begin
  select p.* into progress from private.ballot_notice_progress p
  where p.ballot_id = p_ballot_id and p.notice = p_notice;
  if progress.next_try_at > pg_catalog.clock_timestamp() then
    return false;
  end if;

  begin
    select pg_catalog.array_agg(next.user_id order by next.key), pg_catalog.array_agg(next.key order by next.key)
      into people, places
    from (
      select r.user_id, place.key
      from private.ballot_notice_recipients(p_chapter_id, p_created_by) r
      cross join lateral (
        select pg_catalog.md5(p_ballot_id || ':' || r.user_id::text) collate "C" as key
      ) place
      where place.key > coalesce(progress.told_through, '')
        -- The closing reminder skips everybody who has voted meanwhile.
        and (p_notice <> 'vote.closing' or not exists (
          select 1 from public.member_ballot_receipts rc
          where rc.ballot_id = p_ballot_id and rc.user_id = r.user_id
        ))
      order by place.key
      limit coalesce(progress.portion, 500)
    ) next;
    wanted := coalesce(pg_catalog.cardinality(people), 0);
    -- However long the list took, the turn tells more than one person.
    stop_at := greatest(p_until, pg_catalog.clock_timestamp() + interval '200 milliseconds');
    while reached < wanted loop
      telling := true;
      perform private.notify_member(people[reached + 1], p_notice, pg_catalog.jsonb_build_object('notice_ballot_id', p_ballot_id), 'votes');
      telling := false;
      reached := reached + 1;
      exit when pg_catalog.clock_timestamp() > stop_at;
    end loop;

    if reached < wanted or wanted = coalesce(progress.portion, 500) then
      insert into private.ballot_notice_progress as p (ballot_id, notice, told_through)
      values (p_ballot_id, p_notice, places[reached])
      on conflict (ballot_id, notice) do update
        set told_through = excluded.told_through, turn_at = excluded.turn_at, portion = 500,
            misses_in_a_row = 0, failures = 0, last_error = null;
      return true;
    end if;

    -- Nobody else is left. Who is on the list is asked for again like everybody else ...
    delete from private.ballot_notice_misses miss
    where miss.ballot_id = p_ballot_id and miss.notice = p_notice and miss.next_try_at <= pg_catalog.clock_timestamp()
      and (not exists (
          select 1 from private.ballot_notice_recipients(p_chapter_id, p_created_by) r where r.user_id = miss.user_id)
        or (p_notice = 'vote.closing' and exists (
          select 1 from public.member_ballot_receipts rc where rc.ballot_id = p_ballot_id and rc.user_id = miss.user_id)));
    -- ... and tried again, each alone.
    for missed in
      select miss.user_id from private.ballot_notice_misses miss
      where miss.ballot_id = p_ballot_id and miss.notice = p_notice and miss.next_try_at <= pg_catalog.clock_timestamp()
      order by miss.next_try_at
    loop
      begin
        perform private.notify_member(missed, p_notice, pg_catalog.jsonb_build_object('notice_ballot_id', p_ballot_id), 'votes');
        delete from private.ballot_notice_misses miss
        where miss.ballot_id = p_ballot_id and miss.notice = p_notice and miss.user_id = missed;
      exception
        -- Not this person's fault: the whole turn is taken back below.
        when lock_not_available or query_canceled then raise;
        when others then
          update private.ballot_notice_misses miss
          set tries = miss.tries + 1, reason = pg_catalog.left(sqlerrm || ' (' || sqlstate || ')', 300),
              next_try_at = pg_catalog.clock_timestamp() + least(miss.tries + 1, 12) * interval '5 minutes'
          where miss.ballot_id = p_ballot_id and miss.notice = p_notice and miss.user_id = missed;
      end;
      exit when pg_catalog.clock_timestamp() > stop_at;
    end loop;

    select min(miss.next_try_at) into next_miss from private.ballot_notice_misses miss
    where miss.ballot_id = p_ballot_id and miss.notice = p_notice;
    if next_miss is not null then
      -- The vote is not told yet. The place stays where it is, so nobody hears twice.
      update private.ballot_notice_progress p
      set told_through = coalesce(places[reached], p.told_through), turn_at = pg_catalog.clock_timestamp(), portion = 500,
          misses_in_a_row = 0, failures = 0, last_error = null, next_try_at = next_miss
      where p.ballot_id = p_ballot_id and p.notice = p_notice;
      return next_miss <= pg_catalog.clock_timestamp();
    end if;

    update public.member_ballots bl set
      opened_notice_sent_at = case when p_notice = 'vote.opened' then pg_catalog.now() else bl.opened_notice_sent_at end,
      closing_notice_sent_at = case when p_notice = 'vote.closing' then pg_catalog.now() else bl.closing_notice_sent_at end,
      results_notice_sent_at = case when p_notice = 'vote.results' then pg_catalog.now() else bl.results_notice_sent_at end
    where bl.id = p_ballot_id;
    delete from private.ballot_notice_progress p where p.ballot_id = p_ballot_id and p.notice = p_notice;
    return false;
  exception
    when lock_not_available then lock_wait := true;
    -- A turn that is cancelled must not come first again and again either, and says nothing about a person.
    when query_canceled then failure := 'took too long (57014)'; telling := false;
    when others then failure := pg_catalog.left(sqlerrm || ' (' || sqlstate || ')', 300);
  end;

  -- The turn is taken back; told_through stays where the last good one ended.
  if lock_wait then
    insert into private.ballot_notice_progress as p (ballot_id, notice, waited_at, next_try_at)
    values (p_ballot_id, p_notice, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '1 minute')
    on conflict (ballot_id, notice) do update
      set turn_at = excluded.turn_at, waited_at = excluded.waited_at, next_try_at = excluded.next_try_at;
    return false;
  end if;

  if telling and reached > 0 then
    -- Tell the people before this one first, so that the turn after begins with this one.
    insert into private.ballot_notice_progress as p (ballot_id, notice, portion)
    values (p_ballot_id, p_notice, reached)
    on conflict (ballot_id, notice) do update set portion = excluded.portion, turn_at = excluded.turn_at;
    return true;
  end if;

  if telling then
    -- This person alone. The place moves on past them, so nobody after them is kept waiting.
    insert into private.ballot_notice_progress as p (ballot_id, notice, told_through, misses_in_a_row)
    values (p_ballot_id, p_notice, places[1], 1)
    on conflict (ballot_id, notice) do update
      set told_through = excluded.told_through, turn_at = excluded.turn_at, portion = 500, misses_in_a_row = p.misses_in_a_row + 1;
    insert into private.ballot_notice_misses as miss (ballot_id, notice, user_id, reason)
    values (p_ballot_id, p_notice, people[1], failure)
    on conflict (ballot_id, notice, user_id) do update set reason = excluded.reason, tries = miss.tries + 1;
    if coalesce(progress.misses_in_a_row, 0) < 4 then
      return true;
    end if;
  end if;

  -- No person to blame, or five in a row, which may be a general fault: the vote rests. After five it goes on
  -- behind them at the next run; they stay on the list.
  raise warning 'vote notice % failed for vote %: %', p_notice, p_ballot_id, failure;
  insert into private.ballot_notice_progress as p (ballot_id, notice, failures, last_error, failed_at, next_try_at)
  values (p_ballot_id, p_notice, 1, failure, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '5 minutes')
  on conflict (ballot_id, notice) do update
    set misses_in_a_row = 0, portion = 500, turn_at = excluded.turn_at,
        failures = p.failures + 1, last_error = excluded.last_error, failed_at = excluded.failed_at,
        next_try_at = excluded.failed_at + case when telling then 1 else least(p.failures + 1, 12) end * interval '5 minutes';
  return false;
end;
end;
$function$;
comment on function private.send_ballot_notice_portion(text, text, uuid, text, timestamptz) is
  '#15974: tells the next people about one vote, at most 500 and until p_until, or for 0.2 seconds when reading the list took longer. #16124: somebody whose notice fails goes on private.ballot_notice_misses and the place moves on, the vote rests until the next run after five in a row, and it is marked as told when nobody is left there either. Recipients come only from private.ballot_notice_recipients, which bounds them to the ballot organization before any chapter targeting. Closing reminder skips receipt holders. Never touches member_ballot_choices.';

do $job$
declare job_id bigint; old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is null then return; end if;
  select jobid, command into job_id, old_command from cron.job where jobname = 'ballot-notices-tick';
  if job_id is null then return; end if;
  if pg_catalog.md5(old_command) <> '784520ef87114c69f4dfb39f0fef0429' then
    raise exception 'unreviewed command of ballot-notices-tick' using errcode = '55000';
  end if;
  perform cron.alter_job(job_id, command := $command$do $tick$
declare
  tick_started timestamptz := pg_catalog.clock_timestamp();
  turn_started timestamptz;
  people_left boolean;
  busy_turns integer := 0;
  failed_votes integer;
  missed_people integer;
begin
  for turn in 1..60 loop
    turn_started := pg_catalog.clock_timestamp();
    -- The job's role has no limit of its own; a turn that waits holds the gate.
    perform pg_catalog.set_config('lock_timeout', '1s', true);
    begin
      people_left := private.ballot_notice_sweep();
      busy_turns := 0;
    exception when lock_not_available then
      -- Somebody else held the gate too long: only this turn is lost.
      people_left := true;
      busy_turns := busy_turns + 1;
    end;
    commit;
    exit when not people_left or busy_turns = 5
      or pg_catalog.clock_timestamp() > tick_started + interval '90 seconds'
      or exists (select 1 from private.ballot_notice_progress p where p.failed_at >= tick_started and p.last_error like '%(57014)');
    -- Every save waits while a turn runs, so leave the gate free as long.
    perform pg_catalog.pg_sleep(least(extract(epoch from pg_catalog.clock_timestamp() - turn_started), 1));
  end loop;
  -- Only votes that are still due: one that is over, or marked as sent by hand or by the demo seed, no longer counts.
  select pg_catalog.count(*) filter (where p.failures > 0), coalesce(pg_catalog.sum(missed.people), 0)
    into failed_votes, missed_people
  from private.ballot_notice_progress p
  join public.member_ballots bl on bl.id = p.ballot_id
  cross join lateral (
    select pg_catalog.count(*) as people from private.ballot_notice_misses miss
    where miss.ballot_id = p.ballot_id and miss.notice = p.notice
  ) missed
  where (p.notice = 'vote.results') = (not bl.active or bl.closes_at <= pg_catalog.now())
    and case p.notice when 'vote.opened' then bl.opened_notice_sent_at when 'vote.closing' then bl.closing_notice_sent_at else bl.results_notice_sent_at end is null;
  if failed_votes > 0 or missed_people > 0 then
    raise exception 'vote notices failed: % votes are resting and % people were passed over; the reasons stand in private.ballot_notice_progress and private.ballot_notice_misses', failed_votes, missed_people;
  end if;
  if busy_turns > 0 or exists (select 1 from private.ballot_notice_progress p where p.waited_at >= tick_started) then
    raise exception 'canceling statement due to lock timeout' using errcode = '55P03';
  end if;
end
$tick$;$command$);
end;
$job$;

-- Account deletion compares every function and gate a trigger can reach with a reviewed list.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'function' and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
    ('private', 'deadline_alert_slot'), ('private', 'enqueue_notification_deliveries')))
  or (s.schema_name = 'private' and s.table_name = 'ballot_notice_misses')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';

commit;

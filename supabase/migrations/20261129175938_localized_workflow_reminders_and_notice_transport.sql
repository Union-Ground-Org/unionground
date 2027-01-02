-- BUG-UNIONGROUND-NOTICES-PUSH-AND-EMAIL-MISLEAD-20261129 (#10958).
-- Keep general in-app by default. Admit only time-bound governance and
-- source-scoped reminders through existing preference topics. Personal
-- text and security notices are not eligible under this rule.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.claim_notification_deliveries(text,integer)'::regprocedure)) is distinct from '0d4bfcd7134dfcdaca93a2991019ac1d' then
    raise exception 'unreviewed predecessor: public.claim_notification_deliveries(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.dispatch_due_workflow_reminders(integer)'::regprocedure)) is distinct from '6b2ae36b73f6ff6485f5e5e8815c7476' then
    raise exception 'unreviewed predecessor: private.dispatch_due_workflow_reminders(integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.enqueue_notification_deliveries()'::regprocedure)) is distinct from 'e9fa4d25c78ecff80d837e81057c9aa9' then
    raise exception 'unreviewed predecessor: private.enqueue_notification_deliveries()' using errcode = '55000';
  end if;
  if not exists (
    select 1 from private.account_lifecycle_trigger_review r
    where (r.kind, r.schema_name, r.table_name, r.object_name, r.definition_hash) =
      ('function', 'private', '', 'enqueue_notification_deliveries()', 'e9fa4d25c78ecff80d837e81057c9aa9')
  ) then
    raise exception 'unreviewed enqueue lifecycle predecessor' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.expire_notification_deliveries()'::regprocedure)) is distinct from '2c52ce465ed343e3176b670c4986c33f' then
    raise exception 'unreviewed predecessor: public.expire_notification_deliveries()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.authorize_native_push_dispatch(uuid,integer,bigint,uuid,text,text,text,text)'::regprocedure)) is distinct from 'a474e92741774f7f65f9947007563eef' then
    raise exception 'unreviewed predecessor: public.authorize_native_push_dispatch(uuid,integer,bigint,uuid,text,text,text,text)' using errcode = '55000';
  end if;
end;
$preflight$;

create function private.general_notice_outbound_topic(p_key text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_key
    when 'governance.leadership_claim.submitted' then 'deadlines'
    when 'workflow.reminder.task' then 'tasks'
    when 'workflow.reminder.event' then 'events'
  end;
$function$;

revoke all on function private.general_notice_outbound_topic(text) from public, anon, authenticated, service_role;

insert into private.notification_copy (key, lang, title, body) values
  ('workflow.reminder.personal', 'en', 'Reminder', 'This is a personal reminder you set.'),
  ('workflow.reminder.personal', 'es', 'Recordatorio', 'Este es un recordatorio personal que programaste.'),
  ('workflow.reminder.task', 'en', 'Task reminder', 'Reminder for {title}. Open Reminders for details.'),
  ('workflow.reminder.task', 'es', 'Recordatorio de tarea', 'Recordatorio para {title}. Abre Recordatorios para ver los detalles.'),
  ('workflow.reminder.event', 'en', 'Event reminder', 'Reminder for {title}. Open Reminders for details.'),
  ('workflow.reminder.event', 'es', 'Recordatorio de evento', 'Recordatorio para {title}. Abre Recordatorios para ver los detalles.');

CREATE OR REPLACE FUNCTION private.dispatch_due_workflow_reminders(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reminder record;
  src jsonb;
  recipient_lang text;
  notice_key text;
  copy_row private.notification_copy%rowtype;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    for reminder in
      select pending.*
      from public.member_message_reminders pending
      where pending.status = 'scheduled'
        and pending.source_kind in ('task_item', 'event', 'personal')
        and pending.remind_at <= pg_catalog.now()
      order by pending.remind_at, pending.id
      limit p_limit
      for update skip locked
    loop
      begin
        select case when exists (
          select 1 from public.member_profiles p where p.id = reminder.owner_id and p.language = 'es'
        ) then 'es' else 'en' end into recipient_lang;
        -- REQ-UNIONGROUND-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
        -- a personal reminder has no source to resolve. It is delivered in
        -- the app with its own title and note; a repeating one schedules its
        -- next occurrence as a new row (one notification per reminder row).
        if reminder.source_kind = 'personal' then
          select c.* into strict copy_row from private.notification_copy c
          where c.key = 'workflow.reminder.personal' and c.lang = recipient_lang;
          insert into public.member_notifications (user_id, title, body, kind, message_reminder_id, copy_key)
          values (reminder.owner_id, reminder.title,
                  case when nullif(pg_catalog.btrim(reminder.note), '') is null then copy_row.body else reminder.note end,
                  'general', reminder.id, copy_row.key)
          on conflict (message_reminder_id) do nothing;
          update public.member_message_reminders
          set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          if reminder.repeat_rule in ('daily', 'weekly', 'monthly') then
            insert into public.member_message_reminders
              (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone)
            values (reminder.owner_id, 'personal', reminder.title, reminder.note,
                    private.next_personal_reminder_at(reminder.remind_at, reminder.repeat_rule, reminder.time_zone),
                    'scheduled', reminder.repeat_rule, 'me', reminder.time_zone);
          end if;
          delivered_count := delivered_count + 1;
          continue;
        end if;
        src := private.cw_resolve_source(
          reminder.owner_id, private.cw_reminder_api_kind(reminder.source_kind), reminder.source_ref);
        if not coalesce((src ->> 'ok')::boolean, false) or src ->> 'state' in ('cancelled', 'removed') then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;
        notice_key := case reminder.source_kind when 'task_item' then 'workflow.reminder.task' else 'workflow.reminder.event' end;
        select c.* into strict copy_row from private.notification_copy c
        where c.key = notice_key and c.lang = recipient_lang;
        insert into public.member_notifications (user_id, title, body, kind, message_reminder_id, copy_key)
        values (reminder.owner_id, copy_row.title,
                pg_catalog.replace(copy_row.body, '{title}', src ->> 'title'),
                'general', reminder.id, copy_row.key)
        on conflict (message_reminder_id) do nothing;
        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;
        delivered_count := delivered_count + 1;
      exception when others then
        -- Roll back only this reminder, preserving earlier successes and allowing
        -- later rows to run. Do not put source or notification content in logs.
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'workflow reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          -- A broken status write must not undo another reminder's delivery.
          null;
        end;
      end;
    end loop;
  exception when others then
    -- A delivery fault must never abort the surrounding cron transaction.
    raise warning 'workflow reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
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
    -- fixed-zone: Preserve the legacy counter's shared read/write bucket until #9446 migrates it.
    where c.day = (select private.eastern_day()) and notification_org is null;
    if notification_org is not null then
      select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
      from private.organization_notification_outbound_counters c
      -- fixed-zone: Preserve existing tenant rate buckets until #9446 migrates their readers and writers together.
      where c.organization_id = notification_org and c.day = (select private.eastern_day());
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
        new.id, new.user_id, 'email', 'skipped', limit_reason
      ) on conflict (notification_id, channel) do nothing;
      return new;
    end if;
    if notification_org is null then
      insert into private.notification_outbound_counters (day, shard, enqueued)
      -- fixed-zone: Preserve the legacy counter's shared read/write bucket until #9446 migrates it.
      values ((select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (day, shard) do update
        set enqueued = private.notification_outbound_counters.enqueued + 1;
    else
      insert into private.organization_notification_outbound_counters
        (organization_id, day, shard, enqueued)
      -- fixed-zone: Preserve existing tenant rate buckets until #9446 migrates their readers and writers together.
      values (notification_org, (select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (organization_id, day, shard) do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + 1;
    end if;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    ) values (
      new.id, new.user_id, 'email'
    ) on conflict (notification_id, channel) do nothing;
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

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_channel text, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Preserve the installed case-graph wrapper before any defaults or row locks.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  cap integer := greatest(1, least(coalesce(p_limit, 200), 500));
  max_subscriptions constant integer := 10;
  max_native_installations constant integer := 10;
  outbound_on boolean;
  claimed jsonb;
begin
  if p_channel is null or p_channel not in ('email', 'push', 'sms') then
    raise exception 'unknown channel' using errcode = '22023';
  end if;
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
      and (n.kind <> 'general' or (recipient.notification_prefs -> transport.kind) is distinct from 'false'::jsonb)
      and d.channel = p_channel and (d.attempts < 6 or (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours'))
      and d.created_at >= pg_catalog.now() - interval '48 hours'
      and ((d.status = 'pending' and d.next_attempt_at <= pg_catalog.now())
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
      and ((n.kind = 'workload' and n.workload_event = 'receipt')
        or not private.member_focus_blocks(d.user_id, transport.kind))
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
      when p_channel = 'email' and n.kind = 'messages' and n.peer_conversation_id is null and n.copy_key in
        ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword', 'reminder.here') then n.copy_key
    end,
    'attempt', f.attempts,
    'leaseEpoch', f.delivery_lease_epoch,
    'event', n.workload_event,
    'receiptCode', n.workload_receipt_code,
    'source', case when n.peer_conversation_id is not null then 'peer' end,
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
      and delivery.id=p_delivery_id and delivery.channel='push' and delivery.status='sending'
      and delivery.attempts=p_attempt and delivery.delivery_lease_epoch=p_lease_epoch
      and delivery.updated_at > pg_catalog.statement_timestamp() - interval '15 minutes'
      and delivery.created_at >= pg_catalog.statement_timestamp() - interval '48 hours'
      and installation.installation_id=p_installation_id and installation.provider=p_provider
      and installation.environment=p_environment and installation.token_hash=p_token_hash
      and installation.session_handle=p_session_handle
      and private.native_push_session_eligible(installation.user_id,installation.session_handle)
      and ((notification.kind='workload' and notification.workload_event='receipt')
        or not private.member_focus_blocks(delivery.user_id,transport.kind))
      and not exists(select 1 from private.member_notification_push_target_receipts receipt
        where receipt.delivery_id=delivery.id and receipt.target_key='native:' || installation.installation_id::text)
  );
$function$;

CREATE OR REPLACE FUNCTION public.expire_notification_deliveries()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  expired integer := 0;
  exhausted integer := 0;
  ineligible integer := 0;
  receipt_promoted integer := 0;
  promoted_delta integer := 0;
begin
  with candidates as (
    select d.id, pg_catalog.min(r.delivered_at) as first_delivered_at
    from public.member_notification_deliveries d
    left join private.member_notification_push_target_receipts r on r.delivery_id = d.id
    where d.created_at < pg_catalog.now() - interval '48 hours'
      -- #8781: an email still failing from a mail outage is marked for replay
      -- below, however late the first sweep after 23 hours comes.
      and not (d.channel = 'email' and coalesce(d.last_error, '') ~ '^resend (http (5[0-9]{2}|429)|timeout|network|error)$')
      and (d.status = 'pending'
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
    group by d.id
  ), updated as (
    update public.member_notification_deliveries d
      set status = case when c.first_delivered_at is null then 'skipped' else 'sent' end,
          sent_at = coalesce(d.sent_at, c.first_delivered_at),
          last_error = case when c.first_delivered_at is null then 'expired before dispatch' else null end,
          updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning c.first_delivered_at
  )
  select pg_catalog.count(*) filter (where first_delivered_at is null)::integer,
         pg_catalog.count(*) filter (where first_delivered_at is not null)::integer
    into expired, promoted_delta
    from updated;
  receipt_promoted := receipt_promoted + promoted_delta;

  with candidates as (
    select d.id, pg_catalog.min(r.delivered_at) as first_delivered_at
    from public.member_notification_deliveries d
    left join private.member_notification_push_target_receipts r on r.delivery_id = d.id
    where (d.attempts >= 6
        or (d.created_at < pg_catalog.now() - interval '48 hours'
          and d.channel = 'email' and coalesce(d.last_error, '') ~ '^resend (http (5[0-9]{2}|429)|timeout|network|error)$'))
      and not (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours')
      and (d.status = 'pending'
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
    group by d.id
  ), updated as (
    update public.member_notification_deliveries d
      set status = case when c.first_delivered_at is null then 'failed' else 'sent' end,
          sent_at = coalesce(d.sent_at, c.first_delivered_at),
          last_error = case when c.first_delivered_at is null
            then case
              when d.channel = 'email' and coalesce(d.last_error, '') ~ '^resend (http (5[0-9]{2}|429)|timeout|network|error)$'
                then pg_catalog.left('mail provider unavailable for 23 hours; replay needed: ' || d.last_error, 500)
              else coalesce(d.last_error, 'attempt budget exhausted')
            end else null end,
          updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning c.first_delivered_at
  )
  select pg_catalog.count(*) filter (where first_delivered_at is null)::integer,
         pg_catalog.count(*) filter (where first_delivered_at is not null)::integer
    into exhausted, promoted_delta
    from updated;
  receipt_promoted := receipt_promoted + promoted_delta;

  with candidates as (
    select d.id, pg_catalog.min(r.delivered_at) as first_delivered_at
    from public.member_notification_deliveries d
    join public.member_notifications n on n.id = d.notification_id
    left join private.member_notification_push_target_receipts r on r.delivery_id = d.id
    left join public.member_profiles recipient on recipient.id = d.user_id
    where (
      (n.kind <> 'general' and n.kind not in ('deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments', 'workload', 'dues', 'messages'))
      or (n.kind = 'general' and (
        private.general_notice_outbound_topic(n.copy_key) is null
        or recipient.notification_prefs -> private.general_notice_outbound_topic(n.copy_key) = 'false'::jsonb
      ))
    )
      and (d.status = 'pending'
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
    group by d.id
  ), updated as (
    update public.member_notification_deliveries d
      set status = case when c.first_delivered_at is null then 'skipped' else 'sent' end,
          sent_at = coalesce(d.sent_at, c.first_delivered_at),
          last_error = case when c.first_delivered_at is null
            then 'kind is not outbound-eligible' else null end,
          updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning c.first_delivered_at
  )
  select pg_catalog.count(*) filter (where first_delivered_at is null)::integer,
         pg_catalog.count(*) filter (where first_delivered_at is not null)::integer
    into ineligible, promoted_delta
    from updated;
  receipt_promoted := receipt_promoted + promoted_delta;

  return pg_catalog.jsonb_build_object(
    'expired', expired,
    'exhausted', exhausted,
    'ineligible', ineligible,
    'receiptPromoted', receipt_promoted);
end;
end;
$function$;

-- Only the changed enqueue and its new pure topic lookup are in the FK
-- trigger call graph. No new table or account disposition is introduced.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private' and table_name = ''
  and object_name in ('enqueue_notification_deliveries()', 'general_notice_outbound_topic(p_key text)')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;

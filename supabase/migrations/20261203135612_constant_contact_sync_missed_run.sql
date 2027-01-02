-- OPS-UNIONGROUND-SEVEN-SCHEDULED-JOBS-FAIL-WITH-NO-ALERT-20261122 (#9562)
-- Register Constant Contact cron without opting existing monitor calls in.
-- A separate app change will record the daily ticks and provide the threshold.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Refuse to overwrite a newer version of the live claim function.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.claim_scheduled_job_alerts(jsonb)'::pg_catalog.regprocedure)
      is distinct from '9abd426bb095b7b2be80c473f7cd3074' then
    raise exception 'Unexpected predecessor for scheduled job alert claims';
  end if;
end;
$preflight$;

alter table public.organization_job_runs drop constraint organization_job_runs_job_name_check;
alter table public.organization_job_runs add constraint organization_job_runs_job_name_check
  check (job_name in (
    'account-deletion-reconcile-tick',
    'analytics-usage-digest',
    'appointment-reminders-tick',
    'ballot-choices-mix',
    'ballot-choices-mix-recent',
    'ballot-notices-tick',
    'casework-alert-escalation-tick',
    'casework-deadline-reminder-tick',
    'casework-reminder-delivery-tick',
    'casework-retaliation-timing-tick',
    'casework-ulp-deadline-tick',
    'chapter-leadership-claims-tick',
    'constant-contact-sync-tick',
    'deadline-notices-tick',
    'dues-reminders-dispatch-tick',
    'dues-stripe-reconcile-tick',
    'event-checkin-token-retention',
    'event-notices-tick',
    'intake-topic-send-dispatch-tick',
    'integration-webhooks-dispatch-tick',
    'issue-intelligence-weekly-digest',
    'knowledge-source-health-tick',
    'learning-period-end-tick',
    'live-poll-schedule-tick',
    'member-messaging-dispatch',
    'mesh-agency-usage-aggregate-tick',
    'mi1-analytics-receipt-retention',
    'mi1-job-health-sync',
    'mi1-public-rsvp-retention',
    'minutes-pre-event-notices-tick',
    'notifications-dispatch-tick',
    'notifications-expiry-sweep',
    'organization-automation-tick',
    'organization-claim-retention',
    'pulse-weekly-snapshots',
    'sso-identity-link-sweep',
    'survey-operations-sweep',
    'task-files-reconcile-tick',
    'task-maintenance-daily',
    'union-ground-organization-retention',
    'weekly-question-selection-tick',
    'workload-reminders-tick'
  ));

create function public.record_constant_contact_sync_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid Constant Contact sync run' using errcode = '22023';
  end if;
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('constant-contact-sync-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'constant_contact_sync_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled Constant Contact sync failed.' end
  where organization_id is null and job_name = 'constant-contact-sync-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;
  -- A lost terminal reply may be retried idempotently. Never create a run
  -- without an observed start or allow a later report to overwrite its outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'constant-contact-sync-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

revoke all on function public.record_constant_contact_sync_run(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_constant_contact_sync_run(uuid, text) to service_role;

comment on function public.record_constant_contact_sync_run(uuid, text) is
  'Service-only, idempotent run recorder for scheduled Constant Contact sync. The start is recorded before sending; an idle but healthy tick completes. No member or provider details are accepted.';

create or replace function public.claim_scheduled_job_alerts(p_stale_after_seconds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_jobs text[];
  v_opt_in_jobs constant text[] := array[
    'intake-topic-send-dispatch-tick', 'constant-contact-sync-tick'
  ];
  v_overdue_since timestamptz;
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
  v_jobs := array['account-deletion-reconcile-tick', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'dues-reminders-dispatch-tick', 'dues-stripe-reconcile-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mi1-job-health-sync', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick'];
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
    select * into v_latest from public.organization_job_runs r
    where r.job_name = v_job
    order by r.started_at desc limit 1;
    v_stale := (p_stale_after_seconds ->> v_job)::integer;
    v_overdue_since := v_latest.started_at;
    if v_latest.id is null and v_job = any (v_opt_in_jobs) then
      v_overdue_since := v_state.watched_since;
    end if;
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
        and v_state.overdue_for is distinct from v_overdue_since then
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
      else '{}'::jsonb end);
    end if;
  end loop;

  return v_alerts;
end;
$function$;

commit;

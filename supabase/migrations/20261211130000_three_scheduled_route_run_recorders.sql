-- OPS-UNIONGROUND-THREE-SCHEDULED-ROUTES-NO-MISSED-RUN-ALERT-20261206 (#12637)
-- Record the runs of three Vercel crons that had no missed-run signal, the way
-- 20261206040000 (#12581) did for four others:
--   dues-reminders-dispatch-tick            /api/dues-reminders-dispatch
--   platform-announcements-dispatch-tick    /api/platform-announcements-dispatch
--   private-upload-signature-observer-tick  /api/private-upload-signature-observer
-- dues-reminders-dispatch-tick is already a Job health job, admitted by the
-- run-name check and watched by public.claim_scheduled_job_alerts; it only
-- lacked a recorder. The other two are new operator-only names: the check
-- admits them and the claim function adds them to its opt-in list, so the
-- monitor watches each only when the application sends its threshold.
-- Each recorder is service-only, refuses a wrong caller or argument before the
-- case-graph gate (#12677), and accepts only a run id and a status. The claim
-- function body is 20261206104150's with two more opt-in names and nothing
-- else; its signature, security, owner and grants are unchanged. The admin Job
-- health catalogue, the pg_cron mirror, every cron schedule and trigger are
-- unchanged.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Refuse to overwrite a newer claim function or an existing recorder.
do $preflight$
begin
  -- md5(prosrc) of 20261206104150's body.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.claim_scheduled_job_alerts(jsonb)'::pg_catalog.regprocedure)
      is distinct from '6b77982c324d891cb46f77ac50c36247' then
    raise exception 'Unexpected predecessor for scheduled job alert claims';
  end if;
  if pg_catalog.to_regprocedure('public.record_dues_reminders_dispatch_run(uuid,text)') is not null then
    raise exception 'public.record_dues_reminders_dispatch_run already exists';
  end if;
  if pg_catalog.to_regprocedure('public.record_platform_announcements_dispatch_run(uuid,text)') is not null then
    raise exception 'public.record_platform_announcements_dispatch_run already exists';
  end if;
  if pg_catalog.to_regprocedure('public.record_private_upload_signature_observer_run(uuid,text)') is not null then
    raise exception 'public.record_private_upload_signature_observer_run already exists';
  end if;
end;
$preflight$;

-- Preserve every installed job name, including registrations from earlier
-- migration stamps. Refuse the entire transaction if a new predecessor
-- uses a different check or adds a name that this literal has not kept.
lock table public.organization_job_runs in access exclusive mode;
do $registration$
declare
  v_previous text;
  v_new text;
  v_missing text;
  v_name_list constant text :=
    $pattern$^\(*job_name = ANY \(ARRAY\['[a-z0-9-]+'::text(, '[a-z0-9-]+'::text)*\]\)\)*$$pattern$;
begin
  select pg_catalog.pg_get_expr(c.conbin, c.conrelid) into strict v_previous
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.organization_job_runs'::pg_catalog.regclass
    and c.conname = 'organization_job_runs_job_name_check'
    and c.contype = 'c' and c.convalidated;
  alter table public.organization_job_runs drop constraint organization_job_runs_job_name_check;
  alter table public.organization_job_runs add constraint organization_job_runs_job_name_check
    check (job_name in (
      'account-deletion-reconcile-tick',
      'analytics-usage-digest',
      'appointment-reminders-tick',
      'ballot-choices-mix',
      'ballot-choices-mix-recent',
      'ballot-notices-tick',
      'calendar-sync-tick',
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
      'engagement-delivery-tick',
      'event-checkin-token-retention',
      'event-notices-tick',
      'google-activations-tick',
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
      'organization-exports-tick',
      'platform-announcements-dispatch-tick',
      'private-upload-signature-observer-tick',
      'pulse-weekly-snapshots',
      'scheduled-job-alerts-tick',
      'sso-identity-link-sweep',
      'survey-operations-sweep',
      'task-files-reconcile-tick',
      'task-maintenance-daily',
      'union-ground-organization-retention',
      'weekly-question-selection-tick',
      'workload-reminders-tick'
    ));

  select pg_catalog.pg_get_expr(c.conbin, c.conrelid) into strict v_new
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.organization_job_runs'::pg_catalog.regclass
    and c.conname = 'organization_job_runs_job_name_check'
    and c.contype = 'c' and c.convalidated;

  if v_previous !~ v_name_list or v_new !~ v_name_list then
    raise exception 'Unexpected form of the organization job name check';
  end if;
  select old_name[1] into v_missing
  from pg_catalog.regexp_matches(v_previous, $job$'([a-z0-9-]+)'::text$job$, 'g') old_name
  where not exists (
    select 1 from pg_catalog.regexp_matches(v_new, $job$'([a-z0-9-]+)'::text$job$, 'g') new_name
    where new_name[1] = old_name[1]
  )
  limit 1;
  if v_missing is not null then
    raise exception 'Missing previously registered organization job name: %', v_missing;
  end if;
end;
$registration$;

create function public.record_dues_reminders_dispatch_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid scheduled run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('dues-reminders-dispatch-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'dues_reminders_dispatch_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled dues reminder dispatch failed.' end
  where organization_id is null and job_name = 'dues-reminders-dispatch-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;

  -- Retry a lost terminal acknowledgement without creating an unobserved
  -- run or changing a run that already has a different terminal outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'dues-reminders-dispatch-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

revoke all on function public.record_dues_reminders_dispatch_run(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_dues_reminders_dispatch_run(uuid, text) to service_role;

comment on function public.record_dues_reminders_dispatch_run(uuid, text) is
  'Service-only, idempotent run recorder for scheduled dues reminder dispatch (/api/dues-reminders-dispatch). Records one fixed platform job name and a generic failure code; no member, organization or dues details are accepted.';

create function public.record_platform_announcements_dispatch_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid scheduled run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('platform-announcements-dispatch-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'platform_announcements_dispatch_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled product-update delivery failed.' end
  where organization_id is null and job_name = 'platform-announcements-dispatch-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;

  -- Retry a lost terminal acknowledgement without creating an unobserved
  -- run or changing a run that already has a different terminal outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'platform-announcements-dispatch-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

revoke all on function public.record_platform_announcements_dispatch_run(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_platform_announcements_dispatch_run(uuid, text) to service_role;

comment on function public.record_platform_announcements_dispatch_run(uuid, text) is
  'Service-only, idempotent run recorder for scheduled product-update delivery (/api/platform-announcements-dispatch). Records one fixed platform job name and a generic failure code; no announcement, organization or recipient details are accepted.';

create function public.record_private_upload_signature_observer_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid scheduled run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('private-upload-signature-observer-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'private_upload_signature_observer_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled upload scanner signature check failed.' end
  where organization_id is null and job_name = 'private-upload-signature-observer-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;

  -- Retry a lost terminal acknowledgement without creating an unobserved
  -- run or changing a run that already has a different terminal outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'private-upload-signature-observer-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

revoke all on function public.record_private_upload_signature_observer_run(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_private_upload_signature_observer_run(uuid, text) to service_role;

comment on function public.record_private_upload_signature_observer_run(uuid, text) is
  'Service-only, idempotent run recorder for the scheduled upload scanner signature observer (/api/private-upload-signature-observer). Records one fixed platform job name and a generic failure code; no file, signature or organization details are accepted.';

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

-- Grants restated as they stand (create or replace kept them).
revoke all on function public.claim_scheduled_job_alerts(jsonb) from public, anon, authenticated;
grant execute on function public.claim_scheduled_job_alerts(jsonb) to service_role;

commit;

-- OPS-UNIONGROUND-SEVEN-SCHEDULED-JOBS-FAIL-WITH-NO-ALERT-20261122 (#9562)
-- Record the monitor's own ticks without enrolling it in its own alert claim.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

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

create function public.record_scheduled_job_alerts_run(p_run_id uuid, p_status text)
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
    raise exception 'invalid scheduled job alert monitor run' using errcode = '22023';
  end if;
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('scheduled-job-alerts-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'scheduled_job_alerts_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled job alert monitor failed.' end
  where organization_id is null and job_name = 'scheduled-job-alerts-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;

  -- Retry a lost terminal acknowledgement without creating an unobserved
  -- run or changing a run that already has a different terminal outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'scheduled-job-alerts-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

revoke all on function public.record_scheduled_job_alerts_run(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_scheduled_job_alerts_run(uuid, text) to service_role;

comment on function public.record_scheduled_job_alerts_run(uuid, text) is
  'Service-only, idempotent run recorder for the scheduled job alert monitor. Records no alert payload or tenant data.';

commit;

-- BUG-UNIONGROUND-A-FORM-NOBODY-IS-ASSIGNED-TO-READ-REACHES-AN-OFFICER-20261224 rollback: the minute dispatcher as it
-- was, without the sweep, its table, its call and its notices. Undo this file before 20261221067050.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.run_minute_cron_task(text)', 'de89bd75772892dac6ff4e39b28f4793'),
    ('private.account_can_open_session(uuid)', '0722f96efb05b6902c62dd5765e26bba'),
    ('private.possible_stewards(uuid,uuid)', '6d9943f9224c5087e5f9c6e0796c8652'),
    ('private.member_has_steward(uuid,uuid,text,boolean)', 'b062e6b441eb6556ab8b4a4067407213'),
    ('private.form_steward_gap(uuid)', 'f69f87cfe1f35a8815e179607d72e547'),
    ('private.five_others_without_steward(uuid,uuid,text,boolean)', '79645b11bf7d4d83647bbe675cc4436a'),
    ('private.steward_appointers(uuid,text,uuid)', 'f78e7f50d902cfb190089cdcd52d7f40'),
    ('private.form_notice_due(private.form_reader_checks,timestamptz)', '153c98ef0f2a8b9827785fe8caa25025'),
    ('private.check_forms_for_steward(integer,interval,interval)', '02cb7b732cf9736d501fa3decb66ca35'),
    ('private.tell_of_forms_without_steward(integer,timestamptz)', '6fcdcc094075812f317e49d5c0233218'),
    ('private.may_appoint_steward(text)', 'c53f1dfd8ca96e223bfdbbdb864bb8e7'),
    ('private.units_without_steward(text)', 'bdf2a7ce60ce6c19dba2366a457fb406'),
    ('public.get_forms_without_steward(text)', 'fc38cd5b008b3d1321476002a52c2c08')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed successor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

CREATE OR REPLACE FUNCTION private.run_minute_cron_task(p_job_name text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  started_at timestamptz := pg_catalog.clock_timestamp();
  run_id text := 'minute:' || extensions.gen_random_uuid()::text;
  outcome text := 'completed';
  failure text;
begin
  if p_job_name not in (
    'member-messaging-dispatch', 'casework-alert-escalation-tick',
    'casework-reminder-delivery-tick', 'live-poll-schedule-tick',
    'casework-deadline-reminder-tick', 'mi1-job-health-sync'
  ) or p_job_name is null then
    raise exception 'unknown minute task' using errcode = '22023';
  end if;
  begin
    case p_job_name
      when 'member-messaging-dispatch' then
        perform private.dispatch_due_member_messaging();
        perform private.dispatch_due_workflow_reminders(200);
        perform private.run_welcome_automation(50);
        perform private.dispatch_due_here_reminders(200);
        -- #13573: drafts expire 30 days after their last change. A failed or
        -- timed-out purge never undoes the sends above (OTHERS does not cover
        -- query_canceled, so it is named); it is tried again next minute.
        begin
          perform private.purge_expired_member_message_drafts(200);
        exception when query_canceled or others then
          raise warning 'Expired draft purge failed [%]', sqlstate;
        end;
      when 'casework-alert-escalation-tick' then
        perform private.casework_escalate_due_alerts(200);
      when 'casework-reminder-delivery-tick' then
        perform private.casework_fire_due_reminders(200);
      when 'live-poll-schedule-tick' then
        perform private.run_due_live_poll_transitions(200);
      when 'casework-deadline-reminder-tick' then
        -- #14376: seed statutory wage/retaliation filing deadlines for orgs where
        -- features.cases.wage_claim_deadlines is released and enabled, then let
        -- private.casework_sweep_deadline_reminders deliver generic reminders.
        begin
          perform private.casework_sync_wage_filing_deadlines_sweep(200);
        exception when query_canceled or others then
          raise warning 'Wage filing deadline sync failed [%]', sqlstate;
        end;
        perform private.casework_sweep_deadline_reminders(200);
      when 'mi1-job-health-sync' then
        perform private.sync_organization_job_runs_from_cron_history();
    end case;
  exception
    -- A lock the task needs is held past its 3 s lock_timeout, most often by
    -- a planned migration apply or rehearsal (ledger 1141). The task did no
    -- work and is due again next minute: a deferral, not a failure, so it
    -- raises no failure alert. A block that outlasts the job's stale
    -- threshold still raises the overdue alert, because the monitor does not
    -- count a skipped run as the job having run.
    when lock_not_available then
      outcome := 'skipped'; failure := 'lock_busy';
    when query_canceled then
      outcome := 'failed'; failure := 'cron_timeout';
    when others then
      outcome := 'failed'; failure := 'cron_failed';
  end;
  -- Log after the task so reads still precede the lifecycle gate. Raw errors,
  -- payloads and return messages must never enter the member-visible mirror.
  begin
    perform private.record_minute_cron_task(p_job_name, run_id, started_at, outcome, failure);
  exception when query_canceled or others then
    -- A broken health writer must not prevent later tasks from being tried.
    -- No success is invented: the missing task run becomes stale as before.
    raise warning 'Minute task health write failed for % [%]', p_job_name, sqlstate;
  end;
end;
$function$;

drop function public.get_forms_without_steward(text);
drop function private.units_without_steward(text);
drop function private.may_appoint_steward(text);
drop function private.tell_of_forms_without_steward(integer, timestamptz);
drop function private.check_forms_for_steward(integer, interval, interval);
drop function private.form_notice_due(private.form_reader_checks, timestamptz);
drop function private.steward_appointers(uuid, text, uuid);
drop function private.five_others_without_steward(uuid, uuid, text, boolean);
drop function private.form_steward_gap(uuid);
drop function private.member_has_steward(uuid, uuid, text, boolean);
drop function private.possible_stewards(uuid, uuid);
drop function private.account_can_open_session(uuid);
drop table private.form_reader_checks;
delete from public.member_notifications n where n.copy_key in ('form.steward.missing', 'form.steward.members');
delete from private.notification_copy c where c.key in ('form.steward.missing', 'form.steward.members');

notify pgrst, 'reload schema';
commit;

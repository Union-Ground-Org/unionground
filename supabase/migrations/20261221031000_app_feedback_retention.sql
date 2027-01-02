-- REQ-UNIONGROUND-APP-FEEDBACK-TO-DEVELOPERS-20261210 (#13905, area 6): old App
-- feedback is deleted every night. Owner decision, Dec 23, 2026: feedback from
-- a signed-in person is kept 12 months, feedback sent from the demo 90 days.
-- App feedback stays off; nothing here turns it on.
--
-- The demo mark on the row decides which period applies. The table's own check
-- keeps the two apart: a demo row never has an account, any other row always
-- has one. The same nightly run also clears two leftovers that went only when
-- somebody next used the feature: the one-way code of a demo visit after two
-- days, and used-up ten-second tickets.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function private.purge_expired_app_feedback()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  removed integer;
  batch integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- At most 2,000 rows of each kind a night. Every deleted row of a signed-in
  -- person takes that person's lock until the job ends, so the number of rows
  -- bounds the locks held; what is left goes the next night. The rows are
  -- picked as one array and found by primary key, so the time does not depend
  -- on when the table was last analyzed.
  delete from private.app_feedback f
  where f.id = any (array(
    select expired.id from private.app_feedback expired
    where expired.demo and expired.created_at < pg_catalog.now() - interval '90 days'
    order by expired.created_at
    limit 2000
    for update skip locked
  ));
  get diagnostics removed = row_count;
  delete from private.app_feedback f
  where f.id = any (array(
    select expired.id from private.app_feedback expired
    where not expired.demo and expired.created_at < pg_catalog.now() - interval '12 months'
    order by expired.created_at
    limit 2000
    for update skip locked
  ));
  get diagnostics batch = row_count;
  delete from private.app_feedback_demo_sends d where d.sent_at < pg_catalog.now() - interval '2 days';
  delete from private.feedback_dispatch t where t.expires_at <= pg_catalog.now();
  return removed + batch;
end;
$function$;
revoke all on function private.purge_expired_app_feedback() from public, anon, authenticated, service_role;
comment on function private.purge_expired_app_feedback() is
  '#13905: nightly on union-ground-organization-retention. Deletes signed-in App feedback after 12 months and demo App feedback after 90 days, at most 2,000 of each a night, plus demo visit codes after two days and expired tickets. Returns the number of feedback rows deleted.';

comment on table private.app_feedback is
  '#13905: words deliberately sent to the developers and explicit app context only. No workspace snapshots or attachments. The operator projection never includes sender_user_id; reply contact is kept only with consent and never for demo. Account deletion cascades. Deleted by the nightly job after 12 months, or 90 days when sent from the demo. Release remains off pending area 6.';
comment on table private.app_feedback_demo_sends is
  '#13905 area 5: links each demo feedback row to a one-way hash of the demo visitor''s auth session, for the per-visitor and demo-wide limits and the visitor''s own list. No account, name, email or address. Links older than two days are removed by the next demo send or the nightly job.';

-- On the existing monitored daily job, as 20261221021500 did.
do $schedule$
declare job_id bigint; old_command text;
begin
  update private.account_lifecycle_manifest set
    note = 'Only the sender exports their own feedback. Account deletion removes their feedback; demo rows have no account identity. The nightly job deletes signed-in feedback after 12 months and demo feedback after 90 days.'
  where schema_name = 'private' and table_name = 'app_feedback' and user_column = 'sender_user_id';
  if not found then
    raise exception 'app feedback lifecycle row missing' using errcode = '55000';
  end if;
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job where jobname = 'union-ground-organization-retention';
    if job_id is null then raise exception 'organization retention scheduler missing' using errcode = '55000'; end if;
    if pg_catalog.strpos(old_command, 'private.purge_expired_app_feedback()') = 0 then
      perform cron.alter_job(job_id, command := old_command || ' select private.purge_expired_app_feedback();');
    end if;
  end if;
end;
$schedule$;

notify pgrst, 'reload schema';
commit;

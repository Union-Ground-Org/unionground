-- Rollback of supabase/migrations/20261221031000_app_feedback_retention.sql (#13905).
-- Stops the nightly deletion of App feedback and puts the earlier comments and
-- lifecycle note back. After it runs, nothing deletes old feedback, so it runs
-- only while App feedback is off, its chapter topic is not retired, no legal
-- pack is approved and no feedback is stored: feedback already sent keeps its
-- published period. Run it before the rollback of 20261221023000.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  -- The lock holds every send and any switch-on until this file has ended.
  if not exists (
    select from private.app_feedback_release
    where singleton and not enabled and not chapter_retired and approved_pack is null
    for update
  ) then
    raise exception 'app feedback release must be off, unretired and without a pack' using errcode = '55000';
  end if;
  if exists (select from private.app_feedback) then
    raise exception 'stored app feedback still needs its nightly deletion' using errcode = '55000';
  end if;
end;
$guard$;

do $schedule$
declare job_id bigint; old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job where jobname = 'union-ground-organization-retention';
    if job_id is not null then
      perform cron.alter_job(job_id, command := pg_catalog.replace(old_command, ' select private.purge_expired_app_feedback();', ''));
    end if;
  end if;
  update private.account_lifecycle_manifest set
    note = 'Only the sender exports their own feedback. Account deletion removes their feedback; demo rows have no account identity.'
  where schema_name = 'private' and table_name = 'app_feedback' and user_column = 'sender_user_id';
end;
$schedule$;

drop function private.purge_expired_app_feedback();
comment on table private.app_feedback is
  '#13905: words deliberately sent to the developers and explicit app context only. No workspace snapshots or attachments. The operator projection never includes sender_user_id; reply contact is kept only with consent and never for demo. Account deletion cascades. No retention period is selected here; release remains off pending area 6.';
comment on table private.app_feedback_demo_sends is
  '#13905 area 5: links each demo feedback row to a one-way hash of the demo visitor''s auth session, for the per-visitor and demo-wide limits and the visitor''s own list. No account, name, email or address. Links older than two days are removed by the next demo send.';

notify pgrst, 'reload schema';
commit;

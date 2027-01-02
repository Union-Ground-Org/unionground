-- Rollback for supabase/migrations/20261221023000_app_feedback_dispatch_boundary.sql (#13905).
-- It returns the five feedback functions to direct signed-in calls, which are
-- still off behind the release switch, and removes everything the migration
-- added. No feedback or chapter report is read, changed or deleted.
--
-- It runs only from the state the migration left: switch off, chapter topic not
-- retired, no approved pack. A release or a retirement is reversed first, by its
-- own authorized step, so this file can never reopen a retired topic. Never run
-- it while a client that calls the feedback gateway is deployed. Roll back
-- 20261221031000 first: its nightly job also clears the ticket table dropped
-- here, and a missing table would fail every retention step of that job.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if not exists (
    select from private.app_feedback_release
    where singleton and not enabled and not chapter_retired and approved_pack is null
    for update
  ) then
    raise exception 'app feedback release must be off, unretired and without a pack' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.purge_expired_app_feedback()') is not null then
    raise exception 'roll back 20261221031000 first' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unexpected lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

drop trigger check_new_chapter_feedback_topic on public.member_intake_reports restrict;
drop function private.check_new_chapter_feedback_topic() restrict;

drop function public.dispatch_app_feedback(uuid,text,jsonb) restrict;
drop function public.issue_feedback_dispatch(text,jsonb,text) restrict;
drop function public.begin_feedback_verification() restrict;
drop function private.check_feedback_pack(jsonb,text) restrict;
drop function public.get_app_feedback_destination() restrict;
drop table private.feedback_dispatch restrict;

drop trigger rotate_feedback_generation on private.app_feedback_release restrict;
drop function private.rotate_feedback_generation() restrict;
drop sequence private.feedback_generation_seq restrict;
alter table private.app_feedback_release
  drop constraint feedback_exclusive_destination restrict,
  drop column approved_pack restrict,
  drop column chapter_retired restrict,
  drop column generation restrict;

grant execute on function public.get_my_app_feedback_context(uuid,text,text) to authenticated;
grant execute on function public.send_app_feedback(text,text,text,text,text,text,text,text,uuid,text,text,boolean,uuid) to authenticated;
grant execute on function public.get_my_app_feedback(timestamptz,uuid,uuid) to authenticated;
grant execute on function public.get_operator_app_feedback(timestamptz,uuid) to authenticated;
grant execute on function public.mark_operator_app_feedback_read(uuid) to authenticated;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'member_intake_reports', 'check_new_chapter_feedback_topic'),
    ('function', 'private', '', 'check_new_chapter_feedback_topic()'),
    ('trigger', 'private', 'app_feedback_release', 'rotate_feedback_generation'),
    ('function', 'private', '', 'rotate_feedback_generation()')
  );
  get diagnostics removed = row_count;
  if removed <> 4 or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete feedback boundary reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;

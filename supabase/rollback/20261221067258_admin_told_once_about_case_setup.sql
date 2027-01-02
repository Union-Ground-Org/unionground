-- Undo of 20261221067258_admin_told_once_about_case_setup.sql (#16296).
-- The leadership job gets its one statement back; the look, its table and the
-- notice text are gone. Notices already sent stay, with their words.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare
  ours record;
begin
  for ours in select * from (values
    ('private.chapter_case_setup_recipients(uuid,text)', '3ed962832535c460a7774ef5b0acf713'),
    ('private.notify_case_setup_gaps(integer)', '21c77ea67b0ea17a5c27e56f7edc7d60')
  ) file(signature, source) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(ours.signature)) is distinct from ours.source then
      raise exception 'changed since: %; undo the later migration first', ours.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

do $scheduler$
declare
  job bigint;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name', true), 'postgres') <> pg_catalog.current_database() then return; end if;
  select case when count(*) = 1 and pg_catalog.bool_and(
      j.database = pg_catalog.current_database() and j.schedule = '10-55/15 * * * *'
      and j.command = $command$
begin; select private.finalize_due_chapter_leadership_claims(50); commit;
begin; set local statement_timeout = '20s'; set local lock_timeout = '3s'; select private.notify_case_setup_gaps(200); commit;
$command$) then min(j.jobid) end
    into job from cron.job j where j.jobname = 'chapter-leadership-claims-tick';
  if job is null then
    raise exception 'chapter-leadership-claims-tick is not the job this file left; undo the later migration first' using errcode = '55000';
  end if;
  perform cron.alter_job(job, command := 'select private.finalize_due_chapter_leadership_claims(50);');
end;
$scheduler$;

drop function private.notify_case_setup_gaps(integer) restrict;
drop function private.chapter_case_setup_recipients(uuid,text) restrict;
drop table private.chapter_case_setup_checks restrict;
delete from private.notification_copy where key = 'chapter.case_setup';

commit;

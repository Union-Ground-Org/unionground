-- Rollback for supabase/migrations/20261221021500_troubleshooting_problem_reports.sql (#12625).
-- Removes Report a problem: the reports table, its functions, the three switch
-- columns and the cleanup step it added to the daily retention job.
-- It refuses while private.client_problem_reports holds any row: each one is a
-- report a person wrote. Never delete them to get past this: turn reports off,
-- leave the migration in place and repair forward. It also refuses while the
-- switch is on or a published version is pinned; clear both first.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.troubleshooting_capture_switch, private.client_problem_reports in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.client_problem_report_number()', '983857779daa4096db5e398831c506fd'),
    ('private.purge_expired_client_problem_reports()', '8596068e1a064678664af64a7b27a61b'),
    ('public.prepare_problem_report(text)', '7d20e0bbbf27690c5f1feb6b71270a78'),
    ('public.submit_problem_report(jsonb)', '6c6bf02a6b2d8f40782489d705e53c8a')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from private.client_problem_reports) then
    raise exception 'problem reports are recorded; keep them and repair forward' using errcode = '55000';
  end if;
  if exists (select 1 from private.troubleshooting_capture_switch
    where problem_reports_enabled or problem_report_versions is not null or problem_report_release is not null) then
    raise exception 'problem reports are switched on or pinned; turn them off first' using errcode = '55000';
  end if;
end;
$guard$;

-- Nothing outside this migration may still name what is dropped next.
do $dependents$
declare
  dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(client_problem_reports|prepare_problem_report|submit_problem_report|purge_expired_client_problem_reports|client_problem_report_number|problem_reports_enabled|problem_report_versions|problem_report_release)\M'
    and p.oid <> all (array[
      'private.client_problem_report_number()',
      'private.purge_expired_client_problem_reports()',
      'public.prepare_problem_report(text)',
      'public.submit_problem_report(jsonb)'
    ]::regprocedure[]::oid[]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

do $retention$
declare
  retention record;
  step constant text := ' select private.purge_expired_client_problem_reports();';
begin
  select jobid, command into retention from cron.job where jobname = 'union-ground-organization-retention';
  if not found or strpos(retention.command, step) = 0
     or strpos(replace(retention.command, step, ''), 'purge_expired_client_problem_reports') > 0
     or exists (select 1 from cron.job j where j.jobid <> retention.jobid
       and strpos(j.command, 'purge_expired_client_problem_reports') > 0) then
    raise exception 'unexpected problem report cleanup schedule' using errcode = '55000';
  end if;
  perform cron.alter_job(retention.jobid, command := replace(retention.command, step, ''));
end;
$retention$;

drop function private.client_problem_report_number() restrict;
drop function private.purge_expired_client_problem_reports() restrict;
drop function public.prepare_problem_report(text) restrict;
drop function public.submit_problem_report(jsonb) restrict;

drop table private.client_problem_reports restrict;
alter table private.troubleshooting_capture_switch
  drop column problem_reports_enabled restrict,
  drop column problem_report_versions restrict,
  drop column problem_report_release restrict;

do $review$
declare
  affected integer;
begin
  delete from private.account_lifecycle_manifest
  where schema_name = 'private' and table_name = 'client_problem_reports' and user_column in ('user_id');
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'unexpected account lifecycle manifest' using errcode = '55000';
  end if;
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'private', 'client_problem_reports', 'a00_case_graph_lock'),
    ('trigger', 'private', 'client_problem_reports', 'z99_case_graph_keys')
  );
  get diagnostics affected = row_count;
  if affected <> 2 then
    raise exception 'unexpected trigger review rows' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

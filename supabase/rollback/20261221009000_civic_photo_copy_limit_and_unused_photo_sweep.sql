-- Rollback for supabase/migrations/20261221009000_civic_photo_copy_limit_and_unused_photo_sweep.sql (#14555).
-- Removes the hourly limit on officer photo copies and the unused photo sweep.
-- private.civic_photo_copy_limits is dropped with its rows: each is only this
-- hour's automatic count for one account, nothing a person entered. The photo
-- route copies without a limit while the function is missing.
-- It refuses while a scheduled job runs the sweep: remove that job first. Photos
-- a sweep already deleted do not come back.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.civic_photo_copy_limits in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.civic_sweep_unused_official_photos(interval,integer,boolean)', '3e0159f7ae77214e608952f608add03c'),
    ('public.civic_consume_photo_copy_limit(text)', 'b4a8c08ab759d9e6636a79120e2ded69')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from cron.job where command ~ '\mcivic_sweep_unused_official_photos\M') then
    raise exception 'a scheduled job still runs the unused photo sweep' using errcode = '55000';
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
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(civic_photo_copy_limits|civic_consume_photo_copy_limit|civic_sweep_unused_official_photos)\M'
    and p.oid <> all (array[
      'private.civic_sweep_unused_official_photos(interval,integer,boolean)',
      'public.civic_consume_photo_copy_limit(text)'
    ]::regprocedure[]::oid[]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

drop function private.civic_sweep_unused_official_photos(interval,integer,boolean) restrict;
drop function public.civic_consume_photo_copy_limit(text) restrict;

drop table private.civic_photo_copy_limits restrict;

do $review$
declare
  affected integer;
begin
  delete from private.account_lifecycle_manifest
  where schema_name = 'private' and table_name = 'civic_photo_copy_limits' and user_column in ('user_id');
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'unexpected account lifecycle manifest' using errcode = '55000';
  end if;
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'private', 'civic_photo_copy_limits', 'a00_case_graph_lock'),
    ('trigger', 'private', 'civic_photo_copy_limits', 'z99_case_graph_keys')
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

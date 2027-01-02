-- Rollback for supabase/migrations/20261221058000_advisor_local_overview.sql (#15813).
-- Removes the Advisor's read of every chapter. It stores nothing, so nothing is lost;
-- workload periods it closed are the ones public.get_workload_stats closes, and stay.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  dependents text;
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.get_advisor_local_overview(text)'))
     is distinct from 'fe3bba58b23f244048524288a9a881ac' then
    raise exception 'not the definition this migration installed: public.get_advisor_local_overview(text)' using errcode = '55000',
      hint = 'Roll back the later migration that changed it first, newest first.';
  end if;
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\mget_advisor_local_overview\M'
    and p.oid <> 'public.get_advisor_local_overview(text)'::regprocedure;
  if dependents is not null then
    raise exception 'functions still call the read this removes: %', dependents using errcode = '55000';
  end if;
end;
$guard$;

drop function public.get_advisor_local_overview(text);

notify pgrst, 'reload schema';
commit;

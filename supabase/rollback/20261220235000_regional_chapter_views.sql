-- Rollback for supabase/migrations/20261220235000_regional_chapter_views.sql (#14677).
-- Removes the Regional rep's chapter views and the visit log.
-- It refuses while private.regional_chapter_visits holds any row: each one is a
-- visit note a Regional rep wrote. Never delete them to get past this: leave the
-- migration in place and repair forward.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.regional_chapter_visits in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.regional_chapter_views(uuid,text,integer,uuid,date,text,text)', 'bea8c1b6c59d38e1c8fd3309a6e145e4')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from private.regional_chapter_visits) then
    raise exception 'chapter visits are recorded; keep them and repair forward' using errcode = '55000';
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
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(regional_chapter_views|regional_chapter_visits)\M'
    and p.oid <> all (array[
      'public.regional_chapter_views(uuid,text,integer,uuid,date,text,text)'
    ]::regprocedure[]::oid[]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

drop function public.regional_chapter_views(uuid,text,integer,uuid,date,text,text) restrict;

drop table private.regional_chapter_visits restrict;

do $review$
declare
  affected integer;
begin
  delete from private.account_lifecycle_manifest
  where schema_name = 'private' and table_name = 'regional_chapter_visits' and user_column in ('author_id');
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'unexpected account lifecycle manifest' using errcode = '55000';
  end if;
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'private', 'regional_chapter_visits', 'a00_case_graph_lock'),
    ('trigger', 'private', 'regional_chapter_visits', 'z99_case_graph_keys')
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

-- Rollback for supabase/migrations/20261221067154_shared_demo_civic_practice_refusal.sql (#16384).
-- Takes the guard off the seven Civic tables and nothing else; the guard and its
-- nine older tables stay. What a demo visitor types under Civic action would then
-- be saved again by whatever client does not keep it as practice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or (select pg_catalog.count(*) from pg_catalog.pg_trigger t
         join pg_catalog.pg_class c on c.oid = t.tgrelid
         where t.tgname = 'a01_guard_shared_demo_practice_write' and not t.tgisinternal and t.tgenabled = 'O'
           and c.relnamespace = 'public'::regnamespace and c.relname like 'civic\_%'
           and t.tgfoid = 'private.guard_shared_demo_practice_write()'::regprocedure) <> 7 then
    raise exception 'unexpected Civic guard or lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

drop trigger a01_guard_shared_demo_practice_write on public.civic_member_addresses restrict;
drop trigger a01_guard_shared_demo_practice_write on public.civic_member_messages restrict;
drop trigger a01_guard_shared_demo_practice_write on public.civic_local_flags restrict;
drop trigger a01_guard_shared_demo_practice_write on public.civic_official_ratings restrict;
drop trigger a01_guard_shared_demo_practice_write on public.civic_local_jurisdictions restrict;
drop trigger a01_guard_shared_demo_practice_write on public.civic_local_officials restrict;
drop trigger a01_guard_shared_demo_practice_write on public.civic_campaigns restrict;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'civic_member_addresses', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'civic_member_messages', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'civic_local_flags', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'civic_official_ratings', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'civic_local_jurisdictions', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'civic_local_officials', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'civic_campaigns', 'a01_guard_shared_demo_practice_write')
  );
  get diagnostics removed = row_count;
  if removed <> 7 then
    raise exception 'incomplete shared demo Civic guard reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;

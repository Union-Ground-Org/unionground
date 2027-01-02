-- Shared demo civic practice refusal.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('private.guard_shared_demo_practice_write()')
      and p.prosecdef and pg_catalog.md5(p.prosrc) = '056fecec5cee137cf1e8e346e0b14da9'
  ) then
    raise exception 'missing or unreviewed shared demo practice guard' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed predecessor in lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_member_addresses
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_member_messages
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_local_flags
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_official_ratings
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_local_jurisdictions
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_local_officials
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.civic_campaigns
for each row execute function private.guard_shared_demo_practice_write();

-- The review rows of the seven triggers above, with the hashes
-- private.account_lifecycle_trigger_surface() gives them, taken directly, so the
-- seven tables are not closed to writes while that function reads the whole
-- site. The inventory is checked above, before any lock; the database test
-- compares these rows with the function's own.
do $review$
declare
  added integer;
begin
  insert into private.account_lifecycle_trigger_review
    (kind, schema_name, table_name, object_name, definition_hash)
  select 'trigger', n.nspname::text, c.relname::text, t.tgname::text,
    pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text)
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid = t.tgrelid
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal and t.tgfoid = 'private.guard_shared_demo_practice_write()'::regprocedure
    and n.nspname = 'public' and c.relname like 'civic\_%';
  get diagnostics added = row_count;
  if added <> 7 then
    raise exception 'incomplete shared demo Civic trigger review' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

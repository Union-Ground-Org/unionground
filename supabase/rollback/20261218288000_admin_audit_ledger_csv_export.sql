-- Rollback for supabase/migrations/20261218288000_admin_audit_ledger_csv_export.sql
-- (REQ-UNIONGROUND-ADMIN-AUDIT-LEDGER-EXPORT-20261218, #14684).
--
-- Not a migration: it is never applied by the migration line. It refuses
-- unless the export is exactly what the migration installed, then drops the
-- export, its fresh second-factor helper and its row function. The on-screen
-- reader was never changed. The ledger's metadata keys keep fromDay and toDay:
-- the ledger is append-only, and the export rows already written carry them.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.export_organization_audit_ledger(uuid,date,date,text)'::regprocedure))
    is distinct from '3d7bbaa8ced3e1d1f82c7510d7337504' then
    raise exception 'unexpected definition: public.export_organization_audit_ledger(uuid,date,date,text)' using errcode = '55000';
  end if;
end;
$guard$;

drop function public.export_organization_audit_ledger(uuid, date, date, text);
drop function private.recent_second_factor_satisfied();
drop function private.organization_audit_ledger_items(uuid, timestamptz, timestamptz, integer);

-- The same lifecycle review check the forward migration makes before it commits.
do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;

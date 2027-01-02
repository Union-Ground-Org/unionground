-- Rollback for supabase/migrations/20261221017000_shared_demo_member_intake_practice_refusal.sql (#15378).
-- It lets pages and phone builds loaded before the website change store shared
-- demo reports again, so it is never part of a website rollback.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or not exists (
       select 1 from pg_catalog.pg_trigger
       where tgrelid = 'public.member_intake_reports'::regclass
         and tgname = 'a01_guard_shared_demo_member_intake'
         and tgfoid = 'private.guard_shared_demo_member_intake()'::regprocedure
         and tgtype = 7 and tgenabled = 'O' and not tgisinternal
     ) then
    raise exception 'unexpected guard or lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

drop trigger a01_guard_shared_demo_member_intake on public.member_intake_reports restrict;
drop function private.guard_shared_demo_member_intake() restrict;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'member_intake_reports', 'a01_guard_shared_demo_member_intake'),
    ('function', 'private', '', 'guard_shared_demo_member_intake()')
  );
  get diagnostics removed = row_count;
  if removed <> 2 or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete intake guard reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;

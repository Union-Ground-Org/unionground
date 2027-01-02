-- Rollback for supabase/migrations/20261221067073_shared_demo_notice_and_people_practice_refusal.sql (#16055).
-- Removes the guard and nothing else. A demo visitor's notice or People change
-- would then be saved again by whatever client does not keep it as practice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or (select pg_catalog.count(*) from pg_catalog.pg_trigger t
         where t.tgname = 'a01_guard_shared_demo_practice_write' and not t.tgisinternal and t.tgenabled = 'O'
           and t.tgfoid = 'private.guard_shared_demo_practice_write()'::regprocedure) <> 9 then
    raise exception 'unexpected guard or lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

drop trigger a01_guard_shared_demo_practice_write on public.member_broadcasts restrict;
drop trigger a01_guard_shared_demo_practice_write on private.engagement_follow_ups restrict;
drop trigger a01_guard_shared_demo_practice_write on public.chapters restrict;
drop trigger a01_guard_shared_demo_practice_write on private.coordinator_people_lists restrict;
drop trigger a01_guard_shared_demo_practice_write on private.coordinator_people_stages restrict;
drop trigger a01_guard_shared_demo_practice_write on private.coordinator_people_current restrict;
drop trigger a01_guard_shared_demo_practice_write on private.coordinator_people_archive_holds restrict;
drop trigger a01_guard_shared_demo_practice_write on private.coordinator_people_archive_policies restrict;
drop trigger a01_guard_shared_demo_practice_write on private.organization_groups restrict;
drop function private.guard_shared_demo_practice_write() restrict;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'member_broadcasts', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'engagement_follow_ups', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'public', 'chapters', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'coordinator_people_lists', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'coordinator_people_stages', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'coordinator_people_current', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'coordinator_people_archive_holds', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'coordinator_people_archive_policies', 'a01_guard_shared_demo_practice_write'),
    ('trigger', 'private', 'organization_groups', 'a01_guard_shared_demo_practice_write'),
    ('function', 'private', '', 'guard_shared_demo_practice_write()')
  );
  get diagnostics removed = row_count;
  if removed <> 10 then
    raise exception 'incomplete shared demo practice guard reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;

-- Rollback for supabase/migrations/20261221029000_workplace_issue_tracker_on_by_default.sql (#14666).
-- The tracker reads off again for every organization that stored no value of
-- its own; stored values and every issue stay. The demo guard goes too, and an
-- administrator, the demo's too, can store a released switch as on at any
-- time. So it refuses unless the switch is held with no date: hold it first
-- (docs/contracts/staged-feature-releases.md).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $default_off$
declare
  before jsonb;
  after jsonb;
  changed integer;
begin
  select pg_catalog.to_jsonb(d) into before from public.platform_setting_definitions d
    where d.key = 'features.steward.workplace_issues' for update;
  if before is null or before -> 'default_value' is distinct from 'true'::jsonb then
    raise exception 'unexpected workplace issue tracker default: %', before -> 'default_value' using errcode = '55000';
  end if;
  if before ->> 'release_at' is distinct from 'infinity' then
    raise exception 'hold the workplace issue tracker with no date before this rollback' using errcode = '55000';
  end if;
  update public.platform_setting_definitions set default_value = 'false'::jsonb
    where key = 'features.steward.workplace_issues' and default_value = 'true'::jsonb;
  get diagnostics changed = row_count;
  select pg_catalog.to_jsonb(d) into after from public.platform_setting_definitions d
    where d.key = 'features.steward.workplace_issues';
  if changed <> 1 or after is distinct from before || '{"default_value": false}'::jsonb then
    raise exception 'the workplace issue tracker default changed more than its value' using errcode = '55000';
  end if;
end;
$default_off$;

do $preflight$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or (select pg_catalog.count(*) from pg_catalog.pg_trigger t
         where t.tgname = 'a01_guard_shared_demo_workplace_issue' and not t.tgisinternal
           and t.tgrelid in ('private.chapter_workplace_issues'::regclass, 'private.chapter_workplace_issue_members'::regclass,
             'private.chapter_workplace_issue_events'::regclass)
           and t.tgfoid = 'private.guard_shared_demo_workplace_issue()'::regprocedure
           and t.tgtype = 31 and t.tgenabled = 'O') <> 3 then
    raise exception 'unexpected guard or lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

drop trigger a01_guard_shared_demo_workplace_issue on private.chapter_workplace_issues restrict;
drop trigger a01_guard_shared_demo_workplace_issue on private.chapter_workplace_issue_members restrict;
drop trigger a01_guard_shared_demo_workplace_issue on private.chapter_workplace_issue_events restrict;
drop function private.guard_shared_demo_workplace_issue() restrict;

do $review$
declare
  removed integer;
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'private', 'chapter_workplace_issues', 'a01_guard_shared_demo_workplace_issue'),
    ('trigger', 'private', 'chapter_workplace_issue_members', 'a01_guard_shared_demo_workplace_issue'),
    ('trigger', 'private', 'chapter_workplace_issue_events', 'a01_guard_shared_demo_workplace_issue'),
    ('function', 'private', '', 'guard_shared_demo_workplace_issue()')
  );
  get diagnostics removed = row_count;
  if removed <> 4 or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete workplace issue guard reversal' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;

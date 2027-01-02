-- REQ-UNIONGROUND-STEWARD-ISSUE-TRACKER-20261218 (#14666).
--
-- Owner decision, Dec 23, 2026, 1A: the Steward workplace issue tracker is on.
--
-- 1. features.steward.workplace_issues gets the default true. Its hold is
--    operator data and is released separately; until then every organization
--    still reads off. An organization that stored its own value keeps it, and
--    an administrator can still turn the tracker off.
-- 2. The public demo signs every visitor into shared SAMPLE persona accounts.
--    The website keeps a visitor's tracker writes as practice, but the phone
--    apps send them, and no server guard refused them: the next visitor would
--    have read a stranger's issue. private.guard_shared_demo_workplace_issue,
--    a BEFORE row trigger on the tracker's three tables, refuses a write from
--    a shared persona's own session with 42501 and hint
--    shared-demo-practice-only, which both clients show as Practice only. It
--    judges the signed-in caller. Reads, every ordinary account and the
--    operator maintenance setting are unchanged. What a foreign key clears on
--    an issue when its unit, grievance, task, report or person goes is no
--    tracker write and passes, so a demo Admin can still archive a unit.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('private.is_shared_demo_persona_user(uuid)')
      and p.prosecdef and pg_catalog.md5(p.prosrc) = '1bb9e72ba4c6b6eca25151f5789603e3'
  ) then
    raise exception 'missing or unreviewed shared persona predicate' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed predecessor in lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

create function private.guard_shared_demo_workplace_issue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $guard$
declare
  -- The columns a foreign key empties (on delete set null) on the three tables.
  links constant text[] := array['worksite_unit_id', 'case_id', 'task_id', 'source_intake_report_id',
    'logged_by', 'closed_by', 'added_by', 'actor_id', 'member_id'];
begin
  -- A foreign key's own update runs inside its trigger, one level deeper than
  -- any function's write, and only empties links.
  if tg_op = 'UPDATE' and pg_catalog.pg_trigger_depth() > 1
     and pg_catalog.to_jsonb(new) - links = pg_catalog.to_jsonb(old) - links
     and not exists (select 1 from pg_catalog.unnest(links) link
       where pg_catalog.to_jsonb(new) ->> link is not null
         and pg_catalog.to_jsonb(new) -> link is distinct from pg_catalog.to_jsonb(old) -> link) then
    return new;
  end if;
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') <> 'on'
     and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'shared demo workplace issues are practice only'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$guard$;
revoke all on function private.guard_shared_demo_workplace_issue()
  from public, anon, authenticated, service_role;
comment on function private.guard_shared_demo_workplace_issue() is
  'Refuses a workplace issue write from a shared SAMPLE persona''s session with 42501 shared-demo-practice-only; operator maintenance is the seed escape hatch (#14666).';

create trigger a01_guard_shared_demo_workplace_issue
before insert or update or delete on private.chapter_workplace_issues
for each row execute function private.guard_shared_demo_workplace_issue();
create trigger a01_guard_shared_demo_workplace_issue
before insert or update or delete on private.chapter_workplace_issue_members
for each row execute function private.guard_shared_demo_workplace_issue();
create trigger a01_guard_shared_demo_workplace_issue
before insert or update or delete on private.chapter_workplace_issue_events
for each row execute function private.guard_shared_demo_workplace_issue();

-- Review only the four objects created above. No upsert of predecessor receipts.
do $review$
declare
  added integer;
begin
  insert into private.account_lifecycle_trigger_review
    (kind, schema_name, table_name, object_name, definition_hash)
  select kind, schema_name, table_name, object_name, definition_hash
  from private.account_lifecycle_trigger_surface()
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'private', 'chapter_workplace_issues', 'a01_guard_shared_demo_workplace_issue'),
    ('trigger', 'private', 'chapter_workplace_issue_members', 'a01_guard_shared_demo_workplace_issue'),
    ('trigger', 'private', 'chapter_workplace_issue_events', 'a01_guard_shared_demo_workplace_issue'),
    ('function', 'private', '', 'guard_shared_demo_workplace_issue()')
  );
  get diagnostics added = row_count;
  if added <> 4 or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete workplace issue trigger review' using errcode = '55000';
  end if;
end;
$review$;

-- The default, last: nothing reads on before the guard is in place.
do $default_on$
declare
  before jsonb;
  after jsonb;
  changed integer;
begin
  select pg_catalog.to_jsonb(d) into before from public.platform_setting_definitions d
    where d.key = 'features.steward.workplace_issues' for update;
  if before is null or before -> 'value_kind' is distinct from '"boolean"'::jsonb
     or before -> 'default_value' is distinct from 'false'::jsonb then
    raise exception 'unexpected workplace issue tracker default: %', before -> 'default_value' using errcode = '55000';
  end if;
  update public.platform_setting_definitions set default_value = 'true'::jsonb
    where key = 'features.steward.workplace_issues' and default_value = 'false'::jsonb;
  get diagnostics changed = row_count;
  select pg_catalog.to_jsonb(d) into after from public.platform_setting_definitions d
    where d.key = 'features.steward.workplace_issues';
  if changed <> 1 or after is distinct from before || '{"default_value": true}'::jsonb then
    raise exception 'the workplace issue tracker default changed more than its value' using errcode = '55000';
  end if;
end;
$default_on$;

notify pgrst, 'reload schema';
commit;

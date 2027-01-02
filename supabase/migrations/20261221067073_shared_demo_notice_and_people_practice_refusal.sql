-- Shared demo notice and people practice refusal.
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

create function private.guard_shared_demo_practice_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $guard$
begin
  -- What a foreign key or another table's trigger clears or carries along is
  -- no notice or People write of its own; a new row always is.
  if tg_op <> 'INSERT' and pg_catalog.pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') <> 'on'
     and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'shared demo notices, People lists and group moves are practice only'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$guard$;
revoke all on function private.guard_shared_demo_practice_write()
  from public, anon, authenticated, service_role;
comment on function private.guard_shared_demo_practice_write() is
  'Refuses a notice, prepared announcement, notice colour, People list or group move from a shared SAMPLE persona''s session with 42501 shared-demo-practice-only; operator maintenance is the seed escape hatch (#16055).';

create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on public.member_broadcasts
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before update of state on private.engagement_follow_ups
for each row when (old.kind = 'announcement_draft' and old.state = 'draft' and new.state is distinct from old.state)
execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before update of notice_glow on public.chapters
for each row when (old.notice_glow is distinct from new.notice_glow)
execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.coordinator_people_lists
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.coordinator_people_stages
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.coordinator_people_current
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.coordinator_people_archive_holds
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before insert or update or delete on private.coordinator_people_archive_policies
for each row execute function private.guard_shared_demo_practice_write();
create trigger a01_guard_shared_demo_practice_write
before update of parent_id on private.organization_groups
for each row when (old.parent_id is distinct from new.parent_id)
execute function private.guard_shared_demo_practice_write();

-- The review rows of the 10 objects created above, with the hashes
-- private.account_lifecycle_trigger_surface() gives them, taken directly: that
-- function reads every trigger and function of the site, and a second reading
-- here would keep the nine tables closed to writes for as long as it takes. The
-- whole inventory is checked above, before any lock, and by the read after the
-- apply; the database test compares these rows with the function's own.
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
  union all
  select 'function', 'private', '', p.proname::text || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')',
    pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p where p.oid = 'private.guard_shared_demo_practice_write()'::regprocedure;
  get diagnostics added = row_count;
  if added <> 10 then
    raise exception 'incomplete shared demo practice trigger review' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

-- Chapter keeps an admin.
begin;
set local lock_timeout = '5s';

create or replace function private.guard_chapter_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  chapter text;
  holder uuid;
  was_live boolean;
begin
  chapter := old.chapter_id;
  holder := old.user_id;
  if tg_table_name = 'member_role_chapters' then
    if old.role <> 'admin' then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.role = 'admin' and new.user_id = old.user_id and new.chapter_id = old.chapter_id then
      return null;
    end if;
  else
    if old.status <> 'active' then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.status = 'active' and new.user_id = old.user_id and new.chapter_id = old.chapter_id then
      return null;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chapter-last-admin:' || chapter, 509));

  -- A chapter being removed, or an account being deleted, leaves no chapter
  -- without an Admin behind.
  if not exists (select 1 from public.chapters c where c.id = chapter) then
    return null;
  end if;
  if not exists (select 1 from auth.users u where u.id = holder) then
    return null;
  end if;

  if tg_table_name = 'member_role_chapters' then
    -- Live when the transaction began: an active membership, one revoked in
    -- this transaction, or one removed in it (no row left to read).
    select coalesce(pg_catalog.bool_or(m.status = 'active' or m.revoked_at >= pg_catalog.transaction_timestamp()), true)
    into was_live
    from public.member_chapter_memberships m
    where m.user_id = holder and m.chapter_id = chapter;
  else
    -- An ended membership whose Admin row is gone is checked by that row's
    -- own trigger.
    was_live := exists (
      select 1 from public.member_role_chapters r
      where r.user_id = holder and r.chapter_id = chapter and r.role = 'admin');
  end if;
  if not was_live then
    return null;
  end if;

  if exists (
    select 1
    from public.member_role_chapters r
    join public.member_chapter_memberships m
      on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
    where r.chapter_id = chapter and r.role = 'admin'
  ) then
    return null;
  end if;

  raise exception 'cannot remove the last chapter admin'
    using errcode = '23514',
          hint = 'Make another member of this chapter an Admin first.';
end;
end;
$function$;
revoke all on function private.guard_chapter_last_admin() from public, anon, authenticated, service_role;

create constraint trigger z97_chapter_keeps_an_admin
after update or delete on public.member_role_chapters
deferrable initially deferred
for each row execute function private.guard_chapter_last_admin();

create constraint trigger z97_chapter_keeps_an_admin
after update or delete on public.member_chapter_memberships
deferrable initially deferred
for each row execute function private.guard_chapter_last_admin();

-- Review the new triggers and their function; an unreviewed dependency
-- blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and object_name = 'z97_chapter_keeps_an_admin' and (schema_name, table_name) in (
        ('public', 'member_role_chapters'),
        ('public', 'member_chapter_memberships')))
   or (kind = 'function' and schema_name = 'private' and object_name = 'guard_chapter_last_admin()')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_chapter_keeps_an_admin_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the chapter last-admin guard: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_chapter_keeps_an_admin_lifecycle$;

commit;

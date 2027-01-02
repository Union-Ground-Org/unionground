-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491), slice S2
-- follow-up (tooling ledger 1367): the five P2 and P3 findings of the #13485 gate,
-- shipped after that head merged unchanged under the Dec 1, 2026 ruling.
--
-- 1. (r1o1, r2o1, r4o3; #13718 r2s2) Only a restored unit gets back its own
--    group. When a unit row goes and its group stays (a group or a Steward
--    root hangs off it), private.organization_group_archived_units keeps which
--    group was that unit's. A unit inserted under that id (restore_chapter_unit
--    re-inserts the archived id) relinks exactly that group. Nothing is adopted
--    by name any more: a brand-new unit with the same name gets a fresh group,
--    and two archived units with one name each keep their own.
-- 2. (r1o2, r3o2, r4o1, r5o2, r6o1) Removing a group removes its members'
--    unit memberships with its placements. A BEFORE DELETE trigger deletes the
--    group's own placements while its chapter or unit link can still be read,
--    so the projection removes the matching private.chapter_unit_members rows;
--    the cascade used to run after the group was gone and left them behind.
-- 3. (r1o3, r3o3, r6o3) A placement's chapter always matches its group's. A
--    deferred check at commit refuses a placement whose chapter differs from
--    the chapter its group sits in, however the chapter column was changed
--    (directly, or by the membership key's cascade).
-- 4. (r2o2, r3o4, r5o4) A group that stops standing for its unit or chapter
--    removes the matching unit memberships of the people placed directly in it
--    (the chapter's default unit for a chapter group), read from the link it
--    had, before it removes their placements.
-- 5. (r4o2, r5o5, r6o4) A unit membership becomes a placement in the
--    organization of the group it maps to, not the unit row's organization,
--    which can differ after an operator moves a chapter between organizations.
--    The group is found by its link to that unit (or, for a default unit, to
--    its chapter), never by its id alone, which another organization may reuse
--    (#13718 r1s1). The release of a unit membership finds its group the same
--    way, and private.organization_group_legacy_unit finds a chapter group's
--    default unit through the chapter alone, so a placement or group removed in
--    that moved state also removes the unit membership (#13718 r1s2).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
declare
  expected constant jsonb := '{
    "private.mirror_unit_organization_group()": "25f15fce961b9a736095709779028179",
    "private.place_chapter_unit_member()": "9646359a0000c013833553b5e46cdd87",
    "private.rehome_organization_group_members()": "16767ba106e5c132f0af6f550fa62909",
    "private.organization_group_legacy_unit(uuid,uuid)": "0022460b95c42ec22f120b26a4c76214"
  }';
  fn text;
begin
  for fn in select pg_catalog.jsonb_object_keys(expected) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = fn::pg_catalog.regprocedure)
        is distinct from expected ->> fn then
      raise exception 'unreviewed predecessor: %', fn using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- 1. A removed unit's surviving group is remembered; only that unit, restored
-- under its own id, gets it back.
create table private.organization_group_archived_units (
  unit_id uuid primary key,
  organization_id uuid not null,
  group_id uuid not null,
  archived_at timestamptz not null default pg_catalog.now(),
  constraint organization_group_archived_units_group_fkey foreign key (organization_id, group_id)
    references private.organization_groups(organization_id, id) on delete cascade
);
create index organization_group_archived_units_group_idx on private.organization_group_archived_units(organization_id, group_id);
alter table private.organization_group_archived_units enable row level security;
alter table private.organization_group_archived_units force row level security;
revoke all on table private.organization_group_archived_units from public, anon, authenticated, service_role;
comment on table private.organization_group_archived_units is
  '#9491 S2 follow-up: which group was a removed unit''s, kept while that group stays. A unit inserted under the same id (a restore) relinks exactly that group. Written only by private.remember_unit_organization_group and private.mirror_unit_organization_group.';
create trigger a00_case_graph_lock before insert or update or delete on private.organization_group_archived_units
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.organization_group_archived_units
for each row execute function private.lock_case_graph_row_keys('', '');

-- Runs before organization_group_prune (triggers fire in name order). When the
-- prune removes the group, the remembered row goes with it by cascade.
create function private.remember_unit_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  insert into private.organization_group_archived_units (unit_id, organization_id, group_id)
  select old.id, g.organization_id, g.id
  from private.organization_groups g
  where g.unit_id = old.id and g.organization_id = old.organization_id
  on conflict (unit_id) do update
    set organization_id = excluded.organization_id, group_id = excluded.group_id, archived_at = pg_catalog.now();
  return old;
end;
$function$;
revoke all on function private.remember_unit_organization_group() from public, anon, authenticated, service_role;
create trigger organization_group_archive_link
before delete on private.chapter_units
for each row execute function private.remember_unit_organization_group();

create or replace function private.mirror_unit_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op = 'INSERT' then
    update private.organization_groups g set unit_id = new.id
    from private.organization_group_archived_units a
    where a.unit_id = new.id and g.organization_id = a.organization_id and g.id = a.group_id
      and g.organization_id = new.organization_id and g.unit_id is null and g.chapter_id is null;
    delete from private.organization_group_archived_units a where a.unit_id = new.id;
  end if;
  perform private.sync_unit_organization_group(new.id, false);
  return null;
end;
$function$;
revoke all on function private.mirror_unit_organization_group() from public, anon, authenticated, service_role;

-- 2. A removed group takes its members' unit memberships with its placements.
create function private.release_organization_group_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  delete from private.organization_group_members m
  where m.organization_id = old.organization_id and m.group_id = old.id;
  return old;
end;
$function$;
revoke all on function private.release_organization_group_members() from public, anon, authenticated, service_role;
create trigger a02_organization_group_member_release
before delete on private.organization_groups
for each row execute function private.release_organization_group_members();

-- 3. A placement's chapter is its group's chapter, checked at commit.
create function private.check_organization_group_member_chapter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  current_chapter text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  select m.chapter_id into current_chapter
  from private.organization_group_members m
  where m.organization_id = new.organization_id and m.group_id = new.group_id and m.user_id = new.user_id;
  if found and current_chapter is distinct from private.organization_group_chapter(new.organization_id, new.group_id) then
    raise exception 'a placement''s chapter must be the chapter its group sits in' using errcode = '23514';
  end if;
  return null;
end;
$function$;
revoke all on function private.check_organization_group_member_chapter() from public, anon, authenticated, service_role;
create constraint trigger z98_organization_group_member_chapter
after insert or update on private.organization_group_members
deferrable initially deferred
for each row execute function private.check_organization_group_member_chapter();

-- 5. A chapter group's default unit is found through the chapter alone (the
-- unit row can still carry the chapter's old organization after a move).
create or replace function private.organization_group_legacy_unit(p_organization_id uuid, p_group_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $function$
  select coalesce(g.unit_id, (
    select u.id from private.chapter_units u
    where u.chapter_id = g.chapter_id and u.is_default))
  from private.organization_groups g
  where g.organization_id = p_organization_id and g.id = p_group_id;
$function$;
revoke all on function private.organization_group_legacy_unit(uuid, uuid) from public, anon, authenticated, service_role;

-- 4 and 5. Group relinks and unit-membership writes.
create or replace function private.place_chapter_unit_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  unit_group uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op <> 'INSERT' and (tg_op = 'DELETE' or (old.unit_id, old.user_id) is distinct from (new.unit_id, new.user_id)) then
    delete from private.organization_group_members m
    using private.chapter_units u, private.organization_groups g
    where u.id = old.unit_id
      and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
      and m.organization_id = g.organization_id and m.group_id = g.id and m.user_id = old.user_id;
  end if;
  if tg_op <> 'DELETE' then
    unit_group := private.chapter_unit_organization_group(new.unit_id);
    if unit_group is not null then
      insert into private.organization_group_members as m (organization_id, group_id, user_id, chapter_id)
      select g.organization_id, g.id, new.user_id, new.chapter_id
      from private.organization_groups g
      join private.chapter_units u on u.id = new.unit_id
      where g.id = unit_group
        and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
      on conflict (organization_id, group_id, user_id) do update
        set chapter_id = private.organization_group_chapter(m.organization_id, m.group_id)
        where m.chapter_id is distinct from private.organization_group_chapter(m.organization_id, m.group_id);
    end if;
  end if;
  return null;
end;
$function$;
revoke all on function private.place_chapter_unit_member() from public, anon, authenticated, service_role;

create or replace function private.rehome_organization_group_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  linked boolean;
  former_unit uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op = 'INSERT' then
    linked := new.unit_id is not null or new.chapter_id is not null;
  else
    linked := (new.unit_id is not null and new.unit_id is distinct from old.unit_id)
      or (new.chapter_id is not null and new.chapter_id is distinct from old.chapter_id);
  end if;
  if linked then
    insert into private.chapter_unit_members(unit_id, chapter_id, user_id)
    select u.id, u.chapter_id, m.user_id
    from private.organization_group_members m
    join private.chapter_units u on u.id = private.organization_group_legacy_unit(m.organization_id, m.group_id)
    where m.organization_id = new.organization_id and m.group_id = new.id
    on conflict do nothing;
    insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id)
    select new.organization_id, new.id, m.user_id, m.chapter_id
    from private.chapter_unit_members m
    where m.unit_id = private.organization_group_legacy_unit(new.organization_id, new.id)
    on conflict do nothing;
  end if;
  if tg_op = 'INSERT' then
    return null;
  end if;
  -- A group that stops standing for its unit or chapter (the unit or chapter
  -- went, or moved to another organization) keeps nobody placed directly in
  -- it: those placements were that unit's or chapter's memberships, and the
  -- memberships go with them (read from the link the group had).
  if (old.unit_id is not null and new.unit_id is null) or (old.chapter_id is not null and new.chapter_id is null) then
    if old.unit_id is not null and new.unit_id is null then
      former_unit := old.unit_id;
    else
      select u.id into former_unit from private.chapter_units u where u.chapter_id = old.chapter_id and u.is_default;
    end if;
    if former_unit is not null then
      delete from private.chapter_unit_members cm
      using private.organization_group_members m
      where cm.unit_id = former_unit and cm.user_id = m.user_id
        and m.organization_id = new.organization_id and m.group_id = new.id;
    end if;
    delete from private.organization_group_members m
    where m.organization_id = new.organization_id and m.group_id = new.id;
  end if;
  with recursive subtree as (
    select new.id as id, 0 as depth
    union all
    select g.id, subtree.depth + 1
    from subtree
    join private.organization_groups g on g.organization_id = new.organization_id and g.parent_id = subtree.id
    where subtree.depth < 64
  ), placed as (
    select m.group_id, m.user_id, private.organization_group_chapter(new.organization_id, m.group_id) as chapter_id
    from private.organization_group_members m
    join subtree on subtree.id = m.group_id
    where m.organization_id = new.organization_id
  ), released as (
    delete from private.organization_group_members m
    using placed
    where placed.chapter_id is null and m.organization_id = new.organization_id
      and m.group_id = placed.group_id and m.user_id = placed.user_id
    returning m.group_id
  )
  update private.organization_group_members m
  set chapter_id = placed.chapter_id
  from placed
  where placed.chapter_id is not null and m.organization_id = new.organization_id
    and m.group_id = placed.group_id and m.user_id = placed.user_id
    and m.chapter_id is distinct from placed.chapter_id;
  return null;
end;
$function$;
revoke all on function private.rehome_organization_group_members() from public, anon, authenticated, service_role;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and table_name in ('organization_groups', 'organization_group_members')
    and object_name in ('a02_organization_group_member_release', 'z98_organization_group_member_chapter'))
  or (kind = 'trigger' and table_name = 'chapter_units' and object_name = 'organization_group_archive_link')
  or (kind = 'trigger' and table_name = 'organization_group_archived_units')
  or (kind = 'function' and schema_name = 'private' and object_name ~ ('^(mirror_unit_organization_group'
    || '|release_organization_group_members|check_organization_group_member_chapter'
    || '|remember_unit_organization_group|organization_group_legacy_unit'
    || '|place_chapter_unit_member|rehome_organization_group_members)\('))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

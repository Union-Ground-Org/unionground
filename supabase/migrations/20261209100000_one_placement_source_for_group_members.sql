-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491), slice S2.
-- Where a person sits is stored once, in private.organization_group_members:
-- one row per group a person is placed in. A placement in a unit's group is
-- that unit's membership; a placement in a chapter's group is the chapter's
-- "all members" default unit (the S1 bridge gives a default unit no group of
-- its own). private.chapter_unit_members is kept equal to those placements by
-- trigger, so every legacy reader answers exactly as before. Writes that still
-- name a unit (the access workspace, invitation acceptance, the seed) land in
-- the placement table through the same triggers. A placement must sit inside
-- a chapter the person holds a chapter membership row for. No reader changes.
--
-- Also from the S1 final (P3): a unit restored under its archived id now
-- adopts the same-name group its archive left behind instead of adding a
-- second sibling group with that name.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.mirror_unit_organization_group()'::pg_catalog.regprocedure)
      is distinct from 'e201942572b8947b44d9ccc2db8cfd27'
  then
    raise exception 'unreviewed predecessor: private.mirror_unit_organization_group()'
      using errcode = '55000';
  end if;
end;
$predecessor$;

create table private.organization_group_members (
  organization_id uuid not null,
  group_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  chapter_id text not null,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (organization_id, group_id, user_id),
  constraint organization_group_members_group_fkey foreign key (organization_id, group_id)
    references private.organization_groups(organization_id, id) on delete cascade,
  constraint organization_group_members_membership_fkey foreign key (user_id, chapter_id)
    references public.member_chapter_memberships(user_id, chapter_id) on update cascade on delete cascade
);
create index organization_group_members_user_idx on private.organization_group_members(user_id, chapter_id);
alter table private.organization_group_members enable row level security;
alter table private.organization_group_members force row level security;
revoke all on table private.organization_group_members from public, anon, authenticated, service_role;
comment on table private.organization_group_members is
  'REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122: where each person sits in the group tree, stored once. private.chapter_unit_members is kept equal to the placements in unit and chapter groups by trigger.';
comment on column private.organization_group_members.chapter_id is
  'The chapter the group sits in (its own chapter link, or the nearest above it), set by private.place_organization_group_member; the person must hold a chapter membership row there.';

create trigger a00_case_graph_lock before insert or update or delete on private.organization_group_members
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.organization_group_members
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values ('private', 'organization_group_members', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Placement source. Every placement in a unit or chapter group is also a private.chapter_unit_members row, which the subject already exports; no other placement has a writer yet. Removed with the account or the chapter membership.');

-- The chapter a group sits in: its own chapter link, its unit's chapter, or
-- the nearest such link above it. Null above every chapter.
create function private.organization_group_chapter(p_organization_id uuid, p_group_id uuid)
returns text
language sql
stable
set search_path = ''
as $function$
  with recursive chain as (
    select g.parent_id, g.chapter_id, g.unit_id, 0 as depth
    from private.organization_groups g
    where g.organization_id = p_organization_id and g.id = p_group_id
    union all
    select g.parent_id, g.chapter_id, g.unit_id, chain.depth + 1
    from chain
    join private.organization_groups g on g.organization_id = p_organization_id and g.id = chain.parent_id
    where chain.chapter_id is null and chain.unit_id is null and chain.depth < 64
  )
  select coalesce(chain.chapter_id, u.chapter_id)
  from chain
  left join private.chapter_units u on u.organization_id = p_organization_id and u.id = chain.unit_id
  where chain.chapter_id is not null or chain.unit_id is not null
  order by chain.depth
  limit 1;
$function$;
revoke all on function private.organization_group_chapter(uuid, uuid) from public, anon, authenticated, service_role;

-- The legacy unit a group stands for: its own unit, or for a chapter's group
-- that chapter's default unit. Null for every other group.
create function private.organization_group_legacy_unit(p_organization_id uuid, p_group_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $function$
  select coalesce(g.unit_id, (
    select u.id from private.chapter_units u
    where u.organization_id = g.organization_id and u.chapter_id = g.chapter_id and u.is_default))
  from private.organization_groups g
  where g.organization_id = p_organization_id and g.id = p_group_id;
$function$;
revoke all on function private.organization_group_legacy_unit(uuid, uuid) from public, anon, authenticated, service_role;

-- The group a legacy unit stands for, made by the S1 mirror when it is missing.
create function private.chapter_unit_organization_group(p_unit_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  unit_row record;
  unit_group uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  select u.id, u.organization_id, u.chapter_id, u.is_default into unit_row
  from private.chapter_units u where u.id = p_unit_id;
  if not found then
    return null;
  end if;
  select g.id into unit_group from private.organization_groups g
  where g.organization_id = unit_row.organization_id
    and ((not unit_row.is_default and g.unit_id = unit_row.id)
      or (unit_row.is_default and g.chapter_id = unit_row.chapter_id));
  if unit_group is not null then
    return unit_group;
  end if;
  if unit_row.is_default then
    return private.sync_chapter_organization_group(unit_row.chapter_id, true);
  end if;
  return private.sync_unit_organization_group(unit_row.id, true);
end;
$function$;
revoke all on function private.chapter_unit_organization_group(uuid) from public, anon, authenticated, service_role;

-- A placement takes the chapter of the group it is in; above every chapter
-- (the root or a group beside the chapters) nobody is placed.
create function private.place_organization_group_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  new.chapter_id := private.organization_group_chapter(new.organization_id, new.group_id);
  if new.chapter_id is null then
    raise exception 'a person is placed only in a chapter, a unit or a group below one' using errcode = '23514';
  end if;
  return new;
end;
$function$;
revoke all on function private.place_organization_group_member() from public, anon, authenticated, service_role;

-- Keep private.chapter_unit_members equal to the placements in unit and
-- chapter groups.
create function private.project_organization_group_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  legacy_unit uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op <> 'INSERT' and (tg_op = 'DELETE'
      or (old.organization_id, old.group_id, old.user_id) is distinct from (new.organization_id, new.group_id, new.user_id)) then
    legacy_unit := private.organization_group_legacy_unit(old.organization_id, old.group_id);
    if legacy_unit is not null then
      delete from private.chapter_unit_members m where m.unit_id = legacy_unit and m.user_id = old.user_id;
    end if;
  end if;
  if tg_op <> 'DELETE' then
    legacy_unit := private.organization_group_legacy_unit(new.organization_id, new.group_id);
    if legacy_unit is not null then
      insert into private.chapter_unit_members(unit_id, chapter_id, user_id)
      select u.id, u.chapter_id, new.user_id from private.chapter_units u where u.id = legacy_unit
      on conflict do nothing;
    end if;
  end if;
  return null;
end;
$function$;
revoke all on function private.project_organization_group_member() from public, anon, authenticated, service_role;

-- A write that still names a unit (the access workspace, invitation
-- acceptance, the seed) is a placement in that unit's group. A unit moved to
-- another chapter carries its group, and its placements take the new chapter.
create function private.place_chapter_unit_member()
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
    where u.id = old.unit_id and g.organization_id = u.organization_id
      and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
      and m.organization_id = g.organization_id and m.group_id = g.id and m.user_id = old.user_id;
  end if;
  if tg_op <> 'DELETE' then
    unit_group := private.chapter_unit_organization_group(new.unit_id);
    if unit_group is not null then
      insert into private.organization_group_members as m (organization_id, group_id, user_id, chapter_id)
      select u.organization_id, unit_group, new.user_id, new.chapter_id
      from private.chapter_units u where u.id = new.unit_id
      on conflict (organization_id, group_id, user_id) do update
        set chapter_id = private.organization_group_chapter(m.organization_id, m.group_id)
        where m.chapter_id is distinct from private.organization_group_chapter(m.organization_id, m.group_id);
    end if;
  end if;
  return null;
end;
$function$;
revoke all on function private.place_chapter_unit_member() from public, anon, authenticated, service_role;

-- A group that moves, or gains or loses its chapter or unit link, re-reads
-- the chapter of every placement at or below it. A placement left above
-- every chapter goes. A group that gains a link (a new mirrored group, or an
-- adopted one) and the unit it stands for share their members both ways.
create function private.rehome_organization_group_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  linked boolean;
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
  -- it: those placements were that unit's or chapter's memberships.
  if (old.unit_id is not null and new.unit_id is null) or (old.chapter_id is not null and new.chapter_id is null) then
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

-- S1 final, P3: a unit restored under its archived id adopts the same-name
-- group its archive left behind (unlinked, because a group hangs below it)
-- instead of adding a second sibling group with that name.
create or replace function private.mirror_unit_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.sync_unit_organization_group(new.id, true);
  return null;
end;
$function$;
revoke all on function private.mirror_unit_organization_group() from public, anon, authenticated, service_role;

create trigger a01_organization_group_member_place
before insert or update of organization_id, group_id, user_id on private.organization_group_members
for each row execute function private.place_organization_group_member();
create trigger organization_group_member_project
after insert or update or delete on private.organization_group_members
for each row execute function private.project_organization_group_member();
create trigger organization_group_member_place
after insert or update or delete on private.chapter_unit_members
for each row execute function private.place_chapter_unit_member();
create trigger organization_group_member_rehome
after insert or update of parent_id, chapter_id, unit_id on private.organization_groups
for each row execute function private.rehome_organization_group_members();

-- Backfill: every unit membership today becomes a placement in its unit's
-- group (a default unit's in its chapter's group). The projection trigger
-- finds each legacy row already there.
insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id)
select g.organization_id, g.id, m.user_id, m.chapter_id
from private.chapter_unit_members m
join private.chapter_units u on u.id = m.unit_id and u.chapter_id = m.chapter_id
join private.organization_groups g on g.organization_id = u.organization_id
  and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
on conflict do nothing;

-- Both stores now say the same thing for every bridged unit.
do $parity$
declare
  missing_placements bigint;
  missing_memberships bigint;
begin
  select pg_catalog.count(*) into missing_placements
  from private.chapter_unit_members m
  join private.chapter_units u on u.id = m.unit_id
  join private.organization_groups g on g.organization_id = u.organization_id
    and ((not u.is_default and g.unit_id = u.id) or (u.is_default and g.chapter_id = u.chapter_id))
  where not exists (select 1 from private.organization_group_members p
    where p.organization_id = g.organization_id and p.group_id = g.id and p.user_id = m.user_id);
  select pg_catalog.count(*) into missing_memberships
  from private.organization_group_members p
  where private.organization_group_legacy_unit(p.organization_id, p.group_id) is not null
    and not exists (select 1 from private.chapter_unit_members m
      where m.unit_id = private.organization_group_legacy_unit(p.organization_id, p.group_id) and m.user_id = p.user_id);
  if missing_placements <> 0 or missing_memberships <> 0 then
    raise exception 'placement backfill out of step: % unit memberships without a placement, % placements without a unit membership',
      missing_placements, missing_memberships using errcode = '55000';
  end if;
end;
$parity$;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and table_name = 'organization_group_members')
  or (kind = 'trigger' and table_name in ('chapter_unit_members', 'organization_groups')
    and object_name in ('organization_group_member_place', 'organization_group_member_rehome'))
  or (kind = 'function' and schema_name = 'private' and object_name ~ ('^(mirror_unit_organization_group'
    || '|place_organization_group_member|project_organization_group_member|place_chapter_unit_member'
    || '|rehome_organization_group_members|chapter_unit_organization_group'
    || '|organization_group_chapter|organization_group_legacy_unit'
    || '|sync_unit_organization_group|sync_chapter_organization_group'
    || '|ensure_organization_group_root|organization_group_clean_name)\('))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

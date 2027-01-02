-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491), slice S1.
-- Today's chapters and units become groups at the same places in the group
-- tree: each union organization has one root group, each chapter is a group
-- under that root, and each unit or worksite is a group under its chapter's
-- group. A chapter's "all members" default unit is the chapter itself, so it
-- gets no group of its own. Existing groups in those places with the same
-- name (the SAMPLE fixture) are linked instead of duplicated. Triggers keep
-- new, renamed and moved chapters and units mirrored. No reader changes: who
-- can see or do what stays exactly as before.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.enforce_organization_group_parent()'::pg_catalog.regprocedure)
      is distinct from 'baa7a10fb26a05ce5c9b533cdb64172c'
  then
    raise exception 'unreviewed predecessor: private.enforce_organization_group_parent()'
      using errcode = '55000';
  end if;
end;
$predecessor$;

create unique index chapter_units_organization_id_key on private.chapter_units (organization_id, id);

alter table private.organization_groups
  add column chapter_id text,
  add column unit_id uuid,
  add constraint organization_groups_one_link check (chapter_id is null or unit_id is null),
  add constraint organization_groups_chapter_fkey foreign key (organization_id, chapter_id)
    references public.chapters (organization_id, id) on update cascade on delete set null (chapter_id),
  add constraint organization_groups_unit_fkey foreign key (organization_id, unit_id)
    references private.chapter_units (organization_id, id) on update cascade on delete set null (unit_id);
create unique index organization_groups_chapter_key on private.organization_groups (chapter_id) where chapter_id is not null;
create unique index organization_groups_unit_key on private.organization_groups (unit_id) where unit_id is not null;

comment on column private.organization_groups.chapter_id is
  'REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122: the chapter this group mirrors, kept by private.sync_chapter_organization_group. Null for groups an organization adds itself.';
comment on column private.organization_groups.unit_id is
  'REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122: the unit or worksite this group mirrors, kept by private.sync_unit_organization_group. A chapter''s default unit has no group; it is the chapter group.';

-- A group may move to another parent in its organization (a unit moving to
-- another chapter moves its group and everything below it). Its identity
-- stays fixed, and it can never move below itself.
create or replace function private.enforce_organization_group_parent()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and (new.organization_id, new.id) is distinct from (old.organization_id, old.id) then
    raise exception 'group identity is immutable' using errcode = '23514';
  end if;
  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) then
    if new.parent_id = new.id or not exists (
      select 1
      from private.organization_groups parent
      where parent.organization_id = new.organization_id and parent.id = new.parent_id
    ) then
      raise exception 'group parent must already exist in the organization' using errcode = '23503';
    end if;
    if exists (
      with recursive ancestors as (
        select parent.id, parent.parent_id
        from private.organization_groups parent
        where parent.organization_id = new.organization_id and parent.id = new.parent_id
        union
        select parent.id, parent.parent_id
        from ancestors child
        join private.organization_groups parent on parent.organization_id = new.organization_id and parent.id = child.parent_id
      )
      select 1 from ancestors where parent_id = new.id
    ) then
      raise exception 'group parent cannot descend from the group' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.enforce_organization_group_parent() from public, anon, authenticated, service_role;

create function private.organization_group_clean_name(p_name text, p_fallback text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    nullif(pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(
      pg_catalog.regexp_replace(coalesce(p_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 120)), ''),
    pg_catalog.btrim(pg_catalog.left(pg_catalog.btrim(
      pg_catalog.regexp_replace(coalesce(p_fallback, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 120)));
$function$;
revoke all on function private.organization_group_clean_name(text, text) from public, anon, authenticated, service_role;

create function private.ensure_organization_group_root(p_organization_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  root uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  select g.id into root from private.organization_groups g
  where g.organization_id = p_organization_id and g.parent_id is null;
  if root is not null then
    return root;
  end if;
  insert into private.organization_groups (organization_id, parent_id, name, kind)
  select o.id, null, private.organization_group_clean_name(o.name, o.slug), 'union'
  from public.organizations o
  where o.id = p_organization_id and o.kind = 'union'
  on conflict (organization_id) where parent_id is null do nothing
  returning id into root;
  if root is null then
    select g.id into root from private.organization_groups g
    where g.organization_id = p_organization_id and g.parent_id is null;
  end if;
  return root;
end;
$function$;
revoke all on function private.ensure_organization_group_root(uuid) from public, anon, authenticated, service_role;

create function private.sync_chapter_organization_group(p_chapter_id text, p_adopt boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  chapter_row record;
  clean_name text;
  root uuid;
  linked uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  select c.id, c.organization_id, c.name into chapter_row
  from public.chapters c
  join public.organizations o on o.id = c.organization_id and o.kind = 'union'
  where c.id = p_chapter_id;
  if not found then
    return null;
  end if;
  clean_name := private.organization_group_clean_name(chapter_row.name, chapter_row.id);
  select g.id into linked from private.organization_groups g where g.chapter_id = chapter_row.id;
  if linked is not null then
    update private.organization_groups g set name = clean_name
    where g.id = linked and g.organization_id = chapter_row.organization_id and g.name is distinct from clean_name;
    return linked;
  end if;
  root := private.ensure_organization_group_root(chapter_row.organization_id);
  if root is null then
    return null;
  end if;
  if p_adopt then
    select g.id into linked from private.organization_groups g
    where g.organization_id = chapter_row.organization_id and g.parent_id = root
      and g.chapter_id is null and g.unit_id is null
      and pg_catalog.lower(g.name) = pg_catalog.lower(clean_name)
    order by g.id
    limit 1;
  end if;
  if linked is not null then
    update private.organization_groups g set chapter_id = chapter_row.id
    where g.organization_id = chapter_row.organization_id and g.id = linked;
    return linked;
  end if;
  insert into private.organization_groups (organization_id, parent_id, name, kind, chapter_id)
  values (chapter_row.organization_id, root, clean_name, 'chapter', chapter_row.id)
  returning id into linked;
  return linked;
end;
$function$;
revoke all on function private.sync_chapter_organization_group(text, boolean) from public, anon, authenticated, service_role;

create function private.sync_unit_organization_group(p_unit_id uuid, p_adopt boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  unit_row record;
  parent_group uuid;
  linked uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  select u.id, u.organization_id, u.chapter_id, u.name, u.kind, u.is_default into unit_row
  from private.chapter_units u
  join public.chapters c on c.id = u.chapter_id and c.organization_id = u.organization_id
  where u.id = p_unit_id;
  if not found or unit_row.is_default then
    return null;
  end if;
  parent_group := private.sync_chapter_organization_group(unit_row.chapter_id, p_adopt);
  if parent_group is null then
    return null;
  end if;
  select g.id into linked from private.organization_groups g where g.unit_id = unit_row.id;
  if linked is null and p_adopt then
    select g.id into linked from private.organization_groups g
    where g.organization_id = unit_row.organization_id and g.parent_id = parent_group
      and g.chapter_id is null and g.unit_id is null
      and pg_catalog.lower(g.name) = pg_catalog.lower(unit_row.name)
    order by g.id
    limit 1;
  end if;
  if linked is null then
    insert into private.organization_groups (organization_id, parent_id, name, kind, unit_id)
    values (unit_row.organization_id, parent_group, unit_row.name, unit_row.kind, unit_row.id)
    returning id into linked;
    return linked;
  end if;
  update private.organization_groups g
  set unit_id = unit_row.id,
      parent_id = parent_group,
      name = unit_row.name,
      kind = case when g.kind in ('unit', 'worksite') then unit_row.kind else g.kind end
  where g.organization_id = unit_row.organization_id and g.id = linked
    and (g.unit_id, g.parent_id, g.name, g.kind) is distinct from (unit_row.id, parent_group, unit_row.name,
      case when g.kind in ('unit', 'worksite') then unit_row.kind else g.kind end);
  return linked;
end;
$function$;
revoke all on function private.sync_unit_organization_group(uuid, boolean) from public, anon, authenticated, service_role;

-- Link or create the groups for every chapter and unit of one organization.
-- Safe to run again; the SAMPLE seed runs it before placing its fixture.
create function private.bridge_organization_groups(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  chapter_key text;
  unit_key uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  for chapter_key in
    select c.id from public.chapters c
    join public.organizations o on o.id = c.organization_id and o.kind = 'union'
    where c.organization_id = p_organization_id
    order by c.order_index, c.id
  loop
    perform private.sync_chapter_organization_group(chapter_key, true);
  end loop;
  for unit_key in
    select u.id from private.chapter_units u
    where u.organization_id = p_organization_id and not u.is_default
    order by u.chapter_id, u.id
  loop
    perform private.sync_unit_organization_group(unit_key, true);
  end loop;
end;
$function$;
revoke all on function private.bridge_organization_groups(uuid) from public, anon, authenticated, service_role;

create function private.mirror_chapter_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.sync_chapter_organization_group(new.id, false);
  return null;
end;
$function$;
revoke all on function private.mirror_chapter_organization_group() from public, anon, authenticated, service_role;

create function private.mirror_unit_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.sync_unit_organization_group(new.id, false);
  return null;
end;
$function$;
revoke all on function private.mirror_unit_organization_group() from public, anon, authenticated, service_role;

-- A removed chapter or unit takes its group with it when nothing hangs off
-- that group (no group below it, nobody assigned to it). Otherwise the group
-- stays where it is, no longer linked, so no assignment or lower group is
-- lost without an administrator deciding. A chapter moved to another
-- organization (operator maintenance only; the ownership guard refuses it
-- otherwise) leaves its old group the same way and is mirrored afresh in the
-- new organization.
create function private.prune_chapter_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  chapter_group uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op = 'UPDATE' and new.organization_id is not distinct from old.organization_id then
    return new;
  end if;
  select g.id into chapter_group from private.organization_groups g where g.chapter_id = old.id;
  if chapter_group is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    delete from private.organization_groups unit_group
    using private.chapter_units u
    where u.chapter_id = old.id and unit_group.unit_id = u.id
      and unit_group.organization_id = u.organization_id and unit_group.parent_id = chapter_group
      and not exists (select 1 from private.organization_groups child
        where child.organization_id = unit_group.organization_id and child.parent_id = unit_group.id)
      and not exists (select 1 from private.organization_group_steward_roots anchor
        where anchor.organization_id = unit_group.organization_id and anchor.group_id = unit_group.id);
  end if;
  delete from private.organization_groups g
  where g.id = chapter_group and g.chapter_id = old.id
    and not exists (select 1 from private.organization_groups child
      where child.organization_id = g.organization_id and child.parent_id = g.id)
    and not exists (select 1 from private.organization_group_steward_roots anchor
      where anchor.organization_id = g.organization_id and anchor.group_id = g.id);
  update private.organization_groups g set chapter_id = null
  where g.id = chapter_group and g.chapter_id = old.id;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;
revoke all on function private.prune_chapter_organization_group() from public, anon, authenticated, service_role;

create function private.prune_unit_organization_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  delete from private.organization_groups g
  where g.unit_id = old.id and g.organization_id = old.organization_id
    and not exists (select 1 from private.organization_groups child
      where child.organization_id = g.organization_id and child.parent_id = g.id)
    and not exists (select 1 from private.organization_group_steward_roots anchor
      where anchor.organization_id = g.organization_id and anchor.group_id = g.id);
  return old;
end;
$function$;
revoke all on function private.prune_unit_organization_group() from public, anon, authenticated, service_role;

create trigger organization_group_mirror
after insert or update of name, organization_id on public.chapters
for each row execute function private.mirror_chapter_organization_group();
create trigger organization_group_mirror
after insert or update of chapter_id, name, kind on private.chapter_units
for each row execute function private.mirror_unit_organization_group();
create trigger organization_group_prune
before delete or update of organization_id on public.chapters
for each row execute function private.prune_chapter_organization_group();
create trigger organization_group_prune
before delete on private.chapter_units
for each row execute function private.prune_unit_organization_group();

do $backfill$
declare
  organization_key uuid;
begin
  for organization_key in
    select o.id from public.organizations o
    where o.kind = 'union' and exists (select 1 from public.chapters c where c.organization_id = o.id)
    order by o.id
  loop
    perform private.bridge_organization_groups(organization_key);
  end loop;
end;
$backfill$;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and table_name in ('chapters', 'chapter_units')
    and object_name in ('organization_group_mirror', 'organization_group_prune'))
  or (kind = 'function' and schema_name = 'private' and object_name ~ ('^(enforce_organization_group_parent'
    || '|mirror_chapter_organization_group|mirror_unit_organization_group'
    || '|prune_chapter_organization_group|prune_unit_organization_group'
    || '|sync_chapter_organization_group|sync_unit_organization_group'
    || '|ensure_organization_group_root|organization_group_clean_name)\('))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
-- "Chapter units (delete_chapter_unit)": archive, keep out of views and
-- exports, restore without regranting revoked access or memberships.
--
-- Removing a unit now keeps a private copy of the unit itself (id, chapter,
-- name, type, headcount, time zone) and still removes the live row, so all
-- the readers of private.chapter_units (pickers, workspaces, exports) stop
-- showing it at once without being redefined. Unit memberships, invitation
-- unit links and per-unit settings still go with the live row, as before,
-- so a restore has nothing to give back. Restore re-inserts only the unit,
-- under its original id, never as the chapter's default unit.
--
-- The remove routine now names the refusals that used to surface only as
-- commit-time key errors: the chapter's default unit, its last unit, a unit
-- still holding steward or office assignments, and a unit still limiting who
-- may see records, documents or broadcasts. An open steward invitation that
-- reserves the unit is still refused by its existing constraint trigger.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Keep the reviewed remove routine this change replaces.
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.delete_chapter_unit(uuid)'::regprocedure))
    is distinct from '0ba34cc2beb50e118cd25d915b2a33bc' then
    raise exception 'unreviewed predecessor: public.delete_chapter_unit';
  end if;
end;
$review$;

create table private.chapter_unit_archives (
  unit_id uuid primary key,
  organization_id uuid not null,
  chapter_id text not null,
  name text not null,
  kind text not null,
  headcount integer,
  time_zone text,
  unit_created_at timestamptz not null,
  archived_at timestamptz not null default pg_catalog.now(),
  constraint chapter_unit_archives_organization_id_chapter_id_fkey
    foreign key (organization_id, chapter_id)
    references public.chapters(organization_id, id) on update cascade on delete cascade
);
create index chapter_unit_archives_organization_idx
  on private.chapter_unit_archives (organization_id, archived_at desc, unit_id);
alter table private.chapter_unit_archives enable row level security;
alter table private.chapter_unit_archives force row level security;
revoke all on table private.chapter_unit_archives from public, anon, authenticated, service_role;
create policy mfa_assurance on private.chapter_unit_archives as restrictive for all to authenticated
  using (private.mfa_satisfied()) with check (private.mfa_satisfied());
comment on policy mfa_assurance on private.chapter_unit_archives is 'Restrictive session MFA defense for RPC-only storage. No client table grants or permissive policy; every definer RPC checks the caller''s organization and role.';
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_unit_archives
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_unit_archives
for each row execute function private.lock_case_graph_row_keys('', '');
comment on table private.chapter_unit_archives is
  '#12411: archived chapter units, the unit row only (no memberships, scopes, invitation links or settings). Read and written only through delete_chapter_unit, list_archived_chapter_units and restore_chapter_unit.';
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash from private.account_lifecycle_trigger_surface()
where schema_name = 'private' and table_name = 'chapter_unit_archives'
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

create or replace function public.delete_chapter_unit(p_unit_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  org uuid;
  target private.chapter_units%rowtype;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.chapter_units_context();
  if org is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select * into target from private.chapter_units u
  where u.id = p_unit_id and u.organization_id = org
  for update;
  if target.id is null or not private.chapter_unit_manageable(target.chapter_id) then
    raise exception 'unit not found' using errcode = 'P0002', hint = 'unit_not_found';
  end if;
  if target.is_default then
    raise exception 'the chapter''s default unit cannot be archived' using errcode = '23514', hint = 'unit_is_default';
  end if;
  if not exists (select 1 from private.chapter_units u where u.chapter_id = target.chapter_id and u.id <> target.id) then
    raise exception 'a chapter must keep at least one unit' using errcode = '23514', hint = 'unit_is_last';
  end if;
  if exists (select 1 from private.chapter_role_scopes s where s.unit_id = target.id)
     or exists (select 1 from private.organization_steward_unit_assignments a where a.unit_id = target.id) then
    raise exception 'unit still has steward or office assignments: move them to another unit first'
      using errcode = '23503', hint = 'unit_has_assignments';
  end if;
  if exists (select 1 from public.chapter_records r where r.access_unit_id = target.id)
     or exists (select 1 from public.chapter_documents d where d.access_unit_id = target.id)
     or exists (select 1 from public.member_broadcasts b where b.access_unit_id = target.id) then
    raise exception 'unit still limits who can see records, documents or broadcasts: change their access first'
      using errcode = '23503', hint = 'unit_limits_access';
  end if;
  insert into private.chapter_unit_archives
    (unit_id, organization_id, chapter_id, name, kind, headcount, time_zone, unit_created_at)
  values
    (target.id, target.organization_id, target.chapter_id, target.name, target.kind, target.headcount, target.time_zone, target.created_at);
  -- Memberships, invitation links and per-unit settings leave with the row,
  -- so a later restore cannot give any of them back. A member's saved
  -- profile worksite is their own text and stays.
  delete from private.chapter_units where id = target.id;
  return private.chapter_unit_rows(org);
end;
end;
$function$;
revoke all on function public.delete_chapter_unit(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_chapter_unit(uuid) to authenticated;
comment on function public.delete_chapter_unit(uuid) is
  '#12411: archives a unit the caller manages (organization admin, or admin of the unit''s chapter) and removes it from every view; its memberships, invitation links and per-unit settings are removed and never restored.';

create function public.list_archived_chapter_units()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
  rows jsonb;
  total integer;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.chapter_units_context();
  if org is null or not exists (
    select 1 from public.chapters c
    where c.organization_id = org and private.chapter_unit_manageable(c.id)
  ) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', page.unit_id,
        'chapterId', page.chapter_id,
        'chapterName', page.chapter_name,
        'name', page.name,
        'kind', page.kind,
        'headcount', page.headcount,
        'archivedAt', page.archived_at)
      order by page.archived_at desc, page.unit_id) filter (where page.n <= 100), '[]'::jsonb)
  into total, rows
  from (
    select a.unit_id, a.chapter_id, c.name as chapter_name, a.name, a.kind, a.headcount, a.archived_at,
      pg_catalog.row_number() over (order by a.archived_at desc, a.unit_id) as n
    from private.chapter_unit_archives a
    join public.chapters c on c.id = a.chapter_id and c.organization_id = a.organization_id
    where a.organization_id = org and private.chapter_unit_manageable(a.chapter_id)
  ) page;
  return pg_catalog.jsonb_build_object('units', rows, 'more', total > 100);
end;
$function$;
revoke all on function public.list_archived_chapter_units() from public, anon, authenticated, service_role;
grant execute on function public.list_archived_chapter_units() to authenticated;
comment on function public.list_archived_chapter_units() is
  '#12411: the 100 most recently archived units in chapters the caller manages, newest first, with a flag when there are more.';

create function public.restore_chapter_unit(p_unit_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  org uuid;
  archived private.chapter_unit_archives%rowtype;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.chapter_units_context();
  if org is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select * into archived from private.chapter_unit_archives a
  where a.unit_id = p_unit_id and a.organization_id = org
  for update;
  if archived.unit_id is null or not private.chapter_unit_manageable(archived.chapter_id) then
    raise exception 'archived unit not found' using errcode = 'P0002', hint = 'unit_not_found';
  end if;
  if exists (
    select 1 from private.chapter_units u
    where u.chapter_id = archived.chapter_id and pg_catalog.lower(u.name) = pg_catalog.lower(archived.name)
  ) then
    raise exception 'unit name already used in this chapter: rename that unit first'
      using errcode = '23505', hint = 'unit_name_taken';
  end if;
  -- Only the unit comes back: no memberships, scopes, invitation links or
  -- settings, and never the chapter's default unit.
  insert into private.chapter_units
    (id, organization_id, chapter_id, name, kind, headcount, time_zone, is_default, created_at, updated_at)
  values
    (archived.unit_id, archived.organization_id, archived.chapter_id, archived.name, archived.kind,
     archived.headcount, archived.time_zone, false, archived.unit_created_at, pg_catalog.now());
  delete from private.chapter_unit_archives where unit_id = archived.unit_id;
  return private.chapter_unit_rows(org);
exception
  when unique_violation then
    raise exception 'unit name already used in this chapter: rename that unit first'
      using errcode = '23505', hint = 'unit_name_taken';
end;
end;
$function$;
revoke all on function public.restore_chapter_unit(uuid) from public, anon, authenticated, service_role;
grant execute on function public.restore_chapter_unit(uuid) to authenticated;
comment on function public.restore_chapter_unit(uuid) is
  '#12411: restores an archived unit under its original id in a chapter the caller manages; memberships, assignments, invitation links and settings are not restored.';
commit;

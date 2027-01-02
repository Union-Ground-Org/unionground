-- #11120: make ordinary removal of private case list views recoverable.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.member_saved_views
  add column archived_at timestamptz,
  add column archived_by uuid,
  add constraint member_saved_views_archive_state check (
    (archived_at is null and archived_by is null)
    or (archived_at is not null and archived_by is not null and archived_by = user_id and not is_default)
  ),
  drop constraint member_saved_views_owner_name_key;

create unique index member_saved_views_active_owner_name_key
  on public.member_saved_views (user_id, organization_id, plane, name)
  where archived_at is null;

create or replace function public.list_member_saved_views(p_plane text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  -- The three RPCs are SECURITY DEFINER and therefore bypass the table's own
  -- restrictive mfa_assurance policy. Each re-states the assurance floor itself
  -- so a definer path can never admit a session the table would refuse.
  if caller is null or org is null or not (select private.mfa_satisfied())
     or p_plane not in ('coordinator', 'steward') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', view.id,
      'name', view.name,
      'definition', view.definition,
      'isDefault', view.is_default,
      'createdAt', view.created_at,
      'updatedAt', view.updated_at
    ) order by view.is_default desc, view.name asc, view.id asc)
    from public.member_saved_views view
    where view.user_id = caller and view.organization_id = org and view.plane = p_plane and view.archived_at is null
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.save_member_saved_view(
  p_id uuid default null,
  p_plane text default null,
  p_name text default null,
  p_definition jsonb default null,
  p_is_default boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  saved public.member_saved_views%rowtype;
begin
  if caller is null or org is null or not (select private.mfa_satisfied()) then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_plane not in ('coordinator', 'steward')
     or pg_catalog.char_length(clean_name) not between 1 and 80
     or p_definition is null
     or pg_catalog.jsonb_typeof(p_definition) <> 'object'
     or not (p_definition ?& array['filters', 'sorting'])
     or pg_catalog.jsonb_typeof(p_definition->'filters') <> 'object'
     or pg_catalog.jsonb_typeof(p_definition->'sorting') <> 'array'
     or pg_catalog.jsonb_array_length(p_definition->'sorting') > 1
     or pg_catalog.octet_length(p_definition::text) > 6000
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_definition->'filters') key where key not in ('step','caseType','assignee','deadline','status','chapter'))
     or exists (select 1 from pg_catalog.jsonb_each(p_definition->'filters') pair where pg_catalog.jsonb_typeof(pair.value) <> 'string' or pg_catalog.char_length(pair.value #>> '{}') > 160)
     or exists (select 1 from pg_catalog.jsonb_array_elements(p_definition->'sorting') item where pg_catalog.jsonb_typeof(item) <> 'object' or item->>'id' not in ('member','title','step','deadline','status') or pg_catalog.jsonb_typeof(item->'desc') <> 'boolean') then
    raise exception 'invalid saved view' using errcode = '22023';
  end if;
  if p_is_default then
    update public.member_saved_views set is_default = false, updated_at = pg_catalog.now()
    where user_id = caller and organization_id = org and plane = p_plane
      and archived_at is null and is_default and (p_id is null or id <> p_id);
  end if;
  if p_id is null then
    insert into public.member_saved_views (user_id, organization_id, plane, name, definition, is_default)
    values (caller, org, p_plane, clean_name, p_definition, p_is_default)
    returning * into saved;
  else
    -- Keep the ownership, plane, and active-state check atomic with the write.
    update public.member_saved_views
    set name = clean_name, definition = p_definition, is_default = p_is_default, updated_at = pg_catalog.now()
    where id = p_id and user_id = caller and organization_id = org and plane = p_plane and archived_at is null
    returning * into saved;
    if not found then raise exception 'not authorized' using errcode = '42501'; end if;
  end if;
  return pg_catalog.jsonb_build_object('id', saved.id, 'name', saved.name, 'definition', saved.definition,
    'isDefault', saved.is_default, 'createdAt', saved.created_at, 'updatedAt', saved.updated_at);
end;
$function$;

-- Keep the existing client RPC name so stale clients also archive instead of deleting.
create or replace function public.delete_member_saved_view(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or org is null or not (select private.mfa_satisfied()) then raise exception 'not authorized' using errcode = '42501'; end if;
  update public.member_saved_views
  set archived_at = pg_catalog.now(), archived_by = caller, is_default = false, updated_at = pg_catalog.now()
  where id = p_id and user_id = caller and organization_id = org and archived_at is null;
  if not found then raise exception 'not authorized' using errcode = '42501'; end if;
end;
$function$;

create function public.list_archived_member_saved_views(p_plane text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or org is null or not (select private.mfa_satisfied())
     or p_plane is null or p_plane not in ('coordinator', 'steward') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', view.id,
      'name', view.name
    ) order by view.archived_at desc, view.id asc)
    from public.member_saved_views view
    where view.user_id = caller and view.organization_id = org and view.plane = p_plane and view.archived_at is not null
  ), '[]'::jsonb);
end;
$function$;

-- Restoring never makes this view the default again.
create function public.restore_member_saved_view(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or org is null or not (select private.mfa_satisfied()) then raise exception 'not authorized' using errcode = '42501'; end if;
  update public.member_saved_views
  set archived_at = null, archived_by = null, updated_at = pg_catalog.now()
  where id = p_id and user_id = caller and organization_id = org and archived_at is not null;
  if not found then raise exception 'not authorized' using errcode = '42501'; end if;
end;
$function$;

revoke all on function public.list_archived_member_saved_views(text) from public, anon, authenticated, service_role;
revoke all on function public.restore_member_saved_view(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_member_saved_views(text) to authenticated;
grant execute on function public.restore_member_saved_view(uuid) to authenticated;

comment on function public.delete_member_saved_view(uuid) is
  'Archives the caller''s saved case view in their active organization. Account and organization deletion still erase the rows.';
comment on function public.restore_member_saved_view(uuid) is
  'Restores an archived saved view of the caller in their active organization without making it the default. An existing active name wins.';

notify pgrst, 'reload schema';
commit;

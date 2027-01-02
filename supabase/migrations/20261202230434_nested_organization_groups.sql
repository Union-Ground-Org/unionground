-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

create table private.organization_groups (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  id uuid not null default extensions.gen_random_uuid(),
  parent_id uuid,
  name text not null check (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 120 and name !~ '[[:cntrl:]]'),
  kind text not null check (pg_catalog.char_length(pg_catalog.btrim(kind)) between 1 and 80 and kind !~ '[[:cntrl:]]'),
  primary key (organization_id, id),
  constraint organization_groups_parent_fkey foreign key (organization_id, parent_id)
    references private.organization_groups(organization_id, id) deferrable initially immediate
);
create unique index organization_groups_one_root on private.organization_groups(organization_id) where parent_id is null;
create index organization_groups_children on private.organization_groups(organization_id, parent_id, id);

create table private.organization_group_steward_roots (
  organization_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'steward' check (role = 'steward'),
  group_id uuid not null,
  primary key (organization_id, user_id),
  constraint organization_group_steward_roots_group_fkey foreign key (organization_id, group_id)
    references private.organization_groups(organization_id, id) on delete cascade,
  constraint organization_group_steward_roots_grant_fkey foreign key (organization_id, user_id, role)
    references public.organization_role_grants(organization_id, user_id, role) on delete cascade
);
create index organization_group_steward_roots_user_idx on private.organization_group_steward_roots(user_id);
create index organization_group_steward_roots_group_idx on private.organization_group_steward_roots(organization_id, group_id);

alter table private.organization_groups enable row level security;
alter table private.organization_groups force row level security;
alter table private.organization_group_steward_roots enable row level security;
alter table private.organization_group_steward_roots force row level security;
revoke all on table private.organization_groups, private.organization_group_steward_roots
  from public, anon, authenticated, service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.organization_groups
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.organization_groups
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.organization_group_steward_roots
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.organization_group_steward_roots
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values ('private', 'organization_group_steward_roots', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Directory authorization control. The signed-in subject can read their assigned group through the group directory. The underlying membership and role are covered by the existing account projections.');

create function private.enforce_organization_group_parent()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    if (new.organization_id, new.id, new.parent_id) is distinct from (old.organization_id, old.id, old.parent_id) then
      raise exception 'group identity and parent are immutable' using errcode = '23514';
    end if;
  elsif new.parent_id is not null then
    if new.parent_id = new.id or not exists (
      select 1
      from private.organization_groups parent
      where parent.organization_id = new.organization_id and parent.id = new.parent_id
    ) then
      raise exception 'group parent must already exist in the organization' using errcode = '23503';
    end if;
    -- A deferred FK can still point to a deleted node being reinserted here.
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
create trigger a01_organization_group_parent
before insert or update of organization_id, id, parent_id on private.organization_groups
for each row execute function private.enforce_organization_group_parent();

create function public.list_nested_organization_group_children(
  p_parent_id uuid default null,
  p_after_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  anchor uuid;
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  empty_page constant jsonb := '{"items":[],"hasMore":false}'::jsonb;
  page jsonb;
begin
  if caller is null or org is null
    or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;

  select scope.group_id into anchor
  from private.organization_group_steward_roots scope
  join public.organizations tenant on tenant.id = scope.organization_id and tenant.kind = 'union'
  where scope.organization_id = org and scope.user_id = caller and scope.role = 'steward'
    and private.has_organization_role(org, array['steward']);
  if anchor is null then
    return empty_page;
  end if;

  if p_parent_id is not null and not exists (
    with recursive ancestors as (
      select node.id, node.parent_id
      from private.organization_groups node
      where node.organization_id = org and node.id = p_parent_id
      union
      select parent.id, parent.parent_id
      from ancestors child
      join private.organization_groups parent on parent.organization_id = org and parent.id = child.parent_id
    )
    select 1 from ancestors where id = anchor
  ) then
    return empty_page;
  end if;

  with candidates as (
    select node.id, node.name, node.kind, case when p_parent_id is not null then node.parent_id end as parent_id
    from private.organization_groups node
    where node.organization_id = org
      and case when p_parent_id is null then node.id = anchor else node.parent_id = p_parent_id end
      and (p_after_id is null or node.id > p_after_id)
    order by node.id
    limit page_limit + 1
  ), numbered as (
    select candidates.*, pg_catalog.row_number() over (order by id) as position from candidates
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', id, 'parentId', parent_id, 'name', name, 'kind', kind
    ) order by id) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit
  ) into page from numbered;
  return page;
end;
$function$;
revoke all on function public.list_nested_organization_group_children(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_nested_organization_group_children(uuid, uuid, integer) to authenticated;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where schema_name = 'private' and (
  (kind = 'trigger' and table_name in ('organization_groups', 'organization_group_steward_roots'))
  or (kind = 'function' and object_name = 'enforce_organization_group_parent()')
)
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

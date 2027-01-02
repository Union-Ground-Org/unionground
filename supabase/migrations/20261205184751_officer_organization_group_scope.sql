-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491):
-- officers, not only Stewards, can be assigned groups in the nested tree.
--
-- 20261202230434 let one Steward hold one assigned group and read the groups
-- below it. A coordinator, advisor or vice president scoped to a region or
-- an agency group had no place in the tree. This migration:
--
-- 1. lets an assigned group belong to the coordinator, advisor or vp hat as
--    well as the steward hat. The row still references the person's role
--    grant, so revoking the hat removes its assigned groups. A person may hold
--    more than one assigned group, at most once per hat and group.
-- 2. has public.list_nested_organization_group_children answer from every
--    group the person is assigned under a hat they currently hold: the top
--    level lists those groups, and any group below one of them can be paged.
--    A group beside or above them stays unreadable, exactly as before. The
--    signature, session checks, paging and answer shape are unchanged, so the
--    web and phone directories need no new call.
-- 3. resolves the organization the way private.has_organization_role does
--    (private.current_mobile_staff_organization): the selected chapter's
--    organization, or else the person's one active organization. An
--    organization-wide officer with no chapter can therefore read the groups
--    assigned to them; a person in several organizations and no chapter is
--    still refused, as every staff reader refuses them.
--
-- No case, member, notice, setting or time-zone access reads these groups.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.list_nested_organization_group_children(uuid, uuid, integer)'::pg_catalog.regprocedure)
      is distinct from 'c43b2b835344efd771f9078920976276'
  then
    raise exception 'unreviewed predecessor: public.list_nested_organization_group_children(uuid, uuid, integer)'
      using errcode = '55000';
  end if;
end;
$predecessor$;

alter table private.organization_group_steward_roots
  drop constraint organization_group_steward_roots_role_check,
  drop constraint organization_group_steward_roots_pkey,
  add constraint organization_group_steward_roots_role_check
    check (role in ('steward', 'coordinator', 'advisor', 'vp')),
  add constraint organization_group_steward_roots_pkey
    primary key (organization_id, user_id, role, group_id);

create or replace function public.list_nested_organization_group_children(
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
  org uuid := private.current_mobile_staff_organization();
  anchors uuid[];
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  empty_page constant jsonb := '{"items":[],"hasMore":false}'::jsonb;
  page jsonb;
begin
  if caller is null or org is null
    or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;

  -- Each assigned group counts only while its hat is a current role grant.
  select coalesce(pg_catalog.array_agg(distinct scope.group_id), '{}'::uuid[]) into anchors
  from private.organization_group_steward_roots scope
  join public.organizations tenant on tenant.id = scope.organization_id and tenant.kind = 'union'
  where scope.organization_id = org and scope.user_id = caller
    and scope.role = any (array['steward', 'coordinator', 'advisor', 'vp'])
    and private.has_organization_role(org, array[scope.role]);
  if pg_catalog.cardinality(anchors) = 0 then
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
    select 1 from ancestors where id = any (anchors)
  ) then
    return empty_page;
  end if;

  with candidates as (
    select node.id, node.name, node.kind, case when p_parent_id is not null then node.parent_id end as parent_id
    from private.organization_groups node
    where node.organization_id = org
      and case when p_parent_id is null then node.id = any (anchors) else node.parent_id = p_parent_id end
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

commit;

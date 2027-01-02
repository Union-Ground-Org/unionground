-- #9491 S6a: organization administrators add groups inside chapters.
-- Placeholder stamp; local proof only until the maintainers admits a migration slot.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

create function public.list_admin_organization_group_children(
  p_selected_hat text,
  p_expected_organization_id uuid,
  p_parent_id uuid default null,
  p_after_id uuid default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  page_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  can_add boolean := false;
  page jsonb;
begin
  if (select auth.uid()) is null or org is null
    or p_selected_hat is distinct from 'admin'
    or p_expected_organization_id is distinct from org
    or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true)
    or not coalesce(private.has_organization_role(org, array['admin']), false)
    or not exists (select 1 from public.organizations tenant where tenant.id = org and tenant.kind = 'union') then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  if p_parent_id is not null then
    if not exists (select 1 from private.organization_groups node where node.organization_id = org and node.id = p_parent_id) then
      raise exception 'group unavailable in the organization' using errcode = '42501';
    end if;
    with recursive ancestors as (
      select node.id, node.parent_id, node.chapter_id
      from private.organization_groups node where node.organization_id = org and node.id = p_parent_id
      union
      select node.id, node.parent_id, node.chapter_id from ancestors child
      join private.organization_groups node on node.organization_id = org and node.id = child.parent_id
    )
    select exists (select 1 from ancestors where chapter_id is not null) into can_add;
  end if;
  with candidates as (
    select node.id, node.name, node.kind
    from private.organization_groups node
    where node.organization_id = org
      and node.parent_id is not distinct from p_parent_id
      and (p_after_id is null or node.id > p_after_id)
    order by node.id limit page_limit + 1
  ), numbered as (
    select candidates.*, pg_catalog.row_number() over (order by id) as position from candidates
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', id, 'name', name, 'kind', kind)
      order by id) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit, 'canAdd', can_add
  ) into page from numbered;
  return page;
end;
$function$;
revoke all on function public.list_admin_organization_group_children(text, uuid, uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_admin_organization_group_children(text, uuid, uuid, uuid, integer) to authenticated;

create function public.create_organization_group(
  p_selected_hat text,
  p_expected_organization_id uuid,
  p_group_id uuid,
  p_parent_id uuid,
  p_name text,
  p_kind text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  group_name text;
  folded_name text;
  group_kind text;
  stored private.organization_groups;
begin
  -- Same graph-lock ordering as other organization configuration writers.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  org := private.current_mobile_staff_organization();
  if caller is null or org is null
    or p_selected_hat is distinct from 'admin'
    or p_expected_organization_id is distinct from org
    or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true)
    or not coalesce(private.has_organization_role(org, array['admin']), false)
    or not exists (select 1 from public.organizations tenant where tenant.id = org and tenant.kind = 'union') then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  group_name := pg_catalog.btrim(p_name);
  group_kind := pg_catalog.btrim(p_kind);
  -- Ledger 1758: a group name follows the organization-name rule
  -- (20261017024400). Folded by NFKC with whitespace runs collapsed, it has a
  -- letter or number and no invisible or format character. A direction
  -- control (U+202E) or a blank-rendering name (U+2800, or U+3164, which NFKC
  -- folds to U+1160) is refused before it can reach a group picker. The
  -- stored name stays the trimmed input.
  folded_name := pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(coalesce(group_name, ''), 'NFKC'), '[[:space:]]+', ' ', 'g'));
  if p_group_id is null or p_parent_id is null
    or group_name is null or pg_catalog.char_length(group_name) not between 1 and 120 or group_name ~ '[[:cntrl:]]'
    or folded_name !~ '[[:alnum:]]'
    or folded_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]'
    or group_kind is null or pg_catalog.char_length(group_kind) not between 1 and 80 or group_kind ~ '[[:cntrl:]]' then
    raise exception 'parent, group key, name and kind within the stated limits required' using errcode = '22023';
  end if;
  perform 1 from private.organization_groups node
  where node.organization_id = org and node.id = p_parent_id for key share;
  if not found then
    raise exception 'group unavailable in the organization' using errcode = '42501';
  end if;
  if not exists (
    with recursive ancestors as (
      select node.id, node.parent_id, node.chapter_id
      from private.organization_groups node where node.organization_id = org and node.id = p_parent_id
      union
      select node.id, node.parent_id, node.chapter_id from ancestors child
      join private.organization_groups node on node.organization_id = org and node.id = child.parent_id
    )
    select 1 from ancestors where chapter_id is not null
  ) then
    raise exception 'a parent inside a chapter is required' using errcode = '22023';
  end if;
  insert into private.organization_groups(organization_id, id, parent_id, name, kind)
  values (org, p_group_id, p_parent_id, group_name, group_kind)
  on conflict (organization_id, id) do nothing;
  select node.* into strict stored from private.organization_groups node
  where node.organization_id = org and node.id = p_group_id;
  if (stored.parent_id, stored.name, stored.kind) is distinct from (p_parent_id, group_name, group_kind) then
    raise exception 'group key already used for different inputs' using errcode = '23505';
  end if;
  return pg_catalog.jsonb_build_object('id', stored.id, 'parentId', stored.parent_id, 'name', stored.name, 'kind', stored.kind);
end;
$function$;
revoke all on function public.create_organization_group(text, uuid, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_organization_group(text, uuid, uuid, uuid, text, text) to authenticated;

commit;

-- #9491 S5a, coordinated with #9446: zones follow the actual group ancestry.
-- Assigned stamp 20261211134500. The existing #9446 release switch stays held.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(oid)) from pg_catalog.pg_proc where oid = 'private.group_time_zone(uuid,text,uuid)'::pg_catalog.regprocedure) is distinct from '6ff98afe7f975eb91bb4782dc8e52704' then
    raise exception 'unreviewed predecessor: private.group_time_zone(uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(oid)) from pg_catalog.pg_proc where oid = 'private.person_time_zone(uuid)'::pg_catalog.regprocedure) is distinct from 'bff2719d516f89a4700c73442b27a3c0' then
    raise exception 'unreviewed predecessor: private.person_time_zone(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(oid)) from pg_catalog.pg_proc where oid = 'private.group_time_zones_payload(uuid)'::pg_catalog.regprocedure) is distinct from '2ce1b2e98087d5dcb88f1339652b27af' then
    raise exception 'unreviewed predecessor: private.group_time_zones_payload(uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table private.organization_groups add column time_zone text,
  add constraint organization_groups_own_zone check (time_zone is null or (
    parent_id is not null and chapter_id is null and unit_id is null
    and private.time_zone_region_known(time_zone)));
comment on column private.organization_groups.time_zone is
  '#9491 S5a: custom groups only. Null inherits the nearest ancestor. Linked organizations, chapters and units keep their existing canonical zone columns. No release switch is changed.';

create function private.organization_group_time_zone(p_organization_id uuid, p_group_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $function$
declare result text;
begin
  if not exists (select 1 from private.organization_groups node
    where node.organization_id = p_organization_id and node.id = p_group_id) then
    raise exception 'unknown group' using errcode = '22023';
  end if;
  if not private.group_time_zones_released(p_organization_id) then
    return private.group_time_zone(p_organization_id);
  end if;
  with recursive ancestors as (
    select node.id, node.parent_id, node.chapter_id, node.unit_id, node.time_zone, 0 as depth
    from private.organization_groups node where node.organization_id = p_organization_id and node.id = p_group_id
    union all
    select node.id, node.parent_id, node.chapter_id, node.unit_id, node.time_zone, child.depth + 1
    from ancestors child join private.organization_groups node
      on node.organization_id = p_organization_id and node.id = child.parent_id
  )
  select coalesce(unit.time_zone, chapter.time_zone, node.time_zone,
      case when node.parent_id is null then tenant.time_zone end) into result
    from ancestors node
    join public.organizations tenant on tenant.id = p_organization_id
    left join public.chapters chapter on chapter.organization_id = p_organization_id and chapter.id = node.chapter_id
    left join private.chapter_units unit on unit.organization_id = p_organization_id and unit.id = node.unit_id
    where coalesce(unit.time_zone, chapter.time_zone, node.time_zone,
      case when node.parent_id is null then tenant.time_zone end) is not null
    order by node.depth limit 1;
  return result;
end;
$function$;
revoke all on function private.organization_group_time_zone(uuid, uuid) from public, anon, authenticated, service_role;

create function public.get_organization_group_time_zone(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare org uuid := private.current_mobile_staff_organization(); node private.organization_groups; own_zone text;
begin
  if (select auth.uid()) is null or org is null or p_selected_hat is distinct from 'admin'
    or p_expected_organization_id is distinct from org or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true)
    or not coalesce(private.has_organization_role(org, array['admin']), false)
    or not exists (select 1 from public.organizations tenant where tenant.id = org and tenant.kind = 'union') then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  select * into node from private.organization_groups item where item.organization_id = org and item.id = p_group_id;
  if not found then raise exception 'group unavailable in the organization' using errcode = '42501'; end if;
  if not private.group_time_zones_released(org) then return pg_catalog.jsonb_build_object('released', false); end if;
  if node.parent_id is null then select time_zone into own_zone from public.organizations where id = org;
  elsif node.chapter_id is not null then select time_zone into own_zone from public.chapters where organization_id = org and id = node.chapter_id;
  elsif node.unit_id is not null then select time_zone into own_zone from private.chapter_units where organization_id = org and id = node.unit_id;
  else own_zone := node.time_zone;
  end if;
  return pg_catalog.jsonb_build_object('released', true, 'groupId', node.id,
    'ownTimeZone', own_zone, 'timeZone', private.organization_group_time_zone(org, node.id),
    'canInherit', node.parent_id is not null,
    'inheritedTimeZone', case when node.parent_id is not null then private.organization_group_time_zone(org, node.parent_id) end);
end;
$function$;
revoke all on function public.get_organization_group_time_zone(text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_organization_group_time_zone(text, uuid, uuid) to authenticated;

create function public.set_organization_group_time_zone(
  p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid, p_time_zone text, p_previous_zone text
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; node private.organization_groups; prior jsonb; zone text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if (select auth.uid()) is null or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  zone := nullif(pg_catalog.btrim(p_time_zone), '');
  prior := public.get_organization_group_time_zone(p_selected_hat, p_expected_organization_id, p_group_id);
  if prior->'released' is distinct from 'true'::jsonb then
    raise exception 'group time zones are held' using errcode = '42501';
  end if;
  org := p_expected_organization_id;
  select * into strict node from private.organization_groups item
    where item.organization_id = org and item.id = p_group_id for update;
  if (zone is null and node.parent_id is null) or (zone is not null and not private.time_zone_region_known(zone)) then
    raise exception 'a named region is required' using errcode = '22023';
  end if;
  if (prior->>'ownTimeZone') is not distinct from zone then
    -- Exact retries never repeat the write or audit. Initial organization
    -- confirmation still uses its original setter, even for the same zone.
    if node.parent_id is null and exists (select 1 from public.organizations where id = org and time_zone_confirmed_at is null) then
      perform public.set_group_time_zone(null, null, zone);
    end if;
    return public.get_organization_group_time_zone(p_selected_hat, org, node.id);
  end if;
  if (prior->>'ownTimeZone') is distinct from nullif(pg_catalog.btrim(p_previous_zone), '') then
    raise exception 'group time zone changed since it was read' using errcode = '23505';
  end if;
  -- Preserve the established permissions, confirmation and audit for linked
  -- rows; no second zone is copied onto their group mirror.
  if node.parent_id is null then perform public.set_group_time_zone(null, null, zone);
  elsif node.chapter_id is not null then perform public.set_group_time_zone(node.chapter_id, null, zone);
  elsif node.unit_id is not null then
    perform public.set_group_time_zone(private.organization_group_chapter(org, node.id), node.unit_id, zone);
  else
    update private.organization_groups item set time_zone = zone where item.organization_id = org and item.id = node.id;
    insert into public.organization_configuration_audit(organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
    values (org, (select auth.uid()), 'setting_updated', 'time_zone.group',
      pg_catalog.jsonb_build_object('groupId', node.id, 'timeZone', prior->>'ownTimeZone'),
      pg_catalog.jsonb_build_object('groupId', node.id, 'timeZone', zone), pg_catalog.clock_timestamp());
  end if;
  return public.get_organization_group_time_zone(p_selected_hat, org, node.id);
end;
$function$;
revoke all on function public.set_organization_group_time_zone(text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.set_organization_group_time_zone(text, uuid, uuid, text, text) to authenticated;

-- Existing readers keep their callers and their held behavior.
CREATE OR REPLACE FUNCTION private.group_time_zone(p_organization_id uuid, p_chapter_id text DEFAULT NULL::text, p_unit_id uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  organization_zone text;
  chapter_zone text;
  unit_zone text;
  target_group uuid;
begin
  select o.time_zone into organization_zone
    from public.organizations o
   where o.id = p_organization_id;
  if not found then
    raise exception 'unknown group' using errcode = '22023';
  end if;
  if p_chapter_id is not null then
    select c.time_zone into chapter_zone
      from public.chapters c
     where c.id = p_chapter_id and c.organization_id = p_organization_id;
    if not found then
      raise exception 'unknown group' using errcode = '22023';
    end if;
  end if;
  if p_unit_id is not null then
    select u.time_zone into unit_zone
      from private.chapter_units u
     where u.id = p_unit_id and u.chapter_id = p_chapter_id and u.organization_id = p_organization_id;
    if not found then
      raise exception 'unknown group' using errcode = '22023';
    end if;
  end if;
  if not private.group_time_zones_released(p_organization_id) then
    return 'America/New_York'; -- fixed-zone: what every group reads until the switch is released
  end if;
  if p_unit_id is not null then
    select node.id into target_group from private.organization_groups node
    where node.organization_id = p_organization_id and node.unit_id = p_unit_id;
  elsif p_chapter_id is not null then
    select node.id into target_group from private.organization_groups node
    where node.organization_id = p_organization_id and node.chapter_id = p_chapter_id;
  end if;
  if target_group is not null then
    return private.organization_group_time_zone(p_organization_id, target_group);
  end if;
  -- A default unit has no group mirror and keeps its established own zone.
  return coalesce(unit_zone, chapter_zone, organization_zone);
end;
$function$;
revoke all on function private.group_time_zone(uuid, text, uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.person_time_zone(p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  home_chapter text;
  home_organization uuid;
  home_unit uuid;
  home_group uuid;
begin
  select p.chapter_id, c.organization_id into home_chapter, home_organization
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships m on m.user_id = p.id and m.chapter_id = c.id and m.status = 'active'
    join public.organization_memberships o on o.user_id = p.id and o.organization_id = c.organization_id and o.status = 'active'
   where p.id = p_user_id;
  if home_chapter is not null then
    -- Remove ancestor placements before choosing the lowest group. Several
    -- incomparable placements still fall back to the existing chapter rule.
    with recursive ancestry as (
      select placement.group_id as origin, node.id, node.parent_id
      from private.organization_group_members placement
      join private.organization_groups node on node.organization_id = placement.organization_id and node.id = placement.group_id
      where placement.organization_id = home_organization and placement.user_id = p_user_id and placement.chapter_id = home_chapter
      union
      select child.origin, node.id, node.parent_id from ancestry child
      join private.organization_groups node on node.organization_id = home_organization and node.id = child.parent_id
    )
    select min(placement.group_id::text)::uuid into home_group
    from private.organization_group_members placement
    where placement.organization_id = home_organization and placement.user_id = p_user_id and placement.chapter_id = home_chapter
      and not exists (select 1 from ancestry where ancestry.id = placement.group_id and ancestry.origin <> placement.group_id)
    having pg_catalog.count(*) = 1;
    if home_group is not null and exists (select 1 from private.organization_groups node
      where node.organization_id = home_organization and node.id = home_group and node.chapter_id is null) then
      return private.organization_group_time_zone(home_organization, home_group);
    end if;
    -- private.chapter_unit_has_member also counts an active member with no
    -- unit row in this chapter as a member of its default unit.
    select min(u.id::text)::uuid into home_unit
      from private.chapter_units u
     where u.organization_id = home_organization and u.chapter_id = home_chapter
       and private.chapter_unit_has_member(u.id, home_chapter, p_user_id)
    having pg_catalog.count(*) = 1;
    return private.record_time_zone(home_organization, home_chapter, home_unit);
  end if;
  select min(m.organization_id::text)::uuid into home_organization
    from public.organization_memberships m
   where m.user_id = p_user_id and m.status = 'active'
  having pg_catalog.count(*) = 1;
  return private.record_time_zone(home_organization, null, null);
end;
$function$;
revoke all on function private.person_time_zone(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.group_time_zones_payload(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'released', true,
    'personTimeZone', private.person_time_zone((select auth.uid())),
    'organization', pg_catalog.jsonb_build_object(
      'timeZone', o.time_zone,
      'confirmed', o.time_zone_confirmed_at is not null,
      'confirmedAt', o.time_zone_confirmed_at,
      'canChange', private.has_organization_role(o.id, array['admin'])),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', c.id,
          'name', c.name,
          'ownTimeZone', c.time_zone,
          'timeZone', private.group_time_zone(o.id, c.id),
          'canChange', private.has_organization_role(o.id, array['admin']) or private.chapter_unit_manageable(c.id))
        order by c.order_index, c.name, c.id)
        from public.chapters c
       where c.organization_id = o.id), '[]'::jsonb),
    'units', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'unitId', u.id,
          'chapterId', u.chapter_id,
          'name', u.name,
          'ownTimeZone', u.time_zone,
          'timeZone', private.group_time_zone(o.id, c.id, u.id))
        order by c.order_index, c.name, pg_catalog.lower(u.name), u.id)
        from private.chapter_units u
        join public.chapters c on c.id = u.chapter_id and c.organization_id = o.id
       where u.organization_id = o.id), '[]'::jsonb))
    from public.organizations o
   where o.id = p_organization_id;
$function$;
revoke all on function private.group_time_zones_payload(uuid) from public, anon, authenticated, service_role;



-- Refresh only the catalog receipts of the three replaced clocks and the
-- new ancestry helper when they participate in the lifecycle read surface.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select item.kind, item.schema_name, item.table_name, item.object_name, item.definition_hash
from private.account_lifecycle_trigger_surface() item
where item.kind = 'function' and item.schema_name = 'private'
  and pg_catalog.split_part(item.object_name, '(', 1) in
    ('group_time_zone', 'person_time_zone', 'group_time_zones_payload', 'organization_group_time_zone')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

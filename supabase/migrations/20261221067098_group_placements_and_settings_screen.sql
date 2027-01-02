-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491): people in
-- departments, and what the screen for a group's own settings needs.
--
-- 1. public.get_group_placements and public.set_group_placement: an Admin,
--    Coordinator or President places somebody in a department or another group
--    below a unit or a chapter, moves them, or takes them out. Until now such a
--    group could be made but nothing could put a person in it. Whose chapters an
--    officer reaches is the rule of 034000: the role held for the organization or
--    the whole chapter, or a group assigned above the chapter.
-- 2. A placement opens nobody's file. Only somebody in the unit can be placed
--    below it, so a unit's Steward already reaches them. Leaving the unit, or
--    removing it, ends the placements below it.
-- 3. A chapter's own Coordinator, President or Admin finds the chapter in
--    public.list_nested_organization_group_children, which was empty for them.
-- 4. public.get_organization_group_settings also answers the choices and what the
--    group takes from above. features.governance.per_unit_settings stays held.
-- 5. A follow-up of 034000: an assignment that ends with its role gets an audit entry.
-- 6. A placement is the member's own data and joins their data export.
--
-- No row changes, except the manifest row of private.organization_group_members.
-- ACCESS EXCLUSIVE on organization_audit_events for one check validation, last of all
-- and after the group assignments, the order in which the app writes the two.
-- Rollback: supabase/rollback/20261221067098_group_placements_and_settings_screen.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

-- The inventory of every trigger and function takes long (about 23 seconds on
-- SAMPLE), so it is read here, before this file locks anything people use.
do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete before the migration' using errcode = '55000';
  end if;
end;
$inventory$;

do $predecessor$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.list_nested_organization_group_children(uuid,uuid,integer)', '1de948df28b94c008072c6569b56e977'),
    ('private.place_chapter_unit_member()', '6ce10ee82c654d50be53350b9b6b1b61'),
    ('private.remember_unit_organization_group()', 'd7569f2d78e92ce5f9046ba7fcb4f7d0'),
    ('private.mirror_unit_organization_group()', '479cabe243efbdd7ca77df62035f424a'),
    ('private.account_lifecycle_export_additional_domains(uuid)', 'fddda043c5db3b7df7a47bce43e1b109'),
    ('public.get_organization_group_settings(text,uuid,uuid)', 'f5d1b31d34131b533afd69bdf927c1d1')
  ) as stored(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  -- The second one is this file's own, left by a rollback over entries that need it.
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.organization_audit_events'::regclass and con.conname = 'organization_audit_events_event_type_check')
    not in ('d9d9583d0bb9c19513ef6dc8360aa357', '746762d12b3c76631f4c7317f5d7df81') then
    raise exception 'unreviewed constraint: organization_audit_events_event_type_check' using errcode = '55000';
  end if;
  if (select pg_catalog.count(*) from private.account_lifecycle_manifest m
      where m.schema_name = 'private' and m.table_name = 'organization_group_members'
        and m.user_column = 'user_id' and m.export_disposition = 'excluded_with_reason') <> 1 then
    raise exception 'unreviewed predecessor: the organization_group_members export row' using errcode = '55000';
  end if;
end;
$predecessor$;

-- Ends the placements in the departments below a unit: one person's when they
-- leave the unit, everybody's when the unit goes. The unit's own group is left
-- to the triggers that keep it equal to private.chapter_unit_members.
create function private.release_placements_below_unit(p_unit uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid()), p_user], array[]::uuid[]);
  with recursive below as (
    select child.organization_id, child.id
    from private.organization_groups top
    join private.organization_groups child on child.organization_id = top.organization_id and child.parent_id = top.id
    where top.unit_id = p_unit
    union all
    select child.organization_id, child.id
    from below
    join private.organization_groups child on child.organization_id = below.organization_id and child.parent_id = below.id
  )
  delete from private.organization_group_members placed
  using below
  where placed.organization_id = below.organization_id and placed.group_id = below.id
    and (p_user is null or placed.user_id = p_user);
end;
$function$;
revoke all on function private.release_placements_below_unit(uuid, uuid) from public, anon, authenticated, service_role;

-- Which group gives each setting a place below p_group takes, the nearest first.
create function private.group_setting_sources(p_organization uuid, p_group uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive up as (
    select node.parent_id, node.name, node.setting_defaults, 1 as depth
    from private.organization_groups node
    where node.organization_id = p_organization and node.id = p_group
    union all
    select parent.parent_id, parent.name, parent.setting_defaults, child.depth + 1
    from up child
    join private.organization_groups parent on parent.organization_id = p_organization and parent.id = child.parent_id
  )
  select coalesce(pg_catalog.jsonb_object_agg(nearest.key, nearest.name), '{}'::jsonb)
  from (
    select distinct on (entry.key) entry.key, up.name
    from up cross join lateral pg_catalog.jsonb_object_keys(up.setting_defaults) entry(key)
    order by entry.key, up.depth
  ) nearest;
$function$;
revoke all on function private.group_setting_sources(uuid, uuid) from public, anon, authenticated, service_role;

-- Who places people in the groups of a chapter: an Admin, Coordinator or
-- President, judged on the role in use, held for the organization, for the whole
-- chapter, or through an assigned group above the chapter (10A). A placement
-- gives nobody the powers of an office and opens nobody's file. Never in a
-- PIN session.
create function private.group_placement_officer(p_selected_hat text, p_chapter text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((select auth.uid()) is not null
    and p_selected_hat in ('admin', 'coordinator', 'vp')
    and private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and exists (
      select 1 from public.chapters chapter
      join public.organizations tenant on tenant.id = chapter.organization_id
        and tenant.kind = 'union' and tenant.status = 'active'
      where chapter.id = p_chapter
        and chapter.organization_id = private.current_mobile_staff_organization()
        and (private.chapter_organization_role_allowed(chapter.id, array[p_selected_hat])
          or private.member_has_chapter_role(chapter.id, array[p_selected_hat]))), false);
$function$;
revoke all on function private.group_placement_officer(text, text) from public, anon, authenticated, service_role;

-- The people a group can hold: active members of its chapter, and of the unit
-- it sits below when there is one, so a unit's Steward reaches everybody in
-- the departments below the unit. Right after an import the recorded row counts
-- can still say nobody, and a nested loop then compares everybody with everybody
-- (3.6 s for 5,000 people instead of 0.04 s), so this one never uses it.
create function private.group_placement_candidates(p_organization uuid, p_group uuid)
returns table(user_id uuid)
language sql
stable
security definer
set search_path = ''
set enable_nestloop = off
as $function$
  with place as materialized (
    select private.organization_group_chapter(p_organization, p_group) as chapter_id,
      private.organization_group_unit(p_organization, p_group) as unit_id
  )
  select membership.user_id
  from place
  join public.member_chapter_memberships membership on membership.chapter_id = place.chapter_id and membership.status = 'active'
  join public.organization_memberships organization_membership on organization_membership.user_id = membership.user_id
    and organization_membership.organization_id = p_organization and organization_membership.status = 'active'
  where place.unit_id is null or exists (
    select 1 from private.chapter_unit_members unit_member
    where unit_member.unit_id = place.unit_id and unit_member.chapter_id = place.chapter_id
      and unit_member.user_id = membership.user_id);
$function$;
revoke all on function private.group_placement_candidates(uuid, uuid) from public, anon, authenticated, service_role;

-- One read for the form. Without p_find it lists who is in the group; with it,
-- the people of the same unit or chapter whose name holds the text, each saying
-- whether they are here already. A chapter or a unit answers places = false:
-- its people are chosen in the chapter's access settings. A group the caller
-- does not reach, one above the chapters and one that does not exist get the
-- same refusal.
create function public.get_group_placements(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid,
  p_find text default null, p_offset integer default 0, p_limit integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  chapter text;
  unit uuid;
  linked boolean;
  search text;
  first_row integer := greatest(coalesce(p_offset, 0), 0);
  page_limit integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  people jsonb;
begin
  if (select auth.uid()) is null or org is null or p_expected_organization_id is distinct from org
    or not coalesce(private.mfa_satisfied(), false) or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'group unavailable' using errcode = '42501';
  end if;
  select private.organization_group_chapter(org, node.id), private.organization_group_unit(org, node.id),
      node.chapter_id is not null or node.unit_id is not null
    into chapter, unit, linked
  from private.organization_groups node where node.organization_id = org and node.id = p_group_id;
  if chapter is null or not private.group_placement_officer(p_selected_hat, chapter) then
    raise exception 'group unavailable' using errcode = '42501';
  end if;
  if linked then
    return pg_catalog.jsonb_build_object('groupId', p_group_id, 'places', false);
  end if;
  if pg_catalog.char_length(p_find) > 120 or first_row > 100000 then
    raise exception 'search or page out of range' using errcode = '22023';
  end if;
  -- Names compare without case, accents or invisible characters. Written out in
  -- built-in functions, here and below: the shared name helper costs about
  -- 0.4 ms a name, and a chapter can hold tens of thousands.
  search := coalesce(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(
      pg_catalog.normalize(pg_catalog.lower(p_find), 'NFKD'), '[\u0300-\u036f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]', '', 'g'), '\s+', ' ', 'g')), '');
  with candidates as materialized (
    select candidate.user_id from private.group_placement_candidates(org, p_group_id) candidate
    -- Without a search only the people who are here are read further.
    where search <> '' or exists (select 1 from private.organization_group_members placed
      where placed.organization_id = org and placed.group_id = p_group_id and placed.user_id = candidate.user_id)
  ), found as (
    select profile.id, profile.full_name, pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(
      pg_catalog.normalize(pg_catalog.lower(profile.full_name), 'NFKD'), '[\u0300-\u036f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]', '', 'g'), '\s+', ' ', 'g')) as sort_name,
      exists (select 1 from private.organization_group_members placed
        where placed.organization_id = org and placed.group_id = p_group_id and placed.user_id = profile.id) as here
    -- One look by key for each of them, whatever the recorded row counts say.
    from candidates cross join lateral (select person.id, person.full_name
      from public.member_profiles person where person.id = candidates.user_id limit 1) profile
  ), chosen as (
    select found.*, pg_catalog.count(*) over () as total,
      pg_catalog.count(*) over (partition by found.sort_name) > 1 as same_name,
      pg_catalog.row_number() over (order by found.sort_name nulls last, found.id) as position
    from found
    where case when search = '' then found.here else pg_catalog.strpos(found.sort_name, search) > 0 end
  )
  select pg_catalog.jsonb_build_object('total', coalesce(pg_catalog.max(chosen.total), 0),
    'people', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', chosen.id, 'name', chosen.full_name, 'here', chosen.here, 'sameName', chosen.same_name,
      -- The person's other groups in this chapter, so two people with one name can be told apart.
      'also', (select coalesce(pg_catalog.jsonb_agg(other.name order by other.name, other.id), '[]'::jsonb)
        from private.organization_group_members placed
        join private.organization_groups other on other.organization_id = placed.organization_id and other.id = placed.group_id
        where placed.organization_id = org and placed.user_id = chosen.id and placed.chapter_id = chapter
          and placed.group_id <> p_group_id and other.chapter_id is null and (unit is null or other.unit_id is distinct from unit))
    ) order by chosen.position) filter (where chosen.position > first_row and chosen.position <= first_row + page_limit), '[]'::jsonb))
    into people
  from chosen;
  return people || pg_catalog.jsonb_build_object('groupId', p_group_id, 'places', true,
    'offset', first_row, 'hasMore', (people ->> 'total')::integer > first_row + page_limit,
    -- Whose people this group takes: the unit above it, or the chapter.
    'within', (select pg_catalog.jsonb_build_object('name', node.name, 'kind', case when node.unit_id is null then 'chapter' else 'unit' end)
      from private.organization_groups node
      where node.organization_id = org and case when unit is null then node.chapter_id = chapter else node.unit_id = unit end),
    -- Where somebody here can be moved: the other groups below the same unit, or straight below the same chapter.
    'moveTo', (with recursive below as (
        select node.id, node.name as path, node.unit_id, 0 as depth
        from private.organization_groups node
        where node.organization_id = org and case when unit is null then node.chapter_id = chapter else node.unit_id = unit end
        union all
        select child.id, case when below.depth = 0 then child.name else below.path || ' / ' || child.name end, child.unit_id, below.depth + 1
        from below
        join private.organization_groups child on child.organization_id = org and child.parent_id = below.id
        where below.depth = 0 or below.unit_id is null
      ), targets as (
        select below.id, below.path from below
        where below.depth > 0 and below.unit_id is null and below.id <> p_group_id
        order by below.path, below.id limit 200
      )
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', targets.id, 'path', targets.path)
        order by targets.path, targets.id), '[]'::jsonb) from targets));
end;
$function$;
revoke all on function public.get_group_placements(text, uuid, uuid, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_group_placements(text, uuid, uuid, text, integer, integer) to authenticated;

-- One write: into a group (no from), out of one (no to), or from one to another.
-- Repeating a press whose answer was lost changes nothing and writes no second
-- audit entry. Somebody who is no longer in the group they were seen in is left
-- where they are.
create function public.set_group_placement(p_selected_hat text, p_expected_organization_id uuid, p_user_id uuid,
  p_from_group_id uuid, p_to_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  named record;
  was_there boolean;
  is_there boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid()), p_user_id], array[]::uuid[]);
  org := private.current_mobile_staff_organization();
  if (select auth.uid()) is null or org is null or p_expected_organization_id is distinct from org
    or not coalesce(private.mfa_satisfied(), false) or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'group unavailable' using errcode = '42501';
  end if;
  if p_user_id is null or p_from_group_id is not distinct from p_to_group_id then
    raise exception 'name a person and one or two groups' using errcode = '22023';
  end if;
  -- Both ends are checked before anything is read about the person.
  for named in
    select node.id as found_id, private.organization_group_chapter(org, node.id) as chapter_id,
      node.chapter_id is not null or node.unit_id is not null as linked
    from pg_catalog.unnest(array[p_from_group_id, p_to_group_id]) asked(id)
    left join private.organization_groups node on node.organization_id = org and node.id = asked.id
    where asked.id is not null
  loop
    if named.found_id is null or named.chapter_id is null
      or not private.group_placement_officer(p_selected_hat, named.chapter_id) then
      raise exception 'group unavailable' using errcode = '42501';
    end if;
    if named.linked then
      raise exception 'the people of a chapter or a unit are chosen in the chapter''s access settings' using errcode = '22023';
    end if;
  end loop;
  was_there := exists (select 1 from private.organization_group_members placed
    where placed.organization_id = org and placed.group_id = p_from_group_id and placed.user_id = p_user_id);
  is_there := exists (select 1 from private.organization_group_members placed
    where placed.organization_id = org and placed.group_id = p_to_group_id and placed.user_id = p_user_id);
  if not was_there and (p_to_group_id is null or is_there) then
    return pg_catalog.jsonb_build_object('userId', p_user_id, 'fromGroupId', p_from_group_id, 'groupId', p_to_group_id, 'changed', false);
  end if;
  if p_from_group_id is not null and not was_there then
    raise exception 'the person is no longer in that group; read it again' using errcode = 'PT409';
  end if;
  if p_to_group_id is not null and not exists (
    select 1 from private.group_placement_candidates(org, p_to_group_id) candidate where candidate.user_id = p_user_id) then
    raise exception 'only an active member of the unit or chapter above can be placed here' using errcode = '22023';
  end if;
  delete from private.organization_group_members placed
  where placed.organization_id = org and placed.group_id = p_from_group_id and placed.user_id = p_user_id;
  if p_to_group_id is not null and not is_there then
    insert into private.organization_group_members(organization_id, group_id, user_id, chapter_id)
    values (org, p_to_group_id, p_user_id, private.organization_group_chapter(org, p_to_group_id));
  end if;
  perform private.mi1_write_tenant_audit(org, 'group_placement_changed', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'chapterId', private.organization_group_chapter(org, coalesce(p_to_group_id, p_from_group_id)),
    'entityType', 'group', 'entityId', coalesce(p_to_group_id, p_from_group_id),
    'sourceId', case when p_to_group_id is not null then p_from_group_id end,
    'action', case when p_from_group_id is null then 'place' when p_to_group_id is null then 'take_out' else 'move' end)));
  return pg_catalog.jsonb_build_object('userId', p_user_id, 'fromGroupId', p_from_group_id, 'groupId', p_to_group_id, 'changed', true);
end;
$function$;
revoke all on function public.set_group_placement(text, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_group_placement(text, uuid, uuid, uuid, uuid) to authenticated;

-- An assignment also ends when the role it rests on is taken away (the foreign
-- keys of 034000). That gets an audit entry of its own. An Admin who removes the
-- assignment writes one already, and an account or an organization that is being
-- deleted gets none. The ledger names an actor on every entry; when nobody is
-- signed in (a service or an operator), it is the person whose role ended, as
-- private.mi1_write_tenant_audit records a service, and the reason says so.
create function private.record_ended_group_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid()), old.user_id], array[]::uuid[]);
  if (case when old.chapter_id is null then exists (
      select 1 from public.organization_role_grants held
      where held.organization_id = old.organization_id and held.user_id = old.user_id and held.role = old.role)
    else exists (
      select 1 from public.member_role_chapters held
      where held.user_id = old.user_id and held.role = old.role and held.chapter_id = old.chapter_id) end) then
    return null;
  end if;
  insert into public.organization_audit_events(organization_id, event_type, actor_user_id, idempotency_key, metadata)
  select tenant.id, 'group_role_anchor_changed', coalesce(actor.id, old.user_id), extensions.gen_random_uuid(),
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('userId', old.user_id, 'role', old.role, 'chapterId', old.chapter_id,
      'entityType', 'group', 'entityId', old.group_id, 'action', 'end', 'reasonCode', case when actor.id is null then 'role_ended_by_service' else 'role_ended' end))
  from public.organizations tenant
  left join auth.users actor on actor.id = (select auth.uid())
  where tenant.id = old.organization_id
    and exists (select 1 from auth.users person where person.id = old.user_id);
  return null;
end;
$function$;
revoke all on function private.record_ended_group_assignment() from public, anon, authenticated, service_role;
create trigger organization_group_assignment_ended
after delete on private.organization_group_steward_roots
for each row execute function private.record_ended_group_assignment();

-- public.list_nested_organization_group_children(uuid,uuid,integer)
CREATE OR REPLACE FUNCTION public.list_nested_organization_group_children(p_parent_id uuid DEFAULT NULL::uuid, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    and (private.has_organization_role(org, array[scope.role])
      -- #9491 (10A): a Coordinator or President who holds the role in a chapter browses the groups assigned to them.
      or (scope.chapter_id is not null
        and (not private.staff_mfa_required(org) or private.has_second_factor(caller))
        and exists (select 1 from private.live_group_assignments(caller, scope.role) live
          where live.organization_id = org and live.group_id = scope.group_id)));
  -- #9491: a Coordinator, President or Admin of a whole chapter starts at that
  -- chapter, so they can open its units and departments. Left out where an
  -- assigned group already leads there. A Coordinator or President of the whole
  -- organization with no assigned group starts at their selected chapter.
  select anchors || coalesce(pg_catalog.array_agg(distinct node.id), '{}'::uuid[]) into anchors
  from public.chapters chapter
  join private.organization_groups node on node.organization_id = org and node.chapter_id = chapter.id
  where chapter.organization_id = org
    and (exists (select 1 from private.effective_chapter_roles held
      where held.user_id = caller and held.chapter_id = chapter.id and held.role in ('coordinator', 'vp', 'admin')
        and private.member_has_chapter_role(chapter.id, array[held.role])
        and not private.group_anchor_covers(caller, held.role, chapter.id))
      or (pg_catalog.cardinality(anchors) = 0 and chapter.id = private.current_member_chapter()
        and private.has_organization_role(org, array['coordinator', 'vp'])));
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

-- private.place_chapter_unit_member()
CREATE OR REPLACE FUNCTION private.place_chapter_unit_member()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- #9491: whoever leaves a unit leaves the departments below it.
    perform private.release_placements_below_unit(old.unit_id, old.user_id);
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

-- private.remember_unit_organization_group()
CREATE OR REPLACE FUNCTION private.remember_unit_organization_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  -- #9491: a removed unit's people leave the departments below it, as they leave the unit.
  perform private.release_placements_below_unit(old.id, null);
  insert into private.organization_group_archived_units (unit_id, organization_id, group_id)
  select old.id, g.organization_id, g.id
  from private.organization_groups g
  where g.unit_id = old.id and g.organization_id = old.organization_id
  on conflict (unit_id) do update
    set organization_id = excluded.organization_id, group_id = excluded.group_id, archived_at = pg_catalog.now();
  return old;
end;
$function$;

-- private.mirror_unit_organization_group()
CREATE OR REPLACE FUNCTION private.mirror_unit_organization_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if tg_op = 'INSERT' then
    -- #9491: whoever was placed in its group while it was archived is not a member of the unit.
    delete from private.organization_group_members m
    using private.organization_group_archived_units a, private.organization_groups g
    where a.unit_id = new.id and g.organization_id = a.organization_id and g.id = a.group_id
      and g.organization_id = new.organization_id and g.unit_id is null and g.chapter_id is null
      and m.organization_id = g.organization_id and m.group_id = g.id;
    update private.organization_groups g set unit_id = new.id
    from private.organization_group_archived_units a
    where a.unit_id = new.id and g.organization_id = a.organization_id and g.id = a.group_id
      and g.organization_id = new.organization_id and g.unit_id is null and g.chapter_id is null;
    delete from private.organization_group_archived_units a where a.unit_id = new.id;
  end if;
  perform private.sync_unit_organization_group(new.id, false);
  -- #9491: a restored unit comes back with nobody in it, so nobody stays in the
  -- departments it stands above again.
  if tg_op = 'INSERT' then
    perform private.release_placements_below_unit(new.id, null);
  end if;
  return null;
end;
$function$;

-- private.account_lifecycle_export_additional_domains(uuid)
CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'hat',l.hat,'entries',l.entries,'board',l.board,'share_id',l.share_id,'shared_at',l.shared_at) order by l.chapter_id,l.hat) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
    'pulse_saved_charts', private.account_lifecycle_export_pulse_saved_charts(p_caller), 'chapter_bid_entries', private.account_lifecycle_export_chapter_bid_entries(p_caller), 'chapter_seniority_entries', private.account_lifecycle_export_chapter_seniority_entries(p_caller), 'chapter_channel_poll_votes', private.account_lifecycle_export_chapter_channel_poll_votes(p_caller), 'chapter_space_notification_settings', private.account_lifecycle_export_chapter_space_notification_settings(p_caller), 'chapter_task_watchers', private.account_lifecycle_export_chapter_task_watchers(p_caller), 'chapter_thread_posts', private.account_lifecycle_export_chapter_thread_posts(p_caller), 'chapter_threads', private.account_lifecycle_export_chapter_threads(p_caller), 'compass_message_briefings', private.account_lifecycle_export_compass_message_briefings(p_caller), 'compass_workspace_preferences', private.account_lifecycle_export_compass_workspace_preferences(p_caller), 'member_ballot_votes', private.account_lifecycle_export_member_ballot_votes(p_caller), 'member_broadcast_receipts', private.account_lifecycle_export_member_broadcast_receipts(p_caller), 'member_chapter_memberships', private.account_lifecycle_export_member_chapter_memberships(p_caller), 'member_emergency_checklists', private.account_lifecycle_export_member_emergency_checklists(p_caller), 'member_event_contact_links', private.account_lifecycle_export_member_event_contact_links(p_caller), 'member_event_contact_opt_ins', private.account_lifecycle_export_member_event_contact_opt_ins(p_caller), 'member_message_reactions', private.account_lifecycle_export_member_message_reactions(p_caller), 'member_message_reminders', private.account_lifecycle_export_member_message_reminders(p_caller), 'member_message_resources', private.account_lifecycle_export_member_message_resources(p_caller), 'member_profile_details', private.account_lifecycle_export_member_profile_details(p_caller), 'member_qa_votes', private.account_lifecycle_export_member_qa_votes(p_caller), 'member_report_preferences', private.account_lifecycle_export_member_report_preferences(p_caller), 'member_reward_tier_attainment', private.account_lifecycle_export_member_reward_tier_attainment(p_caller), 'member_saved_messages', private.account_lifecycle_export_member_saved_messages(p_caller), 'member_weekly_question_promotions', private.account_lifecycle_export_member_weekly_question_promotions(p_caller), 'member_weekly_question_supports', private.account_lifecycle_export_member_weekly_question_supports(p_caller), 'member_weekly_questions', private.account_lifecycle_export_member_weekly_questions(p_caller), 'organization_engagement_events', private.account_lifecycle_export_organization_engagement_events(p_caller), 'organization_live_poll_votes', private.account_lifecycle_export_organization_live_poll_votes(p_caller), 'organization_memberships', private.account_lifecycle_export_organization_memberships(p_caller), 'organization_pulse_events', private.account_lifecycle_export_organization_pulse_events(p_caller), 'steward_contact_preferences', private.account_lifecycle_export_steward_contact_preferences(p_caller), 'steward_private_reminders', private.account_lifecycle_export_steward_private_reminders(p_caller), 'compass_training_member_consents', private.account_lifecycle_export_compass_training_member_consents(p_caller), 'compass_training_samples', private.account_lifecycle_export_compass_training_samples(p_caller)
  ) || pg_catalog.jsonb_build_object(
    'chapter_unit_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'unit_id',m.unit_id) order by m.chapter_id,m.unit_id) from private.chapter_unit_members m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_committee_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'committee_id',m.committee_id) order by m.chapter_id,m.committee_id) from private.chapter_committee_members m where m.user_id=p_caller),'[]'::jsonb),
    'organization_steward_unit_assignments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('organization_id',m.organization_id,'user_id',m.user_id,'role',m.role,'chapter_id',m.chapter_id,'unit_id',m.unit_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id) from private.organization_steward_unit_assignments m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_role_scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'role',m.role,'unit_id',m.unit_id,'committee_id',m.committee_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id,m.role) from private.chapter_role_scopes m where m.user_id=p_caller),'[]'::jsonb)
  ) || jsonb_build_object('chapter_financial_requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'chapter_id',r.chapter_id,'subject_id',r.subject_id,'kind',r.kind,'title',r.title,'description',r.description,'amount',r.amount,'currency',r.currency,'status',r.status,'decision_note',r.decision_note,'revision',r.revision,'created_at',r.created_at,'decided_at',r.decided_at) order by r.created_at,r.id) from private.chapter_financial_requests r where r.subject_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('member_referral_payouts_waiting', private.account_lifecycle_export_member_referral_payouts_waiting(p_caller))
  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('app_feedback', private.account_lifecycle_export_app_feedback(p_caller))
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at,'home_glass',c.home_glass,'home_motion_reset',c.home_motion_reset) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('coordinator_people_current',private.account_lifecycle_export_coordinator_people_current(p_caller),'coordinator_people_history',private.account_lifecycle_export_coordinator_people_history(p_caller))
  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('weekly_response', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('period_id',r.period_id,'workload',r.workload,'safety',r.safety) order by r.period_id) from private.weekly_response r join private.weekly_period p on p.id=r.period_id where r.author_id=p_caller and r.workload is not null and p.closes + interval '720 hours' > pg_catalog.statement_timestamp()),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_evidence_log_entries', private.account_lifecycle_export_member_evidence_log_entries(p_caller),
    'member_evidence_log_files', private.account_lifecycle_export_member_evidence_log_files(p_caller)
  )
  || pg_catalog.jsonb_build_object('case_filing_states', private.account_lifecycle_export_case_filing_states(p_caller))
  || pg_catalog.jsonb_build_object('platform_work_sessions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'entered_as',s.entered_as,'work_day',s.work_day,'started_at',s.started_at,'ended_at',s.ended_at,'typed_minutes',s.typed_minutes,'note',s.note) order by s.work_day,s.started_at,s.id) from private.platform_work_sessions s where s.user_id=p_caller and s.removed_at is null),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('steward_action_plans', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', p.id, 'organization_id', p.organization_id, 'chapter_id', p.chapter_id,
      'title', p.title, 'answers', p.answers, 'updated_at', p.updated_at
    ) order by p.updated_at, p.id)
    from private.steward_action_plans p where p.author_id = p_caller
  ), '[]'::jsonb))
  -- #14450: the caller's own photos, ordered by organization and chapter.
  || pg_catalog.jsonb_build_object('chapter_profile_photos', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'organization_id', p.organization_id, 'chapter_id', p.chapter_id,
      'pixels', replace(pg_catalog.encode(p.pixels, 'base64'), chr(10), '')
    ) order by p.organization_id, p.chapter_id)
    from private.chapter_profile_photos p where p.user_id = p_caller
  ), '[]'::jsonb))
  -- #14666 (owner answer 10A): each staff-only workplace issue that names the
  -- caller, with its title, date raised and status only.
  || pg_catalog.jsonb_build_object('chapter_workplace_issue_members', private.account_lifecycle_export_workplace_issues(p_caller))
  -- #9491: where the caller sits in the organization's groups.
  || pg_catalog.jsonb_build_object('organization_group_members', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'organization_id', m.organization_id, 'chapter_id', m.chapter_id, 'group_id', m.group_id,
      'group_name', g.name, 'group_kind', g.kind, 'created_at', m.created_at
    ) order by m.organization_id, m.chapter_id, g.name, m.group_id)
    from private.organization_group_members m
    join private.organization_groups g on g.organization_id = m.organization_id and g.id = m.group_id
    where m.user_id = p_caller
  ), '[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;

-- public.get_organization_group_settings(text,uuid,uuid)
CREATE OR REPLACE FUNCTION public.get_organization_group_settings(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  own jsonb;
  above uuid;
  base jsonb;
begin
  if (select auth.uid()) is null or org is null or p_selected_hat is distinct from 'admin'
    or p_expected_organization_id is distinct from org or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true)
    or not coalesce(private.has_organization_role(org, array['admin']), false)
    or not exists (select 1 from public.organizations tenant where tenant.id = org and tenant.kind = 'union') then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  if not private.unit_settings_released(org) then return pg_catalog.jsonb_build_object('released', false); end if;
  if not private.group_above_chapters(org, p_group_id) then
    raise exception 'group unavailable in the organization' using errcode = '42501';
  end if;
  select node.setting_defaults, node.parent_id into own, above from private.organization_groups node
  where node.organization_id = org and node.id = p_group_id;
  -- What the screen needs beside the group's own values: the organization's
  -- choices (any of its chapters names them; null without a chapter), what the
  -- group takes from above where it sets nothing, and from which group.
  select private.unit_settings_base(chapter.id) - 'capabilities' into base from public.chapters chapter
  where chapter.organization_id = org order by chapter.id limit 1;
  return pg_catalog.jsonb_build_object('released', true, 'groupId', p_group_id, 'defaults', coalesce(own, '{}'::jsonb),
    'organization', base, 'inherited', base || private.group_settings_at(org, above),
    'inheritedFrom', private.group_setting_sources(org, above),
    'formChoices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', f.key, 'labelEn', f.label_en, 'labelEs', f.label_es) order by f.key)
      from (select distinct on (t.key) t.key, t.label_en, t.label_es, t.active from public.form_templates t
        where t.is_platform_seed or t.organization_id = org
        order by t.key, (t.organization_id is not null) desc, t.version desc) f where f.active), '[]'::jsonb),
    'templateChoices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', t.template_key, 'labelEn', t.label_en, 'labelEs', t.label_es) order by t.template_key)
      from private.chapter_task_template_catalog t where t.active), '[]'::jsonb));
end;
$function$;

update private.account_lifecycle_manifest
set export_disposition = 'included',
    export_projection = 'additional_domains',
    export_projection_version = 1,
    export_domain = 'additionalDomains.organization_group_members',
    export_columns = array['organization_id', 'chapter_id', 'group_id', 'group_name', 'group_kind', 'created_at']::text[],
    exclusion_reason = null,
    note = '#9491: every group the person is placed in, with its name and kind. Removed with the account or the chapter membership.',
    reviewed_at = date '2026-12-24'
where schema_name = 'private' and table_name = 'organization_group_members' and user_column = 'user_id';

-- The account-lifecycle review names functions and triggers. This file writes the
-- rows of its own objects directly, with the hashes that
-- private.account_lifecycle_trigger_surface() gives them: a second reading of the
-- whole inventory here would hold the group assignments for as long as it takes.
do $lifecycle$
declare
  changed integer;
begin
  delete from private.account_lifecycle_trigger_review
   where (kind = 'function' and table_name = '' and schema_name in ('public', 'private')
       and pg_catalog.split_part(object_name, '(', 1) in ('release_placements_below_unit', 'group_setting_sources', 'group_placement_officer', 'group_placement_candidates', 'get_group_placements', 'set_group_placement', 'record_ended_group_assignment'))
     or (kind = 'trigger' and table_name = 'organization_group_steward_roots' and object_name = 'organization_group_assignment_ended');
  insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
  select 'trigger', 'private', 'organization_group_steward_roots', t.tgname::text,
    pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text)
  from pg_catalog.pg_trigger t
  where t.tgrelid = 'private.organization_group_steward_roots'::regclass and t.tgname = 'organization_group_assignment_ended'
  union all
  select 'function', 'private', '', p.proname::text || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')',
    pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
  where p.oid in ('private.record_ended_group_assignment()'::regprocedure, 'private.release_placements_below_unit(uuid,uuid)'::regprocedure);
  get diagnostics changed = row_count;
  if changed <> 3 then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
  -- Keep the review current for the three replaced functions it names.
  update private.account_lifecycle_trigger_review reviewed
     set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
    from pg_catalog.pg_proc p
   where reviewed.kind = 'function' and reviewed.table_name = ''
     and p.oid = any (array[
       'public.list_nested_organization_group_children(uuid,uuid,integer)',
       'private.place_chapter_unit_member()',
       'private.remember_unit_organization_group()',
       'private.mirror_unit_organization_group()',
       'private.account_lifecycle_export_additional_domains(uuid)',
       'public.get_organization_group_settings(text,uuid,uuid)'
     ]::regprocedure[]::oid[])
     and reviewed.schema_name = p.pronamespace::regnamespace::text
     and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
  get diagnostics changed = row_count;
  if changed <> 3 then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

alter table public.organization_audit_events
  drop constraint organization_audit_events_event_type_check,
  add constraint organization_audit_events_event_type_check CHECK ((event_type = ANY (ARRAY['first_organization_bootstrap'::text, 'organization_membership_granted'::text, 'organization_membership_revoked'::text, 'organization_role_granted'::text, 'group_role_anchor_changed'::text, 'group_placement_changed'::text, 'organization_role_revoked'::text, 'staff_mfa_policy_changed'::text, 'qa_question_asked'::text, 'qa_official_replied'::text, 'qa_follow_up_replied'::text, 'qa_answer_accepted'::text, 'qa_answer_unaccepted'::text, 'qa_vote_toggled'::text, 'qa_edited'::text, 'qa_deleted'::text, 'analytics_snapshot_read'::text, 'analytics_export_requested'::text, 'pay_scale_grade_upserted'::text, 'pay_scale_step_upserted'::text, 'integration_provider_changed'::text, 'integration_webhook_changed'::text, 'integration_api_key_changed'::text, 'organization_job_acknowledged'::text, 'organization_job_retry_requested'::text, 'survey_draft_saved'::text, 'survey_published'::text, 'survey_closed'::text, 'survey_reopened'::text, 'survey_session_saved'::text, 'survey_session_submitted'::text, 'case_deadline_extension_requested'::text, 'case_deadline_change_reviewed'::text, 'case_deadline_applied'::text, 'case_checklist_patched'::text, 'case_step_advanced'::text, 'case_restriction_toggled'::text, 'case_restriction_access_changed'::text, 'case_alert_acknowledged'::text, 'case_alert_escalated'::text, 'case_reminder_created'::text, 'case_reminder_disposed'::text, 'knowledge_file_uploaded'::text, 'knowledge_file_reviewed'::text, 'knowledge_file_published_to_catalog'::text, 'knowledge_file_downloaded'::text, 'knowledge_source_retried'::text, 'knowledge_source_chunks_cleared'::text, 'contract_clause_created'::text, 'contract_clause_updated'::text, 'contract_clause_retired'::text, 'contract_clause_restored'::text, 'member_access_recorded'::text, 'knowledge_collection_changed'::text, 'knowledge_collection_item_changed'::text, 'knowledge_revision_restored'::text, 'knowledge_ingest_authorized'::text, 'google_drive_operation_authorized'::text, 'member_handoff_initiated'::text, 'member_handoff_acknowledged'::text, 'member_handoff_declined'::text, 'member_handoff_cancelled'::text, 'member_profile_updated'::text, 'member_profiles_bulk_updated'::text, 'welcome_campaign_saved'::text, 'welcome_messages_queued'::text, 'member_operations_import_committed'::text, 'dues_assessment_issued'::text, 'dues_manual_payment_recorded'::text, 'dues_credit_event_applied'::text, 'dues_reminder_queued'::text, 'dues_financial_identity_selected'::text, 'dues_financial_identity_provisioned'::text, 'dues_stripe_connected'::text, 'dues_stripe_oauth_deferred'::text, 'dues_stripe_oauth_failed'::text, 'dues_checkout_attention_resolved'::text, 'dues_stripe_oauth_recovery_required'::text, 'organization_export_completed'::text, 'public_interest_leads_read'::text, 'dues_stripe_disconnect_requested'::text, 'dues_stripe_disconnected'::text, 'dues_stripe_disconnect_attention'::text, 'chapter_space_controls_updated'::text, 'survey_reminders_queued'::text, 'survey_privacy_floor_changed'::text, 'survey_operations_configured'::text, 'survey_task_updated'::text, 'survey_response_review_updated'::text, 'pulse_prompt_saved'::text, 'weekly_question_reviewed'::text, 'weekly_question_policy_saved'::text, 'weekly_question_selection_run'::text, 'live_poll_saved'::text, 'live_poll_transitioned'::text, 'member_operations_import_discarded'::text, 'welcome_campaign_step_saved'::text, 'welcome_member_enrolled'::text, 'welcome_enrollment_transitioned'::text, 'member_economics_items_imported'::text, 'member_economics_item_status_changed'::text, 'coordinator_people.setup_changed'::text, 'coordinator_people.current_changed'::text, 'coordinator_people.list_archived'::text, 'coordinator_people.archive_policy_changed'::text, 'coordinator_people.archive_hold_placed'::text, 'coordinator_people.archive_hold_released'::text, 'member_offboarded'::text, 'bulk_role_change'::text, 'steward_away_pending'::text, 'steward_away_accepted'::text, 'steward_away_cancelled'::text, 'steward_away_declined'::text])));

notify pgrst, 'reload schema';
commit;

-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491), project decision 10A
--: a Coordinator or President assigned to a middle
-- group reaches every chapter below it and none beside it, the same as Stewards.
--
-- The Steward boundary of 20261209112500 is reused, not repeated: the same
-- assignment table, and the same walk (private.group_anchor_chapters, with
-- private.group_anchor_covers), which now takes the role. A Steward's answers
-- do not change.
--
-- 1. The assignment of a Coordinator or President rests on the role they hold in
--    a chapter (a new column and foreign key). Until now every assignment had to
--    rest on an organization-wide role, and that role already reaches every
--    chapter, so an assignment could add nothing. Losing the role in that
--    chapter ends the assignment, as losing the grant ends a Steward's.
-- 2. In each chapter it reaches, the assignment counts as the same role held for
--    that whole chapter. It adds reach and never narrows it. Restricted cases
--    still need the organization-wide role or an explicit grant, and it never gives
--    the powers of an office there (roles, settings, notices, exports), not even in
--    a chapter the officer belongs to.
-- 3. Every reader and writer that a Steward's assignment opened gets the officer
--    arm in this one change, so lists and detail reads agree. The full list, with
--    the reason for each one left out, is in the pull request.
-- 4. An organization Admin assigns and removes the group with the function that
--    already assigns Regional reps.
-- 5. Slice S5 of the same record: a middle group can carry settings its chapters
--    start from, and someone placed in a department works under the settings of the
--    unit above it. Time zones have their own chain (20261211134500) and are not
--    touched. The switch features.governance.per_unit_settings stays held.
-- 6. An organization Admin adds a group above the chapters and moves a chapter
--    into or out of one, after reading who and what the move changes. Until now
--    nothing in the product could do either. No screen offers it yet.
--
-- No Coordinator or President holds an assignment that rests on a chapter before
-- this migration, so nobody's reach changes when it is applied.
-- Rollback: supabase/rollback/20261221034000_officer_reach_and_settings_follow_group_chain.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.group_anchor_chapters(uuid)', 'e92aab5cc00cb232c0a0d72351fdf226'),
    ('private.group_anchor_covers(uuid,text,text,uuid)', 'fd67b7ec24bfba8687f80f31e5ee8817'),
    ('private.chapter_organization_role_allowed(text,text[])', 'b67ecb8c0d3efe809715b103c954109f'),
    ('private.member_has_chapter_role(text,text[])', '2d407c5fdbac0320a4ff92e0fd8383e3'),
    ('private.actor_role_covers_member(uuid,text,text,uuid,boolean)', '34b31e0b1d8a0447d5eafc9c2aba3e51'),
    ('private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)', '4b3f42eb70d3148ad0e2af00a9fb1c12'),
    ('private.actor_has_chapter_staff_role(uuid,text)', '65d95430ce16c4277648021419b7f1c0'),
    ('private.chapter_staff_roles(uuid,text)', '1ac75be8b0d3014734460b0b3a7da318'),
    ('public.list_case_note_mention_candidates(uuid)', '5144021285c918546367ff770d813842'),
    ('private.staff_visible_member_ids(text)', '0b7fd95e0d87fd23422a51821f217214'),
    ('private.staff_visible_chapter_scope(text)', '85c31a30207c05be3a51c7eefc6b92d3'),
    ('private.chapter_scoped_member_ids(text)', '637b6ff1f38b54d6b361d575d93fad4e'),
    ('private.chapter_scoped_role_allows(text,text,uuid,boolean)', 'ee47b60edd47d4c6d7f743ba2b0710a4'),
    ('public.staff_can_see_user(uuid,text)', 'aedb6f1b86bb04e0c3eced7fc1443530'),
    ('private.task_checkoff_actor_can_see_member(uuid,text,uuid)', 'b20bea9c0c2a37fe93e7340bbdeb6cb5'),
    ('public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)', '22edbaa53b1157333b9e8e73e30b4bae'),
    ('private.intake_owner_roles(uuid,text)', '7bf363e81e80d27b51763c12b5a996cb'),
    ('private.intake_owner_in_actor_scope(uuid,uuid,text)', '09799c35a634eb97e75dfefc2e0bdb54'),
    ('private.organization_coordination_document_allows(uuid)', '8f30dbe4c636aea1d109614e0030c038'),
    ('private.organization_steward_unassigned(uuid,text)', 'bba21e7d06e51390a772198927a48e1b'),
    ('private.unit_staff_capability_allows(text,uuid,text)', '29efafbde3299ff792f472a95858f8e7'),
    ('private.unit_staff_member_capability_allows(text,uuid,text)', 'ea0a4262411b517c5bf0e1f989284830'),
    ('private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)', '382c8f872cd3737c2cbad83005e17e15'),
    ('public.get_organization_analytics_workspace()', 'd23ea30c2bc2e8aca127e5edd29746d2'),
    ('private.casework_require_case_access_grantee(uuid,uuid)', '2b02ab1d9651d9a026dd327a85a09983'),
    ('private.casework_reminder_owner_can_read(uuid,uuid)', 'f52f4af63b629e5544fced5c41520670'),
    ('private.automation_v2_case_visible(uuid,uuid,uuid)', 'b578b28782da1c4e54322331957b7563'),
    ('private.assign_member_case_implementation(uuid,uuid,uuid,uuid,boolean)', 'b5f3e352644eeb4057eedd53c72af35f'),
    ('private.learning_undo_case_assignment(text,jsonb)', '2a29cba5928a8f68285d5e195a733d2f'),
    ('public.list_member_case_assignment_candidates(uuid)', 'd2e39754ceca0c79fafeb6b198be58c6'),
    ('public.preview_bulk_role_changes(jsonb)', '81c8ae3092e355dd8e40e525c75e30b9'),
    ('public.list_nested_organization_group_children(uuid,uuid,integer)', '988febb1c1f89fe28bc1757d33b1fe03'),
    ('public.list_organization_group_role_anchors(uuid)', 'f4742e5adbb1afeafb39a031bc3ef3b4'),
    ('public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)', '57a97f49db10c4da26b72710375adc82'),
    ('private.effective_unit_settings(text,uuid)', '1d9135deb5deb8f15243ac14bf9ad5e2'),
    ('public.get_unit_settings_workspace(text,uuid,integer)', 'a272d24267556b01b2c9a96998b50b75'),
    ('private.unit_setting_member(text,uuid)', '3930f0c4da6ca4b0d83b31afc525305e'),
    ('private.resolve_settings_unit(text,uuid)', 'eef466d5e09e8e61c0f4e40c5ed5498b'),
    ('public.create_organization_group(text,uuid,uuid,uuid,text,text)', 'eb743136fae711a87216717c55262537'),
    ('public.list_admin_organization_group_children(text,uuid,uuid,uuid,integer)', '1d0f5ad489c4a211985578d977654f4d')
  ) as stored(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- What the assignment rests on. chapter_id null: the organization-wide role, as
-- before. chapter_id set (Coordinator and President only): the role held in that
-- chapter. grant_role keeps the earlier foreign key for the first kind only.
alter table private.organization_group_steward_roots
  add column chapter_id text,
  add column grant_role text generated always as (case when chapter_id is null then role end) stored,
  add constraint organization_group_steward_roots_chapter_role_check
    check (chapter_id is null or role in ('coordinator', 'vp')),
  drop constraint organization_group_steward_roots_grant_fkey,
  add constraint organization_group_steward_roots_grant_fkey
    foreign key (organization_id, user_id, grant_role)
    references public.organization_role_grants(organization_id, user_id, role) on delete cascade,
  add constraint organization_group_steward_roots_chapter_role_fkey
    foreign key (user_id, role, chapter_id)
    references public.member_role_chapters(user_id, role, chapter_id) on update cascade on delete cascade;

-- Whose group assignments count now: the assignment's organization is an active
-- union, the person is an active member of it, and they hold the role, either
-- for the whole organization or in the chapter the assignment rests on. A
-- Steward's always rests on the organization Steward grant. Advisor and
-- Regional rep assignments have their own readers and never count here.
create function private.live_group_assignments(p_actor uuid, p_role text)
returns table(organization_id uuid, group_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select scope.organization_id, scope.group_id
  from private.organization_group_steward_roots scope
  join public.organizations tenant on tenant.id = scope.organization_id
    and tenant.kind = 'union' and tenant.status = 'active'
  join public.organization_memberships actor_org on actor_org.organization_id = scope.organization_id
    and actor_org.user_id = scope.user_id and actor_org.status = 'active'
  where scope.user_id = p_actor and scope.role = p_role and p_role in ('steward', 'coordinator', 'vp')
    and case when scope.chapter_id is null then exists (
        select 1 from public.organization_role_grants grant_row
        where grant_row.organization_id = scope.organization_id
          and grant_row.user_id = scope.user_id and grant_row.role = scope.role)
      else exists (
        select 1 from public.member_role_chapters held
        join public.chapters home on home.id = held.chapter_id and home.organization_id = scope.organization_id
        join public.member_chapter_memberships membership on membership.user_id = held.user_id
          and membership.chapter_id = held.chapter_id and membership.status = 'active'
        where held.user_id = scope.user_id and held.role = scope.role and held.chapter_id = scope.chapter_id) end;
$function$;
revoke all on function private.live_group_assignments(uuid, text) from public, anon, authenticated, service_role;

-- A middle group, the kind a Coordinator or President is assigned and that can
-- carry settings for its chapters: not the organization's top group, not a
-- chapter or unit, and nothing below one (a department).
create function private.group_above_chapters(p_organization uuid, p_group uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive up as (
    select node.parent_id, node.chapter_id, node.unit_id
    from private.organization_groups node
    where node.organization_id = p_organization and node.id = p_group and node.parent_id is not null
    union all
    select parent.parent_id, parent.chapter_id, parent.unit_id
    from up child
    join private.organization_groups parent on parent.organization_id = p_organization and parent.id = child.parent_id
  )
  select exists (select 1 from up)
    and not exists (select 1 from up where up.chapter_id is not null or up.unit_id is not null);
$function$;
revoke all on function private.group_above_chapters(uuid, uuid) from public, anon, authenticated, service_role;

-- private.group_anchor_chapters: the walk of 20261209112500, unchanged, for the
-- given role. Callers that name no role still ask for the Steward's.
drop function private.group_anchor_chapters(uuid);
CREATE FUNCTION private.group_anchor_chapters(p_actor uuid, p_role text DEFAULT 'steward'::text)
 RETURNS TABLE(organization_id uuid, chapter_id text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive anchor as (
    select live.organization_id, live.group_id from private.live_group_assignments(p_actor, p_role) live
  ), reach as (
    select node.organization_id, node.id, node.chapter_id
    from anchor
    join private.organization_groups node on node.organization_id = anchor.organization_id and node.id = anchor.group_id
    where node.unit_id is null
      and not exists (
        with recursive above as (
          select parent.id, parent.parent_id, parent.chapter_id, parent.unit_id
          from private.organization_groups parent
          where parent.organization_id = node.organization_id and parent.id = node.parent_id
          union all
          select parent.id, parent.parent_id, parent.chapter_id, parent.unit_id
          from above child
          join private.organization_groups parent on parent.organization_id = node.organization_id and parent.id = child.parent_id
        )
        select 1 from above where above.chapter_id is not null or above.unit_id is not null
      )
    union all
    select child.organization_id, child.id, child.chapter_id
    from reach parent
    join private.organization_groups child on child.organization_id = parent.organization_id and child.parent_id = parent.id
    where parent.chapter_id is null and child.unit_id is null
  )
  select distinct reach.organization_id, reach.chapter_id
  from reach
  join public.chapters chapter on chapter.id = reach.chapter_id and chapter.organization_id = reach.organization_id
  where reach.chapter_id is not null;
$function$;
revoke all on function private.group_anchor_chapters(uuid, text) from public, anon, authenticated, service_role;

-- private.group_anchor_covers(uuid,text,text,uuid): answers for the steward, coordinator and vp roles.
CREATE OR REPLACE FUNCTION private.group_anchor_covers(p_actor uuid, p_role text, p_chapter text, p_target uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(p_actor is not null and p_role in ('steward', 'coordinator', 'vp') and p_chapter is not null
    and exists (
      select 1 from private.group_anchor_chapters(p_actor, p_role) reach
      where reach.chapter_id = p_chapter
        and (p_target is null or (
          exists (select 1 from public.member_chapter_memberships target
            where target.user_id = p_target and target.chapter_id = p_chapter and target.status = 'active')
          and exists (select 1 from public.organization_memberships target_org
            where target_org.user_id = p_target and target_org.organization_id = reach.organization_id
              and target_org.status = 'active')))
    ), false);
$function$;

-- #9491 (S5). Settings other than the time zone follow the group chain. A
-- middle group can carry the forms, task templates and workload categories its
-- chapters start from; the nearest group that sets one wins, and the chapter's
-- own setting still comes first. Officer permissions are not inherited here:
-- each chapter's own switches stay the upper bound. All of it waits for
-- features.governance.per_unit_settings, which stays held.
alter table private.organization_groups
  add column setting_defaults jsonb,
  add constraint organization_groups_own_settings check (setting_defaults is null or (
    parent_id is not null and chapter_id is null and unit_id is null
    and pg_catalog.jsonb_typeof(setting_defaults) = 'object'
    and setting_defaults - array['workload', 'forms', 'templates'] = '{}'::jsonb));

-- The settings carried by a group and the groups above it, the nearest first.
create function private.group_settings_at(p_organization uuid, p_group uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive up as (
    select node.parent_id, node.setting_defaults, 1 as depth
    from private.organization_groups node
    where node.organization_id = p_organization and node.id = p_group
    union all
    select parent.parent_id, parent.setting_defaults, child.depth + 1
    from up child
    join private.organization_groups parent on parent.organization_id = p_organization and parent.id = child.parent_id
  )
  select coalesce(pg_catalog.jsonb_object_agg(nearest.key, nearest.value), '{}'::jsonb)
  from (
    select distinct on (entry.key) entry.key, entry.value
    from up cross join lateral pg_catalog.jsonb_each(up.setting_defaults) entry
    order by entry.key, up.depth
  ) nearest;
$function$;
revoke all on function private.group_settings_at(uuid, uuid) from public, anon, authenticated, service_role;

create function private.group_chain_settings(p_chapter text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((select private.group_settings_at(node.organization_id, node.parent_id)
    from private.organization_groups node where node.chapter_id = p_chapter), '{}'::jsonb);
$function$;
revoke all on function private.group_chain_settings(text) from public, anon, authenticated, service_role;

create function public.get_organization_group_settings(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  own jsonb;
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
  select node.setting_defaults into own from private.organization_groups node
  where node.organization_id = org and node.id = p_group_id;
  return pg_catalog.jsonb_build_object('released', true, 'groupId', p_group_id, 'defaults', coalesce(own, '{}'::jsonb));
end;
$function$;
revoke all on function public.get_organization_group_settings(text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_organization_group_settings(text, uuid, uuid) to authenticated;

create function public.set_organization_group_settings(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid, p_defaults jsonb, p_previous jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prior jsonb;
  base jsonb;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if (select auth.uid()) is null or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  prior := public.get_organization_group_settings(p_selected_hat, p_expected_organization_id, p_group_id);
  if prior->'released' is distinct from 'true'::jsonb then
    raise exception 'group settings are held' using errcode = '42501';
  end if;
  perform 1 from private.organization_groups node
    where node.organization_id = p_expected_organization_id and node.id = p_group_id for update;
  prior := public.get_organization_group_settings(p_selected_hat, p_expected_organization_id, p_group_id);
  if p_defaults ? 'capabilities' then
    raise exception 'use the chapter capability editor' using errcode = '22023';
  end if;
  -- Forms, templates and workload categories are the organization's, so any of its chapters names the choices.
  select private.unit_settings_base(chapter.id) into base from public.chapters chapter
  where chapter.organization_id = p_expected_organization_id order by chapter.id limit 1;
  if base is null then raise exception 'add a chapter first' using errcode = '22023'; end if;
  perform private.validate_unit_settings(p_defaults, base);
  -- An exact retry repeats neither the write nor the audit row.
  if prior->'defaults' = p_defaults then return prior; end if;
  if prior->'defaults' is distinct from coalesce(p_previous, '{}'::jsonb) then
    raise exception 'settings changed; reload' using errcode = 'PT409';
  end if;
  update private.organization_groups node set setting_defaults = nullif(p_defaults, '{}'::jsonb)
  where node.organization_id = p_expected_organization_id and node.id = p_group_id;
  insert into public.organization_configuration_audit(organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
  values (p_expected_organization_id, (select auth.uid()), 'setting_updated', 'unit_settings.group',
    pg_catalog.jsonb_build_object('groupId', p_group_id, 'defaults', prior->'defaults'),
    pg_catalog.jsonb_build_object('groupId', p_group_id, 'defaults', p_defaults), pg_catalog.clock_timestamp());
  return public.get_organization_group_settings(p_selected_hat, p_expected_organization_id, p_group_id);
end;
$function$;
revoke all on function public.set_organization_group_settings(text, uuid, uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_organization_group_settings(text, uuid, uuid, jsonb, jsonb) to authenticated;

-- #9491: groups above chapters. create_organization_group (below) now takes any
-- parent in the organization, so an Admin can add a region or a district, and
-- move_chapter_to_group puts a chapter in one or takes it out.
--
-- What a move does to a chapter's clock (agreed with #9446): nothing is
-- written. A chapter with its own zone keeps it; one without takes the zone of
-- its new place, as after any change of a group's zone. Cases and deadlines
-- keep the zone stored on them.

-- What moving a chapter would change, compared with where it is now: who gains
-- or loses it through a group assignment, the settings and the clock it takes
-- from the groups above it, and the notices sent to those groups. Everything is
-- listed in full; the caller shortens it for a screen.
create function private.chapter_move_effects(p_organization uuid, p_chapter text, p_group uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive here as (
    select node.id, node.parent_id from private.organization_groups node
    where node.organization_id = p_organization and node.chapter_id = p_chapter
  ), above_now as (
    select node.id, node.parent_id from here
    join private.organization_groups node on node.organization_id = p_organization and node.id = here.parent_id
    union all
    select node.id, node.parent_id from above_now child
    join private.organization_groups node on node.organization_id = p_organization and node.id = child.parent_id
  ), above_then as (
    select node.id, node.parent_id from private.organization_groups node
    where node.organization_id = p_organization and node.id = p_group
    union all
    select node.id, node.parent_id from above_then child
    join private.organization_groups node on node.organization_id = p_organization and node.id = child.parent_id
  ), assigned as (
    select held.user_id, held.role,
      pg_catalog.bool_or(held.group_id in (select id from here) or held.group_id in (select id from above_now)) as now,
      pg_catalog.bool_or(held.group_id in (select id from here) or held.group_id in (select id from above_then)) as after
    from private.organization_group_steward_roots held
    join private.organization_groups node on node.organization_id = held.organization_id and node.id = held.group_id
    where held.organization_id = p_organization
      and case held.role
        when 'steward' then exists (select 1 from private.live_group_assignments(held.user_id, held.role) live
          where live.organization_id = p_organization and live.group_id = held.group_id)
        -- Someone who holds the role for the whole organization reaches the chapter wherever it is.
        when 'coordinator' then held.chapter_id is not null and exists (select 1 from private.live_group_assignments(held.user_id, held.role) live
          where live.organization_id = p_organization and live.group_id = held.group_id)
        when 'vp' then held.chapter_id is not null and exists (select 1 from private.live_group_assignments(held.user_id, held.role) live
          where live.organization_id = p_organization and live.group_id = held.group_id)
        -- A Regional rep's region is never the top group (private.regional_group_covers).
        when 'regional_rep' then node.parent_id is not null and exists (select 1 from public.organization_memberships membership
          where membership.organization_id = p_organization and membership.user_id = held.user_id and membership.status = 'active')
        else false end
      -- Nor does it change for someone given the role for the whole organization since, whose assignment still names a chapter.
      and not (held.role in ('coordinator', 'vp') and exists (select 1 from public.organization_role_grants whole
        where whole.organization_id = p_organization and whole.user_id = held.user_id and whole.role = held.role))
      -- Nor for someone who holds the role for this whole chapter.
      and not exists (select 1 from public.member_role_chapters own
        join public.member_chapter_memberships membership on membership.user_id = own.user_id
          and membership.chapter_id = own.chapter_id and membership.status = 'active'
        where own.user_id = held.user_id and own.role = held.role and own.chapter_id = p_chapter
          and held.role in ('coordinator', 'vp')
          and not exists (select 1 from private.chapter_role_scopes scope
            where scope.user_id = own.user_id and scope.role = own.role and scope.chapter_id = own.chapter_id))
    group by held.user_id, held.role
  ), people as (
    select changed.after as gains, coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', changed.user_id, 'name', profile.full_name, 'role', changed.role)
      order by profile.full_name, changed.user_id, changed.role), '[]'::jsonb) as list
    from assigned changed join public.member_profiles profile on profile.id = changed.user_id
    where changed.now is distinct from changed.after
    group by changed.after
  ), settings as (
    select private.group_settings_at(p_organization, (select parent_id from here)) as now,
      private.group_settings_at(p_organization, p_group) as after,
      coalesce((select own.defaults from private.chapter_unit_setting_defaults own where own.chapter_id = p_chapter), '{}'::jsonb) as own
  )
  select pg_catalog.jsonb_build_object(
    'from', (select parent_id from here),
    'to', p_group,
    'gains', coalesce((select list from people where gains), '[]'::jsonb),
    'loses', coalesce((select list from people where not gains), '[]'::jsonb),
    'settings', coalesce((select pg_catalog.jsonb_agg(choice.key order by choice.key)
      from settings cross join pg_catalog.unnest(array['forms', 'templates', 'workload']) choice(key)
      where not (settings.own ? choice.key) and settings.now -> choice.key is distinct from settings.after -> choice.key), '[]'::jsonb),
    'settingsReleased', private.unit_settings_released(p_organization),
    -- While group time zones are held every group reads one clock, so none is named.
    'timeZone', case when private.group_time_zones_released(p_organization) then private.group_time_zone(p_organization, p_chapter) end,
    'timeZoneAfter', case when not private.group_time_zones_released(p_organization) then null
      when (select chapter.time_zone from public.chapters chapter where chapter.id = p_chapter) is null
      then private.organization_group_time_zone(p_organization, p_group)
      else private.group_time_zone(p_organization, p_chapter) end,
    'noticesGained', (select count(*) from public.member_broadcasts notice
      where notice.organization_id = p_organization and notice.retracted_at is null
        and notice.access_group_id in (select id from above_then) and notice.access_group_id not in (select id from above_now)),
    'noticesLost', (select count(*) from public.member_broadcasts notice
      where notice.organization_id = p_organization and notice.retracted_at is null
        and notice.access_group_id in (select id from above_now) and notice.access_group_id not in (select id from above_then)));
$function$;
revoke all on function private.chapter_move_effects(uuid, text, uuid) from public, anon, authenticated, service_role;

create function public.preview_chapter_group_move(p_selected_hat text, p_expected_organization_id uuid, p_chapter_id text, p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  target uuid;
  effects jsonb;
  shown constant integer := 100;
begin
  if (select auth.uid()) is null or org is null or p_selected_hat is distinct from 'admin'
    or p_expected_organization_id is distinct from org or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true)
    or not coalesce(private.has_organization_role(org, array['admin']), false)
    or not exists (select 1 from public.organizations tenant where tenant.id = org and tenant.kind = 'union') then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  -- No group named: the organization's top group, so the chapter leaves every middle group.
  select node.id into target from private.organization_groups node
  where node.organization_id = org and case when p_group_id is null then node.parent_id is null else node.id = p_group_id end;
  if target is null or not exists (select 1 from private.organization_groups node
      where node.organization_id = org and node.chapter_id = p_chapter_id) then
    raise exception 'group unavailable in the organization' using errcode = '42501';
  end if;
  if not private.group_above_chapters(org, target)
    and exists (select 1 from private.organization_groups node where node.organization_id = org and node.id = target and node.parent_id is not null) then
    raise exception 'a chapter goes in a group above chapters' using errcode = '22023';
  end if;
  effects := private.chapter_move_effects(org, p_chapter_id, target);
  -- What the Admin saw. The move is refused when any of it, shortened or not, has changed since.
  return effects || pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'moves', effects -> 'from' is distinct from effects -> 'to',
    'gainsCount', pg_catalog.jsonb_array_length(effects -> 'gains'),
    'losesCount', pg_catalog.jsonb_array_length(effects -> 'loses'),
    'gains', (select coalesce(pg_catalog.jsonb_agg(person.value order by person.ordinality), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(effects -> 'gains') with ordinality person(value, ordinality) where person.ordinality <= shown),
    'loses', (select coalesce(pg_catalog.jsonb_agg(person.value order by person.ordinality), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(effects -> 'loses') with ordinality person(value, ordinality) where person.ordinality <= shown),
    'seen', pg_catalog.md5(p_chapter_id || effects::text));
end;
$function$;
revoke all on function public.preview_chapter_group_move(text, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.preview_chapter_group_move(text, uuid, text, uuid) to authenticated;

create function public.move_chapter_to_group(p_selected_hat text, p_expected_organization_id uuid, p_chapter_id text, p_group_id uuid, p_seen text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  effects jsonb;
begin
  -- The exclusive case-graph gate comes first, so two moves, or a move and an
  -- assignment, run one after the other and each sees the other's result. A
  -- chapter's group is moved, never a middle group or the top group, and only
  -- under a group that has no chapter above it, so no loop can be made.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if (select auth.uid()) is null or not coalesce(private.mfa_satisfied(), false)
    or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'verified organization administrator required' using errcode = '42501';
  end if;
  effects := public.preview_chapter_group_move(p_selected_hat, p_expected_organization_id, p_chapter_id, p_group_id);
  -- Already there: a repeated save after a lost answer changes nothing.
  if not (effects ->> 'moves')::boolean then
    return pg_catalog.jsonb_build_object('chapterId', p_chapter_id, 'groupId', effects -> 'to', 'changed', false);
  end if;
  if effects ->> 'seen' is distinct from p_seen then
    raise exception 'the effects of this move changed; read them again' using errcode = 'PT409';
  end if;
  update private.organization_groups node set parent_id = (effects ->> 'to')::uuid
  where node.organization_id = p_expected_organization_id and node.chapter_id = p_chapter_id;
  insert into public.organization_configuration_audit(organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
  values (p_expected_organization_id, (select auth.uid()), 'setting_updated', 'groups.chapter_moved',
    pg_catalog.jsonb_build_object('chapterId', p_chapter_id, 'groupId', effects -> 'from'),
    pg_catalog.jsonb_build_object('chapterId', p_chapter_id, 'groupId', effects -> 'to',
      'gains', effects -> 'gainsCount', 'loses', effects -> 'losesCount', 'settings', effects -> 'settings',
      'timeZone', effects -> 'timeZone', 'timeZoneAfter', effects -> 'timeZoneAfter'), pg_catalog.clock_timestamp());
  return pg_catalog.jsonb_build_object('chapterId', p_chapter_id, 'groupId', effects -> 'to', 'changed', true);
end;
$function$;
revoke all on function public.move_chapter_to_group(text, uuid, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.move_chapter_to_group(text, uuid, text, uuid, text) to authenticated;

-- private.chapter_organization_role_allowed(text,text[])
CREATE OR REPLACE FUNCTION private.chapter_organization_role_allowed(p_chapter text, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select private.mfa_satisfied() and exists(select 1 from public.chapters chapter
    where chapter.id=p_chapter and chapter.organization_id=private.current_mobile_staff_organization()
      and (private.has_organization_role(chapter.organization_id,pg_catalog.array_remove(p_roles,'steward'))
        or ('steward'=any(p_roles)
          and private.organization_steward_scope_allows((select auth.uid()),chapter.id,null))
        -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
        or ((not private.staff_mfa_required(chapter.organization_id) or private.has_second_factor((select auth.uid())))
          and exists(select 1 from private.organization_group_steward_roots held
        where held.user_id=(select auth.uid()) and held.organization_id=chapter.organization_id and held.role in ('coordinator','vp')
          and held.role=any(p_roles) and private.group_anchor_covers((select auth.uid()),held.role,chapter.id,null)))))
  );
end;
$function$;

-- private.member_has_chapter_role(text,text[])
CREATE OR REPLACE FUNCTION private.member_has_chapter_role(p_chapter_id text, p_roles text[])
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select (select auth.uid()) is not null
    and (select private.mfa_satisfied())
    and exists (
    select 1
    from public.chapters c
    where c.id = p_chapter_id
      and (
        (
          c.organization_id is not null
          and c.organization_id = (select private.current_member_organization())
          and exists (
            select 1
            from public.organization_memberships om
            where om.user_id = (select auth.uid())
              and om.organization_id = c.organization_id
              and om.status = 'active'
          )
          and exists (
            select 1
            from public.member_chapter_memberships m
            where m.user_id = (select auth.uid())
              and m.chapter_id = c.id
              and m.status = 'active'
          )
          and (
            not private.staff_mfa_required(c.organization_id)
            or private.has_second_factor((select auth.uid()))
          )
          and (
            -- The organization-wide role, or the Steward's coverage, as private.chapter_organization_role_allowed
            -- reads them. #9491 (10A): a Coordinator's or President's group assignment is left out here. It
            -- reaches the people and work of a chapter, never the powers of an office in it.
            private.has_organization_role(c.organization_id,pg_catalog.array_remove(p_roles,'steward'))
            or ('steward'=any(p_roles) and private.organization_steward_scope_allows((select auth.uid()),c.id,null))
            or exists (
              select 1
              from private.effective_chapter_roles rc
              join public.member_chapter_memberships m
                on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
              where rc.user_id = (select auth.uid())
                and rc.role = any(p_roles)
                and not exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=rc.user_id and scope.chapter_id=rc.chapter_id and scope.role=rc.role)
                and rc.chapter_id = c.id
                and m.status = 'active'
            )
          )
        )
        or (
          c.organization_id is null
          and (select private.current_member_organization()) is null
          and public.member_has_role(p_roles)
          and exists (
            select 1
            from public.member_roles r
            where r.user_id = (select auth.uid())
              and r.role = any(p_roles)
              and (
                r.chapter_id is null
                or exists (
                  select 1
                  from private.effective_chapter_roles rc
                  join public.member_chapter_memberships m
                    on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                  where rc.user_id = r.user_id
                    and rc.role = r.role
                    and not exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=rc.user_id and scope.chapter_id=rc.chapter_id and scope.role=rc.role)
                    and rc.chapter_id = p_chapter_id
                    and m.status = 'active'
                )
              )
          )
        )
      )
  )
  );
end;
$function$;

-- private.actor_role_covers_member(uuid,text,text,uuid,boolean)
CREATE OR REPLACE FUNCTION private.actor_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists(select 1 from public.chapters c
    join public.organizations organization on organization.id=c.organization_id and organization.status='active'
    join public.organization_memberships actor_org on actor_org.organization_id=c.organization_id and actor_org.user_id=p_actor and actor_org.status='active'
    left join public.organization_memberships target_org on target_org.organization_id=c.organization_id and target_org.user_id=p_target and target_org.status='active'
    left join public.member_chapter_memberships target on target.chapter_id=c.id and target.user_id=p_target and target.status='active'
    where c.id=p_chapter
      and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor(p_actor))
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role and (p_role<>'steward' or private.organization_steward_scope_allows(p_actor,c.id,p_target)))
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      or exists(select 1 from private.organization_group_steward_roots held
        where held.user_id=p_actor and held.organization_id=c.organization_id and held.role in ('coordinator','vp')
          and held.role=p_role and private.group_anchor_covers(p_actor,held.role,c.id,p_target))
      or exists(select 1 from private.effective_chapter_roles r
        join public.member_chapter_memberships actor on actor.user_id=r.user_id and actor.chapter_id=r.chapter_id and actor.status='active'
        left join (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
        where r.user_id=p_actor and r.chapter_id=c.id and r.role=p_role and (
          scope.user_id is null
          or private.chapter_unit_has_member(scope.unit_id,c.id,p_target)
          or exists(select 1 from private.chapter_committees committee
            join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
            where committee.id=scope.committee_id and committee.chapter_id=c.id and m.user_id=p_target
              and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))
              and (not p_grievance or committee.grievance_access))))))
  );
end;
$function$;

-- private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)
CREATE OR REPLACE FUNCTION private.case_note_mention_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists(select 1 from public.chapters c
    join public.organizations organization on organization.id=c.organization_id and organization.status='active'
    join public.organization_memberships actor_org on actor_org.organization_id=c.organization_id and actor_org.user_id=p_actor and actor_org.status='active'
    left join public.organization_memberships target_org on target_org.organization_id=c.organization_id and target_org.user_id=p_target and target_org.status='active'
    left join public.member_chapter_memberships target on target.chapter_id=c.id and target.user_id=p_target and target.status='active'
    where c.id=p_chapter
      and private.steward_reader_second_factor(p_actor, c.organization_id)
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r
        where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role
          and (p_role<>'steward' or exists (
            -- The outer query already checked active organization and target
            -- memberships and the recipient's MFA. Check the organization
            -- steward assignment without applying the caller's MFA again.
            select 1 from private.steward_assignment_scopes(p_actor,c.id) scope
            where scope.user_id=p_actor and scope.chapter_id=c.id and scope.role='steward'
              and (scope.legacy_chapter_coverage or (p_target is not null
                and private.chapter_unit_has_member(scope.unit_id,scope.chapter_id,p_target))))
            -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
            or private.group_anchor_covers(p_actor,'steward',c.id,null)))
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      or exists(select 1 from private.organization_group_steward_roots held
        where held.user_id=p_actor and held.organization_id=c.organization_id and held.role in ('coordinator','vp')
          and held.role=p_role and private.group_anchor_covers(p_actor,held.role,c.id,p_target))
      or exists(select 1 from private.effective_chapter_roles r
        join public.member_chapter_memberships actor on actor.user_id=r.user_id and actor.chapter_id=r.chapter_id and actor.status='active'
        left join (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
        where r.user_id=p_actor and r.chapter_id=c.id and r.role=p_role and (
          scope.user_id is null
          or private.chapter_unit_has_member(scope.unit_id,c.id,p_target)
          or exists(select 1 from private.chapter_committees committee
            join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
            where committee.id=scope.committee_id and committee.chapter_id=c.id and m.user_id=p_target
              and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))
              and (not p_grievance or committee.grievance_access))))))
  );
end;
$function$;

-- private.actor_has_chapter_staff_role(uuid,text)
CREATE OR REPLACE FUNCTION private.actor_has_chapter_staff_role(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists (
    select 1
    from public.chapters c
    where c.id = p_chapter
      and (
        (
          c.organization_id is not null
          and exists (
            select 1
            from public.organizations o
            where o.id = c.organization_id
              and o.status = 'active'
          )
          and exists (
            select 1
            from public.organization_memberships om
            where om.organization_id = c.organization_id
              and om.user_id = p_actor
              and om.status = 'active'
          )
          and (
            exists (
              select 1 from public.organization_role_grants g
              where g.organization_id = c.organization_id
                and g.user_id = p_actor
                and g.role = any(array['steward','coordinator','advisor','admin','vp'])
            )
            or exists (
              select 1
              from private.effective_chapter_roles rc
              join public.member_chapter_memberships cm
                on cm.user_id = rc.user_id
               and cm.chapter_id = rc.chapter_id
               and cm.status = 'active'
              where rc.user_id = p_actor
                and rc.chapter_id = c.id
                and rc.role = any(array['steward','coordinator','advisor','admin','vp'])
            )
            -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
            or exists(select 1 from private.organization_group_steward_roots held
        where held.user_id=p_actor and held.organization_id=c.organization_id and held.role in ('coordinator','vp')
          and held.role=any(array['coordinator','vp']) and private.group_anchor_covers(p_actor,held.role,c.id,null))
          )
          and (
            not private.staff_mfa_required(c.organization_id)
            or private.has_second_factor(p_actor)
          )
        )
        or (
          c.organization_id is null
          and exists (
            select 1
            from public.member_profiles actor_profile
            left join public.chapters actor_chapter
              on actor_chapter.id = actor_profile.chapter_id
            where actor_profile.id = p_actor
              and (actor_chapter.id is null or actor_chapter.organization_id is null)
          )
          and exists (
            select 1
            from public.member_roles r
            where r.user_id = p_actor
              and r.role = any(array['steward','coordinator','advisor','admin','vp'])
              and (r.chapter_id is null or r.chapter_id = c.id)
          )
          and (
            not private.staff_mfa_required()
            or private.has_second_factor(p_actor)
          )
        )
      )
  )
  );
end;
$function$;

-- private.chapter_staff_roles(uuid,text)
CREATE OR REPLACE FUNCTION private.chapter_staff_roles(p_user_id uuid, p_chapter_id text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Chapter roles count only while the person is also an active, unrevoked
  -- member of the chapter's organization (a chapter with no organization has
  -- none to check), as private.member_stewards_for_chapter required before.
  with tenant_member as (
    select 1
    from public.chapters c
    where c.id = p_chapter_id
      and (c.organization_id is null or exists (
        select 1 from public.organization_memberships om
        where om.organization_id = c.organization_id
          and om.user_id = p_user_id
          and om.status = 'active'
          and om.revoked_at is null))
  )
  select coalesce(array_agg(distinct scoped.role order by scoped.role), array[]::text[])
  from (
    select rc.role
    from private.effective_chapter_roles rc
    join public.member_chapter_memberships cm
      on cm.user_id = rc.user_id
     and cm.chapter_id = rc.chapter_id
     and cm.status = 'active'
    where rc.user_id = p_user_id
      and rc.chapter_id = p_chapter_id
      and exists (select 1 from tenant_member)
    union
    -- A legacy role row counts only for its own chapter, while the person is
    -- an active member there (never "no chapter" or another chapter).
    select r.role
    from public.member_roles r
    join public.member_chapter_memberships cm
      on cm.user_id = r.user_id
     and cm.chapter_id = r.chapter_id
     and cm.status = 'active'
    where r.user_id = p_user_id
      and r.chapter_id = p_chapter_id
      and exists (select 1 from tenant_member)
    union
    select g.role
    from public.organization_role_grants g
    join public.organization_memberships om
      on om.organization_id = g.organization_id
     and om.user_id = g.user_id
     and om.status = 'active'
     and om.revoked_at is null
    join public.chapters c
      on c.id = p_chapter_id
     and c.organization_id = g.organization_id
    join public.organizations o
      on o.id = g.organization_id
     and o.status = 'active'
    where g.user_id = p_user_id
    union
    -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
    select held.role
    from private.organization_group_steward_roots held
    where held.user_id = p_user_id and held.role in ('coordinator','vp')
      and exists (select 1 from tenant_member)
      and private.group_anchor_covers(p_user_id, held.role, p_chapter_id, null)
  ) scoped
$function$;

-- public.list_case_note_mention_candidates(uuid)
CREATE OR REPLACE FUNCTION public.list_case_note_mention_candidates(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_chapter text;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  -- #8311: the case's own stored chapter, never its owner's selected one.
  v_chapter := v_case.chapter_id;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', eligible.user_id,
      'fullName', eligible.full_name,
      'roles', eligible.roles
    ) order by eligible.full_name, eligible.user_id)
    from (
      select staff.user_id, p.full_name, pg_catalog.to_jsonb(staff.roles) as roles
      from (
        select candidate.user_id,
               array(select held.role from pg_catalog.unnest(private.chapter_staff_roles(candidate.user_id, v_chapter)) held(role)
                     where held.role in ('steward', 'coordinator') order by held.role) as roles
        from (
          select rc.user_id from private.effective_chapter_roles rc
          where rc.chapter_id = v_chapter and rc.role in ('steward', 'coordinator')
          union
          select r.user_id from public.member_roles r
          where r.chapter_id = v_chapter and r.role in ('steward', 'coordinator')
          union
          select g.user_id from public.organization_role_grants g
          join public.chapters ch on ch.id = v_chapter and ch.organization_id = g.organization_id
          where g.role in ('steward', 'coordinator')
          union
          -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it
          -- (private.chapter_staff_roles decides whether it covers this one).
          select held.user_id from private.organization_group_steward_roots held
          join public.chapters ch on ch.id = v_chapter and ch.organization_id = held.organization_id
          where held.role = 'coordinator'
        ) candidate
      ) staff
      join public.member_profiles p on p.id = staff.user_id
      where pg_catalog.cardinality(staff.roles) > 0
        and private.case_note_mention_scope_and_identity_allowed(staff.user_id, v_case)
      order by p.full_name, staff.user_id
      limit 200
    ) eligible
  ), '[]'::jsonb);
end;
$function$;

-- private.staff_visible_member_ids(text)
CREATE OR REPLACE FUNCTION private.staff_visible_member_ids(p_role text)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then return; end if;
  return query
  with caller as materialized (
    select
      (select auth.uid()) as uid,
      (select private.current_member_organization()) as organization_id
  ),
  organization_role as materialized (
    select case when caller.uid is not null and p_role is not null
      and caller.organization_id is not null and (select private.mfa_satisfied())
      then private.has_organization_role(caller.organization_id, array[p_role])
      else false end as allowed
    from caller
  ),
  -- #9491 (10A): the chapters below a Coordinator's or President's group assignment.
  assigned_chapters as materialized (
    select anchor.chapter_id
    from caller
    cross join lateral private.group_anchor_chapters(caller.uid, p_role) anchor
    where p_role in ('coordinator','vp') and anchor.organization_id = caller.organization_id
      and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor(caller.uid))
  ),
  visible_chapters as materialized (
    select chapter.id
    from public.chapters chapter
    cross join caller
    cross join organization_role
    where caller.uid is not null
      and p_role is not null
      and (select private.mfa_satisfied())
      and (
        (
          chapter.organization_id is not null
          and chapter.organization_id = caller.organization_id
          and (
            (organization_role.allowed and (p_role<>'steward' or private.organization_steward_scope_allows(caller.uid,chapter.id,null)))
            or private.member_has_chapter_role(
              chapter.id,
              array[p_role]
            )
            or chapter.id in (select assigned_chapters.chapter_id from assigned_chapters)
          )
        )
        or (
          chapter.organization_id is null
          and caller.organization_id is null
          and exists (
            select 1
            from public.member_profiles caller_profile
            left join public.chapters caller_chapter
              on caller_chapter.id = caller_profile.chapter_id
            where caller_profile.id = caller.uid
              and (
                caller_chapter.id is null
                or caller_chapter.organization_id is null
              )
          )
          and (
            not (select private.staff_mfa_required())
            or (select private.has_second_factor(caller.uid))
          )
          and exists (
            select 1
            from public.member_roles role_grant
            where role_grant.user_id = caller.uid
              and role_grant.role = p_role
              and (
                role_grant.chapter_id is null
                or exists (
                  select 1
                  from private.effective_chapter_roles role_chapter
                  join public.member_chapter_memberships membership
                    on membership.user_id = role_chapter.user_id
                   and membership.chapter_id = role_chapter.chapter_id
                  join public.chapters mapped_chapter
                    on mapped_chapter.id = role_chapter.chapter_id
                  where role_chapter.user_id = role_grant.user_id
                    and role_chapter.role = role_grant.role
                    and role_chapter.chapter_id = chapter.id
                    and mapped_chapter.organization_id is null
                    and membership.status = 'active'
                )
              )
          )
        )
      )
  )
  select profile.id
  from public.member_profiles profile
  where profile.chapter_id = any (array(select visible_chapters.id from visible_chapters))
    or profile.id in (select private.chapter_scoped_member_ids(p_role));
end;
$function$;

-- private.staff_visible_chapter_scope(text)
CREATE OR REPLACE FUNCTION private.staff_visible_chapter_scope(p_role text)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select target_chapter.id
  from public.chapters target_chapter
  where (select auth.uid()) is not null
    and p_role is not null
    and (select private.mfa_satisfied())
    -- A necessary condition for EVERY branch below, hoisted so a caller who
    -- holds the hat nowhere never reads public.chapters at all. Each branch
    -- reaches p_role only through private.has_organization_role (a row in
    -- public.organization_role_grants), private.member_has_chapter_role (that
    -- same table, or a row in private.effective_chapter_roles), or the legacy
    -- public.member_roles arm, so an empty answer to all three is an empty
    -- scope. Adding a necessary condition narrows nothing; it is here because
    -- most callers hold no staff hat and this is three index probes against
    -- (user_id, role) primary keys instead of a scan of every chapter.
    and (select
          exists (
            select 1 from public.member_roles role_probe
            where role_probe.user_id = (select auth.uid()) and role_probe.role = p_role
          )
          or exists (
            select 1 from private.effective_chapter_roles chapter_probe
            where chapter_probe.user_id = (select auth.uid()) and chapter_probe.role = p_role
          )
          or exists (
            select 1 from public.organization_role_grants organization_probe
            where organization_probe.user_id = (select auth.uid()) and organization_probe.role = p_role
          ))
    and (
      (
        target_chapter.organization_id is not null
        and target_chapter.organization_id = (select private.current_member_organization())
        and (
          -- The conjunct immediately above makes target_chapter.organization_id
          -- and private.current_member_organization() the same value, so this
          -- is staff_can_see_user's call with its argument written as the
          -- caller-only expression it is equal to. That turns a call per
          -- chapter into one InitPlan for the statement.
          (select private.has_organization_role((select private.current_member_organization()), array[p_role]))
          or private.member_has_chapter_role(target_chapter.id, array[p_role])
          -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
          or target_chapter.id in (
            select anchor.chapter_id
            from private.group_anchor_chapters((select auth.uid()), p_role) anchor
            where p_role in ('coordinator','vp')
              and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor((select auth.uid()))))
        )
      )
      or (
        target_chapter.organization_id is null
        and (select private.current_member_organization()) is null
        and exists (
          select 1
          from public.member_profiles caller_profile
          left join public.chapters caller_chapter
            on caller_chapter.id = caller_profile.chapter_id
          where caller_profile.id = (select auth.uid())
            and (caller_chapter.id is null or caller_chapter.organization_id is null)
        )
        and (
          not (select private.staff_mfa_required())
          or (select private.has_second_factor((select auth.uid())))
        )
        and exists (
          select 1
          from public.member_roles r
          where r.user_id = (select auth.uid())
            and r.role = p_role
            and (
              r.chapter_id is null
              or exists (
                select 1
                from private.effective_chapter_roles rc
                join public.member_chapter_memberships m
                  on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                join public.chapters mapped on mapped.id = rc.chapter_id
                where rc.user_id = r.user_id
                  and rc.role = r.role
                  and rc.chapter_id = target_chapter.id
                  and mapped.organization_id is null
                  and m.status = 'active'
              )
            )
        )
      )
    );
$function$;

-- private.chapter_scoped_member_ids(text)
CREATE OR REPLACE FUNCTION private.chapter_scoped_member_ids(p_role text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Relational equivalent of the enumeration filtered by
  -- chapter_scoped_role_allows(chapter_id,p_role,user_id,false). Keep the
  -- enumeration and qualifying scopes independent: EXISTS may authorize a
  -- candidate through another matching assignment. Caller/scope gates are
  -- evaluated once, with every target-side membership and container gate
  -- retained below. The scalar helper remains the differential-test oracle.
  with caller as materialized (
    select (select auth.uid()) uid,
      (select private.current_member_organization()) organization_id,
      (select private.mfa_satisfied()) mfa_satisfied,
      (select private.member_pin_session_restricted()) pin_restricted
  ), scopes as materialized (
    select scope.* from caller
    cross join lateral private.steward_assignment_scopes(caller.uid,null) scope
    where scope.user_id=caller.uid and scope.role=p_role
  ), eligible_scopes as materialized (
    select scope.*,chapter.organization_id
    from scopes scope
    cross join caller
    join public.chapters chapter on chapter.id=scope.chapter_id
      and chapter.organization_id=caller.organization_id
    join public.organization_memberships actor_org on actor_org.user_id=scope.user_id
      and actor_org.organization_id=chapter.organization_id and actor_org.status='active'
    where caller.uid is not null and caller.mfa_satisfied and not caller.pin_restricted
      and (exists(select 1 from public.member_chapter_memberships actor
        where actor.user_id=scope.user_id and actor.chapter_id=scope.chapter_id and actor.status='active')
        or (p_role='steward' and exists(select 1 from public.organization_role_grants grant_row
          where grant_row.organization_id=chapter.organization_id and grant_row.user_id=scope.user_id
            and grant_row.role='steward')))
      and (not private.staff_mfa_required(chapter.organization_id)
        or (select private.has_second_factor((select auth.uid()))))
  ), covered as (
    -- One pass over the active memberships of the eligible scopes' chapters,
    -- with each scope's coverage tested inline: chapter_unit_has_member's and
    -- the committee arm's exact predicates, without a per-candidate call.
    select membership.user_id,scope.organization_id
    from eligible_scopes scope
    join public.member_chapter_memberships membership on membership.chapter_id=scope.chapter_id and membership.status='active'
    where scope.role=p_role and (scope.legacy_chapter_coverage
      or (scope.unit_id is not null and (
        exists(select 1 from private.chapter_unit_members physical
          where physical.unit_id=scope.unit_id and physical.chapter_id=scope.chapter_id and physical.user_id=membership.user_id)
        or (exists(select 1 from private.chapter_units unit
            where unit.id=scope.unit_id and unit.chapter_id=scope.chapter_id and unit.is_default)
          and not exists(select 1 from private.chapter_unit_members physical
            where physical.user_id=membership.user_id and physical.chapter_id=scope.chapter_id))))
      or (scope.committee_id is not null and exists (
        select 1 from private.chapter_committees committee
        join private.chapter_committee_members member on member.committee_id=committee.id
          and member.chapter_id=committee.chapter_id
        where committee.id=scope.committee_id and committee.chapter_id=scope.chapter_id
          and member.user_id=membership.user_id and committee.starts_on<=private.chapter_local_day(committee.chapter_id)
          and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)))))
    union all
    -- #9491 S3, 10A: a group assignment of this role at or above this chapter's group counts as chapter-wide coverage.
    select membership.user_id,anchor.organization_id
    from caller
    cross join lateral private.group_anchor_chapters(caller.uid,p_role) anchor
    join public.member_chapter_memberships membership on membership.chapter_id=anchor.chapter_id and membership.status='active'
    where anchor.organization_id=caller.organization_id
      and caller.uid is not null and caller.mfa_satisfied and not caller.pin_restricted
      and (not private.staff_mfa_required(anchor.organization_id)
        or (select private.has_second_factor((select auth.uid()))))
  ), organization_members as (
    select target_org.user_id from public.organization_memberships target_org
    where target_org.organization_id=(select caller.organization_id from caller) and target_org.status='active'
  ), organization_profiles as (
    select target_profile.id from public.member_profiles target_profile
    join public.chapters target_context on target_context.id=target_profile.chapter_id
    where target_context.organization_id=(select caller.organization_id from caller)
  )
  select distinct covered.user_id
  from covered
  where covered.user_id in (select user_id from organization_members)
    and covered.user_id in (select id from organization_profiles);
$function$;

-- private.chapter_scoped_role_allows(text,text,uuid,boolean)
CREATE OR REPLACE FUNCTION private.chapter_scoped_role_allows(p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and (exists (
      select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join public.chapters c on c.id=s.chapter_id and c.organization_id=private.current_member_organization()
      join public.member_profiles target_profile on target_profile.id=p_target
      join public.chapters target_context on target_context.id=target_profile.chapter_id and target_context.organization_id=c.organization_id
      left join public.member_chapter_memberships actor on actor.user_id=s.user_id and actor.chapter_id=s.chapter_id and actor.status='active'
      join public.member_chapter_memberships target on target.user_id=p_target and target.chapter_id=s.chapter_id and target.status='active'
      join public.organization_memberships ao on ao.user_id=s.user_id and ao.organization_id=c.organization_id and ao.status='active'
      join public.organization_memberships mo on mo.user_id=p_target and mo.organization_id=c.organization_id and mo.status='active'
      where s.user_id=(select auth.uid()) and s.chapter_id=p_chapter and s.role=p_role
        and (actor.user_id is not null or (p_role='steward' and exists(select 1 from public.organization_role_grants grant_row where grant_row.organization_id=c.organization_id and grant_row.user_id=s.user_id and grant_row.role='steward')))
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (
          s.legacy_chapter_coverage or (s.unit_id is not null and private.chapter_unit_has_member(s.unit_id,s.chapter_id,p_target))
          or (s.committee_id is not null and exists (
            select 1 from private.chapter_committees cm
            join private.chapter_committee_members member on member.committee_id=cm.id and member.chapter_id=cm.chapter_id
            where cm.id=s.committee_id and cm.chapter_id=s.chapter_id and member.user_id=p_target
              and cm.starts_on<=private.chapter_local_day(cm.chapter_id) and (cm.ends_on is null or cm.ends_on>=private.chapter_local_day(cm.chapter_id))
              and (not p_grievance or cm.grievance_access)
          ))
        )
    )
    -- #9491 S3, 10A: a group assignment of this role at or above this chapter's group counts as chapter-wide coverage.
    or (private.group_anchor_covers((select auth.uid()),p_role,p_chapter,p_target)
      and exists(select 1 from public.chapters c
        join public.member_profiles target_profile on target_profile.id=p_target
        join public.chapters target_context on target_context.id=target_profile.chapter_id and target_context.organization_id=c.organization_id
        where c.id=p_chapter and c.organization_id=private.current_member_organization()
          and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid()))))));
$function$;

-- public.staff_can_see_user(uuid,text)
CREATE OR REPLACE FUNCTION public.staff_can_see_user(p_target uuid, p_role text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select case
    when (select auth.uid()) is null or p_target is null or p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then false
    when not (select private.mfa_satisfied()) then false
    else exists (
      select 1
      from public.member_profiles target
      join public.chapters target_chapter on target_chapter.id = target.chapter_id
      where target.id = p_target
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_member_organization())
            and (
              (private.chapter_organization_role_allowed(target_chapter.id,array[p_role]) or (p_role='steward' and private.organization_steward_scope_allows((select auth.uid()),target_chapter.id,p_target)))
              or private.member_has_chapter_role(target_chapter.id, array[p_role])
              or exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=(select auth.uid()) and scope.role=p_role and private.chapter_scoped_role_allows(scope.chapter_id,p_role,p_target,false))
              -- #9491 S3: the detail twin of private.chapter_scoped_member_ids' anchor arm.
              or exists(select 1 from private.group_anchor_chapters((select auth.uid()),p_role) anchor
                where anchor.organization_id=target_chapter.organization_id
                  and private.chapter_scoped_role_allows(anchor.chapter_id,p_role,p_target,false))
            )
          )
          or (
            target_chapter.organization_id is null
            and (select private.current_member_organization()) is null
            and exists (
              select 1
              from public.member_profiles caller_profile
              left join public.chapters caller_chapter
                on caller_chapter.id = caller_profile.chapter_id
              where caller_profile.id = (select auth.uid())
                and (caller_chapter.id is null or caller_chapter.organization_id is null)
            )
            and (
              not (select private.staff_mfa_required())
              or (select private.has_second_factor((select auth.uid())))
            )
            and exists (
              select 1
              from public.member_roles r
              where r.user_id = (select auth.uid())
                and r.role = p_role
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships m
                      on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                    join public.chapters mapped on mapped.id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and mapped.organization_id is null
                      and m.status = 'active'
                  )
                )
            )
          )
        )
    )
  end
  );
end;
$function$;

-- private.task_checkoff_actor_can_see_member(uuid,text,uuid)
CREATE OR REPLACE FUNCTION private.task_checkoff_actor_can_see_member(p_actor uuid, p_chapter text, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_actor is not null and p_member is not null
    and private.actor_has_chapter_staff_role(p_actor, p_chapter)
    and exists (
      select 1 from public.chapters chapter
      join public.organizations organization on organization.id = chapter.organization_id and organization.status = 'active'
      join public.organization_memberships member_org
        on member_org.organization_id = chapter.organization_id and member_org.user_id = p_member and member_org.status = 'active'
      join public.member_chapter_memberships member_chapter
        on member_chapter.chapter_id = chapter.id and member_chapter.user_id = p_member and member_chapter.status = 'active'
      left join public.member_profiles target_profile on target_profile.id = p_member
      left join public.chapters target_context on target_context.id = target_profile.chapter_id
      where chapter.id = p_chapter
        and (
          p_actor = p_member
          -- Broad task-chapter staff retain the original whole roster, even
          -- for members whose selected chapter currently differs.
          or exists (
            select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
            where private.actor_role_covers_member(p_actor, p_chapter, held.role, null, false)
          )
          -- Otherwise mirror the member oracle's selected-organization and
          -- broad selected-chapter / explicit assignment arms for this actor.
          or (target_context.organization_id = chapter.organization_id and (
            exists (
              select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
              where private.actor_role_covers_member(p_actor, target_context.id, held.role, null, false)
            )
            -- The actor's private.chapter_scoped_member_ids arm, scope for
            -- scope: carry-over coverage admits every active member of its
            -- chapter; unit and committee scopes admit their members.
            or exists (
              select 1 from private.steward_assignment_scopes(p_actor, null) assignment
              join public.chapters scope_chapter on scope_chapter.id = assignment.chapter_id
                and scope_chapter.organization_id = chapter.organization_id
              join public.organization_memberships actor_org on actor_org.user_id = p_actor
                and actor_org.organization_id = scope_chapter.organization_id and actor_org.status = 'active'
              join public.member_chapter_memberships scope_member on scope_member.user_id = p_member
                and scope_member.chapter_id = assignment.chapter_id and scope_member.status = 'active'
              where assignment.role = any(array['steward','coordinator','advisor','admin','vp'])
                and (exists (select 1 from public.member_chapter_memberships actor_chapter
                    where actor_chapter.user_id = p_actor and actor_chapter.chapter_id = assignment.chapter_id
                      and actor_chapter.status = 'active')
                  or (assignment.role = 'steward' and exists (select 1 from public.organization_role_grants grant_row
                    where grant_row.organization_id = scope_chapter.organization_id and grant_row.user_id = p_actor
                      and grant_row.role = 'steward')))
                and (not private.staff_mfa_required(scope_chapter.organization_id) or private.has_second_factor(p_actor))
                and (assignment.legacy_chapter_coverage
                  or (assignment.unit_id is not null
                    and p_member in (select private.chapter_unit_member_ids(assignment.unit_id, assignment.chapter_id)))
                  or (assignment.committee_id is not null and exists (
                    select 1 from private.chapter_committees committee
                    join private.chapter_committee_members committee_member on committee_member.committee_id = committee.id
                      and committee_member.chapter_id = committee.chapter_id
                    where committee.id = assignment.committee_id and committee.chapter_id = assignment.chapter_id
                      and committee_member.user_id = p_member
                      and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
                      and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id)))))
            )
            -- #9491 S3: the anchor twin of the arm above, as in private.chapter_scoped_member_ids.
            or exists (
              select 1 from pg_catalog.unnest(array['steward','coordinator','vp']) held(role)
              cross join lateral private.group_anchor_chapters(p_actor, held.role) anchor
              where anchor.organization_id = chapter.organization_id
                and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor(p_actor))
                and private.group_anchor_covers(p_actor, held.role, anchor.chapter_id, p_member)
            )
          ))
        )
    );
$function$;

-- public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)
CREATE OR REPLACE FUNCTION public.create_task_checkoff_list(p_task_id uuid, p_mode text, p_member_ids uuid[], p_steward_ids uuid[], p_manual jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  learning_parent uuid;
  caller uuid;
  scope record;
  members uuid[];
  stewards uuid[];
  steward_count integer;
  bad_id uuid;
  member_scope_limited boolean;
  assignments jsonb;
  caller_visible_members uuid[];
  steward_eligible jsonb;
  unrestricted_stewards uuid[];
  assignment_counts integer[];
  next_member uuid;
  next_steward uuid;
  next_slot integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
caller := (select auth.uid());
  if not private.mfa_satisfied() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into scope from private.task_checkoff_scope(p_task_id);
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(scope.organization_id, 'features.tasks.coop_checkoff_lists') then
    raise exception 'member check-off lists are turned off' using errcode = '55000';
  end if;
  if p_mode is null or p_mode not in ('manual', 'split_even', 'split_random', 'shared') then
    raise exception 'invalid check-off mode' using errcode = '22023';
  end if;
  assignments := '{}'::jsonb;
  -- First occurrence wins, order kept (the even split is order-preserving).
  select coalesce(pg_catalog.array_agg(item.id order by item.first_at), array[]::uuid[])
    into members
  from (
    select ids.id, pg_catalog.min(ids.ordinality) as first_at
    from pg_catalog.unnest(coalesce(p_member_ids, array[]::uuid[])) with ordinality as ids(id, ordinality)
    where ids.id is not null
    group by ids.id
  ) item;
  select coalesce(pg_catalog.array_agg(item.id order by item.first_at), array[]::uuid[])
    into stewards
  from (
    select ids.id, pg_catalog.min(ids.ordinality) as first_at
    from pg_catalog.unnest(coalesce(p_steward_ids, array[]::uuid[])) with ordinality as ids(id, ordinality)
    where ids.id is not null
    group by ids.id
  ) item;
  if pg_catalog.cardinality(members) not between 1 and 500 then
    raise exception 'pick between 1 and 500 members' using errcode = '22023';
  end if;
  if pg_catalog.cardinality(stewards) > 50 then
    raise exception 'pick at most 50 stewards' using errcode = '22023';
  end if;
  -- Raw organization steward authority is not chapter-wide member access.
  member_scope_limited := private.caller_unit_limited_in_chapter(scope.chapter_id)
    or not (private.member_has_chapter_role(scope.chapter_id, array['steward','coordinator','advisor','admin','vp'])
      or private.chapter_organization_role_allowed(scope.chapter_id, array['steward','coordinator','advisor','admin','vp']));
  if member_scope_limited then
    select coalesce(pg_catalog.array_agg(distinct member_id), array[]::uuid[]) into caller_visible_members
    from (
      select caller as member_id
      union
      select private.staff_visible_member_ids(readable_role)
      from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
    ) admitted;
  end if;
  select ids.id into bad_id
  from pg_catalog.unnest(members) as ids(id)
  where not exists (
    select 1
    from public.member_chapter_memberships cm
    join public.organization_memberships om
      on om.user_id = cm.user_id and om.organization_id = scope.organization_id and om.status = 'active'
    where cm.user_id = ids.id and cm.chapter_id = scope.chapter_id and cm.status = 'active'
      and (not member_scope_limited or cm.user_id = any(caller_visible_members))
  )
  limit 1;
  if bad_id is not null then
    if member_scope_limited then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    raise exception 'one or more members are not active in this chapter' using errcode = '22023';
  end if;
  if p_mode = 'manual' then
    if p_manual is null or pg_catalog.jsonb_typeof(p_manual) <> 'object' then
      raise exception 'every member needs a steward in manual mode' using errcode = '22023';
    end if;
    select pg_catalog.array_agg(distinct (p_manual ->> ids.id::text)::uuid)
      into stewards
    from pg_catalog.unnest(members) as ids(id)
    where coalesce(p_manual ->> ids.id::text, '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    if exists (
      select 1 from pg_catalog.unnest(members) as ids(id)
      where coalesce(p_manual ->> ids.id::text, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
      raise exception 'every member needs a steward in manual mode' using errcode = '22023';
    end if;
    stewards := coalesce(stewards, array[]::uuid[]);
  elsif p_mode in ('split_even', 'split_random') then
    if pg_catalog.cardinality(stewards) = 0 then
      raise exception 'pick at least one steward to split the list across' using errcode = '22023';
    end if;
  else
    stewards := array[]::uuid[];
  end if;
  select ids.id into bad_id
  from pg_catalog.unnest(stewards) as ids(id)
  where not private.actor_has_chapter_staff_role(ids.id, scope.chapter_id)
  limit 1;
  if bad_id is not null then
    raise exception 'one or more stewards do not hold a staff role in this chapter' using errcode = '22023';
  end if;

  -- Decide every assignment before any list, entry, activity or journal write.
  -- Chapter-wide stewards retain the original round-robin distribution. For
  -- scoped stewards choose the least-loaded eligible actor; random mode only
  -- changes member order, never a steward's authority.
  steward_count := pg_catalog.cardinality(stewards);
  if p_mode <> 'shared' then
    select coalesce(pg_catalog.array_agg(candidate.id), array[]::uuid[])
      into unrestricted_stewards
    from pg_catalog.unnest(stewards) candidate(id)
    where exists (
      select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
      where private.actor_role_covers_member(candidate.id, scope.chapter_id, held.role, null, false)
    );
    -- Build each scoped assignee's member set once: the assignee's own
    -- canonical staff_visible_member_ids arms (selected-chapter roles, then
    -- every same-organization scope, carry-over included) plus self. Tests
    -- compare it with that canonical set and the scalar actor helper; no
    -- authorization query runs in a loop.
    with scoped_actors as materialized (
      select id from pg_catalog.unnest(stewards) selected(id)
      where not (id = any(unrestricted_stewards))
    ), targets as materialized (
      select ids.id, p.chapter_id, c.organization_id
      from pg_catalog.unnest(members) ids(id)
      left join public.member_profiles p on p.id = ids.id
      left join public.chapters c on c.id = p.chapter_id
    ), selected_chapters as materialized (
      select distinct chapter_id from targets where organization_id = scope.organization_id
    ), broad_selected as materialized (
      select actor.id, selected.chapter_id
      from scoped_actors actor cross join selected_chapters selected
      where exists (
        select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
        where private.actor_role_covers_member(actor.id, selected.chapter_id, held.role, null, false)
      )
    ), eligible_scopes as materialized (
      select actor.id as actor_id, assignment.*
      from scoped_actors actor
      cross join lateral private.steward_assignment_scopes(actor.id, null) assignment
      join public.chapters scope_chapter on scope_chapter.id = assignment.chapter_id
        and scope_chapter.organization_id = scope.organization_id
      join public.organizations organization on organization.id = scope_chapter.organization_id and organization.status = 'active'
      join public.organization_memberships actor_org on actor_org.user_id = actor.id
        and actor_org.organization_id = scope_chapter.organization_id and actor_org.status = 'active'
      -- The canonical chapter_scoped_member_ids scope gate, for this actor.
      where assignment.role = any(array['steward','coordinator','advisor','admin','vp'])
        and (not private.staff_mfa_required(scope_chapter.organization_id) or private.has_second_factor(actor.id))
        and (
          exists (select 1 from public.member_chapter_memberships actor_chapter
            where actor_chapter.user_id = actor.id and actor_chapter.chapter_id = assignment.chapter_id
              and actor_chapter.status = 'active')
          or (assignment.role = 'steward' and exists (select 1 from public.organization_role_grants grant_row
            where grant_row.user_id = actor.id and grant_row.organization_id = scope_chapter.organization_id
              and grant_row.role = 'steward'))
        )
    ), scope_members as (
      -- Carry-over coverage admits every active member of its chapter.
      select assignment.actor_id, assignment.chapter_id, membership.user_id as member_id
      from eligible_scopes assignment
      join public.member_chapter_memberships membership on membership.chapter_id = assignment.chapter_id
        and membership.status = 'active'
      where assignment.legacy_chapter_coverage
      union
      select assignment.actor_id, assignment.chapter_id, member.member_id
      from eligible_scopes assignment
      cross join lateral private.chapter_unit_member_ids(assignment.unit_id, assignment.chapter_id) member(member_id)
      where assignment.unit_id is not null
      union
      select assignment.actor_id, assignment.chapter_id, member.user_id
      from eligible_scopes assignment
      join private.chapter_committees committee on committee.id = assignment.committee_id
        and committee.chapter_id = assignment.chapter_id
        and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
        and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
      join private.chapter_committee_members member on member.committee_id = committee.id and member.chapter_id = committee.chapter_id
      union
      -- #9491 S3, 10A: a group assignment counts as carry-over coverage in each chapter at or below it.
      select actor.id, anchor.chapter_id, membership.user_id
      from scoped_actors actor
      cross join pg_catalog.unnest(array['steward','coordinator','vp']) held(role)
      cross join lateral private.group_anchor_chapters(actor.id, held.role) anchor
      join public.member_chapter_memberships membership on membership.chapter_id = anchor.chapter_id
        and membership.status = 'active'
      where anchor.organization_id = scope.organization_id
        and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor(actor.id))
    ), covered as materialized (
      select distinct member.actor_id, member.member_id
      from scope_members member
      join public.member_chapter_memberships target_chapter on target_chapter.user_id = member.member_id
        and target_chapter.chapter_id = member.chapter_id and target_chapter.status = 'active'
      join public.organization_memberships target_org on target_org.user_id = member.member_id
        and target_org.organization_id = scope.organization_id and target_org.status = 'active'
    )
    select coalesce(pg_catalog.jsonb_object_agg(actor.id::text || ':' || target.id::text, true), '{}'::jsonb)
      into steward_eligible
    from scoped_actors actor cross join targets target
    where actor.id = target.id or (target.organization_id = scope.organization_id and (
      exists (select 1 from broad_selected broad where broad.id = actor.id and broad.chapter_id = target.chapter_id)
      or exists (select 1 from covered where covered.actor_id = actor.id and covered.member_id = target.id)
    ));
    if p_mode = 'manual' then
      assignments := p_manual;
      foreach next_member in array members loop
        next_steward := (assignments ->> next_member::text)::uuid;
        if not (case when next_steward = any(unrestricted_stewards) then true
          else steward_eligible ? (next_steward::text || ':' || next_member::text) end) then
          raise exception 'checkoff:assignment_scope: A selected steward cannot see the assigned member.' using errcode = '22023';
        end if;
      end loop;
    else
      if p_mode = 'split_random' then
        select pg_catalog.array_agg(member_id order by pg_catalog.random())
          into members from pg_catalog.unnest(members) member_id;
      end if;
      assignment_counts := pg_catalog.array_fill(0, array[steward_count]);
      foreach next_member in array members loop
        select candidate.id, candidate.position::integer into next_steward, next_slot
        from pg_catalog.unnest(stewards) with ordinality candidate(id, position)
        where case when candidate.id = any(unrestricted_stewards) then true
          else steward_eligible ? (candidate.id::text || ':' || next_member::text) end
        order by assignment_counts[candidate.position::integer], candidate.position
        limit 1;
        if not found then
          raise exception 'checkoff:assignment_scope: No selected steward can see this member.' using errcode = '22023';
        end if;
        assignments := pg_catalog.jsonb_set(assignments, array[next_member::text], pg_catalog.to_jsonb(next_steward));
        assignment_counts[next_slot] := assignment_counts[next_slot] + 1;
      end loop;
    end if;
  end if;

  insert into private.task_checkoff_lists (task_id, organization_id, chapter_id, assignment_mode, created_by)
  values (p_task_id, scope.organization_id, scope.chapter_id, p_mode, caller)
  on conflict (task_id) do nothing;
  if not found then
    raise exception 'this task already has a check-off list' using errcode = '23505';
  end if;

  insert into private.task_checkoff_entries (task_id, member_user_id, assigned_steward_id, position)
  select p_task_id, ordered.id,
    case when p_mode = 'shared' then null else (assignments ->> ordered.id::text)::uuid end,
    ordered.position::integer - 1
  from pg_catalog.unnest(members) with ordinality ordered(id, position);

  insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value, to_value)
  values (p_task_id, scope.chapter_id, caller, 'checkoff_list_created', null, p_mode);

  learning_parent := private.learning_checkoff_journal('task_checkoff_create', 'private.task_checkoff_lists', p_task_id::text, null);
  -- Each member the list created is a child of that one entry.
  perform private.learning_journal_append('task_checkoff_entry_create', 'private.task_checkoff_entries', e.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_checkoff_state('private.task_checkoff_entries', e.id::text) - 'actioned_at'), null, '{}'::jsonb)
  from private.task_checkoff_entries e where e.task_id = p_task_id order by e.id;
  return private.task_checkoff_payload(p_task_id, scope.organization_id);
end;
$function$;

-- private.intake_owner_roles(uuid,text)
CREATE OR REPLACE FUNCTION private.intake_owner_roles(p_user uuid, p_chapter text)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(pg_catalog.array_agg(distinct held.role order by held.role), array[]::text[])
  from public.chapters chapter
  join public.member_chapter_memberships membership on membership.user_id = p_user
    and membership.chapter_id = chapter.id and membership.status = 'active' and membership.revoked_at is null
  cross join lateral (
    select granted.role
    from public.member_role_chapters granted
    where granted.user_id = p_user and granted.chapter_id = chapter.id
      and granted.role in ('steward', 'coordinator')
    union all
    select granted.role
    from public.organization_role_grants granted
    where granted.user_id = p_user and granted.organization_id = chapter.organization_id
      and (granted.role = 'coordinator' or (granted.role = 'steward' and (exists (
        select 1 from private.steward_assignment_scopes(p_user, chapter.id) scope
        where scope.chapter_id = chapter.id and scope.role = 'steward'
      ) or private.group_anchor_covers(p_user, 'steward', chapter.id, null))))
    union all
    -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
    select 'coordinator'
    where private.group_anchor_covers(p_user, 'coordinator', chapter.id, null)
    union all
    select legacy.role
    from public.member_roles legacy
    where chapter.organization_id is null and legacy.user_id = p_user and legacy.chapter_id = chapter.id
      and legacy.role in ('steward', 'coordinator')
  ) held
  where chapter.id = p_chapter
    and (chapter.organization_id is null or exists (
      select 1 from public.organization_memberships org_membership
      join public.organizations organization on organization.id = org_membership.organization_id
        and organization.status = 'active'
      where org_membership.organization_id = chapter.organization_id and org_membership.user_id = p_user
        and org_membership.status = 'active' and org_membership.revoked_at is null
    ));
$function$;

-- private.intake_owner_in_actor_scope(uuid,uuid,text)
CREATE OR REPLACE FUNCTION private.intake_owner_in_actor_scope(p_actor uuid, p_owner uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p_actor is not null and p_owner is not null and (
    p_owner = p_actor
    or exists (
      select 1
      from public.chapters chapter
      where chapter.id = p_chapter
        and pg_catalog.cardinality(private.intake_owner_roles(p_actor, chapter.id)) > 0
        and (
          chapter.organization_id is null
          or exists (
            select 1 from public.organization_role_grants granted
            where granted.user_id = p_actor and granted.organization_id = chapter.organization_id
              and granted.role = 'coordinator'
          )
          or exists (
            select 1 from public.member_role_chapters granted
            where granted.user_id = p_actor and granted.chapter_id = chapter.id
              and granted.role in ('steward', 'coordinator')
              and not exists (
                select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
                where scope.chapter_id = chapter.id and scope.role = granted.role
                  and not scope.legacy_chapter_coverage
              )
          )
          or exists (
            select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
            where scope.chapter_id = chapter.id and scope.role in ('steward', 'coordinator')
              and scope.legacy_chapter_coverage
          )
          -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
          or private.group_anchor_covers(p_actor, 'steward', chapter.id, null)
          or private.group_anchor_covers(p_actor, 'coordinator', chapter.id, null)
        )
    )
    or exists (
      select 1 from private.steward_assignment_scopes(p_actor, p_chapter) scope
      where scope.chapter_id = p_chapter and scope.role in ('steward', 'coordinator')
        and (
          (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_owner))
          or (scope.committee_id is not null and exists (
            select 1 from private.chapter_committees committee
            join private.chapter_committee_members member
              on member.committee_id = committee.id and member.chapter_id = committee.chapter_id
            where committee.id = scope.committee_id and committee.chapter_id = p_chapter
              and member.user_id = p_owner
              and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
              and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
          ))
        )
    )
  );
$function$;

-- private.organization_coordination_document_allows(uuid)
CREATE OR REPLACE FUNCTION private.organization_coordination_document_allows(p_document uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select auth.uid()) is not null and exists(select 1 from public.chapter_documents d
    join public.chapters c on c.id=d.chapter_id
    where d.id=p_document and c.organization_id=(select private.current_member_organization())
      and ((d.access_unit_id is null and d.access_committee_id is null)
        or private.has_organization_role(c.organization_id,array['coordinator','advisor','admin','vp'])
        or private.member_has_chapter_role(d.chapter_id,array['coordinator','advisor','admin','vp'])
        or private.chapter_officer_can_for_scope(d.chapter_id,'documents',d.access_unit_id,d.access_committee_id)
        -- Carry-over chapter coverage, from either assignment source, and a
        -- chapter-wide steward role are chapter-wide routes: no unit switch
        -- narrows them, whatever other office the person holds in a unit
        -- (gate stage 195 r1s1, r2s1).
        or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
          where s.role='steward' and s.legacy_chapter_coverage)
        -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
        or private.group_anchor_covers((select auth.uid()),'steward',d.chapter_id,null)
        or private.group_anchor_covers((select auth.uid()),'coordinator',d.chapter_id,null)
        or private.group_anchor_covers((select auth.uid()),'vp',d.chapter_id,null)
        or exists(select 1 from private.effective_chapter_roles r
          join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
          where r.user_id=(select auth.uid()) and r.chapter_id=d.chapter_id and r.role='steward'
            and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
              where s.role='steward' and not s.legacy_chapter_coverage))
        -- A steward assigned to this unit needs the unit's documents switch on.
        or (d.access_unit_id is not null
          and exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
            where s.role='steward' and not s.legacy_chapter_coverage and s.unit_id=d.access_unit_id)
          and private.unit_staff_capability_allows(d.chapter_id,d.access_unit_id,'documents')))),false);
$function$;

-- private.organization_steward_unassigned(uuid,text)
CREATE OR REPLACE FUNCTION private.organization_steward_unassigned(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role='steward')
    and not exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter) scope
      where scope.user_id=p_actor and scope.chapter_id=p_chapter and scope.role='steward')
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    and not private.group_anchor_covers(p_actor,'steward',p_chapter,null)
    and not private.group_anchor_covers(p_actor,'coordinator',p_chapter,null)
    and not private.group_anchor_covers(p_actor,'vp',p_chapter,null)
    and not exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role=any(array['coordinator','advisor','admin','vp']))
    and not exists(select 1 from private.effective_chapter_roles grant_row
      join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
        and membership.chapter_id=grant_row.chapter_id and membership.status='active'
      where grant_row.user_id=p_actor and grant_row.chapter_id=p_chapter
        and grant_row.role=any(array['steward','coordinator','advisor','admin','vp']))
  );
end;
$function$;

-- private.unit_staff_capability_allows(text,uuid,text)
CREATE OR REPLACE FUNCTION private.unit_staff_capability_allows(p_chapter text, p_unit uuid, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_unit is null or private.unit_settings_held()
    or not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      where s.unit_id=p_unit and not s.legacy_chapter_coverage)
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      where s.unit_id=p_unit and not s.legacy_chapter_coverage and coalesce(setting.enabled,true)
        and private.unit_capability_enabled(p_chapter,p_unit,s.role,p_capability))
    or private.member_has_chapter_role(p_chapter,array['coordinator','advisor','admin','vp'])
    or exists(select 1 from private.effective_chapter_roles r
      join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
      where r.user_id=(select auth.uid()) and r.chapter_id=p_chapter and r.role='steward'
        and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
          where s.role='steward' and not s.legacy_chapter_coverage))
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or private.group_anchor_covers((select auth.uid()),'steward',p_chapter,null)
    or private.group_anchor_covers((select auth.uid()),'coordinator',p_chapter,null)
    or private.group_anchor_covers((select auth.uid()),'vp',p_chapter,null);
$function$;

-- private.unit_staff_member_capability_allows(text,uuid,text)
CREATE OR REPLACE FUNCTION private.unit_staff_member_capability_allows(p_chapter text, p_target uuid, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.unit_settings_held()
    or not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      where s.unit_id is not null and not s.legacy_chapter_coverage)
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      where s.unit_id is not null and not s.legacy_chapter_coverage and coalesce(setting.enabled,true)
        and private.chapter_unit_has_member(s.unit_id,p_chapter,p_target)
        and private.unit_capability_enabled(p_chapter,s.unit_id,s.role,p_capability))
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      join private.chapter_committees committee on committee.id=s.committee_id and committee.chapter_id=p_chapter
      join private.chapter_committee_members cm on cm.committee_id=committee.id and cm.chapter_id=committee.chapter_id
      where s.unit_id is null and cm.user_id=p_target and coalesce(setting.enabled,true)
        and committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter))))
    or private.member_has_chapter_role(p_chapter,array['coordinator','advisor','admin','vp'])
    or exists(select 1 from private.effective_chapter_roles r
      join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
      where r.user_id=(select auth.uid()) and r.chapter_id=p_chapter and r.role='steward'
        and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
          where s.role='steward' and not s.legacy_chapter_coverage))
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or private.group_anchor_covers((select auth.uid()),'steward',p_chapter,null)
    or private.group_anchor_covers((select auth.uid()),'coordinator',p_chapter,null)
    or private.group_anchor_covers((select auth.uid()),'vp',p_chapter,null);
$function$;

-- private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)
CREATE OR REPLACE FUNCTION private.organization_analytics_readable_cases(p_organization uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  org_is_caller_org boolean;
  org_reader boolean;
  org_restricted_reader boolean;
  caller_has_scopes boolean;
  coordinator_capable boolean;
  grievance_mfa_ok boolean := false;
  local_breadth boolean := false;
  case_chapters text[];
  staff_chapters text[];
  unassigned_chapters text[];
  scope_null_chapters text[];
  steward_possible text[];
  coordinator_possible text[];
  advisor_possible text[];
  admin_possible text[];
  vp_possible text[];
  grievance_open_chapters text[] := '{}'::text[];
  grievance_cover_chapters text[] := '{}'::text[];
begin
  -- chapter_case_staff_readable requires private.mfa_satisfied(), which is
  -- false without a caller.
  if caller is null or not coalesce(private.mfa_satisfied(), false) then
    return;
  end if;
  caller_org := private.current_member_organization();
  org_is_caller_org := coalesce(p_organization = caller_org, false);
  -- has_organization_role(c.organization_id, ...) with c.organization_id = p_organization.
  org_reader := coalesce(private.has_organization_role(p_organization, array['advisor', 'admin', 'vp']), false);
  org_restricted_reader := coalesce(private.has_organization_role(p_organization, array['admin', 'vp']), false);
  -- The scope test private.actor_case_scope_and_identity_allowed makes, verbatim.
  caller_has_scopes := exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) s where s.user_id=caller);

  select coalesce(pg_catalog.array_agg(distinct c.chapter_id), '{}'::text[])
    into case_chapters
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to;

  -- Per chapter, the same helper calls the wrapper makes for every case there.
  select coalesce(pg_catalog.array_agg(x.id) filter (where private.actor_has_chapter_staff_role(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where private.organization_steward_unassigned(caller, x.id)), '{}'::text[]),
    coalesce(pg_catalog.array_agg(x.id) filter (where
      private.actor_role_covers_member(caller, x.id, 'steward', null, true)
      or private.actor_role_covers_member(caller, x.id, 'coordinator', null, true)
      or private.actor_role_covers_member(caller, x.id, 'advisor', null, true)
      or private.actor_role_covers_member(caller, x.id, 'admin', null, true)
      or private.actor_role_covers_member(caller, x.id, 'vp', null, true)), '{}'::text[])
    into staff_chapters, unassigned_chapters, scope_null_chapters
  from pg_catalog.unnest(case_chapters) x(id);

  -- private.actor_role_covers_member(caller, chapter, role, ...) is false
  -- unless the chapter exists and the caller holds the role there by an
  -- organization grant, a chapter role row or a group assignment. Only those
  -- chapters call it.
  select coalesce(pg_catalog.array_agg(ch.id) filter (where possible.steward), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.coordinator), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.advisor), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.admin), '{}'::text[]),
    coalesce(pg_catalog.array_agg(ch.id) filter (where possible.vp), '{}'::text[])
    into steward_possible, coordinator_possible, advisor_possible, admin_possible, vp_possible
  from public.chapters ch
  cross join lateral (
    select
      pg_catalog.bool_or(held.role = 'steward') as steward,
      pg_catalog.bool_or(held.role = 'coordinator') as coordinator,
      pg_catalog.bool_or(held.role = 'advisor') as advisor,
      pg_catalog.bool_or(held.role = 'admin') as admin,
      pg_catalog.bool_or(held.role = 'vp') as vp
    from (
      select g.role from public.organization_role_grants g
      where g.organization_id = ch.organization_id and g.user_id = caller
      union all
      select r.role from private.effective_chapter_roles r
      where r.chapter_id = ch.id and r.user_id = caller
      union all
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      select assigned.role from private.organization_group_steward_roots assigned
      where assigned.user_id = caller and assigned.organization_id = ch.organization_id
        and assigned.role in ('coordinator','vp')
        and private.group_anchor_covers(caller, assigned.role, ch.id, null)
    ) held
  ) possible
  where ch.id = any (case_chapters);

  -- public.staff_can_see_user(target, 'coordinator') needs, for a caller with
  -- an organization, a coordinator role reaching a chapter of that
  -- organization or a coordinator assignment scope.
  coordinator_capable := caller_org is null
    or exists(select 1 from public.chapters ch
      where ch.organization_id = caller_org
        and (private.chapter_organization_role_allowed(ch.id, array['coordinator'])
          or private.member_has_chapter_role(ch.id, array['coordinator'])))
    or exists(select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope
      where scope.user_id = caller and scope.role = 'coordinator');

  -- private.chapter_grievance_steward_scope: the caller-only and chapter-only
  -- parts. Its chapter must belong to the caller's organization.
  if caller_org is not null then
    grievance_mfa_ok := coalesce(not private.staff_mfa_required(caller_org) or private.has_second_factor(caller), false);
    local_breadth := exists(select 1 from private.effective_chapter_roles r
      join public.chapters source on source.id=r.chapter_id and source.organization_id=caller_org
      join public.member_chapter_memberships m on m.chapter_id=r.chapter_id and m.user_id=r.user_id and m.status='active'
      join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
      where r.user_id=caller and r.role='steward'
        and private.member_has_chapter_role(r.chapter_id,array['steward']));
    select coalesce(pg_catalog.array_agg(ch.id) filter (where open_chapter.allowed), '{}'::text[]),
      coalesce(pg_catalog.array_agg(ch.id) filter (where not open_chapter.allowed and ch.id = any (steward_possible)), '{}'::text[])
      into grievance_open_chapters, grievance_cover_chapters
    from public.chapters ch
    cross join lateral (
      select coalesce(private.chapter_organization_role_allowed(ch.id, array['steward'])
        or private.member_has_chapter_role(ch.id, array['steward'])
        or local_breadth, false) as allowed
    ) open_chapter
    where ch.id = any (case_chapters) and ch.organization_id = caller_org;
  end if;

  return query
  select c.*
  from public.member_cases c
  where c.organization_id = p_organization and c.chapter_id is not null
    and c.created_at >= p_from and c.created_at < p_to
    and c.learning_undone_at is null
    and case
      when c.user_id = caller then true
      -- private.case_scope_and_identity_allowed(c): casework_staff_can_access
      -- and, for an unrestricted case, member_case_row_visible both require it.
      when not (case
        when c.chapter_id = any (unassigned_chapters)
          and not exists(select 1 from public.casework_access_grants access_grant
            where access_grant.case_id=c.id and access_grant.grantee_user_id=caller and access_grant.revoked_at is null)
          then false
        when not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=c.id) then (case
          when not caller_has_scopes then true
          when c.chapter_id = any (scope_null_chapters) then true
          when c.chapter_id = any (steward_possible) and private.actor_role_covers_member(caller,c.chapter_id,'steward',c.user_id,true) then true
          when c.chapter_id = any (coordinator_possible) and private.actor_role_covers_member(caller,c.chapter_id,'coordinator',c.user_id,true) then true
          when c.chapter_id = any (advisor_possible) and private.actor_role_covers_member(caller,c.chapter_id,'advisor',c.user_id,true) then true
          when c.chapter_id = any (admin_possible) and private.actor_role_covers_member(caller,c.chapter_id,'admin',c.user_id,true) then true
          when c.chapter_id = any (vp_possible) and private.actor_role_covers_member(caller,c.chapter_id,'vp',c.user_id,true) then true
          else false
        end)
        else private.actor_case_scope_and_identity_allowed(caller, c)
      end) then false
      -- private.casework_staff_can_access, first branch.
      when c.chapter_id = any (staff_chapters)
        and (case
          when c.steward_user_id = caller or c.coordinator_user_id = caller or org_reader then true
          when coordinator_capable then public.staff_can_see_user(c.user_id, 'coordinator')
          else false
        end)
        and (not c.is_restricted or c.steward_user_id = caller or c.coordinator_user_id = caller
          or org_restricted_reader or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_access, second branch.
      when org_is_caller_org
        and c.chapter_id = any (coordinator_possible)
        and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
        and (not c.is_restricted or c.coordinator_user_id = caller or private.casework_actor_has_active_grant(c.id))
        then true
      -- private.casework_staff_can_read, grievance branch, with
      -- private.chapter_grievance_steward_scope(c.chapter_id, c.user_id).
      when c.user_id <> caller
        and not c.is_restricted
        and org_is_caller_org
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
        and grievance_mfa_ok
        and (c.chapter_id = any (grievance_open_chapters)
          or (c.chapter_id = any (grievance_cover_chapters)
            and private.actor_role_covers_member(caller, c.chapter_id, 'steward', c.user_id, true)))
        and exists(select 1 from public.organization_memberships om
          where om.organization_id = caller_org and om.user_id = c.user_id and om.status = 'active')
        and exists(select 1 from public.member_chapter_memberships cm
          where cm.chapter_id = c.chapter_id and cm.user_id = c.user_id and cm.status = 'active')
        then true
      else false
    end;
end;
$function$;

-- public.get_organization_analytics_workspace()
CREATE OR REPLACE FUNCTION public.get_organization_analytics_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  org uuid := private.mi1_require_selected_organization();
  generated timestamptz := pg_catalog.now();
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  health_threshold integer := private.organization_limit(org, 'limits.analytics.chapter_health_cohort_floor');
  actor uuid := (select auth.uid());
  may_read_unassigned boolean;
  scoped_actor boolean;
  default_steward_chapters text[];
  org_case_reader boolean;
  org_restricted_reader boolean;
  staff_chapters text[];
  roster_limited boolean;
  roster_chapters text[];
  steward_roster_chapters text[];
begin
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Necessary candidate condition only, never an authorization result.
  -- Deliberately retain roles in ANY tenant/chapter (including inactive or
  -- otherwise unusable grants): false positives still reach the shared final
  -- predicate. All current organization, chapter and legacy role sources are
  -- included. Assignment is checked per case below.
  may_read_unassigned := exists (
    select 1 from public.organization_role_grants g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from private.effective_chapter_roles g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_roles g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  );

  -- Cached ordinary-steward authorization. The enclosing roster query
  -- already proves the target's active chapter and organization memberships.
  -- Scoped actors, private identities and legacy exceptions use the oracle.
  scoped_actor := exists(select 1 from (select * from private.steward_assignment_scopes(actor,null) where not legacy_chapter_coverage) scope where scope.user_id=actor);
  default_steward_chapters := array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from private.effective_chapter_roles r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships source_member on source_member.chapter_id=r.chapter_id and source_member.user_id=r.user_id and source_member.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      );

  -- BUG-UNIONGROUND-SAMPLE-ANALYTICS-PANELS-TIME-OUT-20261030: for an
  -- organization advisor, administrator or leader, every per-case clause of
  -- private.casework_staff_can_access except the chapter staff-role test is
  -- already met by that organization role, so the per-case call (about 16 ms
  -- each at demo scale, one per active case) reduces to membership in
  -- the chapters where private.actor_has_chapter_staff_role holds. Both are
  -- read once here, after lock_case_graph_read, with the same helpers and
  -- arguments the shared predicate uses; every other caller keeps the shared
  -- predicate per case.
  -- Scoped access: the shortcut applies only to an unscoped actor and a case
  -- with no identity privacy, where private.case_scope_and_identity_allowed
  -- is already true; every other case keeps the read oracle below.
  org_case_reader := private.has_organization_role(org, array['advisor','admin','vp']);
  org_restricted_reader := private.has_organization_role(org, array['admin','vp']);
  -- #8589 rounds 1-2: a caller admitted only by an organization steward
  -- grant sees named members only where an assignment covers them: whole
  -- chapters for steward carry-over and for live, unscoped chapter-level
  -- higher roles; otherwise the unit, default-unit or committee members of
  -- each scoped steward, coordinator or advisor assignment; and themselves.
  roster_limited := not private.has_organization_role(org, array['coordinator','advisor','admin','vp']);
  -- #13809: stewardship is independent of any higher role the actor also holds.
  steward_roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where scope.role='steward' and scope.legacy_chapter_coverage
    union
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where anchor.organization_id=org);
  roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where roster_limited and scope.role='steward' and scope.legacy_chapter_coverage
    union
    -- #9491 S3: chapters a Steward group anchor reaches count as carry-over chapters.
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where roster_limited and anchor.organization_id=org
    union
    -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
    select anchor.chapter_id from pg_catalog.unnest(array['coordinator','vp']) held(role)
    cross join lateral private.group_anchor_chapters(actor, held.role) anchor
    where roster_limited and anchor.organization_id=org
    union
    select grant_row.chapter_id from private.effective_chapter_roles grant_row
    join public.chapters chapter on chapter.id=grant_row.chapter_id and chapter.organization_id=org
    join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
      and membership.chapter_id=grant_row.chapter_id and membership.status='active'
    where roster_limited and grant_row.user_id=actor and grant_row.role=any(array['coordinator','advisor','admin','vp'])
      and not exists(select 1 from private.effective_chapter_scopes scope
        where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id and scope.role=grant_row.role));
  select coalesce(pg_catalog.array_agg(c.id), array[]::text[]) into staff_chapters
  from public.chapters c
  where c.organization_id = org
    and private.actor_has_chapter_staff_role(actor, c.id);

  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surface', 'analytics_parity_workspace'
  ));

  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapterHealthFloor', health_threshold,
    'members', coalesce((
      -- Count the entire active chapter, not the actor's roster, unit, committee
      -- or search result. Aggregate datasets and their floors below are unchanged.
      with chapter_populations as materialized (
        select membership.chapter_id, pg_catalog.count(*) as active_members
        from public.member_chapter_memberships membership
        join public.chapters chapter on chapter.id=membership.chapter_id and chapter.organization_id=org
        join public.organization_memberships organization_member
          on organization_member.organization_id=org and organization_member.user_id=membership.user_id
          and organization_member.status='active'
        where membership.status='active'
        group by membership.chapter_id
      ), named_steward_scopes as materialized (
        select scope.chapter_id, scope.unit_id, scope.committee_id
        from private.steward_assignment_scopes(actor,null) scope
        where scope.role='steward' and not scope.legacy_chapter_coverage
      )
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'id', m.user_id::text || ':' || m.chapter_id,
        'name', p.full_name,
        'chapterId', c.id,
        'chapterName', c.name,
        'participationScore', case when privacy.shown then least(100, activity.event_count * 10) end,
        'profileReadiness', case when privacy.shown then
          (case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50 end,
        'followThrough', case when privacy.shown then least(100, activity.follow_count * 20) end,
        'overallScore', case when privacy.shown then pg_catalog.round((
          least(100, activity.event_count * 10)
          + ((case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50)
          + least(100, activity.follow_count * 20)
        )::numeric / 3) end,
        'scoreHidden', not privacy.shown,
        'attention', case
          when cases.overdue_cases > 0 then 'urgent'
          when not privacy.shown then null
          when activity.event_count = 0 then 'support'
          when activity.event_count < 5 then 'watch'
          else 'steady'
        end,
        'activeCases', cases.active_cases,
        'overdueCases', cases.overdue_cases,
        'lastActivityAt', case when privacy.shown then activity.last_activity end
      ) order by c.name, p.full_name, m.user_id)
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = org
      join public.organization_memberships om
        on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
      join public.member_profiles p on p.id = m.user_id
      join chapter_populations population on population.chapter_id=m.chapter_id
      -- #6774: a member who hides their Pulse score keeps their row; only the
      -- activity-derived fields are withheld, and their activity is not read.
      cross join lateral (select p.pulse_score_visible or m.user_id = actor as shown) privacy
      cross join lateral (
        select
          pg_catalog.count(*)::integer as event_count,
          pg_catalog.count(*) filter (
            where e.event_type in ('authorized_contact', 'survey_response', 'event_rsvp')
              and e.occurred_at >= generated - interval '90 days'
          )::integer as follow_count,
          pg_catalog.max(e.occurred_at) as last_activity
        from public.organization_engagement_events e
        where privacy.shown
          and e.organization_id = org
          and e.user_id = m.user_id
          -- Preserve train 2a participation semantics: page views are telemetry.
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
      ) activity
      cross join lateral (
        select
          pg_catalog.count(*) filter (where cs.status = 'active')::integer as active_cases,
          pg_catalog.count(*) filter (
            where cs.status = 'active' and cs.deadline < private.local_day(cs.time_zone, generated)
          )::integer as overdue_cases
        from public.member_cases cs
        where cs.organization_id = org
          and cs.chapter_id = c.id
          and cs.user_id = m.user_id
          and cs.status = 'active'
          and case
            when org_case_reader and not scoped_actor
              and (not cs.is_restricted or org_restricted_reader)
              and cs.chapter_id = any(staff_chapters)
              and (may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters))
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            when not scoped_actor and not cs.is_restricted and cs.user_id<>actor
              and cs.chapter_id=any(default_steward_chapters)
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            else case when may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters)
              then private.casework_staff_can_read(cs.id) else false end
          end
      ) cases
      where m.status = 'active'
        and (not roster_limited or m.user_id = actor or m.chapter_id = any(roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from private.steward_assignment_scopes(actor,m.chapter_id) steward_scope
              where steward_scope.role='steward' and not steward_scope.legacy_chapter_coverage and steward_scope.chapter_id=m.chapter_id
              union all
              select role_scope.unit_id,role_scope.committee_id
              from private.effective_chapter_scopes role_scope
              join private.effective_chapter_roles grant_row on grant_row.user_id=role_scope.user_id
                and grant_row.chapter_id=role_scope.chapter_id and grant_row.role=role_scope.role
              join public.member_chapter_memberships membership on membership.user_id=role_scope.user_id
                and membership.chapter_id=role_scope.chapter_id and membership.status='active'
              where role_scope.user_id=actor and role_scope.chapter_id=m.chapter_id
                and role_scope.role=any(array['coordinator','advisor'])) scope
            where ((scope.unit_id is not null and (
                  exists(select 1 from private.chapter_unit_members physical
                    where physical.unit_id=scope.unit_id and physical.chapter_id=m.chapter_id and physical.user_id=m.user_id)
                  or (exists(select 1 from private.chapter_units unit
                      where unit.id=scope.unit_id and unit.chapter_id=m.chapter_id and unit.is_default)
                    and not exists(select 1 from private.chapter_unit_members physical
                      where physical.user_id=m.user_id and physical.chapter_id=m.chapter_id))))
                or (scope.committee_id is not null and exists(select 1 from private.chapter_committees committee
                  join private.chapter_committee_members member on member.committee_id=committee.id and member.chapter_id=committee.chapter_id
                  where committee.id=scope.committee_id and committee.chapter_id=m.chapter_id and member.user_id=m.user_id
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)))))))

        and (population.active_members <= 25
          or m.chapter_id = any(steward_roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from named_steward_scopes steward_scope
              where steward_scope.chapter_id=m.chapter_id
            ) scope
            where ((scope.unit_id is not null and (
                  exists(select 1 from private.chapter_unit_members physical
                    where physical.unit_id=scope.unit_id and physical.chapter_id=m.chapter_id and physical.user_id=m.user_id)
                  or (exists(select 1 from private.chapter_units unit
                      where unit.id=scope.unit_id and unit.chapter_id=m.chapter_id and unit.is_default)
                    and not exists(select 1 from private.chapter_unit_members physical
                      where physical.user_id=m.user_id and physical.chapter_id=m.chapter_id))))
                or (scope.committee_id is not null and exists(select 1 from private.chapter_committees committee
                  join private.chapter_committee_members member on member.committee_id=committee.id and member.chapter_id=committee.chapter_id
                  where committee.id=scope.committee_id and committee.chapter_id=m.chapter_id and member.user_id=m.user_id
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))))))
        )
    ), '[]'::jsonb),
    'chapterHealth', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'chapterId', c.id,
        'chapterName', c.name,
        'memberCount', totals.member_count,
        'protected', totals.member_count < health_threshold
          or (latest.id is not null and latest.member_count < health_threshold),
        'score', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then latest.score else null end,
        'drivers', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then pg_catalog.jsonb_build_object(
            'participation', latest.participation,
            'caseTimeliness', latest.case_timeliness,
            'stewardCapacity', latest.steward_capacity,
            'trainingCoverage', latest.training_coverage,
            'communicationReach', latest.communication_reach,
            'governanceReadiness', latest.governance_readiness
          ) else null end,
        'trend', case when totals.member_count >= health_threshold then coalesce(trend.points, '[]'::jsonb) else '[]'::jsonb end
      ) order by c.name)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*)::integer as member_count
        from public.member_chapter_memberships m
        join public.organization_memberships om
          on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
        where m.chapter_id = c.id and m.status = 'active'
      ) totals
      left join lateral (
        select s.* from public.chapter_health_snapshots s
        where s.chapter_id = c.id order by s.measured_on desc limit 1
      ) latest on true
      left join lateral (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'measuredOn', history.measured_on, 'score', history.score
        ) order by history.measured_on) as points
        from (
          select s.measured_on, s.score
          from public.chapter_health_snapshots s
          where s.chapter_id = c.id and s.member_count >= health_threshold
          order by s.measured_on desc limit 36
        ) history
      ) trend on true
      where c.organization_id = org
    ), '[]'::jsonb),
    'datasets', coalesce((
      select pg_catalog.jsonb_agg(dataset.value order by dataset.sort_key)
      from (
        select 0 as sort_key, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'organization:chapter-health',
          'label', 'Chapter health',
          'description', 'Latest protected chapter health score.',
          'scope', 'organization',
          'chapterId', null,
          'rows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'label', qualified.name, 'value', qualified.score
          ) order by qualified.name), '[]'::jsonb)
        ) as value
        from (
          select c.name, latest.score
          from public.chapters c
          cross join lateral (
            select pg_catalog.count(*)::integer as member_count
            from public.member_chapter_memberships m
            join public.organization_memberships om
              on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
            where m.chapter_id = c.id and m.status = 'active'
          ) totals
          join lateral (
            select s.score, s.member_count from public.chapter_health_snapshots s
            where s.chapter_id = c.id order by s.measured_on desc limit 1
          ) latest on true
          where c.organization_id = org and totals.member_count >= health_threshold
            and latest.member_count >= health_threshold
        ) qualified
        union all
        select 100 + c.order_index, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'chapter:' || c.id || ':health-trend',
          'label', c.name || ' health trend',
          'description', 'Protected chapter score history.',
          'scope', 'chapter',
          'chapterId', c.id,
          'rows', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'label', s.measured_on::text, 'value', s.score
            ) order by s.measured_on)
            from public.chapter_health_snapshots s
            where s.chapter_id = c.id and s.member_count >= greatest(privacy_threshold, health_threshold)
          ), '[]'::jsonb)
        )
        from public.chapters c
        where c.organization_id = org
          and (select pg_catalog.count(*) from public.member_chapter_memberships m
               join public.organization_memberships om
                 on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
               where m.chapter_id = c.id and m.status = 'active') >= privacy_threshold
      ) dataset
    ), '[]'::jsonb),
    'layouts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id,
        'organizationId', l.organization_id,
        'name', l.name,
        'scope', l.scope,
        'chapterId', l.chapter_id,
        'spec', l.spec,
        'canEdit', l.owner_user_id = (select auth.uid())
          or private.has_organization_role(org, array['admin']),
        'updatedAt', l.updated_at
      ) order by l.updated_at desc)
      from public.organization_analytics_layouts l
      where l.organization_id = org
        and l.archived_at is null
        and (
          (l.scope = 'personal' and l.owner_user_id = (select auth.uid()))
          or l.scope in ('chapter', 'organization')
        )
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- private.casework_require_case_access_grantee(uuid,uuid)
CREATE OR REPLACE FUNCTION private.casework_require_case_access_grantee(p_case_id uuid, p_grantee_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_case public.member_cases%rowtype; v_member_org uuid;
begin
  select * into strict v_case from public.member_cases where id = p_case_id;
  if not exists (select 1 from public.organization_memberships m where m.organization_id = v_case.organization_id and m.user_id = p_grantee_user_id and m.status = 'active')
     or not private.actor_has_chapter_staff_role(p_grantee_user_id, v_case.chapter_id)
  then raise exception 'grantee is not active chapter staff' using errcode = '22023'; end if;
  if not (
       exists (select 1 from public.organization_role_grants g
                where g.organization_id = v_case.organization_id and g.user_id = p_grantee_user_id and g.role = 'coordinator')
       -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
       or private.group_anchor_covers(p_grantee_user_id, 'coordinator',
            (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id), null)
       or exists (select 1 from public.member_role_chapters rc
                    join public.member_chapter_memberships cm on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
                   where rc.user_id = p_grantee_user_id and rc.role = 'coordinator'
                     and rc.chapter_id = (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id)))
  then raise exception 'only a coordinator can be given explicit access' using errcode = '22023', detail = 'casework_grantee_cannot_use_grant'; end if;
  -- The grantee then reads the case only through staff_can_see_user's organization branch: the
  -- grantee's active organization is the organization of the member's profile chapter, and the
  -- grantee is a coordinator of that organization or of that chapter. Otherwise the grant would be
  -- saved and still open nothing.
  v_member_org := (select ch.organization_id from public.member_profiles mp join public.chapters ch on ch.id = mp.chapter_id
                    where mp.id = v_case.user_id);
  if v_member_org is null
     or private.member_organization_for(p_grantee_user_id) is distinct from v_member_org
     or not (
       exists (select 1 from public.organization_role_grants g
                where g.organization_id = v_member_org and g.user_id = p_grantee_user_id and g.role = 'coordinator')
       or private.group_anchor_covers(p_grantee_user_id, 'coordinator',
            (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id), null)
       or exists (select 1 from public.member_role_chapters rc
                    join public.member_chapter_memberships cm on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
                   where rc.user_id = p_grantee_user_id and rc.role = 'coordinator'
                     and rc.chapter_id = (select p.chapter_id from public.member_profiles p where p.id = v_case.user_id)))
  then raise exception 'grantee cannot reach this member through the case organization' using errcode = '22023', detail = 'casework_grantee_outside_case_organization'; end if;
end;
$function$;

-- private.casework_reminder_owner_can_read(uuid,uuid)
CREATE OR REPLACE FUNCTION private.casework_reminder_owner_can_read(p_owner uuid, p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with org_staff as (
    select c.id as case_id,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('advisor', 'admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as elevated,
      exists (
        select 1
        from public.organizations o
        join public.organization_memberships m
          on m.organization_id = o.id and m.user_id = p_owner and m.status = 'active'
        join public.organization_role_grants g
          on g.organization_id = o.id and g.user_id = p_owner and g.role in ('admin', 'vp')
        where o.id = c.organization_id
          and o.status = 'active'
          and (not private.staff_mfa_required(o.id) or private.has_second_factor(p_owner))
      ) as restriction_elevated
    from public.member_cases c
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
  )
  select p_owner is not null and exists (
    select 1
    from public.member_cases c
    join org_staff s on s.case_id = c.id
    where c.id = p_case_id and c.learning_undone_at is null and private.actor_case_scope_and_identity_allowed(p_owner,c)
      and (
        c.user_id = p_owner
        or (
          c.organization_id is not null
          and c.chapter_id is not null
          and private.actor_has_chapter_staff_role(p_owner, c.chapter_id)
          and (
            c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.elevated
            or exists (
              select 1
              from private.active_acting_officers live
              -- The member can select another chapter without moving this case.
              where live.user_id = p_owner and live.role = 'coordinator'
                and live.chapter_id = c.chapter_id and live.organization_id = c.organization_id
                and private.actor_role_covers_member(p_owner, c.chapter_id, 'coordinator', c.user_id, true)
            )
            -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
            or private.group_anchor_covers(p_owner, 'coordinator', c.chapter_id, c.user_id)
            or private.group_anchor_covers(p_owner, 'coordinator',
              (select p.chapter_id from public.member_profiles p where p.id = c.user_id), null)
            or exists (
              select 1
              from public.member_roles r
              join public.member_profiles target on target.id = c.user_id
              where r.user_id = p_owner
                and r.role = 'coordinator'
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from private.effective_chapter_roles rc
                    join public.member_chapter_memberships cm
                      on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and cm.status = 'active'
                  )
                )
            )
          )
          and (
            not c.is_restricted
            or c.steward_user_id = p_owner
            or c.coordinator_user_id = p_owner
            or s.restriction_elevated
            or exists (
              select 1
              from public.casework_access_grants ag
              where ag.case_id = c.id
                and ag.grantee_user_id = p_owner
                and ag.revoked_at is null
            )
          )
        )
      )
  );
$function$;

-- private.automation_v2_case_visible(uuid,uuid,uuid)
CREATE OR REPLACE FUNCTION private.automation_v2_case_visible(p_actor uuid, p_org uuid, p_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.member_cases c
 join public.member_profiles subject on subject.id=c.user_id
 join public.chapters ch on ch.id=subject.chapter_id and ch.organization_id=p_org
 where c.id=p_case and c.learning_undone_at is null and c.organization_id=p_org and private.actor_case_scope_and_identity_allowed(p_actor,c)
 and (c.user_id=p_actor or
   (c.steward_user_id=p_actor and exists(select 1 from private.effective_chapter_roles g where g.user_id=p_actor and g.chapter_id=c.chapter_id and g.role='steward')) or
   exists(select 1 from public.organization_role_grants g where g.user_id=p_actor and g.organization_id=p_org and g.role='coordinator') or
   -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
   private.group_anchor_covers(p_actor,'coordinator',subject.chapter_id,c.user_id) or
   exists(select 1 from private.effective_chapter_roles g join public.member_chapter_memberships m on m.user_id=g.user_id and m.chapter_id=g.chapter_id and m.status='active' where g.user_id=p_actor and g.chapter_id=subject.chapter_id and g.role='coordinator')));
$function$;

-- private.assign_member_case_implementation(uuid,uuid,uuid,uuid,boolean)
CREATE OR REPLACE FUNCTION private.assign_member_case_implementation(p_case_id uuid, p_steward uuid, p_coordinator uuid, p_expected_steward_id uuid, p_scoped boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
begin
  perform private.lock_message_lifecycle();
declare
  caller uuid := (select auth.uid());
  unchanged uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  case_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
  before_value jsonb;
  after_value jsonb;
  new_steward uuid;
  new_coordinator uuid;
begin
  if p_scoped then perform private.member_pin_require_full_session(); end if;
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  select c.* into case_row from public.member_cases c where c.id = p_case_id for update;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not public.staff_can_see_user(case_row.user_id, 'coordinator') or not private.chapter_case_staff_readable(case_row) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_scoped and case_row.steward_user_id is distinct from p_expected_steward_id then
    raise exception 'steward assignment changed' using errcode='PT409',detail='case_steward_changed';
  end if;
  select p.chapter_id into case_chapter from public.member_profiles p where p.id = case_row.user_id;

  -- The leave-unchanged intent is resolved against the locked row before any
  -- validation: a role the caller did not name is carried over byte-for-byte,
  -- never re-checked, never re-labelled, and never written as a null.
  new_steward := case when p_steward = unchanged then case_row.steward_user_id else p_steward end;
  new_coordinator := case when p_coordinator = unchanged then case_row.coordinator_user_id else p_coordinator end;

  -- Scope checks run only for a role that is actually being written. The
  -- stored display name follows the same three-way intent as the user id: a
  -- named person is looked up, the leave-unchanged sentinel keeps the existing
  -- label, and an explicit null clears the label with the id.
  if p_steward is not null and p_steward <> unchanged then
    select p.full_name into steward_label
    from public.member_roles r join public.member_profiles p on p.id = r.user_id
    where r.user_id = p_steward and r.role = 'steward'
      and (r.chapter_id is null or r.chapter_id = case_chapter)
      and private.actor_role_covers_member(r.user_id,case_chapter,r.role,case_row.user_id,true);
    if not found then raise exception 'steward is outside case scope or lacks role' using errcode = '23514'; end if;
  elsif p_steward = unchanged then
    steward_label := case_row.steward_name;
  else
    steward_label := null;
  end if;
  if p_coordinator is not null and p_coordinator <> unchanged then
    select p.full_name into coordinator_label
    from public.member_roles r join public.member_profiles p on p.id = r.user_id
    where r.user_id = p_coordinator and r.role = 'coordinator'
      -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
      and (r.chapter_id is null or r.chapter_id = case_chapter
        or private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, case_row.user_id))
      and private.actor_role_covers_member(r.user_id,case_chapter,r.role,case_row.user_id,true);
    if not found then raise exception 'coordinator is outside case scope or lacks role' using errcode = '23514'; end if;
  elsif p_coordinator = unchanged then
    coordinator_label := case_row.coordinator_name;
  else
    coordinator_label := null;
  end if;

  before_value := pg_catalog.jsonb_build_object(
    'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
    'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name
  );
  after_value := pg_catalog.jsonb_build_object(
    'stewardUserId', new_steward, 'stewardName', steward_label,
    'coordinatorUserId', new_coordinator, 'coordinatorName', coordinator_label
  );
  if before_value = after_value then return; end if;

  update public.member_cases set
    steward_user_id = new_steward, steward_name = steward_label,
    coordinator_user_id = new_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when new_steward is null and new_coordinator is null then null else now() end
  where id = p_case_id;

  actor_label := coalesce(
    (select p.full_name from public.member_profiles p where p.id = caller),
    'Staff member'
  );
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (p_case_id, caller, actor_label, before_value, after_value);

  -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103: a
  -- practice reassignment can be undone while the ones set here stay.
  if private.learning_case_in_own_organization(p_case_id) then
    perform private.learning_journal_append(
      'case_assign', 'public.member_case_assignment_audit', p_case_id::text, null,
      private.learning_fingerprint(private.learning_case_assignment_state(p_case_id)), null,
      pg_catalog.jsonb_build_object('steward_user_id', case_row.steward_user_id,
        'coordinator_user_id', case_row.coordinator_user_id, 'assigned_at', case_row.assigned_at,
        'audit_floor', (select pg_catalog.max(a.id) from public.member_case_assignment_audit a where a.case_id = p_case_id)));
  end if;
end;
end;
end;
$function$;

-- private.learning_undo_case_assignment(text,jsonb)
CREATE OR REPLACE FUNCTION private.learning_undo_case_assignment(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  restored_steward uuid := (p_entry -> 'before_image' ->> 'steward_user_id')::uuid;
  restored_coordinator uuid := (p_entry -> 'before_image' ->> 'coordinator_user_id')::uuid;
  case_row public.member_cases%rowtype;
  restored_row public.member_cases%rowtype;
  case_chapter text;
  steward_label text;
  coordinator_label text;
  actor_label text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_assignment_state(target);
  elsif p_mode = 'before' then
    return pg_catalog.jsonb_build_object(
      'steward_user_id', image -> 'steward_user_id', 'coordinator_user_id', image -> 'coordinator_user_id');
  end if;

  select c.* into case_row from public.member_cases c where c.id = target;
  select p.chapter_id into case_chapter from public.member_profiles p where p.id = case_row.user_id;
  if p_mode = 'check' then
    -- Checks precede every apply. Newer entries in this chain may already
    -- have projected a different assignment; use that state for authority
    -- and unchanged-assignee comparisons, never the still-live assignment.
    case_row := pg_catalog.jsonb_populate_record(case_row,
      coalesce(nullif(p_entry -> 'projected_state', 'null'::jsonb), '{}'::jsonb));
    if case_row.id is null or case_row.organization_id is distinct from (p_entry ->> 'organization_id')::uuid
       or not private.mfa_satisfied() then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- Someone else changed the assignment since, even through a path no
    -- learning period journals: their decision stands.
    if exists (
      select 1 from public.member_case_assignment_audit a
      where a.case_id = target and a.id > coalesce((image ->> 'audit_floor')::bigint, 0)
        and a.actor_id is distinct from caller
    ) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    if p_entry ->> 'action_kind' = 'case_claim' then
      -- Recheck claim_member_case's current steward authority and scope.
      -- Keeping membership after losing that role is insufficient.
      if not public.member_has_role(array['steward'])
         or case_row.organization_id is distinct from private.current_member_organization()
         or not (private.has_organization_role(case_row.organization_id, array['steward'])
           or private.member_has_chapter_role(case_row.chapter_id, array['steward'])
           or private.chapter_scoped_role_allows(case_row.chapter_id, 'steward', case_row.user_id, true))
         or not private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
         or private.chapter_case_readable(case_row) is not true then
        raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
      end if;
      return null;
    end if;
    -- Today's rule for assigning this case (assign_member_case) ...
    if not public.member_has_role(array['coordinator', 'admin'])
       or not public.staff_can_see_user(case_row.user_id, 'coordinator')
       or not private.chapter_case_staff_readable(case_row) then
      raise exception 'you can no longer change who is assigned to this case' using errcode = '42501';
    end if;
    -- ... and for each person put back: they must still hold the role in the
    -- case's scope, as assign_member_case requires of anyone it names.
    if restored_steward is not null and restored_steward is distinct from case_row.steward_user_id
       and not exists (
         select 1 from public.member_roles r
         where r.user_id = restored_steward and r.role = 'steward'
           and (r.chapter_id is null or r.chapter_id = case_chapter)
           and private.actor_role_covers_member(r.user_id, case_chapter, r.role, case_row.user_id, true)) then
      raise exception 'the earlier steward can no longer be assigned to this case' using errcode = '42501';
    end if;
    if restored_coordinator is not null and restored_coordinator is distinct from case_row.coordinator_user_id
       and not exists (
         select 1 from public.member_roles r
         where r.user_id = restored_coordinator and r.role = 'coordinator'
           -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
           and (r.chapter_id is null or r.chapter_id = case_chapter
             or private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, case_row.user_id))
           and private.actor_role_covers_member(r.user_id, case_chapter, r.role, case_row.user_id, true)) then
      raise exception 'the earlier coordinator can no longer be assigned to this case' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  steward_label := case
    when restored_steward is null then null
    when restored_steward = case_row.steward_user_id then case_row.steward_name
    else (select p.full_name from public.member_profiles p where p.id = restored_steward) end;
  coordinator_label := case
    when restored_coordinator is null then null
    when restored_coordinator = case_row.coordinator_user_id then case_row.coordinator_name
    else (select p.full_name from public.member_profiles p where p.id = restored_coordinator) end;
  update public.member_cases set
    steward_user_id = restored_steward, steward_name = steward_label,
    coordinator_user_id = restored_coordinator, coordinator_name = coordinator_label,
    assigned_at = case when restored_steward is null and restored_coordinator is null then null
      else coalesce((image ->> 'assigned_at')::timestamptz, pg_catalog.now()) end
  where id = target returning * into restored_row;
  -- On a restricted case the assignment may be what lets you in: an undo
  -- that would leave you unable to reach it (and so unable to lift or undo
  -- its restriction) is refused, as casework_set_restriction refuses a
  -- restriction that locks you out. Undo the restriction first.
  if restored_row.is_restricted
     and (not private.casework_staff_can_access(target) or private.member_case_row_visible(restored_row) is not true) then
    raise exception 'undoing this would remove your own access to this restricted case' using errcode = '22023', detail = 'casework_restriction_self_lockout';
  end if;
  actor_label := coalesce((select p.full_name from public.member_profiles p where p.id = caller), 'Staff member');
  insert into public.member_case_assignment_audit
    (case_id, actor_id, actor_name, before_assignment, after_assignment)
  values (target, caller, actor_label,
    pg_catalog.jsonb_build_object(
      'stewardUserId', case_row.steward_user_id, 'stewardName', case_row.steward_name,
      'coordinatorUserId', case_row.coordinator_user_id, 'coordinatorName', case_row.coordinator_name),
    pg_catalog.jsonb_build_object(
      'stewardUserId', restored_steward, 'stewardName', steward_label,
      'coordinatorUserId', restored_coordinator, 'coordinatorName', coordinator_label));
  return null;
end;
end;
$function$;

-- public.list_member_case_assignment_candidates(uuid)
CREATE OR REPLACE FUNCTION public.list_member_case_assignment_candidates(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  case_owner uuid;
  case_chapter text;
begin
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['coordinator', 'admin']) then
    raise exception 'coordinator role and MFA required' using errcode = '42501';
  end if;

  select c.user_id, p.chapter_id into case_owner, case_chapter
  from (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c
  join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
  where c.id = p_case_id;
  if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not public.staff_can_see_user(case_owner, 'coordinator') then
    raise exception 'member outside your scope' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', eligible.user_id,
      'fullName', eligible.full_name,
      'roles', eligible.roles
    ) order by eligible.full_name, eligible.user_id)
    from (
      select r.user_id, p.full_name,
             pg_catalog.jsonb_agg(r.role order by r.role) as roles
      from public.member_roles r
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = r.user_id
      where r.role in ('steward', 'coordinator')
        -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
        and (r.chapter_id is null or r.chapter_id = case_chapter
          or (r.role = 'coordinator' and private.group_anchor_covers(r.user_id, 'coordinator', case_chapter, case_owner)))
      group by r.user_id, p.full_name
      order by p.full_name, r.user_id
      limit 200
    ) eligible
  ), '[]'::jsonb);
end;
$function$;

-- public.preview_bulk_role_changes(jsonb)
CREATE OR REPLACE FUNCTION public.preview_bulk_role_changes(p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  approval boolean;
  item record;
  held boolean;
  reason text;
  managed_removal boolean;
  decisions jsonb := '[]'::jsonb;
  prior jsonb;
  state jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_changes) > 500 then
    raise exception 'at most 500 changes per confirmation' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)
             group by x."userId" having pg_catalog.count(*) > 20) then
    raise exception 'at most 20 changes per person' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct x."userId")
      from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)) > 50 then
    raise exception 'at most 50 people per confirmation' using errcode = '22023';
  end if;
  approval := private.two_person_rule_on(org);

  for item in
    select x.*, pg_catalog.count(*) over (partition by x."userId", x.scope, x."chapterId", x.role) as copies
    from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid, scope text, "chapterId" text, role text, action text)
    order by x."userId", x.scope, x."chapterId", x.role, x.action
  loop
    if item."userId" is null then
      raise exception 'person required' using errcode = '22023';
    end if;
    reason := null;
    managed_removal := item.action = 'remove' and (item.role = 'steward'
      or (item.scope = 'organization' and item.role = 'regional_rep'));
    if item.scope is null or item.scope not in ('organization', 'chapter')
       or (item.scope = 'chapter') <> (item."chapterId" is not null)
       or item.action is null or item.action not in ('add', 'remove') then
      reason := 'invalid scope or action';
    elsif managed_removal then
      reason := case when item.role = 'steward' then 'steward removal is managed in roles, units and committees'
                     else 'organization regional rep removal is managed in region delegation' end;
    -- #9491: the role in this chapter carries a group assignment, which would end with it unsaid.
    elsif item.action = 'remove' and item.scope = 'chapter' and item.role in ('coordinator', 'vp')
          and exists (select 1 from private.organization_group_steward_roots held
            where held.organization_id = org and held.user_id = item."userId" and held.role = item.role
              and held.chapter_id = item."chapterId") then
      reason := 'a group assignment rests on this role; remove it in organization groups first';
    elsif item.copies > 1 then
      reason := 'one change per role and scope';
    elsif item.role is null or not (
      item.role in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
      or (item.scope = 'chapter' and item.role in ('secretary', 'records', 'treasurer', 'roster'))
    ) then
      reason := 'unknown role';
    elsif not exists (select 1 from public.organization_memberships m
      where m.organization_id = org and m.user_id = item."userId" and m.status = 'active') then
      reason := 'active organization membership required';
    elsif item.scope = 'chapter' and not private.member_offboarding_live_member(org, item."chapterId", item."userId") then
      reason := 'active chapter membership required';
    elsif item.role = 'roster' and not private.roster_office_session() then
      reason := 'second factor required';
    elsif item.role = 'roster' and item.action = 'add'
       and not private.organization_feature_enabled(org, 'features.member_invitations.roster_office') then
      reason := 'unknown role';
    elsif item.role = 'steward' and item.action = 'add' then
      reason := 'steward access requires a chapter and unit';
    elsif item.role = 'regional_rep' and item.scope = 'chapter' and item.action = 'add' then
      reason := 'a regional rep requires a region, not a chapter';
    elsif item.role = 'regional_rep' and item."userId" = caller then
      reason := 'another active member required';
    elsif item.role = 'regional_rep' then
      begin
        perform private.require_region_manager(org, item.role);
      exception when insufficient_privilege then
        reason := 'organization role management required';
      end;
    elsif item.role = 'admin' and item.action = 'remove' and item."userId" = caller
          and item."chapterId" = private.current_member_chapter() then
      reason := 'an admin cannot remove the active admin role from this session';
    end if;

    if reason is null then
      if item.scope = 'organization' then
        held := exists (select 1 from public.organization_role_grants g
          where g.organization_id = org and g.user_id = item."userId" and g.role = item.role);
      else
        held := exists (select 1 from public.member_role_chapters r
          where r.chapter_id = item."chapterId" and r.user_id = item."userId" and r.role = item.role);
      end if;
      if approval and item.role = 'admin' and item.action = 'add' and not held then
        reason := 'needs a second Admin''s approval';
      end if;
    end if;
    decisions := decisions || (pg_catalog.jsonb_build_object(
      'userId', item."userId", 'role', item.role, 'scope', item.scope,
      'chapterId', item."chapterId", 'action', item.action,
      'status', case when reason is not null then 'refused'
                     when held = (item.action = 'add') then 'unchanged' else 'change' end,
      'reason', case when reason is not null then reason
                     when held = (item.action = 'add') then 'already so' end)
      || case when reason is not null and reason <> 'second factor required'
              then '{"retry":false}'::jsonb else '{}'::jsonb end);
  end loop;

  -- A refused person cannot supply a successor in another chapter. Propagate
  -- refusals until stable (each round drops at least one proposed change).
  loop
    prior := decisions;
    with rows_in as (
      select value as row_data, ordinality as pos, value ->> 'userId' as person,
             value ->> 'chapterId' as chapter, value ->> 'status' as status
      from pg_catalog.jsonb_array_elements(prior) with ordinality
    ), admins as (
      select chapter, pg_catalog.sum(case when row_data ->> 'action' = 'add' then 1 else -1 end) as delta
      from rows_in where status = 'change' and row_data ->> 'role' = 'admin' group by chapter
    ), blocked as (
      select a.chapter from admins a where a.delta + case when a.chapter is null then
        (select pg_catalog.count(*) from public.organization_role_grants g
         join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id
         where g.organization_id = org and g.role = 'admin' and m.status = 'active')
      else
        (select pg_catalog.count(*) from public.member_role_chapters r
         where r.chapter_id = a.chapter and r.role = 'admin'
           and private.member_offboarding_live_member(org, a.chapter, r.user_id))
      end <= 0
    )
    select pg_catalog.jsonb_agg(case
      when x.status <> 'change' then x.row_data
      when x.row_data ->> 'role' = 'admin' and x.row_data ->> 'action' = 'remove'
        and exists (select 1 from blocked b where b.chapter is not distinct from x.chapter)
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason',
          case when x.chapter is null then 'cannot remove the last organization admin'
               else 'cannot remove the last chapter admin' end)
      when exists (select 1 from rows_in y where y.person = x.person and y.status = 'refused')
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason', 'another change for this person was refused')
      else x.row_data end order by x.pos)
    into decisions from rows_in x;
    exit when decisions = prior;
  end loop;
  state := pg_catalog.jsonb_build_object('organizationId', org, 'actorId', caller, 'rows', decisions);
  return state || pg_catalog.jsonb_build_object('fingerprint', pg_catalog.md5(state::text));
end;
$function$;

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

-- public.list_organization_group_role_anchors(uuid)
CREATE OR REPLACE FUNCTION public.list_organization_group_role_anchors(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  is_admin boolean;
begin
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,'regional_rep');
  is_admin := private.has_organization_role(p_organization_id,array['admin']);
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'kind',g.kind,
      -- #9491 (10A): a Coordinator or President takes only a group that sits above chapters. The parent's id
      -- lets a screen name the whole path, so two districts with one name can be told apart.
      'parent',parent.name,'parentId',g.parent_id,'officers',private.group_above_chapters(g.organization_id,g.id)) order by g.name,g.id)
      from private.organization_groups g join private.organization_groups parent
        on parent.organization_id=g.organization_id and parent.id=g.parent_id
      where g.organization_id=p_organization_id and g.chapter_id is null and g.unit_id is null),'[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('userId',r.user_id,'name',p.full_name,'role',r.role,
      'groups',coalesce((select jsonb_agg(a.group_id order by a.group_id)
        from private.organization_group_steward_roots a where a.organization_id=r.organization_id
        and a.user_id=r.user_id and a.role=r.role),'[]'::jsonb)) order by p.full_name,r.user_id,r.role)
      from public.organization_role_grants r join public.organization_memberships m using(organization_id,user_id)
      join public.member_profiles p on p.id=r.user_id
      where r.organization_id=p_organization_id and m.status='active'
        and (r.role='regional_rep' or (is_admin and r.role in ('steward','coordinator','advisor','vp')))),'[]'::jsonb),
    -- #9491 (10A): Coordinators and Presidents of a chapter, with the groups assigned to them. Someone who
    -- holds the role for the whole organization already reaches every chapter and is not listed.
    'officers', case when is_admin then coalesce((select jsonb_agg(jsonb_build_object('userId',held.user_id,'name',p.full_name,
      'role',held.role,'chapters',held.chapters,
      'groups',coalesce((select jsonb_agg(a.group_id order by a.group_id)
        from private.organization_group_steward_roots a where a.organization_id=p_organization_id
        and a.user_id=held.user_id and a.role=held.role),'[]'::jsonb)) order by p.full_name,held.user_id,held.role)
      from (select role_row.user_id,role_row.role,jsonb_agg(chapter.name order by chapter.name,chapter.id) as chapters
        from public.member_role_chapters role_row
        join public.chapters chapter on chapter.id=role_row.chapter_id and chapter.organization_id=p_organization_id
        join public.member_chapter_memberships membership on membership.user_id=role_row.user_id
          and membership.chapter_id=role_row.chapter_id and membership.status='active'
        join public.organization_memberships org_membership on org_membership.user_id=role_row.user_id
          and org_membership.organization_id=p_organization_id and org_membership.status='active'
        where role_row.role in ('coordinator','vp')
          and not exists(select 1 from public.organization_role_grants whole where whole.organization_id=p_organization_id
            and whole.user_id=role_row.user_id and whole.role=role_row.role)
        group by role_row.user_id,role_row.role) held
      join public.member_profiles p on p.id=held.user_id),'[]'::jsonb) else '[]'::jsonb end
  );
end;
$function$;

-- public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)
CREATE OR REPLACE FUNCTION public.set_organization_group_role_anchor(p_organization_id uuid, p_user_id uuid, p_role text, p_group_id uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed integer;
  held_chapter text;
begin
  -- #14654 (r9o1): a steward anchor would grant whole-chapter steward
  -- coverage around the unit-required steward rule, and an advisor anchor
  -- limits an Advisor. Neither is assigned here. Removing an assignment still
  -- works for those roles (#14809 gate r1o4). #9491 (10A): an organization
  -- Admin assigns a Coordinator or President of a chapter a group above
  -- chapters; they reach every chapter below it and none beside it.
  if (p_role is null or p_role not in ('regional_rep','coordinator','vp')) and p_enabled is distinct from false then
    raise exception 'Only the Regional rep, Coordinator and President roles can be assigned a group. Nothing was changed.' using errcode='22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || p_organization_id::text,509));
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  if p_role in ('coordinator','vp') and p_enabled is not null and p_user_id is distinct from (select auth.uid())
    and exists(select 1 from public.organization_memberships m where m.organization_id=p_organization_id
      and m.user_id=p_user_id and m.status='active') then
    if p_enabled then
      if exists(select 1 from public.organization_role_grants r where r.organization_id=p_organization_id
          and r.user_id=p_user_id and r.role=p_role) then
        raise exception 'This person holds the role for the whole organization and already reaches every chapter. Nothing was changed.' using errcode='22023';
      end if;
      -- The assignment rests on the role in one chapter, the person's selected
      -- one first; losing the role there ends the assignment (foreign key).
      select held.chapter_id into held_chapter
      from public.member_role_chapters held
      join public.chapters chapter on chapter.id=held.chapter_id and chapter.organization_id=p_organization_id
      join public.member_chapter_memberships membership on membership.user_id=held.user_id
        and membership.chapter_id=held.chapter_id and membership.status='active'
      join public.member_profiles profile on profile.id=held.user_id
      where held.user_id=p_user_id and held.role=p_role
      order by (held.chapter_id is not distinct from profile.chapter_id) desc, held.chapter_id
      limit 1;
      if held_chapter is null or not private.group_above_chapters(p_organization_id,p_group_id) then
        raise exception 'active role and eligible group required' using errcode='42501';
      end if;
    end if;
  elsif p_enabled is null or p_user_id=(select auth.uid()) or not exists (
    select 1 from public.organization_role_grants r
    join public.organization_memberships m using (organization_id,user_id)
    join private.organization_groups g on g.organization_id=r.organization_id
    where r.organization_id=p_organization_id and r.user_id=p_user_id and r.role=p_role
      and m.status='active' and g.id=p_group_id
      and (not p_enabled or (g.parent_id is not null and
        (p_role <> 'regional_rep' or (g.chapter_id is null and g.unit_id is null))))
  ) then raise exception 'active role and eligible group required' using errcode='42501'; end if;
  -- #14659: an Advisor (not an admin) who holds
  -- assigned advisor groups assigns a region only at or below one of them;
  -- an Advisor with none may assign any region in the organization.
  if p_enabled and not private.has_organization_role(p_organization_id,array['admin'])
    and exists(select 1 from private.organization_group_steward_roots own
      where own.organization_id=p_organization_id and own.user_id=(select auth.uid()) and own.role='advisor')
    and not exists(
      with recursive up as (
        select g.id,g.parent_id from private.organization_groups g
        where g.organization_id=p_organization_id and g.id=p_group_id
        union
        select g.id,g.parent_id from up join private.organization_groups g
          on g.organization_id=p_organization_id and g.id=up.parent_id
      )
      select 1 from up join private.organization_group_steward_roots own
        on own.organization_id=p_organization_id and own.group_id=up.id
       and own.user_id=(select auth.uid()) and own.role='advisor')
  then raise exception 'That region is outside the groups you advise. Choose a region at or below one of them. Nothing was changed.' using errcode='42501'; end if;
  if p_enabled then
    insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id)
    values(p_organization_id,p_user_id,p_role,p_group_id,held_chapter) on conflict do nothing;
  else
    delete from private.organization_group_steward_roots
    where organization_id=p_organization_id and user_id=p_user_id and role=p_role and group_id=p_group_id;
  end if;
  get diagnostics changed = row_count;
  if changed>0 then
    perform private.mi1_write_tenant_audit(p_organization_id,'group_role_anchor_changed',
      jsonb_build_object('userId',p_user_id,'role',p_role,'entityType','group','entityId',p_group_id,
        'action',case when p_enabled then 'assign' else 'remove' end));
  end if;
  return jsonb_build_object('changed',changed>0);
end;
$function$;

-- private.effective_unit_settings(text,uuid)
CREATE OR REPLACE FUNCTION private.effective_unit_settings(p_chapter text, p_unit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare base jsonb; defaults_row private.chapter_unit_setting_defaults; unit_row private.unit_setting_overrides;
  chapter_value jsonb; result jsonb; key text;
begin
  base:=private.unit_settings_base(p_chapter);
  if base is null then raise exception 'chapter unavailable' using errcode='42501'; end if;
  -- Held: the chapter's own settings, whatever is stored.
  if not private.chapter_unit_settings_released(p_chapter) then return base; end if;
  select * into defaults_row from private.chapter_unit_setting_defaults where chapter_id=p_chapter;
  -- #9491 (S5): what the chapter leaves unset comes from the nearest group above it that sets it.
  chapter_value:=base||private.group_chain_settings(p_chapter)||coalesce(defaults_row.defaults,'{}'::jsonb);
  -- The established chapter role setting remains the canonical upper bound.
  chapter_value:=jsonb_set(chapter_value,'{capabilities}',base->'capabilities');
  result:=chapter_value;
  if p_unit is not null then
    if not exists(select 1 from private.chapter_units where id=p_unit and chapter_id=p_chapter) then raise exception 'unit unavailable' using errcode='42501'; end if;
    select * into unit_row from private.unit_setting_overrides where unit_id=p_unit and chapter_id=p_chapter;
    for key in select jsonb_object_keys(coalesce(unit_row.overrides,'{}'::jsonb)) loop
      if defaults_row.allowed->key='true'::jsonb then result:=jsonb_set(result,array[key],unit_row.overrides->key); end if;
    end loop;
  end if;
  -- Never resurrect an inactive/deleted form or template after its chapter changes.
  for key in select unnest(array['forms','templates']) loop
    result:=jsonb_set(result,array[key],coalesce((select jsonb_agg(v.value order by v.ordinality)
      from jsonb_array_elements(result->key) with ordinality v(value,ordinality)
      where (base->key) @> jsonb_build_array(v.value)
        and (chapter_value->key) @> jsonb_build_array(v.value)),'[]'::jsonb));
  end loop;
  result:=jsonb_set(result,'{capabilities}',coalesce((select jsonb_object_agg(e.key,
    e.value='true'::jsonb and coalesce((result->'capabilities'->>e.key)::boolean,true))
    from jsonb_each(base->'capabilities') e),'{}'::jsonb));
  return result;
end;
$function$;

-- public.get_unit_settings_workspace(text,uuid,integer)
CREATE OR REPLACE FUNCTION public.get_unit_settings_workspace(p_chapter text, p_unit uuid DEFAULT NULL::uuid, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare policy private.chapter_unit_setting_defaults; unit_row private.unit_setting_overrides; units jsonb;
begin
  if auth.uid() is null or not private.mfa_satisfied() then raise exception 'authentication required' using errcode='42501'; end if;
  if not private.chapter_unit_settings_released(p_chapter) then raise exception 'unit editor required' using errcode='42501'; end if;
  if not private.unit_setting_lead(p_chapter) and not exists(select 1 from private.chapter_units u
    where u.chapter_id=p_chapter and private.unit_setting_editor(p_chapter,u.id)) then raise exception 'unit editor required' using errcode='42501'; end if;
  if p_unit is not null and not private.unit_setting_editor(p_chapter,p_unit) then raise exception 'unit editor required' using errcode='42501'; end if;
  select * into policy from private.chapter_unit_setting_defaults where chapter_id=p_chapter;
  select * into unit_row from private.unit_setting_overrides where unit_id=p_unit and chapter_id=p_chapter;
  units:=private.unit_settings_choices(p_chapter,true,p_offset);
  return jsonb_build_object('actorId',auth.uid(),'chapterId',p_chapter,'units',units->'units','unitCount',units->'unitCount','nextUnitOffset',units->'nextUnitOffset','unitId',p_unit,
    'unitName',(select name from private.chapter_units where id=p_unit and chapter_id=p_chapter),'canSetChapter',private.unit_setting_lead(p_chapter),
    'allowed',coalesce(policy.allowed,'{}'::jsonb),'defaults',private.effective_unit_settings(p_chapter,null),
    -- #9491 (S5): what this chapter has when it sets nothing itself.
    'organizationDefaults',private.unit_settings_base(p_chapter)||private.group_chain_settings(p_chapter),'chapterOverrides',coalesce(policy.defaults,'{}'::jsonb),
    'effective',private.effective_unit_settings(p_chapter,p_unit),'overrides',coalesce(unit_row.overrides,'{}'::jsonb),
    'chapterVersion',coalesce(policy.version,0),'unitVersion',coalesce(unit_row.version,0),
    'formChoices',coalesce((select jsonb_agg(jsonb_build_object('key',f.key,'labelEn',f.label_en,'labelEs',f.label_es) order by f.key)
      from (select distinct on(key) key,label_en,label_es,active from public.form_templates
        where is_platform_seed or organization_id=private.current_member_organization()
        order by key,(organization_id is not null) desc,version desc) f where f.active),'[]'::jsonb),
    'templateChoices',coalesce((select jsonb_agg(jsonb_build_object('key',t.template_key,'labelEn',t.label_en,'labelEs',t.label_es) order by t.template_key)
      from private.chapter_task_template_catalog t where t.active),'[]'::jsonb),
    'audit',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id) from (
      select actor_id,unit_id,unit_name,before_value,after_value,created_at,id from private.unit_setting_audit
      where chapter_id=p_chapter and (private.unit_setting_lead(p_chapter) or unit_id=p_unit)
      order by created_at desc,id limit 25) a),'[]'::jsonb));
end;
$function$;

-- private.unit_setting_member(text,uuid)
CREATE OR REPLACE FUNCTION private.unit_setting_member(p_chapter text, p_unit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((auth.uid() is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists(select 1 from public.chapters c
      join public.member_chapter_memberships m on m.chapter_id=c.id and m.user_id=auth.uid() and m.status='active'
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and (p_unit is null or private.notice_unit_has_member(p_unit,c.id,auth.uid())))),false);
$function$;

-- private.resolve_settings_unit(text,uuid)
CREATE OR REPLACE FUNCTION private.resolve_settings_unit(p_chapter text, p_unit uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare units uuid[];
begin
  -- Held: no unit applies and none can be chosen.
  if not private.chapter_unit_settings_released(p_chapter) then
    if p_unit is not null then raise exception 'unit membership changed' using errcode='42501'; end if;
    return null;
  end if;
  if p_unit is not null then
    if not private.unit_setting_member(p_chapter,p_unit) then raise exception 'unit membership changed' using errcode='42501'; end if;
    return p_unit;
  end if;
  -- No active membership in the chapter means no unit: the chapter's settings apply.
  if not private.unit_setting_member(p_chapter,null) then return null; end if;
  -- #9491 (S5): someone placed in a department below a unit works under that
  -- unit's settings, by the rule that decides which unit's notices they get.
  select array_agg(u.id) into units from private.chapter_units u
    where u.chapter_id=p_chapter and private.notice_unit_has_member(u.id,u.chapter_id,auth.uid());
  if coalesce(cardinality(units),0)>1 then raise exception 'choose the unit for this work' using errcode='22023',detail='unit_choice_required'; end if;
  return units[1];
end;
$function$;

-- public.create_organization_group(text,uuid,uuid,uuid,text,text)
CREATE OR REPLACE FUNCTION public.create_organization_group(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid, p_parent_id uuid, p_name text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  org uuid;
  group_name text;
  folded_name text;
  group_kind text;
  stored private.organization_groups;
  parent_group uuid;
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
  if p_group_id is null
    or group_name is null or pg_catalog.char_length(group_name) not between 1 and 120 or group_name ~ '[[:cntrl:]]'
    or folded_name !~ '[[:alnum:]]'
    or folded_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]'
    or group_kind is null or pg_catalog.char_length(group_kind) not between 1 and 80 or group_kind ~ '[[:cntrl:]]' then
    raise exception 'group key, name and kind within the stated limits required' using errcode = '22023';
  end if;
  -- #9491: no parent named is the organization's top group, so a region or a
  -- district can be added above the chapters, at any depth.
  parent_group := p_parent_id;
  if parent_group is null then
    select node.id into parent_group from private.organization_groups node
    where node.organization_id = org and node.parent_id is null;
  end if;
  perform 1 from private.organization_groups node
  where node.organization_id = org and node.id = parent_group for key share;
  if not found then
    raise exception 'group unavailable in the organization' using errcode = '42501';
  end if;
  insert into private.organization_groups(organization_id, id, parent_id, name, kind)
  values (org, p_group_id, parent_group, group_name, group_kind)
  on conflict (organization_id, id) do nothing;
  if found then
    insert into public.organization_configuration_audit(organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
    values (org, caller, 'setting_updated', 'groups.added', null,
      pg_catalog.jsonb_build_object('groupId', p_group_id, 'parentId', parent_group, 'name', group_name, 'kind', group_kind),
      pg_catalog.clock_timestamp());
  end if;
  select node.* into strict stored from private.organization_groups node
  where node.organization_id = org and node.id = p_group_id;
  if (stored.parent_id, stored.name, stored.kind) is distinct from (parent_group, group_name, group_kind) then
    raise exception 'group key already used for different inputs' using errcode = '23505';
  end if;
  return pg_catalog.jsonb_build_object('id', stored.id, 'parentId', stored.parent_id, 'name', stored.name, 'kind', stored.kind);
end;
$function$;

-- public.list_admin_organization_group_children(text,uuid,uuid,uuid,integer)
CREATE OR REPLACE FUNCTION public.list_admin_organization_group_children(p_selected_hat text, p_expected_organization_id uuid, p_parent_id uuid DEFAULT NULL::uuid, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.current_mobile_staff_organization();
  page_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  can_add boolean := false;
  above boolean := p_parent_id is null;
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
    above := not can_add;
  end if;
  with candidates as (
    select node.id, node.name, node.kind, node.chapter_id,
      case when node.chapter_id is not null then 'chapter' when node.unit_id is not null then 'unit'
        when not above then 'inside' when node.parent_id is null then 'top' else 'above' end as level
    from private.organization_groups node
    where node.organization_id = org
      and node.parent_id is not distinct from p_parent_id
      and (p_after_id is null or node.id > p_after_id)
    order by node.id limit page_limit + 1
  ), numbered as (
    select candidates.*, pg_catalog.row_number() over (order by id) as position from candidates
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', id, 'name', name, 'kind', kind,
      -- #9491: where the row sits, for the Admin who arranges groups above chapters.
      'level', level, 'chapterId', chapter_id)
      order by id) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit, 'canAdd', can_add,
    'canArrange', above and p_parent_id is not null
  ) into page from numbered;
  return page;
end;
$function$;

-- The account-lifecycle review names functions by signature: take the ones this
-- file created or dropped from the surface as it stands now.
delete from private.account_lifecycle_trigger_review
 where kind = 'function' and table_name = '' and schema_name in ('public', 'private')
   and pg_catalog.split_part(object_name, '(', 1) in ('group_anchor_chapters', 'live_group_assignments', 'group_above_chapters', 'group_settings_at', 'group_chain_settings', 'get_organization_group_settings', 'set_organization_group_settings', 'chapter_move_effects', 'preview_chapter_group_move', 'move_chapter_to_group');
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and surface.table_name = '' and surface.schema_name in ('public', 'private')
   and pg_catalog.split_part(surface.object_name, '(', 1) in ('group_anchor_chapters', 'live_group_assignments', 'group_above_chapters', 'group_settings_at', 'group_chain_settings', 'get_organization_group_settings', 'set_organization_group_settings', 'chapter_move_effects', 'preview_chapter_group_move', 'move_chapter_to_group');
-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any (array[
     'private.group_anchor_covers(uuid,text,text,uuid)',
     'private.chapter_organization_role_allowed(text,text[])',
     'private.member_has_chapter_role(text,text[])',
     'private.actor_role_covers_member(uuid,text,text,uuid,boolean)',
     'private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)',
     'private.actor_has_chapter_staff_role(uuid,text)',
     'private.chapter_staff_roles(uuid,text)',
     'public.list_case_note_mention_candidates(uuid)',
     'private.staff_visible_member_ids(text)',
     'private.staff_visible_chapter_scope(text)',
     'private.chapter_scoped_member_ids(text)',
     'private.chapter_scoped_role_allows(text,text,uuid,boolean)',
     'public.staff_can_see_user(uuid,text)',
     'private.task_checkoff_actor_can_see_member(uuid,text,uuid)',
     'public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)',
     'private.intake_owner_roles(uuid,text)',
     'private.intake_owner_in_actor_scope(uuid,uuid,text)',
     'private.organization_coordination_document_allows(uuid)',
     'private.organization_steward_unassigned(uuid,text)',
     'private.unit_staff_capability_allows(text,uuid,text)',
     'private.unit_staff_member_capability_allows(text,uuid,text)',
     'private.organization_analytics_readable_cases(uuid,timestamp with time zone,timestamp with time zone)',
     'public.get_organization_analytics_workspace()',
     'private.casework_require_case_access_grantee(uuid,uuid)',
     'private.casework_reminder_owner_can_read(uuid,uuid)',
     'private.automation_v2_case_visible(uuid,uuid,uuid)',
     'private.assign_member_case_implementation(uuid,uuid,uuid,uuid,boolean)',
     'private.learning_undo_case_assignment(text,jsonb)',
     'public.list_member_case_assignment_candidates(uuid)',
     'public.preview_bulk_role_changes(jsonb)',
     'public.list_nested_organization_group_children(uuid,uuid,integer)',
     'public.list_organization_group_role_anchors(uuid)',
     'public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)',
     'private.effective_unit_settings(text,uuid)',
     'public.get_unit_settings_workspace(text,uuid,integer)',
     'private.unit_setting_member(text,uuid)',
     'private.resolve_settings_unit(text,uuid)',
     'public.create_organization_group(text,uuid,uuid,uuid,text,text)',
     'public.list_admin_organization_group_children(text,uuid,uuid,uuid,integer)'
   ]::regprocedure[]::oid[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;

-- #8388: a tenant can use a private copy of the platform reward catalog.
-- Existing clients keep the three table reads; RLS resolves a single catalog
-- for the selected organization. Older revisions remain platform history and
-- are never used as tenant revisions. Only the platform operator may edit.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.engagement_voice.organization_rewards', 'boolean', 'Per-organization rewards',
   'Uses organization reward catalogs when released. Only the platform operator manages these catalogs.',
   'true', null, null, null, 2460, 'engagement_voice', false, false, 'infinity');

-- The key registries preserve the identity of existing grants and attained
-- tier numbers independently of the catalog whose name or settings are read.
create table private.reward_tier_keys (tier smallint primary key);
create table private.reward_item_keys (key text primary key);
alter table private.reward_tier_keys enable row level security;
alter table private.reward_item_keys enable row level security;
revoke all on private.reward_tier_keys, private.reward_item_keys
  from public, anon, authenticated, service_role;
insert into private.reward_tier_keys select tier from public.member_reward_tiers;
insert into private.reward_item_keys select key from public.member_reward_items;

alter table public.member_reward_grants drop constraint member_reward_grants_item_key_fkey,
  add constraint member_reward_grants_item_key_fkey foreign key (item_key) references private.reward_item_keys(key);
alter table public.member_reward_tier_attainment drop constraint member_reward_tier_attainment_highest_tier_fkey,
  add constraint member_reward_tier_attainment_highest_tier_fkey foreign key (highest_tier) references private.reward_tier_keys(tier);
alter table public.member_reward_items drop constraint member_reward_items_min_tier_fkey,
  add constraint member_reward_items_min_tier_fkey foreign key (min_tier) references private.reward_tier_keys(tier);

alter table public.member_point_rules drop constraint member_point_rules_pkey,
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade,
  add column catalog_id bigint generated always as identity primary key,
  add unique nulls not distinct (organization_id, action_kind);
alter table public.member_reward_tiers drop constraint member_reward_tiers_pkey,
  drop constraint member_reward_tiers_name_key,
  drop constraint member_reward_tiers_min_points_key,
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade,
  add column catalog_id bigint generated always as identity primary key,
  add unique nulls not distinct (organization_id, tier),
  add unique nulls not distinct (organization_id, name),
  add unique nulls not distinct (organization_id, min_points),
  add constraint member_reward_tiers_tier_key_fkey foreign key (tier) references private.reward_tier_keys(tier);
alter table public.member_reward_items drop constraint member_reward_items_pkey,
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade,
  add column catalog_id uuid default extensions.gen_random_uuid() primary key,
  add unique nulls not distinct (organization_id, key),
  add constraint member_reward_items_catalog_key_fkey foreign key (key) references private.reward_item_keys(key);
-- Grants remember the catalog that issued them. Member shipping history must
-- remain usable even when that catalog is hidden or the operator edits an item.
alter table public.member_reward_grants
  add column organization_catalog boolean not null default false,
  add column item_fulfillment text check (item_fulfillment in ('instant', 'event', 'ship')),
  add column item_label_en text,
  add column item_label_es text,
  add check (not organization_catalog or organization_id is not null);

update public.member_reward_grants g
set item_fulfillment = i.fulfillment, item_label_en = i.label_en, item_label_es = i.label_es
from public.member_reward_items i
where g.organization_id is not null
  and i.organization_id is null and i.key = g.item_key;

alter table public.member_reward_economy_revisions
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade;
-- Legacy and default point events retain their account-wide meaning. A
-- custom award and the tier reached from it never carry into another catalog.
alter table public.member_point_events
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade;
create index member_point_events_organization_user_idx
  on public.member_point_events(organization_id, user_id) where organization_id is not null;
alter table public.member_reward_tier_attainment drop constraint member_reward_tier_attainment_pkey,
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade,
  add column attainment_id bigint generated always as identity primary key,
  add unique nulls not distinct (organization_id, user_id);

create index member_reward_economy_revisions_scope_idx
  on public.member_reward_economy_revisions(organization_id, created_at desc, id desc);

create trigger a00_case_graph_lock before insert or update or delete on public.member_point_rules
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on public.member_point_rules
for each row execute function private.lock_case_graph_row_keys('', '');

create trigger a00_case_graph_lock before insert or update or delete on public.member_reward_tiers
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on public.member_reward_tiers
for each row execute function private.lock_case_graph_row_keys('', '');

create trigger a00_case_graph_lock before insert or update or delete on public.member_reward_items
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on public.member_reward_items
for each row execute function private.lock_case_graph_row_keys('', '');

-- Tier 1 marks a complete copy; the only provisioner copies all three tables
-- in one transaction. The calendar is consulted before any tenant lookup.
create function private.reward_economy_scope(p_organization_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_organization_id is not null
    and private.organization_feature_enabled(p_organization_id, 'features.engagement_voice.organization_rewards')
    and exists (select 1 from public.member_reward_tiers t
      where t.organization_id = p_organization_id and t.tier = 1)
    then p_organization_id end;
$$;
revoke all on function private.reward_economy_scope(uuid) from public, anon, authenticated, service_role;

create function private.visible_reward_economy_scope()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select private.reward_economy_scope(private.current_member_organization());
$$;
revoke all on function private.visible_reward_economy_scope() from public, anon, authenticated, service_role;
grant execute on function private.visible_reward_economy_scope() to authenticated;

drop policy member_point_rules_select_all on public.member_point_rules;
create policy member_point_rules_select_effective on public.member_point_rules
  for select to authenticated using (organization_id is not distinct from (select private.visible_reward_economy_scope()));
drop policy member_reward_tiers_select_all on public.member_reward_tiers;
create policy member_reward_tiers_select_effective on public.member_reward_tiers
  for select to authenticated using (organization_id is not distinct from (select private.visible_reward_economy_scope()));
drop policy member_reward_items_select_active on public.member_reward_items;
create policy member_reward_items_select_effective on public.member_reward_items
  for select to authenticated using (
    organization_id is not distinct from (select private.visible_reward_economy_scope())
    and (active or public.member_has_role(array['admin']))
  );
alter policy member_point_events_select_own on public.member_point_events
  using (user_id = (select auth.uid())
    and (organization_id is null or organization_id = (select private.visible_reward_economy_scope())));
alter policy member_reward_tier_attainment_select_own on public.member_reward_tier_attainment
  using (user_id = (select auth.uid())
    and organization_id is not distinct from (select private.visible_reward_economy_scope()));

comment on policy member_point_rules_select_effective on public.member_point_rules is
  'Only the selected organization catalog or the shared platform default is readable.';
comment on policy member_reward_tiers_select_effective on public.member_reward_tiers is
  'Use the selected organization tier ladder after release, otherwise the platform default.';
comment on policy member_reward_items_select_effective on public.member_reward_items is
  'Limit the active catalog and the existing admin preview to the effective organization scope.';
comment on policy member_point_events_select_own on public.member_point_events is
  'Members read their original platform points and points earned in the currently visible catalog.';
comment on policy member_reward_tier_attainment_select_own on public.member_reward_tier_attainment is
  'Keep attained tiers for each catalog visible only to that member in that catalog.';

-- Trusted consumers have already resolved and authorized the source
-- organization, which can differ from the actor for staff or referral awards.
create function private.reward_point_rules_for(p_organization_id uuid)
returns setof public.member_point_rules
language sql stable security definer set search_path = ''
as $$
  select r.* from public.member_point_rules r
  where r.organization_id is not distinct from (select private.reward_economy_scope(p_organization_id));
$$;
create function private.reward_tiers_for(p_organization_id uuid)
returns setof public.member_reward_tiers
language sql stable security definer set search_path = ''
as $$
  select t.* from public.member_reward_tiers t
  where t.organization_id is not distinct from (select private.reward_economy_scope(p_organization_id));
$$;
create function private.reward_items_for(p_organization_id uuid)
returns setof public.member_reward_items
language sql stable security definer set search_path = ''
as $$
  select i.* from public.member_reward_items i
  where i.organization_id is not distinct from (select private.reward_economy_scope(p_organization_id));
$$;
revoke all on function private.reward_point_rules_for(uuid), private.reward_tiers_for(uuid),
  private.reward_items_for(uuid) from public, anon, authenticated, service_role;

-- An item can already have outstanding shipping records when the calendar
-- holds the catalog again. Keep history and fulfillment available for the
-- grant's own organization without exposing that catalog for new claims.
create function private.reward_item_for_existing_grant(p_organization_id uuid, p_key text)
returns setof public.member_reward_items
language sql stable security definer set search_path = ''
as $$
  select i.* from public.member_reward_items i
  where i.key = p_key and i.organization_id is not distinct from p_organization_id;
$$;
revoke all on function private.reward_item_for_existing_grant(uuid, text)
  from public, anon, authenticated, service_role;

-- Server-side award sources without a tenant ID can use the caller's validated
-- context for their own actions. For a different beneficiary, use their
-- validated primary organization or their only active membership.
create function private.reward_organization_for_member(p_user_id uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    case when p_user_id = (select auth.uid()) then private.current_member_organization() end,
    private.member_organization_for(p_user_id),
    (select case when pg_catalog.count(*) = 1 then (pg_catalog.array_agg(om.organization_id))[1] end
      from public.organization_memberships om
      join public.organizations o on o.id = om.organization_id and o.status = 'active'
      where om.user_id = p_user_id and om.status = 'active'));
$$;
revoke all on function private.reward_organization_for_member(uuid) from public, anon, authenticated, service_role;

-- Serialize operator settings writes so a copy cannot mix platform revisions.
-- A failed edit rolls back the copy and cannot change the effective catalog.
create function private.prepare_reward_economy_write(p_organization_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('reward-economy-write', 509));
  if p_organization_id is null then return; end if;
  if not exists (select 1 from public.organizations o
      where o.id = p_organization_id and o.status = 'active' and o.kind <> 'platform')
     or private.organization_feature_enabled(p_organization_id, 'features.engagement_voice.organization_rewards') is not true then
    raise exception 'organization reward catalog unavailable' using errcode = '42501';
  end if;
  if private.reward_economy_scope(p_organization_id) is not null then return; end if;

  insert into public.member_point_rules (organization_id, action_kind, label, points, weekly_cap)
    select p_organization_id, action_kind, label, points, weekly_cap
    from public.member_point_rules where organization_id is null;
  insert into public.member_reward_tiers (organization_id, tier, name, min_points)
    select p_organization_id, tier, name, min_points
    from public.member_reward_tiers where organization_id is null;
  insert into public.member_reward_items
    (organization_id, key, label_en, label_es, icon, bucket, min_tier, fulfillment, active, sort, effect_kind, effect_config)
    select p_organization_id, key, label_en, label_es, icon, bucket, min_tier, fulfillment, active, sort, effect_kind, effect_config
    from public.member_reward_items where organization_id is null;

  -- Carry the tiers existing members already earned into the new copy.
  insert into public.member_reward_tier_attainment
    (organization_id, user_id, highest_tier, attained_at, updated_at)
  select p_organization_id, a.user_id, a.highest_tier, a.attained_at, a.updated_at
  from public.member_reward_tier_attainment a
  join public.organization_memberships m
    on m.user_id = a.user_id and m.organization_id = p_organization_id and m.status = 'active'
  where a.organization_id is null;
end;
$$;
revoke all on function private.prepare_reward_economy_write(uuid) from public, anon, authenticated, service_role;

create function private.reward_points_for(p_user_id uuid, p_scope uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(pg_catalog.sum(e.points), 0)
  from public.member_point_events e
  where e.user_id = p_user_id and (e.organization_id is null or e.organization_id = p_scope);
$$;
revoke all on function private.reward_points_for(uuid, uuid) from public, anon, authenticated, service_role;

create function private.member_tier_in_reward_organization(p_user uuid, p_organization_id uuid)
returns smallint
language sql stable security definer set search_path = ''
as $$
  select greatest(
    coalesce((select a.highest_tier from public.member_reward_tier_attainment a
      where a.user_id = p_user and a.organization_id is not distinct from
        (select private.reward_economy_scope(p_organization_id))), 1),
    coalesce((select r.tier from private.reward_tiers_for(p_organization_id) r
      where r.min_points <= private.reward_points_for(p_user, private.reward_economy_scope(p_organization_id))
      order by r.min_points desc limit 1), 1)
  )::smallint;
$$;
revoke all on function private.member_tier_in_reward_organization(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function private.member_tier_of(p_user uuid)
returns smallint
language sql stable security definer set search_path = ''
as $$
  select private.member_tier_in_reward_organization(p_user, private.reward_organization_for_member(p_user));
$$;

create or replace function private.preserve_member_reward_tier()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[new.user_id], array[]::uuid[]);
declare
  reached smallint;
begin
  select coalesce((select r.tier from public.member_reward_tiers r
    where r.organization_id is not distinct from new.organization_id
      and r.min_points <= private.reward_points_for(new.user_id, new.organization_id)
    order by r.min_points desc limit 1), 1)::smallint into reached;

  insert into public.member_reward_tier_attainment (organization_id, user_id, highest_tier)
  values (new.organization_id, new.user_id, reached)
  on conflict (organization_id, user_id) do update set
    highest_tier = greatest(public.member_reward_tier_attainment.highest_tier, excluded.highest_tier),
    updated_at = now();
  return new;
end;
end;
$$;

-- Existing RPC signatures still edit the platform catalogs. The overloads
-- let the authenticated platform operator specify an organization explicitly.
create or replace function public.save_reward_point_rule(p_action_kind text, p_points integer, p_weekly_cap integer, p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  old_row public.member_point_rules%rowtype;
  next_row public.member_point_rules%rowtype;
begin
  perform private.assert_reward_economy_admin();
  perform private.prepare_reward_economy_write(p_organization_id);
  if p_points is null or p_points not between 0 and 100
     or (p_weekly_cap is not null and p_weekly_cap not between 1 and 1000) then
    raise exception 'invalid point rule' using errcode = '22023';
  end if;
  select * into old_row from public.member_point_rules where organization_id is not distinct from p_organization_id and action_kind = p_action_kind for update;
  if not found then raise exception 'point rule not found' using errcode = '22023'; end if;
  update public.member_point_rules set points = p_points, weekly_cap = p_weekly_cap
    where organization_id is not distinct from p_organization_id and action_kind = p_action_kind returning * into next_row;
  if (pg_catalog.to_jsonb(old_row) - 'catalog_id') is distinct from (pg_catalog.to_jsonb(next_row) - 'catalog_id') then
    insert into public.member_reward_economy_revisions(organization_id, actor_id, entity_kind, entity_key, old_value, new_value)
    values (p_organization_id, caller, 'point_rule', p_action_kind, (pg_catalog.to_jsonb(old_row) - 'catalog_id'), (pg_catalog.to_jsonb(next_row) - 'catalog_id'));
  end if;
  return (pg_catalog.to_jsonb(next_row) - 'catalog_id');
end;
end;
$$;

revoke all on function public.save_reward_point_rule(text, integer, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_reward_point_rule(text, integer, integer, uuid) to authenticated;

create or replace function public.save_reward_point_rule(p_action_kind text, p_points integer, p_weekly_cap integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.assert_reward_economy_admin();
  return public.save_reward_point_rule(p_action_kind, p_points, p_weekly_cap, null::uuid);
end;
$$;

create or replace function public.save_reward_tier(p_tier smallint, p_name text, p_min_points integer, p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  old_row public.member_reward_tiers%rowtype;
  next_row public.member_reward_tiers%rowtype;
begin
  perform private.assert_reward_economy_admin();
  perform private.prepare_reward_economy_write(p_organization_id);
  if pg_catalog.char_length(clean_name) not between 2 and 60 or p_min_points is null or p_min_points < 0
     or (p_tier = 1 and p_min_points <> 0) then
    raise exception 'invalid tier' using errcode = '22023';
  end if;
  lock table public.member_reward_tiers in share row exclusive mode;
  select * into old_row from public.member_reward_tiers where organization_id is not distinct from p_organization_id and tier = p_tier for update;
  if not found then raise exception 'tier not found' using errcode = '22023'; end if;
  if exists (select 1 from public.member_reward_tiers where organization_id is not distinct from p_organization_id and tier < p_tier and min_points >= p_min_points)
     or exists (select 1 from public.member_reward_tiers where organization_id is not distinct from p_organization_id and tier > p_tier and min_points <= p_min_points) then
    raise exception 'tier thresholds must increase' using errcode = '22023';
  end if;

  -- Snapshot the old ladder before changing it, so threshold edits cannot
  -- demote a member who had already reached a tier.
  with totals as (
    select p.id as user_id, private.reward_points_for(p.id, p_organization_id) as points
    from public.member_profiles p
    where p_organization_id is null or exists (
      select 1 from public.organization_memberships m
      where m.user_id = p.id and m.organization_id = p_organization_id and m.status = 'active')
  ), attained as (
    select t.user_id, coalesce((select r.tier from public.member_reward_tiers r
      where r.organization_id is not distinct from p_organization_id and r.min_points <= t.points order by r.min_points desc limit 1), 1)::smallint as tier
    from totals t
  )
  insert into public.member_reward_tier_attainment(organization_id, user_id, highest_tier)
  select p_organization_id, user_id, tier from attained
  on conflict (organization_id, user_id) do update set
    highest_tier = greatest(public.member_reward_tier_attainment.highest_tier, excluded.highest_tier),
    updated_at = now();

  update public.member_reward_tiers set name = clean_name, min_points = p_min_points
    where organization_id is not distinct from p_organization_id and tier = p_tier returning * into next_row;
  if (pg_catalog.to_jsonb(old_row) - 'catalog_id') is distinct from (pg_catalog.to_jsonb(next_row) - 'catalog_id') then
    insert into public.member_reward_economy_revisions(organization_id, actor_id, entity_kind, entity_key, old_value, new_value)
    values (p_organization_id, caller, 'tier', p_tier::text, (pg_catalog.to_jsonb(old_row) - 'catalog_id'), (pg_catalog.to_jsonb(next_row) - 'catalog_id'));
  end if;
  return (pg_catalog.to_jsonb(next_row) - 'catalog_id');
end;
end;
$$;

revoke all on function public.save_reward_tier(smallint, text, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_reward_tier(smallint, text, integer, uuid) to authenticated;

create or replace function public.save_reward_tier(p_tier smallint, p_name text, p_min_points integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.assert_reward_economy_admin();
  return public.save_reward_tier(p_tier, p_name, p_min_points, null::uuid);
end;
$$;

create or replace function public.save_reward_item(
  p_key text, p_label_en text, p_label_es text, p_icon text, p_bucket text,
  p_min_tier smallint, p_fulfillment text, p_sort integer, p_active boolean,
  p_effect_kind text, p_effect_config jsonb, p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  clean_key text := pg_catalog.btrim(coalesce(p_key, ''));
  clean_en text := pg_catalog.btrim(coalesce(p_label_en, ''));
  clean_es text := pg_catalog.btrim(coalesce(p_label_es, ''));
  clean_icon text := pg_catalog.btrim(coalesce(p_icon, ''));
  old_value jsonb;
  next_row public.member_reward_items%rowtype;
begin
  perform private.assert_reward_economy_admin();
  perform private.prepare_reward_economy_write(p_organization_id);
  if clean_key !~ '^[a-z0-9-]{2,40}$'
     or pg_catalog.char_length(clean_en) not between 2 and 100
     or pg_catalog.char_length(clean_es) not between 2 and 100
     or pg_catalog.char_length(clean_icon) > 12
     or p_bucket is null or p_bucket not in ('wear','skin','ai','util','xp','sol')
     or p_min_tier is null or p_min_tier not between 1 and 5
     or p_fulfillment is null or p_fulfillment not in ('ship','instant','event')
     or p_effect_kind is null or p_effect_kind not in ('fulfillment','cosmetic','permission','weekly_question','ai_quota','gated_content')
     or p_effect_config is null or pg_catalog.jsonb_typeof(p_effect_config) <> 'object'
     or pg_catalog.length(p_effect_config::text) > 1000
     or p_sort is null or p_sort not between 0 and 100000 then
    raise exception 'invalid reward item' using errcode = '22023';
  end if;
  select pg_catalog.to_jsonb(i) - 'catalog_id' into old_value
  from public.member_reward_items i
  where i.organization_id is not distinct from p_organization_id and i.key = clean_key for update;
  insert into private.reward_item_keys(key) values (clean_key) on conflict (key) do nothing;
  insert into public.member_reward_items
    (organization_id,key,label_en,label_es,icon,bucket,min_tier,fulfillment,sort,active,effect_kind,effect_config)
  values
    (p_organization_id,clean_key,clean_en,clean_es,clean_icon,p_bucket,p_min_tier,p_fulfillment,p_sort,coalesce(p_active,false),p_effect_kind,p_effect_config)
  on conflict (organization_id, key) do update set
    label_en=excluded.label_en,label_es=excluded.label_es,icon=excluded.icon,bucket=excluded.bucket,
    min_tier=excluded.min_tier,fulfillment=excluded.fulfillment,sort=excluded.sort,active=excluded.active,
    effect_kind=excluded.effect_kind,effect_config=excluded.effect_config
  returning * into next_row;
  if old_value is distinct from (pg_catalog.to_jsonb(next_row) - 'catalog_id') then
    insert into public.member_reward_economy_revisions(organization_id, actor_id, entity_kind, entity_key, old_value, new_value)
    values (p_organization_id, caller, 'item', clean_key, old_value, (pg_catalog.to_jsonb(next_row) - 'catalog_id'));
  end if;
  return (pg_catalog.to_jsonb(next_row) - 'catalog_id');
end;
end;
$$;

revoke all on function public.save_reward_item(text, text, text, text, text, smallint, text, integer, boolean, text, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_reward_item(text, text, text, text, text, smallint, text, integer, boolean, text, jsonb, uuid) to authenticated;

create or replace function public.save_reward_item(
  p_key text, p_label_en text, p_label_es text, p_icon text, p_bucket text,
  p_min_tier smallint, p_fulfillment text, p_sort integer, p_active boolean,
  p_effect_kind text, p_effect_config jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.assert_reward_economy_admin();
  return public.save_reward_item(p_key, p_label_en, p_label_es, p_icon, p_bucket, p_min_tier, p_fulfillment, p_sort, p_active, p_effect_kind, p_effect_config, null::uuid);
end;
$$;

create or replace function public.get_admin_reward_economy()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  operator boolean;
  caller_org uuid := private.current_member_organization();
  effective_scope uuid := private.reward_economy_scope(caller_org);
begin
  perform private.assert_reward_economy_reader();
  operator := private.reward_economy_operator();
  return pg_catalog.jsonb_build_object(
    'sharedEditable', operator,
    'rules', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'catalog_id' order by r.action_kind) from private.reward_point_rules_for(caller_org) r), '[]'::jsonb),
    'tiers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'catalog_id' order by t.tier) from private.reward_tiers_for(caller_org) t), '[]'::jsonb),
    'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) - 'catalog_id' order by i.sort, i.key) from private.reward_items_for(caller_org) i), '[]'::jsonb),
    'formTemplatePoints', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', f.key, 'version', f.version, 'labelEn', f.label_en, 'labelEs', f.label_es, 'points', f.points) order by f.sort, f.key)
      from (select distinct on (key) key, version, label_en, label_es, points, sort from public.form_templates where is_platform_seed or organization_id=(select private.current_member_organization()) order by key, (organization_id is not null) desc, version desc) f
    ), '[]'::jsonb),
    -- Platform history stays operator-only; an MFA-assured organization
    -- admin can see revisions from their own released catalog.
    'revisions', case when operator or (effective_scope is not null
      and private.has_organization_role(caller_org, array['admin'])) then coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at desc, x.id desc)
      from (select * from public.member_reward_economy_revisions
        where organization_id is not distinct from effective_scope order by created_at desc, id desc limit 50) x), '[]'::jsonb)
      else '[]'::jsonb end
  );
end;
$function$;

-- Separate signed-in operator interface for a cross-organization read. It
-- never uses a caller-supplied organization in the ordinary admin reader.
create function public.get_admin_reward_economy(p_organization_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  effective_scope uuid;
begin
  perform private.assert_reward_economy_admin();
  if p_organization_id is null then return public.get_admin_reward_economy(); end if;
  if not exists (select 1 from public.organizations o
      where o.id = p_organization_id and o.status = 'active' and o.kind <> 'platform')
     or private.organization_feature_enabled(p_organization_id, 'features.engagement_voice.organization_rewards') is not true then
    raise exception 'organization reward catalog unavailable' using errcode = '42501';
  end if;
  effective_scope := private.reward_economy_scope(p_organization_id);
  return pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id,
    'usesPlatformDefaults', effective_scope is null,
    'rules', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'catalog_id' order by r.action_kind)
      from private.reward_point_rules_for(p_organization_id) r), '[]'::jsonb),
    'tiers', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) - 'catalog_id' order by t.tier)
      from private.reward_tiers_for(p_organization_id) t), '[]'::jsonb),
    'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) - 'catalog_id' order by i.sort, i.key)
      from private.reward_items_for(p_organization_id) i), '[]'::jsonb),
    'revisions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) order by r.created_at desc, r.id desc)
      from (select * from public.member_reward_economy_revisions where organization_id = p_organization_id
        order by created_at desc, id desc limit 50) r), '[]'::jsonb));
end;
$$;
revoke all on function public.get_admin_reward_economy(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_admin_reward_economy(uuid) to authenticated;

-- Member read paths share the same effective catalog as direct table reads.
-- public.get_member_rewards_summary() keeps this edition's neutral reply
-- (20261014003000, 20261111184100); it is not re-created here.


-- Granting and activating a reward use the effective catalog; existing
-- grants use their own catalog for history, shipping and fulfillment.
create or replace function public.claim_reward(
  p_item_key text,
  p_note text default null,
  p_shipping_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  fulfillment_kind text;
  clean_address text := nullif(pg_catalog.btrim(coalesce(p_shipping_address, '')), '');
  result jsonb;
begin
  if caller is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  result := public.claim_reward_without_shipping_legacy(p_item_key, p_note);
  fulfillment_kind := result ->> 'fulfillment';
  if fulfillment_kind = 'ship'
     and (clean_address is null or pg_catalog.char_length(clean_address) not between 10 and 1000) then
    raise exception 'reward shipping address is required' using errcode = '22023';
  end if;
  if fulfillment_kind <> 'ship' and clean_address is not null then
    raise exception 'shipping address is not used for this reward' using errcode = '22023';
  end if;

  if fulfillment_kind = 'ship' then
    update public.member_reward_grants
    set shipping_address = clean_address
    where id = (result ->> 'grantId')::uuid
      and user_id = caller
      and organization_id = caller_org;
  end if;
  return (result - 'fulfillment') || pg_catalog.jsonb_build_object('shippingAddress', clean_address);
end;
end;
$function$;

create or replace function public.claim_reward_without_shipping_legacy(
  p_item_key text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  item record;
  gid uuid;
begin
  if caller is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select key, min_tier, fulfillment, organization_id, label_en, label_es into item
  from private.reward_items_for(caller_org)
  where key = p_item_key and active;
  if not found then
    raise exception 'reward not found' using errcode = '22023';
  end if;
  if private.member_tier_in_reward_organization(caller, caller_org) < item.min_tier then
    raise exception 'tier not yet unlocked' using errcode = '22023';
  end if;

  insert into public.member_reward_grants (
    organization_id, user_id, item_key, organization_catalog, item_fulfillment,
    item_label_en, item_label_es, status, source, note
  ) values (
    caller_org, caller, item.key, item.organization_id is not null, item.fulfillment,
    item.label_en, item.label_es, 'claimed', 'member_claim',
    nullif(pg_catalog.btrim(coalesce(p_note, '')), '')
  ) returning id into gid;

  insert into public.member_admin_audit (actor, action, target_user, detail, organization_id)
  values (caller, 'claim_reward', caller,
    pg_catalog.jsonb_build_object('item', item.key, 'grantId', gid), caller_org);

  return pg_catalog.jsonb_build_object('grantId', gid, 'status', 'claimed', 'fulfillment', item.fulfillment);
exception when unique_violation then
  raise exception 'already claimed' using errcode = '22023';
end;
end;
$function$;

create or replace function public.grant_reward(
  p_user_id uuid,
  p_item_key text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid(), p_user_id], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  item record;
  gid uuid;
  clean_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
begin
  if caller is null or caller_org is null or not private.mfa_satisfied()
     or not private.can_administer_reward_member(p_user_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_reason) not between 1 and 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  select key, min_tier, fulfillment, organization_id, label_en, label_es into item
  from private.reward_items_for(caller_org)
  where key = p_item_key and active;
  if not found then
    raise exception 'reward not found' using errcode = '22023';
  end if;
  if private.member_tier_in_reward_organization(p_user_id, caller_org) < item.min_tier then
    raise exception 'member has not unlocked this tier' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || caller_org::text, 509));
  if caller_org is distinct from private.current_member_organization()
     or not private.can_administer_reward_member(p_user_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  insert into public.member_reward_grants (
    organization_id, user_id, item_key, organization_catalog, item_fulfillment,
    item_label_en, item_label_es, status, source, granted_by, reason
  ) values (
    caller_org, p_user_id, item.key, item.organization_id is not null, item.fulfillment,
    item.label_en, item.label_es, 'granted', 'admin_grant', caller, clean_reason
  ) returning id into gid;
  insert into public.member_admin_audit (actor, action, target_user, detail, organization_id)
  values (caller, 'grant_reward', p_user_id,
    pg_catalog.jsonb_build_object('item', item.key, 'grantId', gid, 'reason', clean_reason),
    caller_org);
  return pg_catalog.jsonb_build_object('grantId', gid, 'status', 'granted');
exception when unique_violation then
  raise exception 'member already holds this reward' using errcode = '22023';
end;
end;
$function$;

create or replace function public.get_member_reward_effects()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
begin
  if caller is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key', i.key,
      'kind', i.effect_kind,
      'config', i.effect_config,
      'status', g.status
    ) order by i.sort, i.key)
    from public.member_reward_grants g
    join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id)
    where g.user_id = caller
      and g.organization_id = caller_org
      and g.status in ('granted', 'shipped', 'delivered')
      and i.active
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.list_weekly_questions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  -- fixed-zone: Use the existing Eastern weekly-question publishing window.
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  promotion_available boolean;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select caller_org is not null
    and private.organization_feature_enabled(caller_org, 'features.engagement_voice.weekly_question_priority_slot')
    and exists (
    select 1
    from public.member_reward_grants g
    join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id) and i.active
    where g.organization_id = caller_org
      and g.user_id = caller
      and g.item_key = 'priority-wq-slot'
      and g.status in ('granted','shipped','delivered')
      and not exists (
        select 1 from public.member_weekly_question_promotions used
        where used.reward_grant_id = g.id
      )
  ) into promotion_available;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', ranked.id,
      'body', ranked.body,
      'options', ranked.options,
      'editorialState', ranked.editorial_state,
      'submittedByMe', ranked.user_id = caller,
      'boostedByMe', ranked.boosted_by_me,
      'promotedByMe', ranked.user_id = caller and ranked.priority,
      'promotionAvailable', promotion_available,
      'priority', ranked.priority,
      'score', ranked.score,
      'createdAt', ranked.created_at
    ) order by ranked.priority desc, ranked.score desc, ranked.created_at, ranked.id)
    from (
      select q.id, q.user_id, q.body, q.options, q.editorial_state, q.created_at,
        exists (
          select 1 from public.member_weekly_question_promotions p
          where p.question_id = q.id
        ) as priority,
        exists (
          select 1 from public.member_weekly_question_supports mine
          where mine.question_id = q.id and mine.user_id = caller
        ) as boosted_by_me,
        coalesce((
          select pg_catalog.sum(case
            when private.member_reward_effect_enabled(s.user_id, 'wq-boost-2x') then 2 else 1 end)::integer
          from public.member_weekly_question_supports s where s.question_id = q.id
        ), 0) as score
      from public.member_weekly_questions q
      where q.chapter_id = caller_chapter
        and q.week_start = current_week
        and q.editorial_state in ('submitted', 'reserved', 'published')
      order by priority desc, score desc, q.created_at, q.id
      limit 25
    ) ranked
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.promote_weekly_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  -- fixed-zone: Use the existing Eastern weekly-question publishing window.
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  grant_id uuid;
begin
  if caller is null or caller_chapter is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- REQ-UG-WEEKLY-QUESTION-PRIORITY-AND-WEIGHTED-DRAW-20261001: refuse
  -- before a reward is spent when the organization turned the slot off.
  if not private.organization_feature_enabled(caller_org, 'features.engagement_voice.weekly_question_priority_slot') then
    raise exception 'weekly question priority is turned off' using errcode = '55000';
  end if;

  perform 1
  from public.member_weekly_questions q
  where q.id = p_question_id
    and q.user_id = caller
    and q.chapter_id = caller_chapter
    and q.week_start = current_week
    and q.editorial_state in ('submitted', 'reserved')
  for update;
  if not found then
    raise exception 'only your available question can be promoted' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.member_weekly_question_promotions p
    where p.question_id = p_question_id
  ) then
    return pg_catalog.jsonb_build_object('questionId', p_question_id, 'promoted', false, 'alreadyPromoted', true);
  end if;

  select g.id into grant_id
  from public.member_reward_grants g
  join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id) and i.active
  where g.organization_id = caller_org
    and g.user_id = caller
    and g.item_key = 'priority-wq-slot'
    and g.status in ('granted','shipped','delivered')
    and not exists (
      select 1 from public.member_weekly_question_promotions used
      where used.reward_grant_id = g.id
    )
  order by g.created_at, g.id
  limit 1
  for update of g;

  if grant_id is null then
    raise exception 'no unused promotion entitlement' using errcode = '22023';
  end if;

  insert into public.member_weekly_question_promotions (
    question_id, reward_grant_id, organization_id, chapter_id, user_id
  ) values (p_question_id, grant_id, caller_org, caller_chapter, caller);

  return pg_catalog.jsonb_build_object(
    'questionId', p_question_id,
    'promoted', true,
    'promotionCredits', 0
  );
end;
end;
$function$;

create or replace function private.member_reward_effect_enabled(
  p_user_id uuid,
  p_effect_key text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.member_reward_grants g
    join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(g.organization_id) = g.organization_id)
    join public.organization_memberships om
      on om.organization_id = g.organization_id
     and om.user_id = g.user_id
     and om.status = 'active'
    where g.user_id = p_user_id
      and g.organization_id is not null
      and g.organization_id = private.current_member_organization()
      and g.item_key = p_effect_key
      and g.status in ('granted', 'shipped', 'delivered')
      and i.active
  );
$function$;

create or replace function private.member_reward_effect_enabled_in_organization(
  p_organization_id uuid,
  p_user_id uuid,
  p_effect_key text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.member_reward_grants grant_row
    join lateral private.reward_item_for_existing_grant(
      case when grant_row.organization_catalog then grant_row.organization_id end, grant_row.item_key) item
      on (not grant_row.organization_catalog or private.reward_economy_scope(p_organization_id) = grant_row.organization_id)
    join public.organization_memberships membership
      on membership.organization_id = grant_row.organization_id
     and membership.user_id = grant_row.user_id
     and membership.status = 'active'
     and membership.revoked_at is null
    where grant_row.organization_id = p_organization_id
      and grant_row.user_id = p_user_id
      and grant_row.item_key = p_effect_key
      and grant_row.status in ('granted', 'shipped', 'delivered')
      and item.active
  )
$function$;

create or replace function public.fulfill_reward(
  p_grant_id uuid,
  p_carrier text default null,
  p_tracking_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller_org uuid := private.current_member_organization();
  g record;
  clean_carrier text := nullif(pg_catalog.btrim(coalesce(p_carrier, '')), '');
  clean_tracking text := nullif(pg_catalog.btrim(coalesce(p_tracking_number, '')), '');
  result jsonb;
begin
  if (select auth.uid()) is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select gr.id, gr.user_id, gr.status, gr.shipping_address, coalesce(gr.item_fulfillment, i.fulfillment) as fulfillment into g
  from public.member_reward_grants gr
  left join lateral private.reward_item_for_existing_grant(
      case when gr.organization_catalog then gr.organization_id end, gr.item_key) i on true
  where gr.id = p_grant_id and gr.organization_id = caller_org;
  if not found or not private.can_administer_reward_member(g.user_id) then
    raise exception 'grant not found' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || caller_org::text, 509));
  if caller_org is distinct from private.current_member_organization() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select gr.id, gr.user_id, gr.status, gr.shipping_address, coalesce(gr.item_fulfillment, i.fulfillment) as fulfillment into g
  from public.member_reward_grants gr
  left join lateral private.reward_item_for_existing_grant(
      case when gr.organization_catalog then gr.organization_id end, gr.item_key) i on true
  where gr.id = p_grant_id and gr.organization_id = caller_org
  for update of gr;
  if not found or not private.can_administer_reward_member(g.user_id) then
    raise exception 'grant not found' using errcode = '22023';
  end if;
  if g.fulfillment = 'ship' and g.status in ('claimed', 'granted') then
    if g.shipping_address is null then
      raise exception 'shipping address is required' using errcode = '22023';
    end if;
    if clean_carrier is null or pg_catalog.char_length(clean_carrier) > 100
       or clean_tracking is null or pg_catalog.char_length(clean_tracking) not between 3 and 200 then
      raise exception 'carrier and tracking are required' using errcode = '22023';
    end if;
  elsif clean_carrier is not null or clean_tracking is not null then
    raise exception 'shipping evidence is not accepted for this transition' using errcode = '22023';
  end if;

  result := public.fulfill_reward_without_evidence_legacy(p_grant_id);
  if result ->> 'status' = 'shipped' then
    update public.member_reward_grants
    set shipping_carrier = clean_carrier,
        tracking_number = clean_tracking,
        shipped_at = pg_catalog.now()
    where id = p_grant_id and organization_id = caller_org;
  elsif result ->> 'status' = 'delivered' then
    update public.member_reward_grants
    set delivered_at = pg_catalog.now()
    where id = p_grant_id and organization_id = caller_org;
  end if;
  return result || pg_catalog.jsonb_build_object(
    'shippingCarrier', clean_carrier,
    'trackingNumber', clean_tracking
  );
end;
end;
$function$;

create or replace function public.fulfill_reward_without_evidence_legacy(p_grant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  g record;
  nxt text;
begin
  if caller is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select gr.id, gr.user_id, gr.item_key, gr.status, coalesce(gr.item_fulfillment, it.fulfillment) as fulfillment into g
  from public.member_reward_grants gr
  left join lateral private.reward_item_for_existing_grant(
      case when gr.organization_catalog then gr.organization_id end, gr.item_key) it on true
  where gr.id = p_grant_id and gr.organization_id = caller_org;
  if not found or not private.can_administer_reward_member(g.user_id) then
    raise exception 'grant not found' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || caller_org::text, 509));
  if caller_org is distinct from private.current_member_organization() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select gr.id, gr.user_id, gr.item_key, gr.status, coalesce(gr.item_fulfillment, it.fulfillment) as fulfillment into g
  from public.member_reward_grants gr
  left join lateral private.reward_item_for_existing_grant(
      case when gr.organization_catalog then gr.organization_id end, gr.item_key) it on true
  where gr.id = p_grant_id and gr.organization_id = caller_org
  for update of gr;
  if not found or not private.can_administer_reward_member(g.user_id) then
    raise exception 'grant not found' using errcode = '22023';
  end if;
  nxt := case
    when g.fulfillment = 'ship' and g.status in ('claimed', 'granted') then 'shipped'
    when g.fulfillment = 'ship' and g.status = 'shipped' then 'delivered'
    when g.fulfillment in ('instant', 'event') and g.status in ('claimed', 'granted') then 'delivered'
    else null
  end;
  if nxt is null then
    raise exception 'grant is not advanceable' using errcode = '22023';
  end if;
  update public.member_reward_grants
  set status = nxt, updated_at = pg_catalog.now()
  where id = g.id and organization_id = caller_org;
  insert into public.member_admin_audit (actor, action, target_user, detail, organization_id)
  values (caller, 'fulfill_reward', g.user_id,
    pg_catalog.jsonb_build_object('item', g.item_key, 'grantId', g.id, 'to', nxt), caller_org);
  return pg_catalog.jsonb_build_object('grantId', g.id, 'status', nxt);
end;
end;
$function$;

create or replace function public.set_reward_shipping_address(
  p_grant_id uuid,
  p_shipping_address text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  clean_address text := pg_catalog.btrim(coalesce(p_shipping_address, ''));
  g record;
begin
  if caller is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_address) not between 10 and 1000 then
    raise exception 'reward shipping address is required' using errcode = '22023';
  end if;
  select gr.id, gr.user_id into g
  from public.member_reward_grants gr
  left join lateral private.reward_item_for_existing_grant(
      case when gr.organization_catalog then gr.organization_id end, gr.item_key) i on true
  where gr.id = p_grant_id
    and gr.organization_id = caller_org
    and gr.user_id = caller
    and coalesce(gr.item_fulfillment, i.fulfillment) = 'ship'
    and gr.status in ('claimed', 'granted')
  for update of gr;
  if not found then
    raise exception 'reward is not addressable' using errcode = '22023';
  end if;
  update public.member_reward_grants
  set shipping_address = clean_address, updated_at = pg_catalog.now()
  where id = g.id and organization_id = caller_org and user_id = caller;
  return pg_catalog.jsonb_build_object('grantId', g.id, 'shippingAddress', clean_address);
end;
end;
$function$;

create or replace function public.get_admin_reward_queue_without_shipping_legacy()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
begin
  if caller is null or caller_org is null or not private.mfa_satisfied()
     or not (
       org_admin
       or private.member_has_chapter_role(caller_chapter, array['admin'])
     ) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', g.id,
      'memberName', coalesce(p.full_name, 'Member'),
      'itemKey', g.item_key,
      'labelEn', coalesce(g.item_label_en, it.label_en),
      'labelEs', coalesce(g.item_label_es, it.label_es),
      'fulfillment', coalesce(g.item_fulfillment, it.fulfillment),
      'status', g.status,
      'source', g.source,
      'reason', g.reason,
      'note', g.note,
      'createdAt', g.created_at
    ) order by g.created_at desc, g.id)
    from (
      select scoped.*
      from public.member_reward_grants scoped
      where scoped.organization_id = caller_org
        and (
          org_admin
          or exists (
            select 1
            from public.member_chapter_memberships cm
            where cm.user_id = scoped.user_id
              and cm.chapter_id = caller_chapter
              and cm.status = 'active'
          )
        )
      order by scoped.created_at desc, scoped.id
      limit 200
    ) g
    left join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) it on true
    left join public.member_profiles p on p.id = g.user_id
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.get_admin_reward_queue(p_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
begin
  if caller is null or caller_org is null or not private.mfa_satisfied()
     or not (
       org_admin
       or private.member_has_chapter_role(caller_chapter, array['admin'])
     ) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 then
    raise exception 'reward queue offset must be nonnegative' using errcode = '22023';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', g.id,
      'memberName', coalesce(p.full_name, 'Member'),
      'itemKey', g.item_key,
      'labelEn', coalesce(g.item_label_en, it.label_en),
      'labelEs', coalesce(g.item_label_es, it.label_es),
      'fulfillment', coalesce(g.item_fulfillment, it.fulfillment),
      'status', g.status,
      'source', g.source,
      'reason', g.reason,
      'note', g.note,
      'createdAt', g.created_at,
      'shippingAddress', g.shipping_address,
      'shippingCarrier', g.shipping_carrier,
      'trackingNumber', g.tracking_number,
      'shippedAt', g.shipped_at,
      'deliveredAt', g.delivered_at
    ) order by g.created_at desc, g.id)
    from (
      select scoped.*
      from public.member_reward_grants scoped
      where scoped.organization_id = caller_org
        and (
          org_admin
          or exists (
            select 1
            from public.member_chapter_memberships cm
            where cm.user_id = scoped.user_id
              and cm.chapter_id = caller_chapter
              and cm.status = 'active'
          )
        )
      order by scoped.created_at desc, scoped.id
      limit 200 offset p_offset
    ) g
    left join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) it on true
    left join public.member_profiles p on p.id = g.user_id
  ), '[]'::jsonb);
end;
$function$;


-- A tenant award contributes only to that tenant's balance and tier. The
-- pre-existing default balance remains portable. Never infer a tenant from
-- the staff user who caused a different member to earn points.
-- private.award_member_points() is not re-created: this edition retired the
-- points economy (20261014003000) and dropped the function and its trigger.


create or replace function private.award_steward_interaction()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform private.lock_case_graph(array[new.user_id], array[]::uuid[]);
declare
  award_org uuid := private.reward_organization_for_member(new.user_id);
  award_scope uuid := private.reward_economy_scope(award_org);
  rule record;
  awarded_this_week integer;
begin
  if new.handled_by = new.user_id then
    return new;
  end if;
  select points, weekly_cap into rule
  from private.reward_point_rules_for(award_org)
  where action_kind = 'steward' and points > 0;
  if not found then
    return new;
  end if;
  if rule.weekly_cap is not null then
    select count(*) into awarded_this_week
    from public.member_point_events
    where user_id = new.user_id and action_kind = 'steward'
      and (organization_id is null or organization_id = award_scope)
      and occurred_at >= pg_catalog.date_trunc('week', now());
    if awarded_this_week >= rule.weekly_cap then
      return new;
    end if;
  end if;
  insert into public.member_point_events (user_id, action_key, action_kind, points, organization_id)
  values (new.user_id, 'steward-' || new.id::text, 'steward', rule.points, award_scope)
  on conflict (user_id, action_key) do nothing;
  return new;
end;
end;
$$;

create or replace function public.rsvp_to_event(p_event_id text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  ev record;
  awarded integer := 0;
  rule_points integer;
  learning_before jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_status not in ('going', 'not_going') then
    raise exception 'invalid rsvp status' using errcode = '22023';
  end if;

  select e.cancelled_at, e.starts_at, e.event_kind into ev
  from public.member_events e
  where e.id = p_event_id
    and private.member_can_access_event_scope(
      e.chapter_id, e.is_public, e.is_public_across_agencies
    )
  for share;
  if not found then
    raise exception 'event not found' using errcode = '22023';
  end if;
  if ev.cancelled_at is not null then
    raise exception 'this event was cancelled'
      using errcode = '22023', detail = 'event_cancelled';
  end if;
  if ev.event_kind <> 'meeting' then
    raise exception 'RSVP is not offered for this event' using errcode = '22023';
  end if;
  if ev.starts_at < now() then
    raise exception 'this event is in the past'
      using errcode = '22023', detail = 'event_past';
  end if;

  learning_before := private.learning_attendance_state('public.member_event_rsvps', p_event_id || ':' || caller::text);
  insert into public.member_event_rsvps (event_id, user_id, status, updated_at)
  values (p_event_id, caller, p_status, now())
  on conflict (event_id, user_id) do update
    set status = excluded.status, updated_at = now();
  perform private.learning_attendance_journal('event_rsvp', 'public.member_event_rsvps', p_event_id, caller, learning_before);

  if p_status = 'going' then
    insert into public.member_action_log (user_id, action_key, action_kind)
    values (caller, 'rsvp-' || p_event_id, 'rsvp')
    on conflict (user_id, action_key) do nothing;
    get diagnostics awarded = row_count;
  end if;

  select points into rule_points
  from private.reward_point_rules_for(private.reward_organization_for_member(caller))
  where action_kind = 'rsvp';
  return pg_catalog.jsonb_build_object(
    'status', p_status,
    'awardedPoints', case when awarded = 1 then coalesce(rule_points, 0) else 0 end
  );
end;
end;
$function$;

create or replace function public.check_in_to_event(p_event_id text, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  ev record;
  prior_wrong integer;
  prior_locked_until timestamptz;
  now_at timestamptz;
  wrong_count integer;
  checkin_org uuid;
  checkin_limit integer;
  checkin_lock_minutes integer;
  new_checkin integer := 0;
  awarded integer := 0;
  rule_points integer;
  -- One literal for both refusals (owner ruling 2026-09-25: a bound refusal is
  -- indistinguishable from a wrong code). Same SQLSTATE and message the
  -- raised refusal carried, so every surface reports the same failure.
  refusal constant jsonb := pg_catalog.jsonb_build_object(
    'checkedIn', false,
    'refused', true,
    'code', '22023',
    'message', 'invalid check-in code',
    'token', 'checkin_code_invalid'
  );
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select e.id, e.check_in_code, e.starts_at, e.cancelled_at into ev
  from public.member_events e
  where e.id = p_event_id
    and private.member_can_access_event_scope(
      e.chapter_id, e.is_public, e.is_public_across_agencies
    )
  for share;
  if not found then
    raise exception 'event not found' using errcode = '22023';
  end if;
  if ev.cancelled_at is not null then
    raise exception 'this event was cancelled'
      using errcode = '22023', detail = 'event_cancelled';
  end if;
  -- No code, no check-in: a deadline or reminder admits nobody. Refused
  -- before the window or any attempt is counted, so a NULL code never
  -- reaches a comparison that SQL would leave unknown.
  if ev.check_in_code is null then
    raise exception 'this event has no check-in'
      using errcode = '22023', detail = 'checkin_not_offered';
  end if;

  if now() < ev.starts_at - interval '2 hours' or now() > ev.starts_at + interval '4 hours' then
    raise exception 'check-in is only open around the event start time' using errcode = '22023', detail = 'checkin_not_open';
  end if;

  -- Bound by the event organization's nonzero lock settings.
  select c.organization_id into checkin_org
  from public.member_events e join public.chapters c on c.id = e.chapter_id
  where e.id = p_event_id;
  checkin_limit := private.organization_limit(checkin_org, 'limits.security.event_checkin_wrong_codes');
  checkin_lock_minutes := private.organization_limit(checkin_org, 'limits.security.event_checkin_lock_minutes');
  now_at := private.event_checkin_clock();
  select a.wrong_attempts, a.locked_until into prior_wrong, prior_locked_until
  from private.member_event_checkin_attempts a
  where a.event_id = p_event_id and a.user_id = caller
  for update;
  if prior_locked_until is not null and now_at < prior_locked_until then
    -- Locked out: the correct code is refused too, nothing is counted, and
    -- the caller cannot tell this apart from a wrong code.
    return refusal;
  end if;

  if pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, ''))) <> pg_catalog.upper(ev.check_in_code) then
    -- An expired lockout starts a fresh window; otherwise the window continues.
    wrong_count := case
      when prior_wrong is null or prior_locked_until is not null then 1
      else prior_wrong + 1
    end;
    insert into private.member_event_checkin_attempts (event_id, user_id, wrong_attempts, locked_until, last_attempt_at)
    values (
      p_event_id, caller, wrong_count,
      case when wrong_count >= checkin_limit then now_at + pg_catalog.make_interval(mins => checkin_lock_minutes) end,
      now_at
    )
    on conflict (event_id, user_id) do update
      set wrong_attempts = excluded.wrong_attempts,
          locked_until = excluded.locked_until,
          last_attempt_at = excluded.last_attempt_at;
    if wrong_count >= checkin_limit then
      -- One audit row per lockout naming the event and the caller; no code
      -- value, neither the guess nor the secret, is ever written.
      insert into public.member_admin_audit (actor, action, target_user, detail)
      values (caller, 'event_checkin_lockout', caller, pg_catalog.jsonb_build_object(
        'eventId', p_event_id,
        'wrongAttempts', wrong_count,
        'lockedUntil', now_at + pg_catalog.make_interval(mins => checkin_lock_minutes)
      ));
    end if;
    return refusal;
  end if;

  -- A correct code outside a lockout closes the window.
  delete from private.member_event_checkin_attempts
  where event_id = p_event_id and user_id = caller;

  insert into public.member_event_checkins (event_id, user_id)
  values (p_event_id, caller)
  on conflict (event_id, user_id) do nothing;
  get diagnostics new_checkin = row_count;
  if new_checkin = 1 then
    perform private.learning_attendance_journal('event_checkin', 'public.member_event_checkins', p_event_id, caller, '{"live": false}'::jsonb);
  end if;

  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, 'checkin-' || p_event_id, 'checkin')
  on conflict (user_id, action_key) do nothing;
  get diagnostics awarded = row_count;

  select points into rule_points
  from private.reward_point_rules_for(private.reward_organization_for_member(caller))
  where action_kind = 'checkin';
  return pg_catalog.jsonb_build_object(
    'checkedIn', true,
    'alreadyCheckedIn', new_checkin = 0,
    'awardedPoints', case when awarded = 1 then coalesce(rule_points, 0) else 0 end
  );
end;
end;
$function$;

create or replace function public.submit_workload_log(p_priority integer, p_pending integer, p_unread_docs integer, p_todos integer, p_referrals integer, p_ce_activities integer, p_assistance_requests integer, p_aged_cases integer, p_weekly_assigned integer, p_employment text, p_pt_hours integer, p_on_plan boolean, p_ot_worked boolean, p_ot_hours integer, p_leave_type text, p_leave_timing text, p_no_intake boolean, p_half_day boolean, p_note text, p_sub_details jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  -- fixed-zone: The existing per-account submission limit resets by Eastern day, independent of the reward catalog.
  today date := (pg_catalog.now() at time zone 'America/New_York')::date;
  today_count integer;
  new_id uuid;
  rcode text;
  attempts integer := 0;
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  emp text := coalesce(p_employment, 'full_time');
  lt text := nullif(p_leave_type, '');
  rule_points integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if emp not in ('full_time', 'part_time') then
    raise exception 'invalid employment' using errcode = '22023';
  end if;
  if lt is not null and lt not in ('sick_leave','annual_leave','lwop','fmla','admin_leave','comp_time') then
    raise exception 'invalid leave type' using errcode = '22023';
  end if;
  if clean_note is not null and pg_catalog.char_length(clean_note) > 4000 then
    raise exception 'note too long' using errcode = '22023';
  end if;
  if p_sub_details is not null and pg_catalog.length(p_sub_details::text) > 4000 then
    raise exception 'sub_details too large' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-workload-' || caller::text, 509));
  select pg_catalog.count(*) into today_count from public.member_workload_logs
    where user_id = caller and logged_on = today;
  if today_count >= 3 then
    raise exception 'daily workload log limit reached (3 per day)' using errcode = '22023', detail = 'workload_daily_limit';
  end if;

  loop
    attempts := attempts + 1;
    rcode := private.workload_receipt_code();
    begin
      insert into public.member_workload_logs (
        user_id, priority, pending, unread_docs, todos, referrals, ce_activities,
        assistance_requests, aged_cases, weekly_assigned, employment, pt_hours,
        on_plan, ot_worked, ot_hours, leave_type, leave_timing, no_intake, half_day,
        note, sub_details, receipt_code, logged_on)
      values (
        caller,
        least(greatest(coalesce(p_priority, 0), 0), 300),
        least(greatest(coalesce(p_pending, 0), 0), 300),
        least(greatest(coalesce(p_unread_docs, 0), 0), 300),
        least(greatest(coalesce(p_todos, 0), 0), 300),
        least(greatest(coalesce(p_referrals, 0), 0), 300),
        least(greatest(coalesce(p_ce_activities, 0), 0), 300),
        least(greatest(coalesce(p_assistance_requests, 0), 0), 300),
        least(greatest(coalesce(p_aged_cases, 0), 0), 300),
        least(greatest(coalesce(p_weekly_assigned, 15), 0), 300),
        emp,
        case when emp = 'part_time' then least(greatest(coalesce(p_pt_hours, 24), 0), 80) else null end,
        coalesce(p_on_plan, false), coalesce(p_ot_worked, false),
        case when coalesce(p_ot_worked, false) then least(greatest(coalesce(p_ot_hours, 0), 1), 99) else 0 end,
        lt, case when lt is not null then coalesce(nullif(p_leave_timing, ''), 'unplanned') else null end,
        coalesce(p_no_intake, false), coalesce(p_half_day, false), clean_note,
        coalesce(p_sub_details, '{}'::jsonb), rcode, today)
      returning id into new_id;
      exit;
    exception when unique_violation then
      if attempts >= 3 then
        raise exception 'could not issue receipt, retry' using errcode = '40001';
      end if;
    end;
  end loop;

  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, 'workload-' || new_id::text, 'workload')
  on conflict (user_id, action_key) do nothing;
  perform private.notify_workload_event(caller, 'receipt', rcode);
  select points into rule_points
  from private.reward_point_rules_for(private.reward_organization_for_member(caller))
  where action_kind = 'workload';
  return pg_catalog.jsonb_build_object(
    'id', new_id, 'receiptCode', rcode,
    'remainingToday', 3 - (today_count + 1),
    'awardedPoints', coalesce(rule_points, 0));
end;
end;
$function$;

-- A waiting payout retains the catalog in which it was activated even if
-- the referrer later selects another organization. Historical debt belongs
-- to the default catalog and scoped debt waits through a new calendar hold.
alter table private.member_referral_payouts_waiting
  add column organization_id uuid references public.organizations(id) on update cascade on delete cascade;
create or replace function private.member_referral_rule_at(p_at timestamptz)
returns pg_catalog.jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select coalesce(
    (select r.new_value from public.member_reward_economy_revisions r
      where r.organization_id is null and r.entity_kind = 'point_rule' and r.entity_key = 'referral' and r.created_at <= p_at
      order by r.created_at desc, r.id desc limit 1),
    (select r.old_value from public.member_reward_economy_revisions r
      where r.organization_id is null and r.entity_kind = 'point_rule' and r.entity_key = 'referral' and r.created_at > p_at
        and r.old_value is not null
      order by r.created_at, r.id limit 1),
    (select pg_catalog.to_jsonb(p) from public.member_point_rules p where p.organization_id is null and p.action_kind = 'referral'))
$fn$;

create or replace function private.pay_waiting_member_referrals(p_referrer uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform private.lock_case_graph(array[p_referrer], array[]::uuid[]);
declare
  v_rule record;
  v_this_week integer;
  v_waiting record;
  v_paid integer;
begin
  v_paid := 0;
  if not exists (
    select 1 from private.member_referral_payouts_waiting w
     where w.referrer_user_id = p_referrer) then
    return 0;
  end if;
  for v_waiting in
    select w.award_key, w.organization_id
    from private.member_referral_payouts_waiting w
    where w.referrer_user_id = p_referrer
    order by w.waiting_since, w.award_key
  loop
    if v_waiting.organization_id is not null
       and private.reward_economy_scope(v_waiting.organization_id) is distinct from v_waiting.organization_id then
      continue;
    end if;
    select points, weekly_cap into v_rule
    from private.reward_point_rules_for(v_waiting.organization_id)
    where action_kind = 'referral' and points > 0;
    if not found then
      continue;
    end if;
    if v_rule.weekly_cap is not null then
      select pg_catalog.count(*) into v_this_week
        from public.member_point_events e
       where e.user_id = p_referrer and e.action_kind = 'referral'
         and (e.organization_id is null or e.organization_id = v_waiting.organization_id)
         and e.occurred_at >= pg_catalog.date_trunc('week', pg_catalog.now());
      if v_this_week >= v_rule.weekly_cap then
        continue;
      end if;
    end if;
    insert into public.member_point_events (user_id, action_key, action_kind, points, organization_id)
    values (p_referrer, v_waiting.award_key, 'referral', v_rule.points, v_waiting.organization_id)
    on conflict (user_id, action_key) do nothing;
    if found then
      v_paid := v_paid + 1;
    end if;
    delete from private.member_referral_payouts_waiting w
     where w.award_key = v_waiting.award_key;
  end loop;
  return v_paid;
end;
end
$fn$;

create or replace function private.award_member_referral(p_referred uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_referral uuid;
  v_referrer uuid;
  award_org uuid;
begin
  perform private.lock_case_graph(array[p_referred], array[]::uuid[]);
  update private.member_referrals r
     set activated_at = pg_catalog.now()
   where r.referred_user_id = p_referred and r.activated_at is null
  returning r.id, r.referrer_user_id, r.organization_id into v_referral, v_referrer, award_org;
  if v_referral is null then
    return;
  end if;
  if not exists (
    select 1 from private.reward_point_rules_for(award_org) pr
     where pr.action_kind = 'referral' and pr.points > 0) then
    return;
  end if;
  insert into private.member_referral_payouts_waiting (award_key, referrer_user_id, organization_id)
  values ('referral-' || v_referral::pg_catalog.text, v_referrer, private.reward_economy_scope(award_org))
  on conflict (award_key) do nothing;
  perform private.pay_waiting_member_referrals(v_referrer);
end
$fn$;

create or replace function private.account_lifecycle_export_member_reward_tier_attainment(p_caller uuid) returns jsonb language sql stable security definer set search_path = '' as $export$ select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id', t.user_id, 'organization_id', t.organization_id, 'highest_tier', t.highest_tier, 'attained_at', t.attained_at, 'updated_at', t.updated_at)), '[]'::jsonb) from public.member_reward_tier_attainment t where t.user_id = p_caller; $export$;
update private.account_lifecycle_manifest
set export_columns = pg_catalog.array_append(export_columns, 'organization_id')
where schema_name = 'public' and table_name = 'member_reward_tier_attainment' and user_column = 'user_id';

-- These functions are reachable from account-deletion cascades through
-- existing point, event and reward triggers. Keep the reviewed bodies bound.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'public'
    and s.table_name in ('member_point_rules', 'member_reward_tiers', 'member_reward_items'))
  or (s.kind = 'function' and s.schema_name in ('private', 'public')
  and pg_catalog.split_part(s.object_name, '(', 1) in (
    'award_steward_interaction', 'preserve_member_reward_tier',
    'member_tier_of', 'member_tier_in_reward_organization', 'award_member_referral',
    'pay_waiting_member_referrals', 'member_referral_rule_at', 'reward_economy_scope',
    'reward_point_rules_for', 'reward_tiers_for', 'reward_items_for', 'reward_points_for',
    'reward_organization_for_member', 'reward_item_for_existing_grant',
    'visible_reward_economy_scope', 'prepare_reward_economy_write',
    'save_reward_tier', 'save_reward_point_rule', 'save_reward_item',
    'claim_reward', 'claim_reward_without_shipping_legacy', 'fulfill_reward', 'fulfill_reward_without_evidence_legacy',
    'grant_reward', 'set_reward_shipping_address', 'rsvp_to_event', 'check_in_to_event',
    'submit_workload_log', 'member_reward_effect_enabled', 'member_reward_effect_enabled_in_organization',
    'account_lifecycle_export_member_reward_tier_attainment'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;

-- #13644 REQ-UNIONGROUND-TIER-REWARDS-POINTS-PRICE-OWNER-PICK-20261209,
-- slice 1 of 3 (the database; the website, then the phone apps follow).
--
-- Project decision, Thu Dec 10, 2026, about 1:14 AM ET (project decision,
-- item 2): "Tier rewards get a price in points". The rewards a person claims
-- by reaching a tier (public.member_reward_items, claimed through
-- public.claim_reward) get a price in points, as the catalog rewards did
-- under record #12754 (20261209111500). How the price is set and shown
-- follows what #12754 built.
--
-- Project decision, about 5:45 PM ET the same day (project decision,
-- item 5): the tier unlocks the reward, then claiming spends its price;
-- when an Admin takes back a paid reward, the points come back. Existing
-- grants and administrator grants cost nothing. Tier progress counts all
-- earned points. Catalog and tier rewards share one spendable balance.
-- Delivery stamp assigned by the maintainers; hosted application remains held.
--
-- What changes here:
--  * private.reward_item_prices: one price in points per organization and
--    tier reward key, set by an organization administrator through
--    public.set_reward_item_price (0 to 1,000,000; null clears it; each
--    change is written to public.organization_configuration_audit under
--    rewards.tier_price.<key>). A tier reward with no price row is claimed
--    exactly as before, so nothing changes for an organization that sets no
--    price. The tier reward rows themselves stay the platform operator's
--    (20261112215000); the price list is the organization's.
--  * public.get_reward_item_prices: the caller's organization's tier reward
--    prices and the caller's points to spend (the same points as catalog
--    rewards, private.free_cosmetic_points), and whether the caller may set
--    prices.
-- Nothing here takes money, and no reward changes what a person can access.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.claim_reward(text,text,text)')))
      is distinct from '0e3f778413d5c2c06e5adb0f3039cbf9' then
    raise exception 'unreviewed predecessor: public.claim_reward(text,text,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.free_cosmetic_points(uuid,uuid)')))
      is distinct from '2c5a3f47a4e697d15ff6c6f80fc959ff' then
    raise exception 'unreviewed predecessor: private.free_cosmetic_points(uuid,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_admin_reward_queue(integer)')))
      is distinct from '034e417d6d26d6b8ff9550f28d1394d9' then
    raise exception 'unreviewed predecessor: public.get_admin_reward_queue(integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_admin_reward_queue()')))
      is distinct from '3697127d15d8fd4f3d88bbff2e1c8d68' then
    raise exception 'unreviewed predecessor: public.get_admin_reward_queue()' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Lock order: the case-graph gate before any reward table lock, the order
-- every reward RPC uses.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

-- organization_id is deliberately not a foreign key: one to
-- public.organizations would make this list part of the account case graph
-- (as private.free_cosmetic_prices, 20261209111500). Every read and write
-- reaches a row only through the caller's confirmed current organization
-- (private.reward_item_price_context), so a row left by a removed
-- organization is never read.
alter table public.member_reward_grants
  add column points_spent integer not null default 0 check (points_spent between 0 and 1000000);

create table private.reward_item_prices (
  organization_id uuid not null,
  item_key text not null references private.reward_item_keys(key),
  price_points integer not null check (price_points between 0 and 1000000),
  updated_at timestamptz not null default now(),
  primary key (organization_id, item_key)
);
create index reward_item_prices_item on private.reward_item_prices(item_key);
alter table private.reward_item_prices enable row level security;
revoke all on private.reward_item_prices from public, anon, authenticated, service_role;

-- Price administration and reading also serve chapterless organization
-- staff. The shared resolver refuses an ambiguous organization; sign-in,
-- two-step sign-in and active membership remain required. Member claims
-- separately retain private.current_member_organization() and its chapter.
create function private.reward_item_price_context()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
begin
  if auth.uid() is null or org is null or not private.mfa_satisfied()
     or not exists (select 1 from public.organization_memberships m
       where m.organization_id = org and m.user_id = auth.uid()
         and m.status = 'active' and m.revoked_at is null) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return org;
end;
$function$;
revoke all on function private.reward_item_price_context() from public, anon, authenticated, service_role;

create function public.set_reward_item_price(p_organization_id uuid, p_item_key text, p_price integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid;
  previous integer;
begin
  org := private.reward_item_price_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode = '42501'; end if;
  if not private.mfa_satisfied() or not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from private.reward_items_for(org) i where i.key = p_item_key) then
    raise exception 'invalid reward item' using errcode = '22023';
  end if;
  if p_price is not null and p_price not between 0 and 1000000 then
    raise exception 'invalid reward price' using errcode = '22023';
  end if;
  -- The same lock in the claim serializes price changes, including no-price
  -- to priced transitions (there is no row to lock in that case).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('tier-reward-price:' || org::text || ':' || p_item_key, 509));
  select p.price_points into previous from private.reward_item_prices p
  where p.organization_id = org and p.item_key = p_item_key;
  if p_price is null then
    delete from private.reward_item_prices where organization_id = org and item_key = p_item_key;
  else
    insert into private.reward_item_prices (organization_id, item_key, price_points)
      values (org, p_item_key, p_price)
      on conflict (organization_id, item_key) do update set price_points = excluded.price_points, updated_at = now();
  end if;
  -- Each set, change or clear is audited like the catalog prices
  -- (20261209111500): who, which tier reward, the old and new price.
  if previous is distinct from p_price then
    insert into public.organization_configuration_audit (organization_id, actor_user_id, action, item_key, previous_value, new_value)
    values (org, auth.uid(), case when p_price is null then 'setting_reset' else 'setting_updated' end,
      'rewards.tier_price.' || p_item_key, pg_catalog.to_jsonb(previous), pg_catalog.to_jsonb(p_price));
  end if;
end;
end;
$function$;

-- The tier reward prices of the caller's organization, keyed by reward key,
-- for every item of its tier catalog that has one; the caller's points to
-- spend; and whether the caller may set prices. It writes nothing.
create function public.get_reward_item_prices(p_organization_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  caller uuid := auth.uid();
begin
  perform private.lock_case_graph_read();
  org := private.reward_item_price_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode = '42501'; end if;
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'canPrice', private.has_organization_role(org, array['admin']),
    'points', private.free_cosmetic_points(caller, org),
    'prices', coalesce((select pg_catalog.jsonb_object_agg(p.item_key, p.price_points order by p.item_key)
      from private.reward_item_prices p
      where p.organization_id = org
        and exists (select 1 from private.reward_items_for(org) i where i.key = p.item_key)), '{}'::jsonb));
end;
$function$;

revoke all on function public.set_reward_item_price(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_reward_item_prices(uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_reward_item_price(uuid, text, integer) to authenticated;
grant execute on function public.get_reward_item_prices(uuid) to authenticated;

-- Revocation returns the original cost by excluding revoked grants from
-- the spent total, preserving the original points_spent in history. No
-- change to revoke_reward or the tier ledger is needed.
create or replace function private.free_cosmetic_points(p_user_id uuid, p_organization_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with earned as (
    select private.reward_points_for(p_user_id, private.reward_economy_scope(p_organization_id))::bigint as points
  ), spent as (
    select coalesce(pg_catalog.sum(debits.points_spent), 0)::bigint as points
    from (
      select a.points_spent from private.free_cosmetic_awards a where a.user_id = p_user_id
      union all
      select g.points_spent from public.member_reward_grants g
      where g.user_id = p_user_id and g.status <> 'revoked'
    ) debits
  )
  select pg_catalog.jsonb_build_object('earned', earned.points, 'spent', spent.points,
    'available', greatest(0, earned.points - spent.points))
  from earned, spent;
$function$;

-- Retire the three-argument signature so old and new callers resolve to one
-- implementation, with null as the expected price for an unpriced reward.
drop function public.claim_reward(text, text, text);
create function public.claim_reward(
  p_item_key text,
  p_note text default null,
  p_shipping_address text default null,
  p_expected_price integer default null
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
  org uuid;
  price integer;
  available bigint;
begin
  if caller is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.reward_item_price_context();
  -- The same lock in the claim serializes price changes, including no-price
  -- to priced transitions (there is no row to lock in that case).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('tier-reward-price:' || org::text || ':' || p_item_key, 509));
  select p.price_points into price from private.reward_item_prices p
  where p.organization_id = org and p.item_key = p_item_key;
  if p_expected_price is distinct from price then
    raise exception 'reward price changed' using errcode = '22023';
  end if;
  available := (private.free_cosmetic_points(caller, org) ->> 'available')::bigint;
  if available < coalesce(price, 0) then
    raise exception 'not enough points' using errcode = '22023',
      detail = pg_catalog.format('needed %s more', price - available);
  end if;
  -- This non-callable helper still enforces the tier and the one-live-grant
  -- rule. Every subsequent failure rolls back the grant, audit and debit.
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
  update public.member_reward_grants
  set points_spent = coalesce(price, 0)
  where id = (result ->> 'grantId')::uuid and user_id = caller and organization_id = caller_org;
  return (result - 'fulfillment') || pg_catalog.jsonb_build_object(
    'shippingAddress', clean_address, 'pointsSpent', coalesce(price, 0),
    'points', private.free_cosmetic_points(caller, org));
end;
end;
$function$;
revoke all on function public.claim_reward(text, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.claim_reward(text, text, text, integer) to authenticated, service_role;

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
      'pointsSpent', g.points_spent,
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

create or replace function public.get_admin_reward_queue()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(row.value || pg_catalog.jsonb_build_object(
    'pointsSpent', g.points_spent,
    'shippingAddress', g.shipping_address,
    'shippingCarrier', g.shipping_carrier,
    'trackingNumber', g.tracking_number,
    'shippedAt', g.shipped_at,
    'deliveredAt', g.delivered_at
  ) order by row.ordinality), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(public.get_admin_reward_queue_without_shipping_legacy())
    with ordinality row(value, ordinality)
  join public.member_reward_grants g
    on g.id = (row.value ->> 'id')::uuid
   and g.organization_id = private.current_member_organization();
$function$;

-- Refresh only the reviewed hashes of the functions changed or added here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
    ('get_reward_item_prices','set_reward_item_price','claim_reward','get_admin_reward_queue'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) in ('reward_item_price_context','free_cosmetic_points')))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
notify pgrst, 'reload schema';
commit;

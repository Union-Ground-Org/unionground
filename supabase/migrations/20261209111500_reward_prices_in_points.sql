-- #12754 REQ-UNIONGROUND-REWARDS-PRICED-IN-POINTS-SET-BY-EACH-ORGANIZATION-20261207,
-- slice 1 of 2 (the database; the website and the phone apps follow).
--
-- Project decision, Mon Dec 7, 2026 (project decision, pick 1, and
-- project decision, answer 3): rewards never cost money; a reward
-- costs points a person earns by taking part in the chapter's activities; each
-- organization sets each reward's price, and the price can be zero. Points are
-- spent: taking a reward lowers the person's points by its price. This replaces
-- the October 29 rule of 20261029235156 ("no points, money ... "), under which
-- a catalog reward could only be granted by an administrator or a milestone.
--
-- What changes:
--  * private.free_cosmetic_prices: one price in points per organization and
--    catalog item, set by an organization administrator through
--    public.set_free_cosmetic_price (0 to 1,000,000; null clears it; each
--    change is written to public.organization_configuration_audit). An item
--    with no price row is not offered for points and is earned exactly as
--    before (an administrator's grant or a milestone), so nothing changes for
--    an organization that sets no price. A price of zero lets a person take
--    the item without spending points.
--  * public.take_free_cosmetic: a person takes a priced item. The call names
--    the price the person was shown; a price that changed since is refused
--    and nothing is spent. The person's points to spend are the points their
--    reward catalog counts (private.reward_points_for, the total Rewards
--    shows) less every point they have spent on rewards, in any organization,
--    never below zero, so the same points are never spent twice. A person who
--    already holds the item is charged nothing again. The tier ladder still
--    reads lifetime points, so spending never lowers a tier.
--  * free_cosmetic_awards.points_spent records what each award cost (0 for an
--    administrator's grant or a milestone), and source 'points' marks an
--    award a person took with points. Every award already held stays held.
--  * free_cosmetic_catalog.website_only marks an item that exists on the
--    website only (the desk strip: desktop rail, project decision);
--    the catalog says "Website only" on it before anyone spends on it
--.
--  * public.get_free_cosmetics also returns each item's price and
--    website-only mark, the caller's points (earned, spent, available) and
--    the points each award in history cost. Everything else is its latest
--    definition (20261206104180), byte for byte.
-- Nothing here takes money, and no reward changes what a person can access.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_free_cosmetics(uuid,text)')))
      is distinct from '4b9d1cfe09397832f6b27d50f1887af8' then
    raise exception 'unreviewed predecessor: public.get_free_cosmetics(uuid,text)' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Lock order: the case-graph gate before any cosmetic table lock, the order
-- every cosmetic RPC uses (20261104074500).
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

alter table private.free_cosmetic_catalog
  add column website_only boolean not null default false;
update private.free_cosmetic_catalog set website_only = true where key = 'desk-strip';

alter table private.free_cosmetic_awards
  add column points_spent integer not null default 0 check (points_spent between 0 and 1000000);
alter table private.free_cosmetic_awards drop constraint free_cosmetic_awards_source_check;
alter table private.free_cosmetic_awards
  add constraint free_cosmetic_awards_source_check check (source in ('admin','rights_checklist','points'));

-- organization_id is deliberately not a foreign key: one to
-- public.organizations would make this list part of the account case graph.
-- Every read and write reaches a row only through the caller's confirmed
-- active organization (private.free_cosmetic_context), so a row left by a
-- removed organization is never read.
create table private.free_cosmetic_prices (
  organization_id uuid not null,
  item_key text not null references private.free_cosmetic_catalog(key),
  price_points integer not null check (price_points between 0 and 1000000),
  updated_at timestamptz not null default now(),
  primary key (organization_id, item_key)
);
create index free_cosmetic_prices_item on private.free_cosmetic_prices(item_key);
alter table private.free_cosmetic_prices enable row level security;
revoke all on private.free_cosmetic_prices from public, anon, authenticated, service_role;

-- The person's points to spend: their reward catalog's points, less every
-- point spent on rewards in any organization, never below zero. Spending is
-- not narrowed to the spending organization's catalog: points with no
-- organization count in every catalog, so a narrower debit would let the same
-- points be spent twice (reading 3, project decision). Spending
-- recorded in an organization that is later deleted leaves with its awards
-- (20261029235156 cascades them), and those points count again.
create function private.free_cosmetic_points(p_user_id uuid, p_organization_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with earned as (
    select private.reward_points_for(p_user_id, private.reward_economy_scope(p_organization_id))::bigint as points
  ), spent as (
    select coalesce(pg_catalog.sum(a.points_spent), 0)::bigint as points
    from private.free_cosmetic_awards a where a.user_id = p_user_id
  )
  select pg_catalog.jsonb_build_object('earned', earned.points, 'spent', spent.points,
    'available', greatest(0, earned.points - spent.points))
  from earned, spent;
$function$;
revoke all on function private.free_cosmetic_points(uuid, uuid) from public, anon, authenticated, service_role;

create function public.set_free_cosmetic_price(p_organization_id uuid, p_item_key text, p_price integer default null)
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
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode = '42501'; end if;
  if not private.mfa_satisfied() or not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from private.free_cosmetic_catalog c where c.key = p_item_key and c.retired_at is null) then
    raise exception 'invalid cosmetic' using errcode = '22023';
  end if;
  if p_price is not null and p_price not between 0 and 1000000 then
    raise exception 'invalid reward price' using errcode = '22023';
  end if;
  select p.price_points into previous from private.free_cosmetic_prices p
  where p.organization_id = org and p.item_key = p_item_key;
  if p_price is null then
    delete from private.free_cosmetic_prices where organization_id = org and item_key = p_item_key;
  else
    insert into private.free_cosmetic_prices (organization_id, item_key, price_points)
      values (org, p_item_key, p_price)
      on conflict (organization_id, item_key) do update set price_points = excluded.price_points, updated_at = now();
  end if;
  -- Each set, change or clear is audited like the other organization
  -- settings (20261202002919): who, which reward, the old and new price.
  if previous is distinct from p_price then
    insert into public.organization_configuration_audit (organization_id, actor_user_id, action, item_key, previous_value, new_value)
    values (org, auth.uid(), case when p_price is null then 'setting_reset' else 'setting_updated' end,
      'rewards.price.' || p_item_key, pg_catalog.to_jsonb(previous), pg_catalog.to_jsonb(p_price));
  end if;
end;
end;
$function$;

create function public.take_free_cosmetic(p_organization_id uuid, p_item_key text, p_price integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid;
  caller uuid;
  price integer;
  award uuid;
  available bigint;
begin
  caller := auth.uid();
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode = '42501'; end if;
  if not private.mfa_satisfied() then raise exception 'not authorized' using errcode = '42501'; end if;
  select p.price_points into price
  from private.free_cosmetic_prices p
  join private.free_cosmetic_catalog c on c.key = p.item_key and c.retired_at is null
  where p.organization_id = org and p.item_key = p_item_key;
  if price is null then
    raise exception 'reward not offered for points' using errcode = '22023';
  end if;
  -- Already held: it stays the person's, and nothing is spent again.
  select a.id into award from private.free_cosmetic_awards a
  where a.organization_id = org and a.user_id = caller and a.item_key = p_item_key;
  if award is not null then
    return pg_catalog.jsonb_build_object('pointsSpent', 0,
      'points', private.free_cosmetic_points(caller, org));
  end if;
  if p_price is distinct from price then
    raise exception 'reward price changed' using errcode = '22023';
  end if;
  available := (private.free_cosmetic_points(caller, org) ->> 'available')::bigint;
  if available < price then
    raise exception 'not enough points' using errcode = '22023',
      detail = pg_catalog.format('needed %s more', price - available);
  end if;
  -- The answer names no generated id: the award shows in the person's history.
  insert into private.free_cosmetic_awards (organization_id, user_id, item_key, granted_by, source, reason, points_spent)
    values (org, caller, p_item_key, caller, 'points', 'points', price);
  return pg_catalog.jsonb_build_object('pointsSpent', price,
    'points', private.free_cosmetic_points(caller, org));
end;
end;
$function$;

-- public.get_free_cosmetics(uuid,text): from 20261206104180; adds each item's
-- price and website-only mark, the caller's points and each award's cost.
create or replace function public.get_free_cosmetics(p_organization_id uuid, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; caller uuid := auth.uid(); can_grant boolean; result jsonb;
  directory_chapter text;
  can_read_directory boolean := false;
begin
  perform private.lock_case_graph_read();
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  can_grant := private.has_organization_role(org,array['admin']);
  -- A cosmetic history row alone does not authorize the actor's identity.
  -- Match get_admin_member_directory's organization, chapter and role checks.
  if private.current_member_organization() = org and not private.member_pin_session_restricted() then
    directory_chapter := private.current_member_chapter();
    can_read_directory := directory_chapter is not null
      and (can_grant or private.member_has_chapter_role(directory_chapter, array['admin'])
        or private.member_directory_officer(org, directory_chapter));
  end if;
  select jsonb_build_object('organizationId',org,'canGrant',can_grant,
    'points',private.free_cosmetic_points(caller,org),
    'items',coalesce((select jsonb_agg(jsonb_build_object('key',c.key,'kind',c.kind,
      'labelEn',c.label_en,'labelEs',c.label_es,'earned',a.id is not null,
      'selected',s.item_key=c.key,'price',pr.price_points,'websiteOnly',c.website_only) order by c.kind,c.key)
      from private.free_cosmetic_catalog c
      left join private.free_cosmetic_awards a on a.item_key=c.key and a.organization_id=org and a.user_id=caller
      left join private.free_cosmetic_selections s on s.item_key=c.key and s.organization_id=org and s.user_id=caller
      left join private.free_cosmetic_prices pr on pr.item_key=c.key and pr.organization_id=org
      where c.retired_at is null),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h."createdAt" desc,h.id) from (
      select a.id,a.user_id as "userId",a.item_key as "itemKey",a.granted_by as "grantedBy",
        a.source,a.reason,a.created_at as "createdAt",p.full_name as "memberName",
        a.points_spent as "pointsSpent",
        case when can_read_directory and a.source = 'admin' then (
          select nullif(pg_catalog.btrim(g.full_name), '')
          from public.member_profiles g
          where g.id = a.granted_by
            and exists (
              select 1 from public.organization_memberships gm
              where gm.user_id = g.id and gm.organization_id = org
                and gm.status = 'active' and gm.revoked_at is null
            )
            and exists (
              select 1 from public.member_chapter_memberships cm
              join public.chapters gc on gc.id = cm.chapter_id and gc.organization_id = org
              where cm.user_id = g.id and cm.status = 'active'
                and (can_grant or gc.id = directory_chapter)
            )
        ) end as "grantorDisplayName"
      from private.free_cosmetic_awards a left join public.member_profiles p on p.id=a.user_id
      where a.organization_id=org and (a.user_id=caller or can_grant)
      order by a.created_at desc,a.id limit 100) h),'[]'::jsonb),
    'recipients',case when can_grant then coalesce((select jsonb_agg(to_jsonb(r) order by r.name,r.id) from (
      select m.user_id as id,coalesce(nullif(p.full_name,''),'Member') as name
      from public.organization_memberships m left join public.member_profiles p on p.id=m.user_id
      where m.organization_id=org and m.status='active' and m.revoked_at is null
        and (coalesce(p.full_name,'') ilike '%' || left(coalesce(p_search,''),100) || '%')
      order by name,m.user_id limit 100) r),'[]'::jsonb) else '[]'::jsonb end) into result;
  return result;
end;
$function$;

revoke all on function public.set_free_cosmetic_price(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.take_free_cosmetic(uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_free_cosmetic_price(uuid, text, integer) to authenticated;
grant execute on function public.take_free_cosmetic(uuid, text, integer) to authenticated;

-- Refresh only the reviewed hashes of the functions changed or added here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
    ('get_free_cosmetics','set_free_cosmetic_price','take_free_cosmetic'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) = 'free_cosmetic_points'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
notify pgrst, 'reload schema';
commit;

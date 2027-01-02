-- #13183 area A follow-up: the four P3 findings of the #13276 gate (r1o2,
-- r1o3, r2o1, r2o2), shipped after that head merged unchanged under the Dec 1,
-- 2026 ruling. Nothing calls these functions yet: the web (area B) and phone
-- (area C) clients come next.
--
-- 1. A card order is a flat list. The order check and the table's check also
--    require one dimension, so '{{today,cases},{events,dues}}' is refused (22023).
-- 2. Opening Home writes at most once a day. open_my_home_layout used to set
--    last_opened_at on every call. It now writes only when the last recorded
--    opening is more than 24 hours old (or a Back-to-the-simple-form offer
--    starts), close to record_member_home_return's once a day. A rolling day
--    needs no time zone: it only spaces out writes, and the 30-day rule moves
--    by at most a day.
-- 3. The Back-to-the-simple-form offer lasts until the person answers it. The
--    first opening after more than 30 days away sets simple_form_offered_at.
--    Every opening then returns offerSimpleForm true until the person answers.
--    Reset (back to the simple form) removes the row; set_my_home_layout
--    (rearranging, or "Keep my layout", which saves the order shown) clears
--    the offer. A second read on one Home load no longer loses it.
-- 4. The retired homepage-customize item is refused in words. A platform
--    operator saving it as active through save_reward_item now gets
--    "homepage-customize is retired: rearranging Home is free for everyone"
--    (22023), not the raw check violation (23514). Saving it inactive still
--    works.
begin;

set local lock_timeout = '5s';
set local search_path = pg_catalog;

-- Refuse a stale re-emission if another migration changed these since this
-- one was written.
do $review$
declare
  expected constant jsonb := '{
    "private.member_home_layout_order_valid(text[])": "0904983bf205f0793dfc551489d07216",
    "public.open_my_home_layout(text)": "d3651e6299d8c53af8848f266c3111c7",
    "public.set_my_home_layout(text,text[])": "04c9ca22f721c4b230501cb7b564c8bc",
    "public.save_reward_item(text,text,text,text,text,smallint,text,integer,boolean,text,jsonb,uuid)": "0885664d2ad89fc9dabddd601c4f0da6"
  }';
  fn text;
begin
  for fn in select pg_catalog.jsonb_object_keys(expected) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(fn::regprocedure)) is distinct from expected ->> fn then
      raise exception 'unreviewed predecessor: %', fn using errcode = '55000';
    end if;
  end loop;
end;
$review$;

-- 1. One dimension.
alter table private.member_home_layouts
  drop constraint member_home_layouts_order_bound,
  add constraint member_home_layouts_order_bound
    check (pg_catalog.array_ndims(card_order) = 1 and pg_catalog.cardinality(card_order) between 1 and 40);

create or replace function private.member_home_layout_order_valid(p_order text[])
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_order is not null
    and pg_catalog.array_ndims(p_order) = 1
    and pg_catalog.cardinality(p_order) between 1 and 40
    and not exists (select 1 from pg_catalog.unnest(p_order) k where k is null or k !~ '^[a-z][a-z0-9-]{0,39}$')
    and (select pg_catalog.count(distinct k) from pg_catalog.unnest(p_order) k) = pg_catalog.cardinality(p_order);
$function$;

-- 3. The offer, kept until answered.
alter table private.member_home_layouts add column simple_form_offered_at timestamptz;
comment on column private.member_home_layouts.simple_form_offered_at is
  '#13183: set by the first opening after more than 30 days away; cleared when the person keeps or changes their order (set_my_home_layout). Reset removes the row.';

-- 2 and 3. At most one write a day, and the offer lasts.
create or replace function public.open_my_home_layout(p_surface text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  saved private.member_home_layouts%rowtype;
  offer boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_surface is null or p_surface not in ('web', 'app') then
    raise exception 'unknown home surface' using errcode = '22023';
  end if;
  select * into saved from private.member_home_layouts l
  where l.user_id = (select auth.uid()) and l.surface = p_surface
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('order', null, 'customized', false, 'offerSimpleForm', false);
  end if;
  offer := saved.simple_form_offered_at is not null
    or (saved.last_opened_at is not null and saved.last_opened_at < pg_catalog.now() - interval '30 days');
  if saved.last_opened_at is null
     or saved.last_opened_at < pg_catalog.now() - interval '1 day'
     or (offer and saved.simple_form_offered_at is null) then
    update private.member_home_layouts
      set last_opened_at = pg_catalog.now(),
          simple_form_offered_at = case when offer then coalesce(saved.simple_form_offered_at, pg_catalog.now()) end
    where user_id = saved.user_id and surface = saved.surface;
  end if;
  return pg_catalog.jsonb_build_object(
    'order', pg_catalog.to_jsonb(saved.card_order),
    'customized', true,
    'offerSimpleForm', offer);
end;
$function$;

-- 3. Saving an order (rearranging, or keeping the one shown) answers the offer.
create or replace function public.set_my_home_layout(p_surface text, p_order text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if (select auth.uid()) is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_surface is null or p_surface not in ('web', 'app') then
    raise exception 'unknown home surface' using errcode = '22023';
  end if;
  if not private.member_home_layout_order_valid(p_order) then
    raise exception 'home card order invalid' using errcode = '22023';
  end if;
  insert into private.member_home_layouts(user_id, surface, card_order, updated_at, last_opened_at, simple_form_offered_at)
  values ((select auth.uid()), p_surface, p_order, pg_catalog.now(), pg_catalog.now(), null)
  on conflict (user_id, surface) do update
    set card_order = excluded.card_order, updated_at = excluded.updated_at,
        last_opened_at = excluded.last_opened_at, simple_form_offered_at = null;
  return pg_catalog.jsonb_build_object('order', pg_catalog.to_jsonb(p_order), 'customized', true);
end;
$function$;

-- 4. The retired item, refused in words. The body is the Dec 1 definition
-- (20261201175318) with one added check after the shape checks.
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
  if clean_key = 'homepage-customize' and coalesce(p_active, false) then
    raise exception 'homepage-customize is retired: rearranging Home is free for everyone' using errcode = '22023';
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

comment on function public.open_my_home_layout(text) is
  '#13183: the caller''s own Home card order for one surface (web or app), whether it is their own, and whether to offer Back to the simple form. The offer starts at the first opening after more than 30 days away and lasts until the person answers it. Records the opening at most once a day.';
comment on function public.set_my_home_layout(text, text[]) is
  '#13183: saves the caller''s own Home card order for one surface; card keys only, one dimension, at most 40, no repeats. Saving (rearranging, or keeping the order shown) answers the Back to the simple form offer.';

notify pgrst, 'reload schema';

commit;

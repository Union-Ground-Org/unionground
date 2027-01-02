-- #13183 (REQ-UNIONGROUND-HOME-CARDS-REARRANGE-FOR-EVERYONE-RETIRE-HOMEPAGE-CUSTOMIZE-20261208),
-- the database part. The owner ruled on Dec 8, 2026 (picks 11 to 13) that every
-- person, in every role, can rearrange their Home cards for free, and retired the
-- homepage-customize reward effect.
--
-- 1. private.member_home_layouts keeps one card order per person and surface:
--    'web' for the website and 'app' for the phone apps. Only the person reads
--    and writes it, through three functions:
--      open_my_home_layout(surface)   the saved order, whether it is the
--                                     person's own, and whether to offer "Back
--                                     to the simple form" (the person's own
--                                     order, last opened more than 30 days
--                                     ago); it records this opening;
--      set_my_home_layout(surface, order)   saves the order (card keys, at most
--                                     40, no repeats);
--      reset_my_home_layout(surface)  returns to the default order.
--    The default order itself lives in the clients, so a new card joins it
--    without a migration. Nothing here is ever put back without the person
--    asking: the offer is only a flag.
-- 2. The homepage-customize reward is retired: every copy of the item (the
--    shared catalog and each organization's) is made inactive and can never be
--    made active again. Its rows, grants and points history stay.
begin;

set local lock_timeout = '5s';
set local search_path = pg_catalog;

create table private.member_home_layouts (
  user_id uuid not null references auth.users(id) on delete cascade,
  surface text not null constraint member_home_layouts_surface check (surface in ('web', 'app')),
  card_order text[] not null constraint member_home_layouts_order_bound check (cardinality(card_order) between 1 and 40),
  updated_at timestamptz not null default pg_catalog.now(),
  last_opened_at timestamptz,
  primary key (user_id, surface)
);
alter table private.member_home_layouts enable row level security;
alter table private.member_home_layouts force row level security;
revoke all on table private.member_home_layouts from public, anon, authenticated, service_role;
comment on table private.member_home_layouts is
  '#13183: one Home card order per person and surface (web, app), written only by the person through set_my_home_layout and reset_my_home_layout. No row means the default order.';

create trigger a00_case_graph_lock before insert or update or delete on private.member_home_layouts
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_home_layouts
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

-- A card key is a short lowercase name; the clients own the list of cards.
create function private.member_home_layout_order_valid(p_order text[])
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_order is not null
    and pg_catalog.cardinality(p_order) between 1 and 40
    and not exists (select 1 from pg_catalog.unnest(p_order) k where k is null or k !~ '^[a-z][a-z0-9-]{0,39}$')
    and (select pg_catalog.count(distinct k) from pg_catalog.unnest(p_order) k) = pg_catalog.cardinality(p_order);
$function$;
revoke all on function private.member_home_layout_order_valid(text[]) from public, anon, authenticated, service_role;

create function public.open_my_home_layout(p_surface text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  saved private.member_home_layouts%rowtype;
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
  update private.member_home_layouts set last_opened_at = pg_catalog.now()
  where user_id = saved.user_id and surface = saved.surface;
  return pg_catalog.jsonb_build_object(
    'order', pg_catalog.to_jsonb(saved.card_order),
    'customized', true,
    'offerSimpleForm', saved.last_opened_at is not null
      and saved.last_opened_at < pg_catalog.now() - interval '30 days');
end;
$function$;

create function public.set_my_home_layout(p_surface text, p_order text[])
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
  insert into private.member_home_layouts(user_id, surface, card_order, updated_at, last_opened_at)
  values ((select auth.uid()), p_surface, p_order, pg_catalog.now(), pg_catalog.now())
  on conflict (user_id, surface) do update
    set card_order = excluded.card_order, updated_at = excluded.updated_at, last_opened_at = excluded.last_opened_at;
  return pg_catalog.jsonb_build_object('order', pg_catalog.to_jsonb(p_order), 'customized', true);
end;
$function$;

create function public.reset_my_home_layout(p_surface text)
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
  delete from private.member_home_layouts where user_id = (select auth.uid()) and surface = p_surface;
  return pg_catalog.jsonb_build_object('order', null, 'customized', false);
end;
$function$;

revoke all on function public.open_my_home_layout(text) from public, anon, authenticated, service_role;
revoke all on function public.set_my_home_layout(text, text[]) from public, anon, authenticated, service_role;
revoke all on function public.reset_my_home_layout(text) from public, anon, authenticated, service_role;
grant execute on function public.open_my_home_layout(text) to authenticated;
grant execute on function public.set_my_home_layout(text, text[]) to authenticated;
grant execute on function public.reset_my_home_layout(text) to authenticated;

comment on function public.open_my_home_layout(text) is
  '#13183: the caller''s own Home card order for one surface (web or app), whether it is their own, and whether to offer Back to the simple form (their own order, last opened over 30 days ago). Records the opening.';
comment on function public.set_my_home_layout(text, text[]) is
  '#13183: saves the caller''s own Home card order for one surface; card keys only, at most 40, no repeats.';
comment on function public.reset_my_home_layout(text) is
  '#13183: returns the caller''s Home on one surface to the default order.';

-- The data-rights inventory: a presentation preference, removed with the account.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'member_home_layouts', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'One UI presentation preference (the order of a person''s own Home cards); contains no member-authored content.',
  'Home order removed with the account.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'member_home_layouts'
   and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

-- 2. Retire the homepage-customize reward in every catalog. Rearranging Home is
-- free for everyone, so the item can never be offered again.
update public.member_reward_items set active = false where key = 'homepage-customize' and active;
alter table public.member_reward_items
  add constraint member_reward_items_homepage_customize_retired
  check (key <> 'homepage-customize' or not active);
comment on constraint member_reward_items_homepage_customize_retired on public.member_reward_items is
  '#13183: the homepage-customize reward is retired (owner, Dec 8, 2026, pick 11): rearranging Home is free for everyone. Its rows, grants and points history stay.';

notify pgrst, 'reload schema';

commit;

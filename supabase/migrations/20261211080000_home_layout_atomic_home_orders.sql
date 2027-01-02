-- Ledger 1606 and 1611, refs #13183: merge each Home's intent against the
-- caller's current server row. Two tabs never send each other's cached keys;
-- cards absent during the initial read keep their saved places. The existing
-- whole-surface RPCs remain compatible with earlier clients.
begin;
set local lock_timeout = '5s';
set local search_path = pg_catalog;

create function public.set_my_home_layout_for_home(p_surface text, p_home text, p_order text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  saved_order text[];
  own_order text[];
  other_order text[];
  merged_order text[];
  next_order text[];
  own_pattern text;
  item text;
  previous_item text;
  insert_at integer;
  room integer;
begin
  -- Keep the existing lifecycle lock order before authentication reads.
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
  if p_home is null or p_home not in ('member', 'steward', 'coordinator', 'advisor', 'vp', 'admin') then
    raise exception 'unknown home' using errcode = '22023';
  end if;
  own_pattern := case when p_home = 'member'
    then '^(steward|coordinator|advisor|vp|admin)-home-'
    else '^' || p_home || '-home-' end;
  -- NULL is the explicit per-Home Reset. Empty or malformed saved orders
  -- remain invalid, as in the legacy whole-surface setter.
  if p_order is not null and (
    not private.member_home_layout_order_valid(p_order)
    or exists (select 1 from pg_catalog.unnest(p_order) k
      where (k ~ own_pattern) = (p_home = 'member'))
  ) then
    raise exception 'home card order invalid' using errcode = '22023';
  end if;
  -- FOR UPDATE cannot lock an absent first row. Serialize even the first
  -- two Home saves for this caller/surface before reading and upserting.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'home-layout:' || (select auth.uid())::text || ':' || p_surface, 509));
  select l.card_order into saved_order from private.member_home_layouts l
    where l.user_id = (select auth.uid()) and l.surface = p_surface for update;
  select coalesce(pg_catalog.array_agg(k order by pos) filter (
      where (k ~ own_pattern) <> (p_home = 'member')), '{}'::text[]),
    coalesce(pg_catalog.array_agg(k order by pos) filter (
      where (k ~ own_pattern) = (p_home = 'member')), '{}'::text[])
    into own_order, other_order
    from pg_catalog.unnest(saved_order) with ordinality keys(k, pos);
  -- Normalize SQL callers' array bounds before positional insertion.
  select coalesce(pg_catalog.array_agg(k order by pos), '{}'::text[]) into next_order
    from pg_catalog.unnest(p_order) with ordinality keys(k, pos);
  if p_order is not null then
    -- Keep an absent own-Home card after its nearest saved predecessor.
    -- A leading absent block stays first, including chains of absent cards.
    for idx in 1..pg_catalog.cardinality(own_order) loop
      item := own_order[idx];
      if item = any(next_order) then continue; end if;
      previous_item := null;
      if idx > 1 then
        for earlier in reverse (idx - 1)..1 loop
          if own_order[earlier] = any(next_order) then
            previous_item := own_order[earlier];
            exit;
          end if;
        end loop;
      end if;
      insert_at := coalesce(pg_catalog.array_position(next_order, previous_item), 0);
      next_order := coalesce(next_order[1:insert_at], '{}'::text[]) || array[item]
        || coalesce(next_order[insert_at + 1:pg_catalog.cardinality(next_order)], '{}'::text[]);
    end loop;
    if not private.member_home_layout_order_valid(next_order) then
      raise exception 'home card order invalid' using errcode = '22023';
    end if;
  end if;
  -- Preserve the existing 40-key policy: when space runs out, the other
  -- Homes' oldest keys give way, never this Home's own retained cards.
  room := 40 - pg_catalog.cardinality(next_order);
  select coalesce(pg_catalog.array_agg(k order by pos), '{}'::text[]) into other_order
    from pg_catalog.unnest(other_order) with ordinality keys(k, pos)
    where pos > pg_catalog.cardinality(other_order) - room;
  merged_order := other_order || next_order;
  if pg_catalog.cardinality(merged_order) = 0 then
    delete from private.member_home_layouts
      where user_id = (select auth.uid()) and surface = p_surface;
    return pg_catalog.jsonb_build_object('order', null, 'customized', false);
  end if;
  insert into private.member_home_layouts(user_id, surface, card_order, updated_at, last_opened_at, simple_form_offered_at)
    values ((select auth.uid()), p_surface, merged_order, pg_catalog.now(), pg_catalog.now(), null)
    on conflict (user_id, surface) do update
      set card_order = excluded.card_order, updated_at = excluded.updated_at,
          last_opened_at = excluded.last_opened_at, simple_form_offered_at = null;
  return pg_catalog.jsonb_build_object('order', pg_catalog.to_jsonb(merged_order), 'customized', true);
end;
$function$;

revoke all on function public.set_my_home_layout_for_home(text, text, text[]) from public, anon, authenticated, service_role;
grant execute on function public.set_my_home_layout_for_home(text, text, text[]) to authenticated;
comment on function public.set_my_home_layout_for_home(text, text, text[]) is
  '#13183, ledger1606/1611: atomically merges the caller''s own named Home into their surface order, preserving absent cards. NULL order resets only that Home. Same MFA, full-session and 40-key boundary as the existing setter.';
notify pgrst, 'reload schema';
commit;

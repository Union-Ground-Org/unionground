-- Rollback for supabase/migrations/20261221067057_joined_lists_ask_who_is_calling_first.sql (#16236).
-- It puts the three functions back word for word. Whether they refuse a caller
-- while their table is empty depends on the query plan again.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.get_my_appointments()', 'ed27e9446bdea4a819a4884b6d0b1cb9'),
    ('public.list_steward_appointments(text,timestamptz,uuid,integer)', '87faf2a11ad36b8ca46841d958c5e93d'),
    ('public.get_admin_reward_queue()', '287808cef96fc57221861aadda04e3f0')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'joined list function changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.get_my_appointments() returns jsonb
language sql stable security definer set search_path = '' as $function$
  select coalesce(pg_catalog.jsonb_agg(
    row.value || pg_catalog.jsonb_build_object('place', a.place)
      || pg_catalog.jsonb_build_object('timeZone', private.record_time_zone(null, a.chapter_id))
    order by row.ordinality), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(
    public.get_my_appointments_without_place_legacy()) with ordinality row(value, ordinality)
  join public.member_appointments a on a.id = (row.value->>'id')::uuid
$function$;

create or replace function public.list_steward_appointments(
  p_scope text default 'upcoming', p_after_starts timestamptz default null,
  p_after_id uuid default null, p_limit integer default 50
) returns table (
  id uuid, member_name text, appointment_type text, duration_minutes integer,
  starts_at timestamptz, ends_at timestamptz, status text,
  reason_category text, routed_via text, place text, total_count bigint
)
language sql stable security definer set search_path = '' as $function$
  -- The non-executable callee enforces member_has_role(array['steward']) and
  -- p_scope is null or p_scope not in ('upcoming', 'recent') before rows exist.
  select old.id, old.member_name, old.appointment_type, old.duration_minutes,
    old.starts_at, old.ends_at, old.status, old.reason_category, old.routed_via,
    a.place, old.total_count
  from public.list_steward_appointments_without_place_legacy(
    p_scope, p_after_starts, p_after_id, p_limit) old
  join public.member_appointments a on a.id = old.id
  order by
    case when p_scope = 'upcoming' then old.starts_at end asc,
    case when p_scope = 'upcoming' then old.id end asc,
    case when p_scope = 'recent' then old.starts_at end desc,
    case when p_scope = 'recent' then old.id end desc
$function$;

create or replace function public.get_admin_reward_queue() returns jsonb
language sql stable security definer set search_path = '' as $function$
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

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'public' and s.table_name = '' and s.object_name in (
  'get_my_appointments()',
  'list_steward_appointments(p_scope text, p_after_starts timestamp with time zone, p_after_id uuid, p_limit integer)',
  'get_admin_reward_queue()')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;

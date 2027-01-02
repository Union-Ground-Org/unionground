-- Joined lists ask who is calling first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.get_my_appointments()', 'c7360075944c1997d7ac5b9b8c22cfa2'),
    ('public.list_steward_appointments(text,timestamptz,uuid,integer)', 'dc4c87ad3b29992680894d3ef234432c'),
    ('public.get_admin_reward_queue()', '2bf525d3feae661ad2043ac08d1eca93')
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
language plpgsql stable security definer set search_path = '' as $function$
declare
  answer jsonb;
begin
  -- Asks who is calling, and refuses, before this function reads a table.
  answer := public.get_my_appointments_without_place_legacy();
  return (
    select coalesce(pg_catalog.jsonb_agg(
      row.value || pg_catalog.jsonb_build_object('place', a.place)
        || pg_catalog.jsonb_build_object('timeZone', private.record_time_zone(null, a.chapter_id))
      order by row.ordinality), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(answer) with ordinality row(value, ordinality)
    join public.member_appointments a on a.id = (row.value->>'id')::uuid);
end;
$function$;

create or replace function public.list_steward_appointments(
  p_scope text default 'upcoming', p_after_starts timestamptz default null,
  p_after_id uuid default null, p_limit integer default 50
) returns table (
  id uuid, member_name text, appointment_type text, duration_minutes integer,
  starts_at timestamptz, ends_at timestamptz, status text,
  reason_category text, routed_via text, place text, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $function$
declare
  entry record;
begin
  -- The guarded function asks who is calling, and refuses, before this one
  -- reads a table. A page has at most 100 rows; each brings its place by key.
  for entry in
    select listed.*
    from public.list_steward_appointments_without_place_legacy(
      p_scope, p_after_starts, p_after_id, p_limit) listed
    order by
      case when p_scope = 'upcoming' then listed.starts_at end asc,
      case when p_scope = 'upcoming' then listed.id end asc,
      case when p_scope = 'recent' then listed.starts_at end desc,
      case when p_scope = 'recent' then listed.id end desc
  loop
    return query
    select entry.id, entry.member_name, entry.appointment_type, entry.duration_minutes,
      entry.starts_at, entry.ends_at, entry.status, entry.reason_category, entry.routed_via,
      a.place, entry.total_count
    from public.member_appointments a
    where a.id = entry.id;
  end loop;
end;
$function$;

create or replace function public.get_admin_reward_queue() returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare
  answer jsonb;
begin
  -- Asks who is calling, and refuses, before this function reads a table.
  answer := public.get_admin_reward_queue_without_shipping_legacy();
  return (
    select coalesce(pg_catalog.jsonb_agg(row.value || pg_catalog.jsonb_build_object(
      'pointsSpent', g.points_spent,
      'shippingAddress', g.shipping_address,
      'shippingCarrier', g.shipping_carrier,
      'trackingNumber', g.tracking_number,
      'shippedAt', g.shipped_at,
      'deliveredAt', g.delivered_at
    ) order by row.ordinality), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(answer) with ordinality row(value, ordinality)
    join public.member_reward_grants g
      on g.id = (row.value ->> 'id')::uuid
     and g.organization_id = private.current_member_organization());
end;
$function$;

-- Only the lifecycle receipts of the functions replaced here.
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

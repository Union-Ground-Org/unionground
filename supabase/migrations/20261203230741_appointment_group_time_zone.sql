-- Return the saved appointment's owning chapter clock. The authenticated,
-- self-only reader and its existing ordering and grants remain in place.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.get_my_appointments()'::pg_catalog.regprocedure) is distinct from '062a3eaf8c52de950d1175fa7b5eb90e' then
    raise exception 'unreviewed get_my_appointments predecessor' using errcode = '55000';
  end if;
end
$predecessor$;

create or replace function public.get_my_appointments() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(
    row.value || pg_catalog.jsonb_build_object('place', a.place)
      || pg_catalog.jsonb_build_object('timeZone', private.record_time_zone(null, a.chapter_id))
    order by row.ordinality), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(
    public.get_my_appointments_without_place_legacy()) with ordinality row(value, ordinality)
  join public.member_appointments a on a.id = (row.value->>'id')::uuid
$$;

notify pgrst, 'reload schema';
commit;

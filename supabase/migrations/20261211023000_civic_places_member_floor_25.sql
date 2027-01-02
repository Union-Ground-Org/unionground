-- #13852: the officer place picker withholds locations below 25 visible
-- chapter members. Keep manual place entry and every authorization/archive
-- boundary unchanged. Placeholder stamp: the maintainers supplies the final stamp.
begin;
set local lock_timeout = '5s';

create or replace function public.civic_member_place_counts(p_org text)
returns table (geoid text, kind text, name text, state text, members bigint, entered_by text,
               officials bigint, own_jurisdiction_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  return query
  with visible_members as materialized (
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('admin') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('vp') member(user_id)
)
  select place.geoid, place.kind, place.name, place.state,
         count(distinct user_place.user_id),
         (select public.civic_org_display_name(entry.org_id)
            from public.civic_local_jurisdictions entry
           where entry.place_geoid = place.geoid and entry.archived_at is null
             and (entry.org_id = p_org or entry.shared)
           order by (entry.org_id = p_org) desc, entry.reviewed_at desc
           limit 1),
         (select count(*)
            from public.civic_local_officials official
            join public.civic_local_jurisdictions entry on entry.id = official.jurisdiction_id
           where entry.place_geoid = place.geoid and official.is_current
             and official.archived_at is null and entry.archived_at is null
             and (entry.org_id = p_org or entry.shared)),
         (select entry.id
            from public.civic_local_jurisdictions entry
           where entry.place_geoid = place.geoid and entry.org_id = p_org and entry.archived_at is null)
  from public.civic_user_places user_place
  join public.civic_places place on place.geoid = user_place.geoid
  where user_place.user_id in (select public.civic_org_member_ids(p_org))
    and user_place.user_id in (select user_id from visible_members)
  group by place.geoid, place.kind, place.name, place.state
  -- A place with fewer than 25 members is left out entirely: returning the
  -- place while hiding its count would still say where a small group of members lives.
  having count(distinct user_place.user_id) >= 25
  order by count(distinct user_place.user_id) desc, place.name;
end;
$function$;

comment on function public.civic_member_place_counts(text) is
  'Officer place picker: only places shared by at least 25 distinct visible chapter members (#13852); no row or metadata below the floor. Manual place entry remains available.';

commit;

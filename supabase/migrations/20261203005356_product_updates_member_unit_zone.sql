-- #9530: Product updates use the viewer's own unit clock when one unit applies.
-- Return only that clock and its chapter, with the existing group-zone read.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function public.get_group_time_zones()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  viewer uuid := (select auth.uid());
  org uuid;
  chapter text;
  member_units uuid[];
  payload jsonb;
begin
  if (select auth.uid()) is null or not (select private.mfa_satisfied()) then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.current_mobile_staff_organization();
  if org is null then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  if not private.group_time_zones_released(org) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;

  payload := private.group_time_zones_payload(org);
  -- A profile's selected chapter alone does not prove active membership.
  select c.id into chapter
    from public.chapters c
    join public.member_chapter_memberships m on m.chapter_id = c.id
   where c.id = private.current_member_chapter()
     and c.organization_id = org
     and m.user_id = viewer and m.status = 'active';
  if chapter is null then return payload; end if;

  select pg_catalog.array_agg(unit.id) into member_units
    from (
      select u.id from private.chapter_units u
       where u.organization_id = org and u.chapter_id = chapter
         and private.chapter_unit_has_member(u.id, chapter, viewer)
      limit 2
    ) unit;
  -- With no unit, or multiple units and no selected unit, use the chapter.
  if pg_catalog.cardinality(member_units) = 1 then
    return payload || pg_catalog.jsonb_build_object('memberClock',
      pg_catalog.jsonb_build_object('chapterId', chapter,
        'timeZone', private.group_time_zone(org, chapter, member_units[1])));
  end if;
  return payload;
end;
$function$;

comment on function public.get_group_time_zones() is
  'Returns the signed-in caller''s organization zones after the two-step check. If one unit applies in their active chapter, memberClock carries its resolved zone and chapter, with no member or unit ID. While group zones are held it returns only released:false.';

commit;

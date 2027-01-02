begin;

-- #11599: the same staff who can assign a Coordination participant can find
-- active members of their own organization by name. Return no contact data.
create function private.search_organization_coordination_members(p_organization_id uuid, p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  organization uuid := private.current_member_organization();
  needle text := pg_catalog.btrim(coalesce(p_query, ''));
begin
  if (select auth.uid()) is null
    or organization is null
    or organization is distinct from p_organization_id
    or not private.mfa_satisfied()
    or not private.organization_coordination_is_staff(organization) then
    raise exception 'organization assignment role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) not between 2 and 100 then
    raise exception 'query must be 2 to 100 characters' using errcode = '22023';
  end if;

  return (
    with candidates as materialized (
      select profile.id, profile.full_name, profile.chapter_id
      from public.organization_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      where membership.organization_id = organization
        and membership.status = 'active'
        and pg_catalog.strpos(pg_catalog.lower(profile.full_name), pg_catalog.lower(needle)) > 0
      order by profile.full_name, profile.id
      limit 21
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'userId', candidate.id, 'name', candidate.full_name, 'chapterName', chapter.name
          ) order by candidate.full_name, candidate.id
        )
        from (select * from candidates order by full_name, id limit 20) candidate
        left join lateral (
          select c.name
          from public.member_chapter_memberships membership
          join public.chapters c on c.id = membership.chapter_id and c.organization_id = organization
          where membership.user_id = candidate.id and membership.status = 'active'
          order by (c.id = candidate.chapter_id) desc nulls last, c.order_index, c.id
          limit 1
        ) chapter on true
      ), '[]'::jsonb),
      'hasMore', (select count(*) > 20 from candidates)
    )
  );
end;
$function$;

revoke all on function private.search_organization_coordination_members(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.search_organization_coordination_members(uuid, text) to authenticated;

create function public.search_organization_coordination_members(p_organization_id uuid, p_query text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.search_organization_coordination_members(p_organization_id, p_query);
$function$;

revoke all on function public.search_organization_coordination_members(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.search_organization_coordination_members(uuid, text) to authenticated;

commit;

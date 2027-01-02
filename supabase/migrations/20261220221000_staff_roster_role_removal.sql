-- #15296: only the Admin staff roster. The Region delegation setter stays
-- callable exactly as before by the website and both released apps.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

create function public.preview_roster_role_removal(p_user_id uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  org uuid;
  state jsonb;
begin
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or (select auth.jwt()->>'role') is distinct from 'authenticated'
      or private.mfa_satisfied() is not true or p_user_id is null
      or p_role is null or p_role not in ('steward','regional_rep') then
    raise exception 'organization admin required' using errcode='42501';
  end if;
  perform private.lock_case_graph_read();
  org := private.current_mobile_staff_organization();
  if org is null or private.has_organization_role(org,array['admin']) is not true then
    raise exception 'organization admin required' using errcode='42501';
  end if;
  if p_role='regional_rep' then
    perform private.require_region_manager(org,p_role);
    if p_user_id=(select auth.uid()) then
      raise exception 'another active member required' using errcode='42501';
    end if;
  end if;

  -- The mixed roster cannot prove an organization grant exists. Scope by
  -- its exact key. Do not include independent chapter grants or assignments.
  with recursive affected as (
    select g.id, g.name, g.parent_id, g.kind, g.chapter_id, g.unit_id
    from private.organization_group_steward_roots a
    join private.organization_groups g on g.organization_id=a.organization_id and g.id=a.group_id
    where a.organization_id=org and a.user_id=p_user_id and a.role=p_role
    union
    select g.id, g.name, g.parent_id, g.kind, g.chapter_id, g.unit_id
    from affected parent
    join private.organization_groups g on g.organization_id=org and g.parent_id=parent.id
  )
  select pg_catalog.jsonb_build_object(
    'organizationId',r.organization_id,'organizationName',o.name,
    'userId',r.user_id,'fullName',p.full_name,'memberSince',p.member_since,
    'role',r.role,'grantedAt',r.granted_at,
    'units',coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'chapterId',a.chapter_id,'chapterName',c.name,'unitId',a.unit_id,
        'unitName',u.name,'legacy',a.legacy_chapter_coverage,
        'legacyUnits',case when a.legacy_chapter_coverage then (
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',lu.id,'name',lu.name) order by lu.id)
          from private.chapter_units lu
          where lu.organization_id=a.organization_id and lu.chapter_id=a.chapter_id
        ) else '[]'::jsonb end) order by a.chapter_id,a.unit_id)
      from private.organization_steward_unit_assignments a
      join public.chapters c on c.id=a.chapter_id and c.organization_id=a.organization_id
      join private.chapter_units u on u.id=a.unit_id and u.chapter_id=a.chapter_id and u.organization_id=a.organization_id
      where a.organization_id=org and a.user_id=p_user_id and a.role=p_role
    ),'[]'::jsonb),
    'groups',coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'groupId',g.id,'name',g.name,'kind',g.kind,'parentId',g.parent_id,'parentName',parent.name,
        'chapterId',g.chapter_id,'unitId',g.unit_id,
        'assigned',exists(select 1 from private.organization_group_steward_roots root
           where root.organization_id=org and root.user_id=p_user_id and root.role=p_role and root.group_id=g.id)
      ) order by g.id)
      from affected g left join private.organization_groups parent on parent.organization_id=org and parent.id=g.parent_id
    ),'[]'::jsonb)
  ) into state
  from public.organization_role_grants r
  join public.organizations o on o.id=r.organization_id
  join public.organization_memberships m on m.organization_id=r.organization_id and m.user_id=r.user_id
  join public.member_profiles p on p.id=r.user_id
  where r.organization_id=org and r.user_id=p_user_id and r.role=p_role and m.status='active';
  if state is null then
    raise exception 'no active organization grant' using errcode='PT409', detail='roster:no_grant';
  end if;
  return state || pg_catalog.jsonb_build_object('fingerprint',
    pg_catalog.encode(extensions.digest(state::text,'sha256'),'hex'));
end;
$function$;
revoke all on function public.preview_roster_role_removal(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.preview_roster_role_removal(uuid,text) to authenticated;

create function public.remove_previewed_roster_role(p_user_id uuid,p_role text,p_expected text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  org uuid;
  reviewed jsonb;
  result jsonb;
begin
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
  perform private.member_pin_require_full_session();
  org := private.current_mobile_staff_organization();
  if org is null or private.mfa_satisfied() is not true
      or private.has_organization_role(org,array['admin']) is not true then
    raise exception 'organization admin required' using errcode='42501';
  end if;
  -- Same lock order as the role, group and unit writers. Re-read after a
  -- competing writer commits. Keep both locks through the audited setter.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || org::text,509));
  reviewed := public.preview_roster_role_removal(p_user_id,p_role);
  if p_expected is null or reviewed->>'fingerprint' is distinct from p_expected
      or reviewed->>'organizationId' is distinct from org::text then
    raise exception 'review assignments again' using errcode='PT409', detail='roster:preview_again';
  end if;
  result := public.set_member_organization_role(p_user_id,p_role,false);
  if result->>'changed' is distinct from 'true' or result->>'organizationId' is distinct from org::text then
    raise exception 'review assignments again' using errcode='PT409', detail='roster:preview_again';
  end if;
  return result;
end;
$function$;
revoke all on function public.remove_previewed_roster_role(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.remove_previewed_roster_role(uuid,text,text) to authenticated;

commit;

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- #9828: additive name projection. No change to the existing award row scope,
-- ordering, recipient chooser, owner, EXECUTE grants, or private tables.
do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure('public.get_free_cosmetics(uuid,text)')
  )) is distinct from 'cb766e451a96a555a2530cdd308f9af6' then
    raise exception 'unreviewed predecessor: public.get_free_cosmetics(uuid,text)' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.get_free_cosmetics(p_organization_id uuid, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; caller uuid := auth.uid(); can_grant boolean; result jsonb;
  directory_chapter text;
  can_read_directory boolean := false;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  org := private.free_cosmetic_context();
  if org is distinct from p_organization_id then raise exception 'organization changed' using errcode='42501'; end if;
  can_grant := private.has_organization_role(org,array['admin']);
  -- A cosmetic history row alone does not authorize the actor's identity.
  -- Match get_admin_member_directory's organization, chapter and role checks.
  if private.current_member_organization() = org and not private.member_pin_session_restricted() then
    directory_chapter := private.current_member_chapter();
    can_read_directory := directory_chapter is not null
      and (can_grant or private.member_has_chapter_role(directory_chapter, array['admin'])
        or private.member_directory_officer(org, directory_chapter));
  end if;
  select jsonb_build_object('organizationId',org,'canGrant',can_grant,
    'items',coalesce((select jsonb_agg(jsonb_build_object('key',c.key,'kind',c.kind,
      'labelEn',c.label_en,'labelEs',c.label_es,'earned',a.id is not null,
      'selected',s.item_key=c.key) order by c.kind,c.key)
      from private.free_cosmetic_catalog c
      left join private.free_cosmetic_awards a on a.item_key=c.key and a.organization_id=org and a.user_id=caller
      left join private.free_cosmetic_selections s on s.item_key=c.key and s.organization_id=org and s.user_id=caller
      where c.retired_at is null),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h."createdAt" desc,h.id) from (
      select a.id,a.user_id as "userId",a.item_key as "itemKey",a.granted_by as "grantedBy",
        a.source,a.reason,a.created_at as "createdAt",p.full_name as "memberName",
        case when can_read_directory and a.source = 'admin' then (
          select nullif(pg_catalog.btrim(g.full_name), '')
          from public.member_profiles g
          where g.id = a.granted_by
            and exists (
              select 1 from public.organization_memberships gm
              where gm.user_id = g.id and gm.organization_id = org
                and gm.status = 'active' and gm.revoked_at is null
            )
            and exists (
              select 1 from public.member_chapter_memberships cm
              join public.chapters gc on gc.id = cm.chapter_id and gc.organization_id = org
              where cm.user_id = g.id and cm.status = 'active'
                and (can_grant or gc.id = directory_chapter)
            )
        ) end as "grantorDisplayName"
      from private.free_cosmetic_awards a left join public.member_profiles p on p.id=a.user_id
      where a.organization_id=org and (a.user_id=caller or can_grant)
      order by a.created_at desc,a.id limit 100) h),'[]'::jsonb),
    'recipients',case when can_grant then coalesce((select jsonb_agg(to_jsonb(r) order by r.name,r.id) from (
      select m.user_id as id,coalesce(nullif(p.full_name,''),'Member') as name
      from public.organization_memberships m left join public.member_profiles p on p.id=m.user_id
      where m.organization_id=org and m.status='active' and m.revoked_at is null
        and (coalesce(p.full_name,'') ilike '%' || left(coalesce(p_search,''),100) || '%')
      order by name,m.user_id limit 100) r),'[]'::jsonb) else '[]'::jsonb end) into result;
  return result;
end;
$function$;

commit;

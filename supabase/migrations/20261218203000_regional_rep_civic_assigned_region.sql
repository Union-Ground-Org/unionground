-- #14654: a Regional rep manages Civic only in the chapters its assigned
-- region covers (project decision), and the region assignment function takes
-- only the Regional rep role (final review of #14564, r9o1). Every function
-- below is redefined from its catalog definition at current Main.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessors$
begin

  if md5(pg_get_functiondef('public.civic_is_org_officer(text)'::regprocedure)) is distinct from 'a60ec4854fbbfe423ea7d201ce26bdb7' then
    raise exception 'unreviewed predecessor: public.civic_is_org_officer(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_campaign_stats_for_org(text)'::regprocedure)) is distinct from '291f9135d8fc8d747e166152c9524092' then
    raise exception 'unreviewed predecessor: public.civic_campaign_stats_for_org(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_member_officials_for_org(text)'::regprocedure)) is distinct from '9259cace4047bb7b8b4a86b225b87bc5' then
    raise exception 'unreviewed predecessor: public.civic_member_officials_for_org(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.civic_member_place_counts(text)'::regprocedure)) is distinct from '73c86decb58ba2b08c4679a5a2b10c75' then
    raise exception 'unreviewed predecessor: public.civic_member_place_counts(text)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)'::regprocedure)) is distinct from '6d763d100240cddb2258713e298ace06' then
    raise exception 'unreviewed predecessor: public.set_organization_group_role_anchor(uuid, uuid, text, uuid, boolean)' using errcode='55000';
  end if;

  if md5(pg_get_functiondef('private.regional_group_covers(uuid, uuid)'::regprocedure)) is distinct from 'ae313b81f493522e725f2c2a9205fcf6' then
    raise exception 'unreviewed predecessor: private.regional_group_covers(uuid, uuid)' using errcode='55000';
  end if;

end;
$predecessors$;

-- The officer check is the one seam every Civic write uses: the officer
-- policies on campaigns, grades and local places, the local officials'
-- jurisdiction check, the archive and restore functions, the bill request,
-- the flag functions and the website's photo copy all call it, and
-- civic_my_orgs lists a chapter as 'officer' only when it is true.
CREATE OR REPLACE FUNCTION public.civic_is_org_officer(p_org text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_org is not null
    and (select private.mfa_satisfied())
    -- The host tenant rule (private.current_member_organization): a chapter
    -- counts only while its organization is active and the caller's
    -- organization membership is active. A suspended or archived organization
    -- takes its chapters' civic access with it.
    and exists (
      select 1
      from public.chapters chapter
      join public.organizations organization
        on organization.id = chapter.organization_id
       and organization.status = 'active'
      join public.organization_memberships organization_membership
        on organization_membership.organization_id = organization.id
       and organization_membership.user_id = (select auth.uid())
       and organization_membership.status = 'active'
      where chapter.id = p_org
    )
    and exists (
      select 1
      from public.chapters target_chapter
      where target_chapter.id = p_org
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_mobile_staff_organization())
            and private.has_organization_role(target_chapter.organization_id,
              array['vp', 'admin']::text[])
          )
          or private.member_has_chapter_staff_grant(target_chapter.id,
            array['vp', 'admin']::text[])
          -- #14654 (owner pick 6A): a Regional rep is a Civic officer only
          -- for a chapter its assigned region covers. Neither an organization
          -- Regional rep grant nor a chapter-level one reaches a chapter by
          -- itself; a grant with no assigned region gives no Civic officer
          -- reach (#14659, owner pick 12A).
          or private.regional_chapter_covers(target_chapter.organization_id, target_chapter.id)
        )
    );
$function$;

CREATE OR REPLACE FUNCTION public.civic_campaign_stats_for_org(p_org text)
 RETURNS TABLE(campaign_id uuid, messages_sent bigint, messages_drafted bigint, members_participating bigint, officials_contacted bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (select private.mfa_satisfied()) or not public.civic_is_org_officer(p_org) then
    raise exception 'officers only' using errcode = '42501';
  end if;
  if not private.chapter_belongs_to_union(p_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  return query
    with visible_members as materialized (
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('admin') member(user_id)
    union select member.user_id from private.staff_visible_member_ids('vp') member(user_id)
    -- #14556 (3B), #14654 (owner pick 6A): a Regional rep reads the members
    -- of a chapter its assigned region covers and no other chapter's. A
    -- chapter-level Regional rep grant with no assigned region reads none
    -- (#14659, owner pick 12A), matching civic_is_org_officer.
    union select member.user_id from public.civic_org_member_ids(p_org) member(user_id)
     where private.regional_chapter_covers(
       (select chapter.organization_id from public.chapters chapter where chapter.id = p_org), p_org)
)
    select campaign.id,
      pg_catalog.count(message.id) filter (where message.status = 'sent'),
      pg_catalog.count(message.id) filter (where message.status = 'drafted'),
      pg_catalog.count(distinct message.user_id) filter (where message.status = 'sent'),
      pg_catalog.count(distinct message.official_key) filter (where message.status = 'sent')
    from public.civic_campaigns campaign
    left join public.civic_member_messages message
      on message.campaign_id = campaign.id
     and message.user_id in (select user_id from visible_members)
    where campaign.org_id = p_org
    group by campaign.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.civic_member_officials_for_org(p_org text)
 RETURNS TABLE(official_key text, full_name text, office text, party text, state text, district_name text, level_rank integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- #14556 (3B), #14654 (owner pick 6A): a Regional rep reads the members
    -- of a chapter its assigned region covers and no other chapter's. A
    -- chapter-level Regional rep grant with no assigned region reads none
    -- (#14659, owner pick 12A), matching civic_is_org_officer.
    union select member.user_id from public.civic_org_member_ids(p_org) member(user_id)
     where private.regional_chapter_covers(
       (select chapter.organization_id from public.chapters chapter where chapter.id = p_org), p_org)
), eligible as (
    -- Only officials that at least three of the chapter's members share: a
    -- row's presence must not point at the district of one or two members.
    select k.official_key
    from public.civic_member_officials_keyed k
    where k.user_id in (select public.civic_org_member_ids(p_org))
      and k.user_id in (select user_id from visible_members)
      and k.official_key is not null
    group by k.official_key
    having count(distinct k.user_id) >= 3
  )
  select distinct on (o.official_key)
         o.official_key, o.full_name, o.office, o.party, o.state, o.district_name, o.level_rank
  from public.civic_member_officials_keyed o
  join eligible on eligible.official_key = o.official_key
  where o.user_id in (select public.civic_org_member_ids(p_org))
      and o.user_id in (select user_id from visible_members)
  order by o.official_key, o.resolved_at desc nulls last;
end;
$function$;

CREATE OR REPLACE FUNCTION public.civic_member_place_counts(p_org text)
 RETURNS TABLE(geoid text, kind text, name text, state text, members bigint, entered_by text, officials bigint, own_jurisdiction_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- #14556 (3B), #14654 (owner pick 6A): a Regional rep reads the members
    -- of a chapter its assigned region covers and no other chapter's. A
    -- chapter-level Regional rep grant with no assigned region reads none
    -- (#14659, owner pick 12A), matching civic_is_org_officer.
    union select member.user_id from public.civic_org_member_ids(p_org) member(user_id)
     where private.regional_chapter_covers(
       (select chapter.organization_id from public.chapters chapter where chapter.id = p_org), p_org)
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

CREATE OR REPLACE FUNCTION public.set_organization_group_role_anchor(p_organization_id uuid, p_user_id uuid, p_role text, p_group_id uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed integer;
begin
  -- #14654 (r9o1): only the Regional rep role is assigned a region here. The
  -- steward, coordinator, advisor and President roles never were (the website
  -- sends only regional_rep), and a steward anchor would grant whole-chapter
  -- steward coverage around the unit-required steward rule. Removing an
  -- assignment still works for those roles (#14809 gate r1o4), so a row the
  -- 175000 version wrote can be cleaned up; only adding one is refused.
  if p_role is distinct from 'regional_rep' and p_enabled is distinct from false then
    raise exception 'Only the Regional rep role can be assigned a region. Nothing was changed.' using errcode='22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || p_organization_id::text,509));
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  if p_enabled is null or p_user_id=(select auth.uid()) or not exists (
    select 1 from public.organization_role_grants r
    join public.organization_memberships m using (organization_id,user_id)
    join private.organization_groups g on g.organization_id=r.organization_id
    where r.organization_id=p_organization_id and r.user_id=p_user_id and r.role=p_role
      and m.status='active' and g.id=p_group_id
      and (not p_enabled or (g.parent_id is not null and
        (p_role <> 'regional_rep' or (g.chapter_id is null and g.unit_id is null))))
  ) then raise exception 'active role and eligible group required' using errcode='42501'; end if;
  if p_enabled then
    insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id)
    values(p_organization_id,p_user_id,p_role,p_group_id) on conflict do nothing;
  else
    delete from private.organization_group_steward_roots
    where organization_id=p_organization_id and user_id=p_user_id and role=p_role and group_id=p_group_id;
  end if;
  get diagnostics changed = row_count;
  if changed>0 then
    perform private.mi1_write_tenant_audit(p_organization_id,'group_role_anchor_changed',
      jsonb_build_object('userId',p_user_id,'role',p_role,'entityType','group','entityId',p_group_id,
        'action',case when p_enabled then 'assign' else 'remove' end));
  end if;
  return jsonb_build_object('changed',changed>0);
end;
$function$;

-- #14809 gate r1o2: the region check resolves the caller's organization the
-- way the officer check always did (private.current_mobile_staff_organization:
-- the selected chapter's organization, or else the one active organization),
-- so a Regional rep whose profile has no chapter keeps its region's reach.
-- For a member with a chapter it is the same organization as before.
CREATE OR REPLACE FUNCTION private.regional_group_covers(p_org uuid, p_group uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive ancestors as (
    select id,parent_id from private.organization_groups where organization_id=p_org and id=p_group
    union
    select g.id,g.parent_id from ancestors a join private.organization_groups g
      on g.organization_id=p_org and g.id=a.parent_id
  )
  select coalesce(p_org=private.current_mobile_staff_organization()
    and private.has_organization_role(p_org,array['regional_rep'])
    and not private.member_pin_session_restricted()
    and private.mfa_satisfied() and (select auth.jwt()->>'aal')='aal2'
    and exists (
      select 1 from ancestors a
      join private.organization_group_steward_roots r on r.organization_id=p_org and r.group_id=a.id
      join public.organizations o on o.id=p_org and o.kind='union' and o.status='active'
      where r.user_id=(select auth.uid()) and r.role='regional_rep' and a.parent_id is not null
    ),false);
$function$;

-- civic_is_org_officer is in the lifecycle trigger dependency graph, and it
-- now brings the two region helpers it calls into that graph with it.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (schema_name,object_name) in (
  ('public','civic_is_org_officer(p_org text)'),
  ('private','regional_chapter_covers(p_org uuid, p_chapter text)'),
  ('private','regional_group_covers(p_org uuid, p_group uuid)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

commit;

-- BUG-UNIONGROUND-NAME-SEARCH-FOLLOWUPS-AFTER-16381-20261225 (#16383), first part.
-- An accent typed on its own has nothing left once the accents come off, so
-- thirteen searches took it for no search and listed everybody the person may see
-- anyway. The typed accent now stays in that one case, as the two intake
-- searches already do (20261221067170). No compared name has one, so it finds
-- nobody. A blank search still lists everybody.
-- get_group_placements compared names in its own way, which kept the vowel
-- points of Hebrew and Arabic. It now uses private.fold_for_search, the one
-- comparison (the product standards).
-- Each function is its newest text with only those lines changed: who may
-- search, who is found by a letter, limits, pages and order stay. No table,
-- grant, owner, comment or policy changes.
-- Rollback: supabase/rollback/20261221067242_name_searches_accent_typed_alone.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare
  changed text;
begin
  select reviewed.signature into changed
  from (values
    ('public.get_chapter_access_workspace(text,integer,integer,integer,text)', '28623b3c8649971f976c2ddff5a694e9'),
    ('public.get_free_cosmetics(uuid,text)', '13d23cca3a19153be956f99a9ef3d4f6'),
    ('public.list_chapter_finance_members(uuid,text,integer,text)', '8741ced8b18e5980f9b6ec5886b07d46'),
    ('public.list_legal_hold_conversations(text,integer)', 'ff7c66d29a0cf1024b1cfd24203de99a'),
    ('public.mi1_get_automation_scope_options(text,text,text,integer,integer)', '2e28dc87aaac60791f6fe5e57fbb72a4'),
    ('public.list_approved_member_forms(text,timestamp with time zone,uuid,integer)', '0708d52db141849bab88e36ae358bd85'),
    ('public.get_dues_workspace(text,text,date,uuid,integer,text)', 'a37cfd42ac1db41e809d27988dd5c176'),
    ('public.list_cross_chapter_peers(text,integer,integer)', 'ba5f5faa8cabeed3908ce4f8368d0f03'),
    ('public.list_member_handoffs_v2(text,text,timestamp with time zone,uuid,integer)', 'f3c2ed2d68f79fbed5d1cdc8f105ce62'),
    ('public.list_steward_conversations(text,text,timestamp with time zone,uuid,integer)', 'ac031a0a46767941c7d5f1cc9f2a57a5'),
    ('public.list_steward_forms(text,text,text,timestamp with time zone,uuid,integer)', '2e86f69bdd9dd0fc338b77fc528a7cf4'),
    ('public.list_steward_requests(text,text,text,timestamp with time zone,uuid,integer)', 'e02628a67184a5202ce0cacfc36e3a1b'),
    ('public.search_handoff_stewards(text)', '06559bf7e4ca8b41c6043d8a6732a844'),
    ('public.get_group_placements(text,uuid,uuid,text,integer,integer)', 'a12823977c57352a7dbbef7807a0e9a0')
  ) reviewed(signature, body_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(reviewed.signature)
  where pg_catalog.md5(p.prosrc) is distinct from reviewed.body_md5
  order by 1 limit 1;
  if changed is not null then
    raise exception 'name search is not the reviewed text: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.get_chapter_access_workspace(p_chapter text, p_member_page integer DEFAULT 0, p_unit_page integer DEFAULT 0, p_committee_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- #14661 (owner pick 1A, project decision): an Advisor in reach
  -- (private.advisor_reaches_chapter) opens the panel too, to give and remove
  -- Steward, Grievance coordinator and Advisor from the Advisor desk.
  if not private.mfa_satisfied() or not (private.chapter_access_leadership(p_chapter) or private.advisor_reaches_chapter(p_chapter)) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  if p_member_page is null or p_unit_page is null or p_committee_page is null
    or p_member_page not between 0 and 10000 or p_unit_page not between 0 and 10000 or p_committee_page not between 0 and 10000
    or pg_catalog.char_length(coalesce(p_query,''))>120 then raise exception 'invalid access page' using errcode='22023'; end if;
  return (with members as materialized (
    select m.user_id,p.full_name from public.member_chapter_memberships m join public.member_profiles p on p.id=m.user_id
    join public.organization_memberships om on om.user_id=m.user_id and om.organization_id=private.current_member_organization() and om.status='active'
    where m.chapter_id=p_chapter and m.status='active' and (coalesce(p_query,'')='' or private.fold_for_search(p.full_name) like '%'||(select case when pg_catalog.btrim(private.fold_for_search(p_query))='' then p_query else private.fold_for_search(p_query) end)||'%')
    order by m.user_id limit 31 offset p_member_page*30
  ), visible_members as materialized (select * from members order by user_id limit 30),
  units as materialized (select * from private.chapter_units where chapter_id=p_chapter order by id limit 31 offset p_unit_page*30),
  committees as materialized (select * from private.chapter_committees where chapter_id=p_chapter order by id limit 31 offset p_committee_page*30),
  organization_stewards as materialized (select s.*,profile.full_name from private.organization_steward_unit_assignments s join public.member_profiles profile on profile.id=s.user_id where s.chapter_id=p_chapter and s.organization_id=private.current_member_organization() and (coalesce(p_query,'')='' or private.fold_for_search(profile.full_name) like '%'||(select case when pg_catalog.btrim(private.fold_for_search(p_query))='' then p_query else private.fold_for_search(p_query) end)||'%') order by s.user_id limit 31 offset p_member_page*30)
  select pg_catalog.jsonb_build_object(
    'chapterId',p_chapter,'memberPage',p_member_page,'unitPage',p_unit_page,'committeePage',p_committee_page,
    'grantableRoles',(select pg_catalog.jsonb_agg(role order by role) from (
      select distinct role from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')
        and private.chapter_access_leadership(p_chapter)
      union select value from pg_catalog.unnest(case when private.member_has_chapter_role(p_chapter,array['admin']) or private.has_organization_role(private.current_member_organization(),array['admin']) then array['steward','coordinator','advisor','admin','vp'] else array[]::text[] end) value
      -- #14661: the three roles an Advisor in reach gives (set_member_access_role, 20261218279000).
      union select value from pg_catalog.unnest(case when private.advisor_reaches_chapter(p_chapter) then array['steward','coordinator','advisor'] else array[]::text[] end) value) allowed),
    'hasMoreMembers',((select pg_catalog.count(*)>30 from members) or (select pg_catalog.count(*)>30 from organization_stewards)),
    'hasMoreUnits',(select pg_catalog.count(*)>30 from units),
    'hasMoreCommittees',(select pg_catalog.count(*)>30 from committees),
    'policy',coalesce((select pg_catalog.to_jsonb(p) from private.chapter_access_policies p where chapter_id=p_chapter),pg_catalog.jsonb_build_object('steward_grievances',false,'steward_breadth','chapter')),
    'roles',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',role,'capability',capability) order by role,capability) from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')),
    'settings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)) from private.chapter_role_settings s where s.chapter_id=p_chapter),'[]'::jsonb),
    'members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.user_id,'name',m.full_name) order by m.user_id) from visible_members m),'[]'::jsonb),
    'grants',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId',r.user_id,'role',r.role,'unitId',s.unit_id,'committeeId',s.committee_id,'legacyChapterCoverage',coalesce(s.legacy_chapter_coverage,false),
      'scopeName',coalesce((select name from private.chapter_units u where u.id=s.unit_id),(select name from private.chapter_committees c where c.id=s.committee_id))))
      from public.member_role_chapters r join visible_members m on m.user_id=r.user_id
      left join private.chapter_role_scopes s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role where r.chapter_id=p_chapter),'[]'::jsonb) || coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId',s.user_id,'name',s.full_name,'role','steward','unitId',s.unit_id,'committeeId',null,
      'legacyChapterCoverage',s.legacy_chapter_coverage,'organizationGrantBacked',true,
      'scopeName',(select name from private.chapter_units unit where unit.id=s.unit_id)) order by s.user_id)
      from (select * from organization_stewards order by user_id limit 30) s),'[]'::jsonb),
    -- #15832: everybody who holds a role in this chapter, whatever page or
    -- search of members is open: the first 200 by role and name, and how many.
    'holders',(with held as (
        select r.user_id,p.full_name,r.role::text as role,s.unit_id,s.committee_id,coalesce(s.legacy_chapter_coverage,false) as legacy,false as organization_backed
        from public.member_role_chapters r
        join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
        join public.member_profiles p on p.id=r.user_id
        join public.organization_memberships om on om.user_id=r.user_id and om.organization_id=private.current_member_organization() and om.status='active'
        left join private.chapter_role_scopes s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role
        where r.chapter_id=p_chapter
        union all
        select s.user_id,p.full_name,'steward',s.unit_id,null,s.legacy_chapter_coverage,true
        from private.organization_steward_unit_assignments s join public.member_profiles p on p.id=s.user_id
        where s.chapter_id=p_chapter and s.organization_id=private.current_member_organization()
      ), first as (select * from held order by role,pg_catalog.lower(full_name),user_id,organization_backed limit 200)
      select pg_catalog.jsonb_build_object('count',(select pg_catalog.count(*) from held),'rows',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId',f.user_id,'name',f.full_name,'role',f.role,'unitId',f.unit_id,'committeeId',f.committee_id,'legacyChapterCoverage',f.legacy,'organizationGrantBacked',f.organization_backed,
        'scopeName',coalesce((select name from private.chapter_units u where u.id=f.unit_id),(select name from private.chapter_committees c where c.id=f.committee_id)))
        order by f.role,pg_catalog.lower(f.full_name),f.user_id,f.organization_backed),'[]'::jsonb)) from first f),
    'units',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',u.id,'name',u.name,'isDefault',u.is_default,
      'members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_unit_member_ids(u.id,p_chapter) m(user_id) join visible_members v on v.user_id=m.user_id),'[]'::jsonb)) order by u.id)
      from (select * from units order by id limit 30) u),'[]'::jsonb),
    'committees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)||pg_catalog.jsonb_build_object('members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_committee_members m join visible_members v on v.user_id=m.user_id where m.committee_id=c.id),'[]'::jsonb)) order by c.id)
      from (select * from committees order by id limit 30) c),'[]'::jsonb)
  ));
end;
$function$;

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
  perform private.lock_case_graph_read();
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
    'points',private.free_cosmetic_points(caller,org),
    'items',coalesce((select jsonb_agg(jsonb_build_object('key',c.key,'kind',c.kind,
      'labelEn',c.label_en,'labelEs',c.label_es,'earned',a.id is not null,
      'selected',s.item_key=c.key,'price',pr.price_points,'websiteOnly',c.website_only) order by c.kind,c.key)
      from private.free_cosmetic_catalog c
      left join private.free_cosmetic_awards a on a.item_key=c.key and a.organization_id=org and a.user_id=caller
      left join private.free_cosmetic_selections s on s.item_key=c.key and s.organization_id=org and s.user_id=caller
      left join private.free_cosmetic_prices pr on pr.item_key=c.key and pr.organization_id=org
      where c.retired_at is null),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h."createdAt" desc,h.id) from (
      select a.id,a.user_id as "userId",a.item_key as "itemKey",a.granted_by as "grantedBy",
        a.source,a.reason,a.created_at as "createdAt",p.full_name as "memberName",
        a.points_spent as "pointsSpent",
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
        and (coalesce(p_search,'')='' or private.fold_for_search(coalesce(p.full_name,'')) like '%' || (select case when pg_catalog.btrim(private.fold_for_search(left(p_search,100)))='' then left(p_search,100) else private.fold_for_search(left(p_search,100)) end) || '%')
      order by name,m.user_id limit 100) r),'[]'::jsonb) else '[]'::jsonb end) into result;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_finance_members(p_org uuid, p_chapter text, p_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  perform private.chapter_finance_context(p_org,p_chapter);
  if not private.chapter_finance_can(p_chapter,'finance_roster') then raise exception 'finance roster access required' using errcode='42501'; end if;
  if p_page is null or p_page not between 0 and 10000 or p_query is null or char_length(p_query)>120 then raise exception 'invalid member page' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',m.full_name) order by m.user_id) from (
    select cm.user_id,p.full_name from public.member_chapter_memberships cm
    join public.organization_memberships om on om.user_id=cm.user_id and om.organization_id=p_org and om.status='active'
    join public.member_profiles p on p.id=cm.user_id
    where cm.chapter_id=p_chapter and cm.status='active' and (p_query='' or private.fold_for_search(p.full_name) like '%'||(select case when pg_catalog.btrim(private.fold_for_search(p_query))='' then p_query else private.fold_for_search(p_query) end)||'%')
    order by cm.user_id limit 21 offset p_page*20) m),'[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_legal_hold_conversations(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(conversation_id uuid, conversation_title text, member_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  org uuid;
begin
  caller := (select auth.uid());
  org := (select private.current_member_organization());
  if caller is null or org is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_offset > 100000
     or pg_catalog.length(coalesce(p_search, '')) > 200 then
    raise exception 'invalid page' using errcode = '22023';
  end if;

  return query
  select v.id, v.title, p.full_name
  from public.member_conversations v
  join public.member_profiles p on p.id = v.user_id
  -- #15944: the conversation's own union, asked only of this union's people.
  where v.user_id in (select m.user_id from public.organization_memberships m where m.organization_id = org)
    and (v.organization_id is null or v.organization_id = org)
    and private.item_union(v.user_id, v.organization_id, v.created_at) = org
    and (coalesce(p_search, '') = ''
         or private.fold_for_search(p.full_name) like '%' || (select case when pg_catalog.btrim(private.fold_for_search(p_search))='' then p_search else private.fold_for_search(p_search) end) || '%'
         or private.fold_for_search(v.title) like '%' || (select case when pg_catalog.btrim(private.fold_for_search(p_search))='' then p_search else private.fold_for_search(p_search) end) || '%')
  order by v.updated_at desc, v.id
  limit 26 offset p_offset;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mi1_get_automation_scope_options(p_source text, p_chapter_id text DEFAULT NULL::text, p_search text DEFAULT ''::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid:=private.automation_v3_require_author(); chapters jsonb; people jsonb; chapter_total integer; people_total integer; open_chapters text[]; holders uuid[];
begin
 perform private.automation_v2_page_guard(p_page,p_page_size);
 if p_source is null or p_source not in ('task','case','appointment','event') or p_search is null or length(p_search)>80 then raise exception 'invalid scope filter' using errcode='22023'; end if;
 if p_chapter_id is not null and not exists(select 1 from public.chapters where id=p_chapter_id and organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id)) then raise exception 'chapter unavailable' using errcode='42501'; end if;
 select count(*) into chapter_total from public.chapters where organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id) and (p_search='' or position((select case when pg_catalog.btrim(private.fold_for_search(p_search))='' then p_search else private.fold_for_search(p_search) end) in private.fold_for_search(name))>0);
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.name) order by x.name,x.id),'[]'::jsonb) into chapters from (select id,name from public.chapters where organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id) and (p_search='' or position((select case when pg_catalog.btrim(private.fold_for_search(p_search))='' then p_search else private.fold_for_search(p_search) end) in private.fold_for_search(name))>0) order by name,id limit p_page_size offset (p_page-1)*p_page_size) x;
 open_chapters := array(select id from public.chapters where organization_id=org and (p_chapter_id is null or id=p_chapter_id) and private.actor_has_chapter_staff_role(auth.uid(),id));
 holders := array(select distinct held.user_id from pg_catalog.unnest(open_chapters) open_chapter(id) cross join lateral private.staff_role_holders(open_chapter.id, array['steward','coordinator','advisor','admin','vp']) held(user_id));
 select count(*) into people_total from public.member_profiles p
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=org and m.status='active'
 where (p_search='' or position((select case when pg_catalog.btrim(private.fold_for_search(p_search))='' then p_search else private.fold_for_search(p_search) end) in private.fold_for_search(p.full_name))>0)
 -- a role in one of these chapters counts whichever chapter the person has open (#16077)
 and case when p.id = any(holders) then exists(select 1 from public.member_chapter_memberships cm where cm.user_id=p.id and cm.status='active' and cm.chapter_id = any(open_chapters) and private.actor_has_chapter_staff_role(p.id,cm.chapter_id)) else false end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.full_name) order by x.full_name,x.id),'[]'::jsonb) into people from (
 select p.id,p.full_name from public.member_profiles p
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=org and m.status='active'
 where (p_search='' or position((select case when pg_catalog.btrim(private.fold_for_search(p_search))='' then p_search else private.fold_for_search(p_search) end) in private.fold_for_search(p.full_name))>0)
 -- a role in one of these chapters counts whichever chapter the person has open (#16077)
 and case when p.id = any(holders) then exists(select 1 from public.member_chapter_memberships cm where cm.user_id=p.id and cm.status='active' and cm.chapter_id = any(open_chapters) and private.actor_has_chapter_staff_role(p.id,cm.chapter_id)) else false end
 order by p.full_name,p.id limit p_page_size offset (p_page-1)*p_page_size) x;
 return jsonb_build_object('organizationId',org,'chapters',jsonb_build_object('rows',chapters,'total',chapter_total,'page',p_page,'pageSize',p_page_size),'assignees',jsonb_build_object('rows',people,'total',people_total,'page',p_page,'pageSize',p_page_size),'recipients',jsonb_build_object('rows',people,'total',people_total,'page',p_page,'pageSize',p_page_size)); end; $function$;

CREATE OR REPLACE FUNCTION public.list_approved_member_forms(p_search text DEFAULT NULL::text, p_before_approved timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 50);
  needle text := coalesce(nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_search, ''))), ''), nullif(pg_catalog.btrim(coalesce(p_search, '')), ''));
  pattern text;
  covered uuid[];
  candidate record;
  looked integer := 0;
  page uuid[] := array[]::uuid[];
  at_approved timestamptz;
  at_id uuid;
  more boolean := false;
  items jsonb;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if (p_before_approved is null) <> (p_before_id is null) or pg_catalog.char_length(needle) > 100 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  org := private.current_member_organization();
  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- Only to look at fewer forms. Whether a form is shown, the two checks of the official copy say.
  covered := array(select visible.id from private.steward_item_member_ids() visible(id)) || caller;
  for candidate in
    select f.id, f.artifact_approved_at as approved_at
    from public.member_forms f
    where f.user_id = any(covered) and f.status = 'approved' and f.artifact_digest is not null and f.artifact_approved_at is not null
      and (f.organization_id is null or f.organization_id = org)
      and (p_before_id is null or (f.artifact_approved_at, f.id) < (p_before_approved, p_before_id))
      and (pattern is null or exists (select 1 from public.member_profiles p where p.id = f.user_id and private.fold_for_search(p.full_name) like pattern))
    order by f.artifact_approved_at desc, f.id desc
  loop
    -- At most 200 forms are asked about in one call. A page can then be short, or empty, and still have a next one.
    if pg_catalog.cardinality(page) = page_limit or looked = 200 then more := true; exit; end if;
    looked := looked + 1;
    at_approved := candidate.approved_at;
    at_id := candidate.id;
    if public.can_access_form_filing(candidate.id) and exists (select 1 from public.member_forms f
        where f.id = candidate.id and private.member_form_actor_scope_and_identity_allowed(caller, f)
          -- The caller's own form too belongs to one union, and this list is the open union's.
          and private.item_in_open_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))) then
      page := page || candidate.id;
    end if;
  end loop;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', f.id, 'userId', f.user_id, 'memberName', member.full_name, 'memberInitials', member.initials,
      'templateKey', f.template_key, 'templateVersion', f.template_version,
      'templateScope', pg_catalog.to_jsonb(f)->>'template_scope',
      'approvedAt', f.artifact_approved_at, 'approvedByName', approver.full_name,
      -- The signature the official copy prints, and only its date.
      'signedAt', (select s.consented_at from private.member_form_signatures s
        where s.form_id = f.id and s.signer_kind = 'filer' and s.signer_user_id = f.user_id
          and s.signature_digest = f.filer_signature_digest and s.content_digest = f.content_digest))
      order by f.artifact_approved_at desc, f.id desc), '[]'::jsonb) into items
  from public.member_forms f
  left join public.member_profiles member on member.id = f.user_id
  left join public.member_profiles approver on approver.id = f.artifact_approved_by
  where f.id = any(page);
  return pg_catalog.jsonb_build_object('items', items,
    'next', case when more then pg_catalog.jsonb_build_object('approvedAt', at_approved, 'id', at_id) end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_dues_workspace(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_due_on date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 25, p_selected_hat text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  query_value text := coalesce(nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
  limit_value integer := least(greatest(coalesce(p_limit, 25), 1), 100);
begin
  if query_value is not null and pg_catalog.char_length(query_value) > 120 then
    raise exception 'dues search too long' using errcode = '22023';
  end if;
  if p_status is not null
     and p_status not in ('open', 'partial', 'overdue', 'paid', 'waived') then
    raise exception 'invalid dues status' using errcode = '22023';
  end if;
  return (
    with calculated as (
      select obligation.*, batch.title as assessment_title, subject.user_id,
        coalesce(profile.full_name, 'Member') as member_label,
        coalesce((
          select sum(case event.event_kind
            when 'payment' then event.amount_cents
            when 'waiver' then event.amount_cents
            when 'credit_adjustment' then event.amount_cents
            when 'debit_adjustment' then -event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as settled_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'payment')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as paid_cents,
        coalesce((
          select sum(event.amount_cents) filter (where event.event_kind = 'waiver')
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as waived_cents,
        coalesce((
          select sum(case event.event_kind
            when 'credit_adjustment' then -event.amount_cents
            when 'debit_adjustment' then event.amount_cents
            else 0 end)
          from public.dues_ledger_events event
          where event.organization_id = obligation.organization_id
            and event.obligation_id = obligation.id
        ), 0) as adjustment_cents
      from public.dues_obligations obligation
      join public.dues_assessment_batches batch
        on batch.organization_id = obligation.organization_id
       and batch.id = obligation.batch_id
      join public.dues_member_subjects subject
        on subject.organization_id = obligation.organization_id
       and subject.id = obligation.member_subject_id
      left join public.member_profiles profile on profile.id = subject.user_id
      where obligation.organization_id = org
    ), classified as (
      select *, case
        when issued_cents - settled_cents <= 0
          and waived_cents > 0 and paid_cents = 0 then 'waived'
        when issued_cents - settled_cents <= 0 then 'paid'
        when paid_cents > 0 or waived_cents > 0
          or adjustment_cents < 0 then 'partial'
        when due_on < private.local_day(time_zone) then 'overdue'
        else 'open'
      end as standing
      from calculated
    ), filtered as (
      select * from classified
      where (p_due_on is null or due_on = p_due_on)
        and (p_status is null or standing = p_status)
        and (query_value is null
          or private.fold_for_search(member_label) like '%' || query_value || '%' escape '\'
          or private.fold_for_search(assessment_title) like '%' || query_value || '%' escape '\')
    ), page as (
      select * from filtered
      where p_after_id is null or id > p_after_id
      order by id
      limit limit_value + 1
    ), visible as (
      select * from page order by id limit limit_value
    )
    select pg_catalog.jsonb_build_object(
      'state', 'ready',
      'staff', true,
      'summary', pg_catalog.jsonb_build_object(
        'outstandingCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0)) from classified
        ), 0),
        'overdueCents', coalesce((
          select sum(greatest(issued_cents - settled_cents, 0))
          from classified where due_on < private.local_day(time_zone)
        ), 0),
        'collectedCents', coalesce((select sum(paid_cents) from classified), 0),
        'memberCount', (select count(distinct member_subject_id) from classified)
      ),
      'obligations', pg_catalog.jsonb_build_object(
        'items', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', id,
            'memberSubjectId', member_subject_id,
            'memberLabel', member_label,
            'assessmentTitle', assessment_title,
            'issuedCents', issued_cents,
            'settledCents', settled_cents,
            'balanceCents', greatest(issued_cents - settled_cents, 0),
            'dueOn', due_on,
            'standing', standing,
            'chapterId', chapter_id
          ) order by id) from visible
        ), '[]'::jsonb),
        'nextCursor', case
          when (select count(*) from page) > limit_value
          then (select id from visible order by id desc limit 1)
          else null
        end
      ),
      'chapters', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', chapter.id, 'name', chapter.name
        ) order by chapter.name)
        from public.chapters chapter
        where chapter.organization_id = org
      ), '[]'::jsonb),
      'provider', private.dues_provider_projection(org)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_cross_chapter_peers(p_query text DEFAULT NULL::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  needle text := coalesce(nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
  page jsonb;
  more boolean;
begin
  if caller is null or not private.mfa_satisfied()
     or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(coalesce(needle, '')) > 80
     or p_offset is null or p_offset not between 0 and 100000
     or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'list page unavailable' using errcode = '22023';
  end if;

  -- Name, display title and chapter only: no contact detail, membership data
  -- or casework travels through this list. Ordered by name, then id. One row
  -- past the page is read only to say whether there is another; rows are
  -- numbered within the page, so at most p_limit are returned.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', person.user_id,
           'name', person.name,
           'title', person.title,
           'chapters', pg_catalog.to_jsonb(person.chapters),
           'levels', pg_catalog.to_jsonb(person.levels)
         ) order by person.name, person.user_id) filter (where person.position <= p_limit), '[]'::jsonb),
         pg_catalog.count(*) > p_limit
    into page, more
  from (
    select fetched.*, pg_catalog.row_number() over (order by fetched.name, fetched.user_id) as position
    from (
      select found.*
      from (
        select peer.user_id,
          private.member_peer_profile_label(peer.user_id) ->> 'name' as name,
          -- Shown beside the name only; access is the level above.
          (pg_catalog.array_agg(nullif(pg_catalog.btrim(membership.display_title), '') order by peer.chapter_name, peer.chapter_id)
            filter (where nullif(pg_catalog.btrim(membership.display_title), '') is not null))[1] as title,
          pg_catalog.array_agg(distinct peer.chapter_name) as chapters,
          pg_catalog.array_agg(distinct peer.role) as levels
        from private.cross_chapter_reachable_peers(caller) peer
        join public.member_chapter_memberships membership
          on membership.user_id = peer.user_id and membership.chapter_id = peer.chapter_id
        group by peer.user_id
      ) found
      where needle is null
         or pg_catalog.strpos(private.fold_for_search(found.name), needle) > 0
         or exists (select 1 from pg_catalog.unnest(found.chapters) chapter(name) where pg_catalog.strpos(private.fold_for_search(chapter.name), needle) > 0)
      order by found.name, found.user_id
      offset p_offset
      limit p_limit + 1
    ) fetched
  ) person;

  return pg_catalog.jsonb_build_object(
    'available', exists (select 1 from private.cross_chapter_peer_caller_levels(caller)),
    'levels', coalesce((
      select pg_catalog.jsonb_agg(distinct mine.role)
      from private.cross_chapter_peer_caller_levels(caller) mine), '[]'::jsonb),
    'muted', exists (select 1 from private.cross_chapter_peer_mutes mute where mute.user_id = caller),
    'peers', page,
    'nextOffset', case when more then p_offset + p_limit end
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_handoffs_v2(p_query text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  actor uuid := (select auth.uid());
  needle text := coalesce(nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
  cap integer := coalesce(p_limit, 20);
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  -- #15783: a chapter Steward reads the handoffs they are part of; the row
  -- test below (private.mi1_w2_handoff_visible) gives them no other.
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
     and not private.member_handoff_chapter_steward(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if cap not between 1 and 50 or (p_status is not null and p_status not in ('pending','acknowledged','declined','cancelled'))
     or (p_before_created_at is null) <> (p_before_id is null) or pg_catalog.char_length(coalesce(needle, '')) > 100 then
    raise exception 'invalid handoff list request' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select handoff.*, member.full_name as member_name,
        coalesce(from_profile.full_name, 'Unassigned') as from_name,
        to_profile.full_name as to_name
      from public.member_handoffs handoff
      join public.member_profiles member on member.id = handoff.member_user_id
      left join public.member_profiles from_profile on from_profile.id = handoff.from_steward_id
      join public.member_profiles to_profile on to_profile.id = handoff.to_steward_id
      where handoff.organization_id = org and private.mi1_w2_handoff_visible(org, handoff)
        and (p_status is null or handoff.status = p_status)
        and (needle is null or private.fold_for_search(member.full_name) like '%' || needle || '%' or private.fold_for_search(to_profile.full_name) like '%' || needle || '%')
        and (p_before_created_at is null or (handoff.created_at, handoff.id) < (p_before_created_at, p_before_id))
      order by handoff.created_at desc, handoff.id desc limit cap + 1
    ), page as (select * from candidates order by created_at desc, id desc limit cap)
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', page.id, 'memberId', page.member_user_id, 'memberName', page.member_name,
        'fromStewardId', page.from_steward_id, 'fromStewardName', page.from_name,
        'toStewardId', page.to_steward_id, 'toStewardName', page.to_name,
        'direction', case when page.to_steward_id = actor then 'incoming' when page.initiated_by = actor or page.from_steward_id = actor then 'outgoing' else 'overseen' end,
        'status', page.status, 'note', page.note, 'createdAt', page.created_at,
        'acknowledgedAt', page.acknowledged_at, 'resolvedAt', page.resolved_at,
        -- The same test the accept makes, so no action is offered that it refuses.
        'canAcknowledge', page.status = 'pending' and page.to_steward_id = actor and exists (
          select 1 from private.member_handoff_stewards(org, page.chapter_id) receiver
          where receiver.steward_id = actor),
        'canDecline', page.status = 'pending' and page.to_steward_id = actor,
        'canCancel', page.status = 'pending' and (
          page.initiated_by = actor or private.mi1_w2_handoff_can_oversee(org)
        )
      ) order by page.created_at desc, page.id desc) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('createdAt', page.created_at, 'id', page.id)
         from page order by page.created_at, page.id limit 1) else null end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_conversations(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_after_updated timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, title text, updated_at timestamp with time zone, member_name text, member_initials text, last_body text, last_sender_kind text, last_created_at timestamp with time zone, message_count bigint, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := coalesce(nullif(private.fold_for_search(trim(coalesce(p_search, ''))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_filter not in ('all', 'awaiting') then
    raise exception 'unknown thread filter' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_updated is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- "Awaiting reply" is a property of the latest message, so the count has to
  -- evaluate the same latest-message subquery the page does — counting rows
  -- the page would not serve is exactly the KPI drift this wave removes.
  select count(*) into total
  from public.member_conversations c
  where (pattern is null
      or private.fold_for_search(c.title) like pattern
      or exists (
        select 1 from public.member_profiles pr
        where pr.id = c.user_id and private.fold_for_search(pr.full_name) like pattern)
      or c.user_id in (select away.member_id from private.steward_item_members_away() away where private.fold_for_search(away.full_name) like pattern))
    and (p_filter = 'all' or (
      select m.sender_kind from public.member_messages m
      where m.conversation_id = c.id and m.learning_removal_held_at is null
      order by m.created_at desc, m.id desc
      limit 1) = 'member');

  return query
  select c.id, c.user_id, c.title, c.updated_at,
         coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials),
         last.body, last.sender_kind, last.created_at,
         (select count(*) from public.member_messages mc where mc.conversation_id = c.id and mc.learning_removal_held_at is null),
         total
  from public.member_conversations c
  left join public.member_profiles pr on pr.id = c.user_id
  -- #15944: the name beside an item of this union while the member has another union open.
  left join private.steward_item_members_away() away on away.member_id = c.user_id
  left join lateral (
    select m.body, m.sender_kind, m.created_at
    from public.member_messages m
    where m.conversation_id = c.id and m.learning_removal_held_at is null
    order by m.created_at desc, m.id desc
    limit 1
  ) last on true
  where (pattern is null
      or private.fold_for_search(c.title) like pattern
      or exists (
        select 1 from public.member_profiles p2
        where p2.id = c.user_id and private.fold_for_search(p2.full_name) like pattern)
      or c.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
    and (p_filter = 'all' or last.sender_kind = 'member')
    and (p_after_id is null or (c.updated_at, c.id) < (p_after_updated, p_after_id))
  order by c.updated_at desc, c.id desc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_forms(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'oldest'::text, p_after_submitted timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, template_key text, template_version integer, status text, answers jsonb, step integer, submitted_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := coalesce(nullif(private.fold_for_search(trim(coalesce(p_search, ''))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'submitted', 'in_review') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('oldest', 'newest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- Materialize the RLS-authorized rows once for both count and page. No
  -- definer shortcut: the caller's existing form/profile policies still apply.
  return query
  with visible_forms as materialized (
    select f.*
    from public.member_forms f
    where f.status in ('submitted','in_review')
      and (p_status='all' or f.status=p_status)
      and (pattern is null or exists(select 1 from public.member_profiles search_profile
        where search_profile.id=f.user_id and private.fold_for_search(search_profile.full_name) like pattern)
        or f.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
  ), totals as (select count(*) as count from visible_forms),
  page as (
    select f.* from visible_forms f
    where p_after_id is null
      or (p_after_submitted is not null and (
        (p_sort='oldest' and f.submitted_at>p_after_submitted)
        or (p_sort is distinct from 'oldest' and f.submitted_at<p_after_submitted)
        or (f.submitted_at=p_after_submitted and (
          (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
        or f.submitted_at is null))
      or (p_after_submitted is null and f.submitted_at is null and (
        (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
    order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
      case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
      case when p_sort='oldest' then f.id end asc,
      case when p_sort is distinct from 'oldest' then f.id end desc
    limit page_limit
  )
  select f.id,f.user_id,f.template_key,f.template_version,f.status,f.answers,
    f.step::integer,f.submitted_at,coalesce(pr.full_name,away.full_name),coalesce(pr.initials,away.initials),totals.count
  from page f cross join totals left join public.member_profiles pr on pr.id=f.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id=f.user_id
  order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
    case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
    case when p_sort='oldest' then f.id end asc,
    case when p_sort is distinct from 'oldest' then f.id end desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_requests(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_after_created timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, user_id uuid, lesson_id text, status text, created_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  needle text := coalesce(nullif(private.fold_for_search(trim(coalesce(p_search, ''))), ''), nullif(trim(coalesce(p_search, '')), ''));
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'open', 'requested', 'acknowledged', 'closed') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('newest', 'oldest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_created is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select count(*) into total
  from public.member_steward_requests r
  where (p_status = 'all'
      or (p_status = 'open' and r.status <> 'closed')
      or r.status = p_status)
    and (pattern is null or exists (
      select 1 from public.member_profiles pr
      where pr.id = r.user_id and private.fold_for_search(pr.full_name) like pattern)
      or r.user_id in (select away.member_id from private.steward_item_members_away() away where private.fold_for_search(away.full_name) like pattern));

  if p_sort = 'newest' then
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and private.fold_for_search(p2.full_name) like pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
      and (p_after_id is null or (r.created_at, r.id) < (p_after_created, p_after_id))
    order by r.created_at desc, r.id desc
    limit page_limit;
  else
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and private.fold_for_search(p2.full_name) like pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where private.fold_for_search(found.full_name) like pattern))
      and (p_after_id is null or (r.created_at, r.id) > (p_after_created, p_after_id))
    order by r.created_at asc, r.id asc
    limit page_limit;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_handoff_stewards(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  needle text := coalesce(nullif(private.fold_for_search(pg_catalog.btrim(coalesce(p_query, ''))), ''), nullif(pg_catalog.btrim(coalesce(p_query, '')), ''));
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.mi1_w2_handoff_can_initiate(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if needle is not null and pg_catalog.char_length(needle) > 100 then
    raise exception 'search is too long' using errcode = '22023';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', p.id,
      'displayName', coalesce(nullif(p.full_name, ''), p.first_name)
    ) order by p.full_name, p.id)
    from (
      select profile.id, profile.full_name, profile.first_name
      -- #15783: the Stewards of the caller's selected chapter too, and never
      -- the caller: a handoff goes to another person.
      from private.member_handoff_stewards(org, private.current_member_chapter()) receiver
      join public.member_profiles profile on profile.id = receiver.steward_id
      where receiver.steward_id is distinct from (select auth.uid())
        and (
          needle is null
          or pg_catalog.strpos(private.fold_for_search(profile.full_name), needle) > 0
          or pg_catalog.strpos(private.fold_for_search(profile.first_name), needle) > 0
        )
      order by profile.full_name, profile.id
      limit 20
    ) p
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_placements(p_selected_hat text, p_expected_organization_id uuid, p_group_id uuid,
  p_find text default null, p_offset integer default 0, p_limit integer default 25)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  chapter text;
  unit uuid;
  linked boolean;
  search text;
  first_row integer := greatest(coalesce(p_offset, 0), 0);
  page_limit integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  people jsonb;
begin
  if (select auth.uid()) is null or org is null or p_expected_organization_id is distinct from org
    or not coalesce(private.mfa_satisfied(), false) or coalesce(private.member_pin_session_restricted(), true) then
    raise exception 'group unavailable' using errcode = '42501';
  end if;
  select private.organization_group_chapter(org, node.id), private.organization_group_unit(org, node.id),
      node.chapter_id is not null or node.unit_id is not null
    into chapter, unit, linked
  from private.organization_groups node where node.organization_id = org and node.id = p_group_id;
  if chapter is null or not private.group_placement_officer(p_selected_hat, chapter) then
    raise exception 'group unavailable' using errcode = '42501';
  end if;
  if linked then
    return pg_catalog.jsonb_build_object('groupId', p_group_id, 'places', false);
  end if;
  if pg_catalog.char_length(p_find) > 120 or first_row > 100000 then
    raise exception 'search or page out of range' using errcode = '22023';
  end if;
  -- The one comparison of every name search (the product standards).
  -- Invisible characters and repeated spaces come off as well, here and below.
  -- An accent typed alone stays as typed, and no name has it: it finds nobody.
  search := coalesce(nullif(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(
      private.fold_for_search(p_find), '[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]', '', 'g'), '\s+', ' ', 'g')), ''),
    pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(
      p_find, '[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]', '', 'g'), '\s+', ' ', 'g')), '');
  with candidates as materialized (
    select candidate.user_id from private.group_placement_candidates(org, p_group_id) candidate
    -- Without a search only the people who are here are read further.
    where search <> '' or exists (select 1 from private.organization_group_members placed
      where placed.organization_id = org and placed.group_id = p_group_id and placed.user_id = candidate.user_id)
  ), found as (
    select profile.id, profile.full_name, pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(
      private.fold_for_search(profile.full_name), '[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]', '', 'g'), '\s+', ' ', 'g')) as sort_name,
      exists (select 1 from private.organization_group_members placed
        where placed.organization_id = org and placed.group_id = p_group_id and placed.user_id = profile.id) as here
    -- One look by key for each of them, whatever the recorded row counts say.
    from candidates cross join lateral (select person.id, person.full_name
      from public.member_profiles person where person.id = candidates.user_id limit 1) profile
  ), chosen as (
    select found.*, pg_catalog.count(*) over () as total,
      pg_catalog.count(*) over (partition by found.sort_name) > 1 as same_name,
      pg_catalog.row_number() over (order by found.sort_name nulls last, found.id) as position
    from found
    where case when search = '' then found.here else pg_catalog.strpos(found.sort_name, search) > 0 end
  )
  select pg_catalog.jsonb_build_object('total', coalesce(pg_catalog.max(chosen.total), 0),
    'people', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', chosen.id, 'name', chosen.full_name, 'here', chosen.here, 'sameName', chosen.same_name,
      -- The person's other groups in this chapter, so two people with one name can be told apart.
      'also', (select coalesce(pg_catalog.jsonb_agg(other.name order by other.name, other.id), '[]'::jsonb)
        from private.organization_group_members placed
        join private.organization_groups other on other.organization_id = placed.organization_id and other.id = placed.group_id
        where placed.organization_id = org and placed.user_id = chosen.id and placed.chapter_id = chapter
          and placed.group_id <> p_group_id and other.chapter_id is null and (unit is null or other.unit_id is distinct from unit))
    ) order by chosen.position) filter (where chosen.position > first_row and chosen.position <= first_row + page_limit), '[]'::jsonb))
    into people
  from chosen;
  return people || pg_catalog.jsonb_build_object('groupId', p_group_id, 'places', true,
    'offset', first_row, 'hasMore', (people ->> 'total')::integer > first_row + page_limit,
    -- Whose people this group takes: the unit above it, or the chapter.
    'within', (select pg_catalog.jsonb_build_object('name', node.name, 'kind', case when node.unit_id is null then 'chapter' else 'unit' end)
      from private.organization_groups node
      where node.organization_id = org and case when unit is null then node.chapter_id = chapter else node.unit_id = unit end),
    -- Where somebody here can be moved: the other groups below the same unit, or straight below the same chapter.
    'moveTo', (with recursive below as (
        select node.id, node.name as path, node.unit_id, 0 as depth
        from private.organization_groups node
        where node.organization_id = org and case when unit is null then node.chapter_id = chapter else node.unit_id = unit end
        union all
        select child.id, case when below.depth = 0 then child.name else below.path || ' / ' || child.name end, child.unit_id, below.depth + 1
        from below
        join private.organization_groups child on child.organization_id = org and child.parent_id = below.id
        where below.depth = 0 or below.unit_id is null
      ), targets as (
        select below.id, below.path from below
        where below.depth > 0 and below.unit_id is null and below.id <> p_group_id
        order by below.path, below.id limit 200
      )
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', targets.id, 'path', targets.path)
        order by targets.path, targets.id), '[]'::jsonb) from targets));
end;
$function$;

notify pgrst, 'reload schema';
commit;

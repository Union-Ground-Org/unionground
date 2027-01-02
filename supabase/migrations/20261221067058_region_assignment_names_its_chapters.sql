-- Region assignment names its chapters.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.list_organization_group_role_anchors(uuid)', '04f715b505fad72ad2ac6c810b559730'),
    ('public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)', 'f92dec00705d0e88d5dd7fac1a009757'),
    ('public.search_regional_rep_candidates(uuid,text)', 'ce4a307372439d845f46c5dcc174ab88'),
    ('public.get_chapter_access_workspace(text,integer,integer,integer,text)', 'efbaa41617bbee9494cce92845b04c22')
  ) as stored(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

-- public.list_organization_group_role_anchors(uuid)
CREATE OR REPLACE FUNCTION public.list_organization_group_role_anchors(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  is_admin boolean;
begin
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,'regional_rep');
  is_admin := private.has_organization_role(p_organization_id,array['admin']);
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'kind',g.kind,
      -- #9491 (10A): a Coordinator or President takes only a group that sits above chapters. The parent's id
      -- lets a screen name the whole path, so two districts with one name can be told apart.
      'parent',parent.name,'parentId',g.parent_id,'officers',private.group_above_chapters(g.organization_id,g.id),
      -- #15799: the chapters this group covers, by name; none for a group inside a chapter.
      'chapters',coalesce((
        with recursive below as (
          select g.id, g.chapter_id
          union all
          select child.id, child.chapter_id
          from below join private.organization_groups child
            on child.organization_id=g.organization_id and child.parent_id=below.id
          where below.chapter_id is null and child.unit_id is null)
        select jsonb_agg(chapter.name order by chapter.name,chapter.id)
        from below join public.chapters chapter
          on chapter.id=below.chapter_id and chapter.organization_id=g.organization_id),'[]'::jsonb)) order by g.name,g.id)
      from private.organization_groups g join private.organization_groups parent
        on parent.organization_id=g.organization_id and parent.id=g.parent_id
      where g.organization_id=p_organization_id and g.chapter_id is null and g.unit_id is null),'[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('userId',r.user_id,'name',p.full_name,'role',r.role,
      'groups',coalesce((select jsonb_agg(a.group_id order by a.group_id)
        from private.organization_group_steward_roots a where a.organization_id=r.organization_id
        and a.user_id=r.user_id and a.role=r.role),'[]'::jsonb)) order by p.full_name,r.user_id,r.role)
      from public.organization_role_grants r join public.organization_memberships m using(organization_id,user_id)
      join public.member_profiles p on p.id=r.user_id
      where r.organization_id=p_organization_id and m.status='active'
        and (r.role='regional_rep' or (is_admin and r.role in ('steward','coordinator','advisor','vp')))),'[]'::jsonb),
    -- #9491 (10A): Coordinators and Presidents of a chapter, with the groups assigned to them. Someone who
    -- holds the role for the whole organization already reaches every chapter and is not listed.
    'officers', case when is_admin then coalesce((select jsonb_agg(jsonb_build_object('userId',held.user_id,'name',p.full_name,
      'role',held.role,'chapters',held.chapters,
      'groups',coalesce((select jsonb_agg(a.group_id order by a.group_id)
        from private.organization_group_steward_roots a where a.organization_id=p_organization_id
        and a.user_id=held.user_id and a.role=held.role),'[]'::jsonb)) order by p.full_name,held.user_id,held.role)
      from (select role_row.user_id,role_row.role,jsonb_agg(chapter.name order by chapter.name,chapter.id) as chapters
        from public.member_role_chapters role_row
        join public.chapters chapter on chapter.id=role_row.chapter_id and chapter.organization_id=p_organization_id
        join public.member_chapter_memberships membership on membership.user_id=role_row.user_id
          and membership.chapter_id=role_row.chapter_id and membership.status='active'
        join public.organization_memberships org_membership on org_membership.user_id=role_row.user_id
          and org_membership.organization_id=p_organization_id and org_membership.status='active'
        where role_row.role in ('coordinator','vp')
          and not exists(select 1 from public.organization_role_grants whole where whole.organization_id=p_organization_id
            and whole.user_id=role_row.user_id and whole.role=role_row.role)
        group by role_row.user_id,role_row.role) held
      join public.member_profiles p on p.id=held.user_id),'[]'::jsonb) else '[]'::jsonb end
  );
end;
$function$;

-- public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)
CREATE OR REPLACE FUNCTION public.set_organization_group_role_anchor(p_organization_id uuid, p_user_id uuid, p_role text, p_group_id uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  changed integer;
  held_chapter text;
begin
  -- #14654 (r9o1): a steward anchor would grant whole-chapter steward
  -- coverage around the unit-required steward rule, and an advisor anchor
  -- limits an Advisor. Neither is assigned here. Removing an assignment still
  -- works for those roles (#14809 gate r1o4). #9491 (10A): an organization
  -- Admin assigns a Coordinator or President of a chapter a group above
  -- chapters; they reach every chapter below it and none beside it.
  if (p_role is null or p_role not in ('regional_rep','coordinator','vp')) and p_enabled is distinct from false then
    raise exception 'Only the Regional rep, Coordinator and President roles can be assigned a group. Nothing was changed.' using errcode='22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
  -- #15983: one visitor in the demo's Advisor or Admin hat would take the shared
  -- Regional rep's region away for every visitor after them.
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo regions are practice only.' using errcode='42501', hint='shared-demo-practice-only';
  end if;
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || p_organization_id::text,509));
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,p_role);
  if p_role in ('coordinator','vp') and p_enabled is not null and p_user_id is distinct from (select auth.uid())
    and exists(select 1 from public.organization_memberships m where m.organization_id=p_organization_id
      and m.user_id=p_user_id and m.status='active') then
    if p_enabled then
      if exists(select 1 from public.organization_role_grants r where r.organization_id=p_organization_id
          and r.user_id=p_user_id and r.role=p_role) then
        raise exception 'This person holds the role for the whole organization and already reaches every chapter. Nothing was changed.' using errcode='22023';
      end if;
      -- The assignment rests on the role in one chapter, the person's selected
      -- one first; losing the role there ends the assignment (foreign key).
      select held.chapter_id into held_chapter
      from public.member_role_chapters held
      join public.chapters chapter on chapter.id=held.chapter_id and chapter.organization_id=p_organization_id
      join public.member_chapter_memberships membership on membership.user_id=held.user_id
        and membership.chapter_id=held.chapter_id and membership.status='active'
      join public.member_profiles profile on profile.id=held.user_id
      where held.user_id=p_user_id and held.role=p_role
      order by (held.chapter_id is not distinct from profile.chapter_id) desc, held.chapter_id
      limit 1;
      if held_chapter is null or not private.group_above_chapters(p_organization_id,p_group_id) then
        raise exception 'active role and eligible group required' using errcode='42501';
      end if;
    end if;
  elsif p_enabled is null or p_user_id=(select auth.uid()) or not exists (
    select 1 from public.organization_role_grants r
    join public.organization_memberships m using (organization_id,user_id)
    join private.organization_groups g on g.organization_id=r.organization_id
    where r.organization_id=p_organization_id and r.user_id=p_user_id and r.role=p_role
      and m.status='active' and g.id=p_group_id
      and (not p_enabled or (g.parent_id is not null and
        (p_role <> 'regional_rep' or (g.chapter_id is null and g.unit_id is null))))
  ) then raise exception 'active role and eligible group required' using errcode='42501'; end if;
  -- #14659: an Advisor (not an admin) who holds
  -- assigned advisor groups assigns a region only at or below one of them;
  -- an Advisor with none may assign any region in the organization.
  if p_enabled and not private.has_organization_role(p_organization_id,array['admin'])
    and exists(select 1 from private.organization_group_steward_roots own
      where own.organization_id=p_organization_id and own.user_id=(select auth.uid()) and own.role='advisor')
    and not exists(
      with recursive up as (
        select g.id,g.parent_id from private.organization_groups g
        where g.organization_id=p_organization_id and g.id=p_group_id
        union
        select g.id,g.parent_id from up join private.organization_groups g
          on g.organization_id=p_organization_id and g.id=up.parent_id
      )
      select 1 from up join private.organization_group_steward_roots own
        on own.organization_id=p_organization_id and own.group_id=up.id
       and own.user_id=(select auth.uid()) and own.role='advisor')
  then raise exception 'That region is outside the groups you advise. Choose a region at or below one of them. Nothing was changed.' using errcode='42501'; end if;
  -- #15799: a group inside a chapter or unit can never hold a chapter, so it is
  -- no region. A region above chapters that has none yet may be assigned, and an
  -- assignment made before this rule can still be removed.
  if p_enabled and p_role='regional_rep' and not private.group_above_chapters(p_organization_id,p_group_id) then
    raise exception 'That group sits inside a chapter and covers no chapter. Choose a region above chapters. Nothing was changed.' using errcode='22023';
  end if;
  if p_enabled then
    insert into private.organization_group_steward_roots(organization_id,user_id,role,group_id,chapter_id)
    values(p_organization_id,p_user_id,p_role,p_group_id,held_chapter) on conflict do nothing;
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

-- public.search_regional_rep_candidates(uuid,text)
CREATE OR REPLACE FUNCTION public.search_regional_rep_candidates(p_organization_id uuid,p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
  if private.mfa_satisfied() is not true then
    raise exception 'verified session required' using errcode='42501';
  end if;
  perform private.require_region_manager(p_organization_id,'regional_rep');
  if char_length(trim(coalesce(p_name,''))) not between 3 and 120 then
    raise exception 'enter at least three characters' using errcode='22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('userId',m.id,'name',m.full_name,
      -- #15799: the active chapters beside the name, so two people are not mixed up. No contact details.
      'chapters',coalesce((select jsonb_agg(chapter.name order by chapter.name,chapter.id)
        from public.member_chapter_memberships held join public.chapters chapter
          on chapter.id=held.chapter_id and chapter.organization_id=p_organization_id
        where held.user_id=m.id and held.status='active'),'[]'::jsonb)) order by m.full_name,m.id)
    from (select p.id,p.full_name from public.organization_memberships om
      join public.member_profiles p on p.id=om.user_id
      where om.organization_id=p_organization_id and om.status='active' and p.id<>(select auth.uid())
        and strpos(lower(p.full_name),lower(trim(p_name)))>0
        and not exists(select 1 from public.organization_role_grants r
          where r.organization_id=om.organization_id and r.user_id=p.id and r.role='regional_rep')
      order by p.full_name,p.id limit 25) m),'[]'::jsonb);
end;
$function$;

-- public.get_chapter_access_workspace(text,integer,integer,integer,text)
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
    where m.chapter_id=p_chapter and m.status='active' and p.full_name ilike '%'||coalesce(p_query,'')||'%'
    order by m.user_id limit 31 offset p_member_page*30
  ), visible_members as materialized (select * from members order by user_id limit 30),
  units as materialized (select * from private.chapter_units where chapter_id=p_chapter order by id limit 31 offset p_unit_page*30),
  committees as materialized (select * from private.chapter_committees where chapter_id=p_chapter order by id limit 31 offset p_committee_page*30),
  organization_stewards as materialized (select s.*,profile.full_name from private.organization_steward_unit_assignments s join public.member_profiles profile on profile.id=s.user_id where s.chapter_id=p_chapter and s.organization_id=private.current_member_organization() and profile.full_name ilike '%'||coalesce(p_query,'')||'%' order by s.user_id limit 31 offset p_member_page*30)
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

-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any (array['public.list_organization_group_role_anchors(uuid)', 'public.set_organization_group_role_anchor(uuid,uuid,text,uuid,boolean)', 'public.search_regional_rep_candidates(uuid,text)', 'public.get_chapter_access_workspace(text,integer,integer,integer,text)']::regprocedure[]::oid[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;

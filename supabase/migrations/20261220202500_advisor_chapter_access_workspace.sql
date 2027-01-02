-- #14661 (REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218), database
-- part 4: the Chapter access panel opens to an Advisor in reach (project decision,
-- project decision: a "Roles in
-- the local" section on the Advisor desk reuses the Chapter access panel and
-- offers only the three roles an Advisor gives).
--
-- public.get_chapter_access_workspace:
--   * admits an Advisor in reach (private.advisor_reaches_chapter, from
--     20261218279000: an organization-wide Advisor in every chapter of the
--     selected organization, a chapter Advisor in their selected chapter)
--     besides chapter leadership (Admin or President);
--   * grantableRoles adds Steward, Grievance coordinator and Advisor for an
--     Advisor in reach, the roles set_member_access_role lets them give;
--   * the chapter offices in grantableRoles are now listed only for chapter
--     leadership. Before, they were listed for every caller, and only
--     leadership could open the panel, so nothing changes for them.
-- Every other byte is the installed definition: the member, unit and committee
-- pages, the grants, policy and settings read the same way. Writers are
-- unchanged: unit, committee, policy and settings changes stay with chapter
-- leadership; role changes go through set_member_access_role's own checks.
--
-- Rollback: restate the predecessor body (the definition whose md5 the
-- predecessor block checks). No table, row or grant changes.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_chapter_access_workspace(text,integer,integer,integer,text)'))
      is distinct from '2e0247fc668c31c0d794f770b6296830' then
    raise exception 'public.get_chapter_access_workspace predecessor changed' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.advisor_reaches_chapter(text)') is null then
    raise exception 'private.advisor_reaches_chapter(text) is missing (20261218279000 first)' using errcode = '55000';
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
    'units',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',u.id,'name',u.name,'isDefault',u.is_default,
      'members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_unit_member_ids(u.id,p_chapter) m(user_id) join visible_members v on v.user_id=m.user_id),'[]'::jsonb)) order by u.id)
      from (select * from units order by id limit 30) u),'[]'::jsonb),
    'committees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)||pg_catalog.jsonb_build_object('members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_committee_members m join visible_members v on v.user_id=m.user_id where m.committee_id=c.id),'[]'::jsonb)) order by c.id)
      from (select * from committees order by id limit 30) c),'[]'::jsonb)
  ));
end;
$function$;

notify pgrst, 'reload schema';
commit;

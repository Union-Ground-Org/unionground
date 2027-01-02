-- #16048 undo: the unit the member left no longer keeps the case.
-- The bodies of private.role_covers_case and
-- private.actor_case_scope_and_identity_allowed return to 20261221034050 and
-- 20261125183900, private.case_reads_for_caller to 20261221067103, and
-- private.account_lifecycle_trigger_review follows them.
-- Run this file before the undo of 20261221067103 and of 20261221034050: the
-- scope rule calls private.role_covers_case, which the latter removes.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('private.role_covers_case(uuid,text,text,uuid)'))
    is distinct from 'd992b754c5948a415a38b676d9d46df9' then
    raise exception 'unreviewed successor: private.role_covers_case' using errcode = '55000';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('private.actor_case_scope_and_identity_allowed(uuid,public.member_cases)'))
    is distinct from '5e8869ff713e4780d7168407f9bac40c' then
    raise exception 'unreviewed successor: private.actor_case_scope_and_identity_allowed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.case_reads_for_caller(uuid[])'))
    is distinct from '6aa237a940e5c7029140d4455148e694' then
    raise exception 'unreviewed successor: private.case_reads_for_caller' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function private.role_covers_case(p_actor uuid, p_role text, p_chapter text, p_person uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  return coalesce(private.actor_role_covers_member(p_actor,p_chapter,p_role,p_person,true)
    -- The member left the chapter and is still in the organization: the case
    -- stays with those who cover its whole chapter.
    or (exists(select 1 from public.chapters own join public.organization_memberships union_member
          on union_member.organization_id=own.organization_id and union_member.user_id=p_person and union_member.status='active'
        where own.id=p_chapter)
      and private.actor_role_covers_member(p_actor,p_chapter,p_role,null,true)),false);
end;
$function$;

comment on function private.role_covers_case(uuid, text, text, uuid) is
  'True when this person''s role covers a case of this member in this chapter: the member in the chapter, or, once the member has left it but not the organization, the whole chapter (#15854).';

create or replace function private.actor_case_scope_and_identity_allowed(p_actor uuid, p_case public.member_cases)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  return (
  -- Existing unscoped, unmarked cases keep their established read cost. CASE
  -- makes the expensive role composition conditional even under SQL planning.
  select coalesce(case when p_case.user_id=p_actor then true
    -- #8589 re-final and stage 148: an organization steward grant with no
    -- assignment in the case's chapter (one created after the backfill) is not
    -- coverage there, unless a live case-access chapter role, a higher
    -- organization role or an explicit grant to this case reaches it.
    when private.organization_steward_unassigned(p_actor,p_case.chapter_id)
      and not exists(select 1 from public.casework_access_grants access_grant
        where access_grant.case_id=p_case.id and access_grant.grantee_user_id=p_actor and access_grant.revoked_at is null) then false
    when not exists(select 1 from (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) s where s.user_id=p_actor)
      and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=p_case.id) then true
    else (
    (not exists(select 1 from (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) s where s.user_id=p_actor)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',null,true))
    -- A separate chapter-wide grant continues to cover retained cases whose
    -- owner no longer has a live membership. Scoped grants never cover null.
    and (not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=p_case.id)
      or (p_case.steward_user_id=p_actor and (private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',p_case.user_id,true) or private.actor_role_covers_member(p_actor,p_case.chapter_id,'steward',null,true)))
      or (p_case.coordinator_user_id=p_actor and (private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',p_case.user_id,true) or private.actor_role_covers_member(p_actor,p_case.chapter_id,'coordinator',null,true)))
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',p_case.user_id,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'advisor',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'admin',null,true)
      or private.actor_role_covers_member(p_actor,p_case.chapter_id,'vp',null,true))) end,false)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.case_reads_for_caller(p_cases uuid[])
 RETURNS TABLE(case_id uuid, staff_can_read boolean, readable boolean, coordinated boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  -- A role the person holds in no form can give no reach through that role.
  may_steward boolean := private.person_may_hold_role(me, 'steward');
  may_coordinate boolean := private.person_may_hold_role(me, 'coordinator');
  steward_hat boolean;
  limited boolean;
begin
  if private.mfa_satisfied() is not true then
    return query
    select c.id, coalesce(private.casework_staff_can_read(c.id), false), coalesce(private.chapter_case_readable(c), false),
      coalesce(private.coordinator_covers_case(c), false)
    from public.member_cases c
    where c.id = any (p_cases);
    return;
  end if;
  steward_hat := may_steward and public.member_has_role(array['steward']);
  limited := exists (select 1 from private.steward_assignment_scopes(me, null) scope where not scope.legacy_chapter_coverage);

  return query
  with wanted as materialized (
    select c as case_row, c.id, c.user_id, c.organization_id, c.chapter_id, c.is_restricted,
      c.learning_undone_at is not null as undone,
      coalesce(c.user_id = me, false) as own,
      coalesce(c.steward_user_id = me, false) as my_steward_case,
      coalesce(c.coordinator_user_id = me, false) as my_coordinator_case,
      -- private.casework_actor_has_active_grant
      exists (select 1 from public.casework_access_grants held
        where held.case_id = c.id and held.grantee_user_id = me and held.revoked_at is null) as granted,
      exists (select 1 from private.case_identity_privacy privacy where privacy.case_id = c.id) as private_identity,
      exists (select 1 from public.organization_memberships member_org
        join public.member_chapter_memberships member_chapter on member_chapter.user_id = member_org.user_id
          and member_chapter.chapter_id = c.chapter_id and member_chapter.status = 'active'
        where member_org.user_id = c.user_id and member_org.organization_id = org and member_org.status = 'active') as active_member,
      exists (select 1 from public.chapters own
        join public.organization_memberships union_member on union_member.organization_id = own.organization_id
          and union_member.user_id = c.user_id and union_member.status = 'active'
        where own.id = c.chapter_id) as in_chapter_union,
      exists (select 1 from public.organization_memberships union_member
        where union_member.organization_id = c.organization_id and union_member.user_id = c.user_id and union_member.status = 'active') as in_case_union
    from public.member_cases c
    where c.id = any (p_cases)
  ), places as materialized (
    -- What the caller holds in each chapter, asked once for all of its cases.
    select place.organization_id, place.chapter_id,
      private.organization_steward_unassigned(me, place.chapter_id) as unassigned,
      private.actor_has_chapter_staff_role(me, place.chapter_id) as chapter_staff,
      private.has_organization_role(place.organization_id, array['advisor','admin','vp']) as officer,
      private.has_organization_role(place.organization_id, array['admin','vp']) as restricted_officer,
      (select policy.steward_grievances from private.chapter_access_policies policy
        where policy.chapter_id = place.chapter_id) as stewards_read,
      may_steward and exists (select 1 from public.chapters home
        where home.id = place.chapter_id and home.organization_id = org
          and (not private.staff_mfa_required(home.organization_id) or private.has_second_factor(me))) as steward_place,
      may_steward and (private.chapter_organization_role_allowed(place.chapter_id, array['steward'])
        or private.member_has_chapter_role(place.chapter_id, array['steward'])
        or exists (select 1 from public.member_role_chapters held
          join public.chapters home on home.id = place.chapter_id
          join public.chapters source on source.id = held.chapter_id and source.organization_id = home.organization_id
          join public.member_chapter_memberships membership on membership.chapter_id = held.chapter_id
            and membership.user_id = held.user_id and membership.status = 'active'
          join private.chapter_access_policies policy on policy.chapter_id = held.chapter_id
            and policy.steward_breadth = 'local' and policy.steward_grievances
          join private.chapter_access_policies target_policy on target_policy.chapter_id = home.id
            and target_policy.steward_grievances
          where held.user_id = me and held.role = 'steward'
            and private.member_has_chapter_role(held.chapter_id, array['steward']))) as steward_chapter_wide,
      may_steward and private.role_covers_unlisted(me, place.chapter_id, 'steward') as steward_unlisted,
      steward_hat and private.engagement_user_in_organization(place.organization_id, me) as steward_in_union,
      may_coordinate and private.actor_role_covers_member(me, place.chapter_id, 'coordinator', null, true) as coordinator_whole,
      may_coordinate and private.role_covers_unlisted(me, place.chapter_id, 'coordinator') as coordinator_unlisted
    from (select distinct wanted.organization_id, wanted.chapter_id from wanted
      where wanted.organization_id is not null and wanted.chapter_id is not null) place
  ), coordinated as materialized (
    select private.staff_visible_member_ids('coordinator') as user_id
    where may_coordinate
  ), listed as materialized (
    select private.role_listed_people(me, null, 'steward') as user_id
    where may_steward
  ), coordinator_listed as materialized (
    select private.role_listed_people(me, null, 'coordinator') as user_id
    where may_coordinate
  ), reached as materialized (
    select w.id, w.own, w.undone, w.is_restricted, w.my_steward_case, w.my_coordinator_case, w.granted, w.private_identity, w.case_row,
      p.unassigned, p.steward_in_union, p.chapter_staff, p.officer, p.restricted_officer, p.stewards_read,
      w.organization_id = org as in_my_organization,
      -- private.coordinator_covers_case in two halves. The first is a member of
      -- the case's own chapter. The second is somebody who left that chapter and
      -- not the union, for the whole chapter's coordinator, or for the one of a
      -- unit that still names them, as private.role_covers_case decides (#16048);
      -- and a case shared with the caller, or of somebody who left the union,
      -- under the rule about the person.
      case when not may_coordinate or w.organization_id is distinct from org or not w.active_member then false
        when p.coordinator_whole then true
        when not p.coordinator_unlisted and w.user_id not in (select coordinator_listed.user_id from coordinator_listed) then false
        else private.actor_role_covers_member(me, w.chapter_id, 'coordinator', w.user_id, true) end as covered,
      (may_coordinate and w.organization_id = org and w.in_chapter_union and (p.coordinator_whole
          or (not w.active_member and w.user_id in (select coordinator_listed.user_id from coordinator_listed)
            and private.role_covers_case(me, 'coordinator', w.chapter_id, w.user_id))))
        or (coalesce(w.user_id in (select coordinated.user_id from coordinated), false)
          and (w.granted or (w.organization_id = org and not w.in_case_union))) as kept,
      -- private.chapter_grievance_steward_scope
      case when not p.steward_place then false
        when not w.active_member then false
        when p.steward_chapter_wide then true
        when not p.steward_unlisted and w.user_id not in (select listed.user_id from listed) then false
        else private.actor_role_covers_member(me, w.chapter_id, 'steward', w.user_id, true) end as stewarded
    from wanted w
    join places p on p.organization_id = w.organization_id and p.chapter_id = w.chapter_id
  ), judged as (
    select r.*, r.covered or r.kept as coordinated,
      -- private.case_scope_and_identity_allowed, asked only for a case that
      -- something else in the two rules reaches.
      case
        when r.undone then false
        when r.own then true
        when not (r.my_steward_case or r.my_coordinator_case or r.covered or r.kept or r.officer or r.stewarded or may_coordinate) then false
        when r.unassigned and not r.granted then false
        when not limited and not r.private_identity then true
        else private.actor_case_scope_and_identity_allowed(me, r.case_row) end as in_scope
    from reached r
  ), visible as (
    -- The restriction clause of private.member_case_row_visible
    select j.*, j.in_scope and (not j.is_restricted or j.own or (j.my_steward_case and steward_hat)
      or j.my_coordinator_case or j.restricted_officer or j.granted) as row_visible
    from judged j
  )
  select v.id,
    -- private.casework_staff_can_read, with private.casework_staff_can_access
    coalesce(case
      when v.in_scope and v.chapter_staff
        and (v.my_steward_case or v.my_coordinator_case or v.coordinated or v.officer)
        and (not v.is_restricted or v.my_steward_case or v.my_coordinator_case or v.restricted_officer or v.granted) then true
      when not v.own and not v.is_restricted and v.in_my_organization and coalesce(v.stewards_read, true)
        and v.stewarded and v.row_visible then true
      when v.in_scope and v.covered and (not v.is_restricted or v.my_coordinator_case or v.granted) then true
      else false end, false),
    -- private.chapter_case_readable
    coalesce(v.row_visible and (v.own or (v.my_steward_case and v.steward_in_union) or v.coordinated
      or (not v.is_restricted and coalesce(v.stewards_read, false) and v.stewarded)), false),
    -- private.coordinator_covers_case
    coalesce(v.coordinated, false)
  from visible v
  union all
  -- A case without a chapter or an organization is rare; it is asked one at a time.
  select w.id, coalesce(private.casework_staff_can_read(w.id), false), coalesce(private.chapter_case_readable(w.case_row), false),
    coalesce(private.coordinator_covers_case(w.case_row), false)
  from wanted w
  where w.organization_id is null or w.chapter_id is null;
end;
$function$;

delete from private.account_lifecycle_trigger_review
 where kind = 'function' and table_name = '' and schema_name = 'private'
   and pg_catalog.split_part(object_name, '(', 1) in (
     'actor_case_scope_and_identity_allowed',
     'case_reads_for_caller',
     'role_covers_case');
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and surface.table_name = '' and surface.schema_name = 'private'
   and pg_catalog.split_part(surface.object_name, '(', 1) in (
     'actor_case_scope_and_identity_allowed',
     'case_reads_for_caller',
     'role_covers_case');

commit;

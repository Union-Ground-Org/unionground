-- #14661 (REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218), database
-- slice 1 of 2: role grants below Admin and invitations for the Advisor.
-- Owner picks 1A 2A 3A 4A (project decision, from
-- project decision pick 10A):
--   1A  An Advisor gives and removes Steward, Grievance coordinator, Regional
--       rep and Advisor. Admin, President and the chapter offices stay with
--       the Admin (and the offices with the President, as before).
--   2A  An organization-wide Advisor reaches every chapter of the local; a
--       chapter Advisor reaches their own (selected) chapter.
--   3A  Organization-wide roles stay with the organization Admin
--       (set_member_organization_role is unchanged).
--   4A  An Advisor's invitation may start someone in any role the Advisor may
--       give.
--
-- What changes:
--   private.advisor_reaches_chapter(text): the one reach rule above, with a
--     current two-step session and no PIN-restricted session.
--   set_member_access_role and set_member_chapter_role: an Advisor in reach
--     passes for Steward (a unit is still required), Grievance coordinator and
--     Advisor, enable and disable. Admin, President and the offices are still
--     refused with the same answers, and an Advisor cannot change their own
--     roles (a self-grant of Steward would open case content that W15 keeps
--     counts-only for Advisors).
--   create, resend and revoke member invitation, get_member_invitations and
--     record_member_invitation_delivery (the website records each send with
--     the inviter's own session): an Advisor works the invitation desk for
--     chapters in reach, with plain member invitations and Steward, Grievance
--     coordinator or Advisor starting access. get_member_invitations adds
--     grantableRoles per chapter (null means any starting access, as
--     grantsAccess says).
--   The shared invitation gates (private.require_member_invitation_inviter_chapter
--     and private.member_invitation_inviter_chapter_read) are left alone; a
--     dozen other functions use them. Two new gates call them for an Admin or
--     President and add the Advisor path for these five functions only.
--
-- Regional rep keeps its region step: an organization-wide Advisor already
-- gives it through private.require_region_manager, and a chapter grant of it
-- stays refused for everyone (#14659). A Regional rep starting access stays
-- refused (#14978). The two-person rule (#14660) still covers Admin grants and
-- Admin invitations only, which an Advisor cannot make.
--
-- Not here: the whole-local overview (per-chapter figures with the small-group
-- floor and counts-only restricted cases) is database slice 2.
--
-- Rollback: restate the seven installed predecessor bodies (the definitions
-- whose md5s the predecessor block checks; set_member_chapter_role is from
-- 20261218229000, create_member_invitation from 20261218229000
-- and set_member_access_role from 20261211091500), then drop
-- the three new private functions. No table, row or grant changes.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.set_member_chapter_role(uuid,text,text,boolean)'))
      is distinct from 'ede5077a966e06edb6be0f701efd9cf4' then
    raise exception 'public.set_member_chapter_role(uuid,text,text,boolean) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.set_member_access_role(uuid,text,text,boolean,uuid,uuid)'))
      is distinct from '92c2694232bb70221cb193e3ad6c66b3' then
    raise exception 'public.set_member_access_role(uuid,text,text,boolean,uuid,uuid) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.create_member_invitation(text,text,text,text,text,text,uuid)'))
      is distinct from '6dddd57461065dbd500cb26d801ad755' then
    raise exception 'public.create_member_invitation(text,text,text,text,text,text,uuid) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.resend_member_invitation(uuid,text)'))
      is distinct from '4e4c5e6243c68eb343c773e9e9dc01e9' then
    raise exception 'public.resend_member_invitation(uuid,text) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.revoke_member_invitation(uuid)'))
      is distinct from 'ea4adc6d8b975d5e945e3c10f81f26d7' then
    raise exception 'public.revoke_member_invitation(uuid) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.record_member_invitation_delivery(uuid,integer,text)'))
      is distinct from 'aed70bf2a052f48b3082cb99a6d89f57' then
    raise exception 'public.record_member_invitation_delivery(uuid,integer,text) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.get_member_invitations(integer)'))
      is distinct from 'e90c79eaf3cb2b2711533bd418fb5cbf' then
    raise exception 'public.get_member_invitations(integer) predecessor changed' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.require_member_invitation_inviter_chapter()') is null then
    raise exception 'private.require_member_invitation_inviter_chapter() is missing' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.member_invitation_inviter_chapter_read()') is null then
    raise exception 'private.member_invitation_inviter_chapter_read() is missing' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.advisor_reaches_chapter(text)') is not null
     or pg_catalog.to_regprocedure('private.require_member_invitation_manager_chapter()') is not null
     or pg_catalog.to_regprocedure('private.member_invitation_manager_chapter_read()') is not null then
    raise exception 'an Advisor reach helper already exists' using errcode = '55000';
  end if;
end;
$predecessor$;

-- The one Advisor reach rule (picks 2A): an organization-wide Advisor reaches
-- every chapter of the selected organization; a chapter Advisor reaches the
-- chapter they have selected and hold Advisor in. Both need a current two-step
-- session (has_organization_role and member_has_chapter_role check it) and a
-- full session, not a PIN-restricted one.
create function private.advisor_reaches_chapter(p_chapter text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null
    and private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and exists (
      select 1 from public.chapters c
      where c.id = p_chapter
        and c.organization_id is not null
        and c.organization_id = private.current_member_organization()
        and (private.has_organization_role(c.organization_id, array['advisor'])
          or (c.id = private.current_member_chapter()
              and private.member_has_chapter_role(c.id, array['advisor']))));
$function$;
revoke all on function private.advisor_reaches_chapter(text)
  from public, anon, authenticated, service_role;
comment on function private.advisor_reaches_chapter(text) is
  '#14661 ( project decision pick 2A): true when the caller is an organization-wide Advisor of the chapter''s organization (the selected one), or a chapter Advisor of their selected chapter; needs a current two-step session and a full (not PIN-restricted) session.';

-- The invitation desk gate for create, resend and revoke. An Admin or
-- President goes through the shared gate exactly as before (same locks, same
-- refusals). An Advisor whose reach covers the selected chapter takes the same
-- two locks and is checked again after them.
create function private.require_member_invitation_manager_chapter()
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  selected_chapter text;
  selected_org uuid;
  locked_chapter text;
  locked_org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  selected_chapter := private.current_member_chapter();
  if selected_chapter is not null
     and (private.member_has_chapter_role(selected_chapter, array['admin'])
          or private.member_invitation_chapter_presided(selected_chapter)) then
    return private.require_member_invitation_inviter_chapter();
  end if;
  select c.organization_id into selected_org
  from public.chapters c
  where c.id = selected_chapter;
  if caller is null
     or selected_chapter is null
     or selected_org is null
     or not private.advisor_reaches_chapter(selected_chapter) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || selected_org::text, 509));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));

  select p.chapter_id, c.organization_id into locked_chapter, locked_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if locked_chapter is distinct from selected_chapter
     or locked_org is distinct from selected_org
     or not private.advisor_reaches_chapter(locked_chapter) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  return locked_chapter;
end;
$function$;
revoke all on function private.require_member_invitation_manager_chapter()
  from public, anon, authenticated, service_role;
comment on function private.require_member_invitation_manager_chapter() is
  '#14661: the invitation desk gate of create, resend and revoke member invitation. An Admin or President goes through private.require_member_invitation_inviter_chapter() unchanged; an Advisor reaching the selected chapter takes the same locks and is checked again after them.';

-- The read twin for get_member_invitations, without locks; it runs inside
-- private.lock_case_graph_read() like private.member_invitation_inviter_chapter_read().
create function private.member_invitation_manager_chapter_read()
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  selected_chapter text;
  selected_org uuid;
  profile_chapter text;
  profile_org uuid;
begin
  if not private.lifecycle_read_admitted() then
    raise exception 'invitation read requires the shared read admission' using errcode = '55000';
  end if;
  caller := (select auth.uid());
  selected_chapter := private.current_member_chapter();
  if selected_chapter is not null
     and (private.member_has_chapter_role(selected_chapter, array['admin'])
          or private.member_invitation_chapter_presided(selected_chapter)) then
    return private.member_invitation_inviter_chapter_read();
  end if;
  select c.organization_id into selected_org
  from public.chapters c
  where c.id = selected_chapter;
  if caller is null
     or selected_chapter is null
     or selected_org is null
     or not private.advisor_reaches_chapter(selected_chapter) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  select p.chapter_id, c.organization_id into profile_chapter, profile_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if profile_chapter is distinct from selected_chapter
     or profile_org is distinct from selected_org
     or not private.advisor_reaches_chapter(profile_chapter) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  return profile_chapter;
end;
$function$;
revoke all on function private.member_invitation_manager_chapter_read()
  from public, anon, authenticated, service_role;
comment on function private.member_invitation_manager_chapter_read() is
  '#14661: the invitation reader''s chapter check for get_member_invitations. An Admin or President goes through private.member_invitation_inviter_chapter_read() unchanged; an Advisor reaching the selected chapter passes with the same checks, without locks.';

CREATE OR REPLACE FUNCTION public.set_member_chapter_role(p_user_id uuid, p_chapter_id text, p_role text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_org uuid;
  org_admin boolean;
  chapter_admin boolean;
  as_advisor boolean;
  role_key text := p_user_id::text || ':' || p_role || ':' || p_chapter_id;
  before_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer', 'roster') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  -- #14531: the roster office is granted and revoked only from a full session
  -- at aal2 with a second factor, and granted only while its switch is on
  -- (held means it does not exist).
  if p_role = 'roster' then
    perform private.member_pin_require_full_session();
    if not private.roster_office_session() then
      raise exception 'second factor required' using errcode = '42501';
    end if;
    if coalesce(p_enabled, false)
       and not private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office') then
      raise exception 'unknown role' using errcode = '22023';
    end if;
  end if;

  -- #14659: a Regional rep is given a region, never a
  -- chapter. Granting the chapter role is refused before any lock or write;
  -- removing an old chapter grant still works.
  if p_role='regional_rep' and p_enabled is distinct from false then
    raise exception 'A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.' using errcode='22023';
  end if;
  if p_role='regional_rep' then
    perform private.require_region_manager(target_org,p_role);
    if p_user_id=caller or p_enabled is null then
      raise exception 'another active member required' using errcode='42501';
    end if;
  end if;
  -- Reject implausible callers without letting them wait on an admin lock.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  chapter_admin := not org_admin
    and p_chapter_id is not distinct from private.current_member_chapter()
    and (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp'])));
  -- #14661: an Advisor gives and removes
  -- Steward, Grievance coordinator and Advisor in every chapter they reach (an
  -- organization-wide Advisor the whole local, a chapter Advisor their own
  -- chapter), never Admin or an office, and never their own roles.
  as_advisor := not org_admin and not chapter_admin
    and p_role in ('steward','coordinator','advisor')
    and private.advisor_reaches_chapter(p_chapter_id);
  if not (org_admin or chapter_admin or as_advisor) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if as_advisor and p_user_id = caller then
    raise exception 'an Advisor cannot change their own roles' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || target_org::text, 509));

  -- All authoritative authorization and target-membership checks occur after
  -- the tenant authorization lock. This prevents a queued chapter-admin grant
  -- from restoring authority revoked by the transaction ahead of it.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  chapter_admin := not org_admin
    and p_chapter_id is not distinct from private.current_member_chapter()
    and (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp'])));
  -- #14661: an Advisor gives and removes
  -- Steward, Grievance coordinator and Advisor in every chapter they reach (an
  -- organization-wide Advisor the whole local, a chapter Advisor their own
  -- chapter), never Admin or an office, and never their own roles.
  as_advisor := not org_admin and not chapter_admin
    and p_role in ('steward','coordinator','advisor')
    and private.advisor_reaches_chapter(p_chapter_id);
  if not (org_admin or chapter_admin or as_advisor) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if as_advisor and p_user_id = caller then
    raise exception 'an Advisor cannot change their own roles' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.member_chapter_memberships m
    where m.user_id = p_user_id and m.chapter_id = p_chapter_id and m.status = 'active'
  ) then
    raise exception 'active chapter membership required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_memberships om
    where om.user_id = p_user_id and om.organization_id = target_org and om.status = 'active'
  ) then
    raise exception 'active organization membership required' using errcode = '22023';
  end if;
  if p_role='steward' and coalesce(p_enabled,false) then
    raise exception 'steward requires an explicit chapter unit; use set_member_access_role' using errcode='22023';
  end if;
  before_state := private.learning_membership_state('public.member_role_chapters', role_key);

  if coalesce(p_enabled, false) then
    insert into public.member_roles (user_id, role, granted_by, chapter_id)
    values (p_user_id, p_role, caller, p_chapter_id)
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
    values (p_user_id, p_role, p_chapter_id, caller)
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
  else
    if p_role = 'admin' and p_user_id = caller and p_chapter_id = private.current_member_chapter() then
      raise exception 'an admin cannot remove the active admin role from this session' using errcode = '22023';
    end if;
    delete from public.member_role_chapters
    where user_id = p_user_id and role = p_role and chapter_id = p_chapter_id;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    -- #8311: drop or repoint a legacy role row whose chapter lost the role.
    perform private.reconcile_legacy_member_roles(p_user_id, p_role);
  end if;

  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller, case when coalesce(p_enabled, false) then 'grant_role' else 'revoke_role' end,
    p_user_id, pg_catalog.jsonb_build_object('role', p_role, 'chapterId', p_chapter_id, 'changed', changed));
  if coalesce(pg_catalog.current_setting('sg.learning_role_scope_writer', true), '') <> '1' then
    if coalesce(p_enabled, false) then
      perform private.learning_membership_journal('chapter_role_grant', 'public.member_role_chapters', role_key, before_state);
    else
      perform private.learning_membership_journal('chapter_role_revoke', 'public.member_role_chapters', role_key, before_state);
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'chapterId', p_chapter_id, 'role', p_role,
    'enabled', coalesce(p_enabled, false));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_member_access_role(p_user uuid, p_chapter text, p_role text, p_enabled boolean, p_unit uuid DEFAULT NULL::uuid, p_committee uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(),p_user],array[]::uuid[]);
declare
  role_key text := p_user::text || ':' || p_role || ':' || p_chapter;
  before_state jsonb;
  existing_steward boolean;
  org uuid;
  role_rows integer := 0;
  changed boolean := false;
  as_advisor boolean := false;
begin
  if not private.mfa_satisfied() or not (private.chapter_access_leadership(p_chapter) or (p_role in ('steward','coordinator','advisor') and private.advisor_reaches_chapter(p_chapter))) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not (private.chapter_access_leadership(p_chapter) or (p_role in ('steward','coordinator','advisor') and private.advisor_reaches_chapter(p_chapter))) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  org:=private.current_member_organization();
  -- #14661: an Advisor in reach (see private.advisor_reaches_chapter) passes
  -- for Steward, Grievance coordinator and Advisor; an Admin keeps the Admin path.
  as_advisor := p_role in ('steward','coordinator','advisor')
    and not (private.has_organization_role(org,array['admin'])
      or (p_chapter is not distinct from private.current_member_chapter() and private.member_has_chapter_role(p_chapter,array['admin'])))
    and private.advisor_reaches_chapter(p_chapter);
  if not private.has_organization_role(org,array['admin']) and not as_advisor and p_chapter is distinct from private.current_member_chapter() then
    raise exception 'own chapter required' using errcode='42501';
  end if;
  if as_advisor and p_user = auth.uid() then
    raise exception 'an Advisor cannot change their own roles' using errcode='42501';
  end if;
  if p_role='steward' and coalesce(p_enabled,false) and (p_unit is null or p_committee is not null) then
    raise exception 'steward requires one chapter unit' using errcode='22023';
  end if;
  if p_unit is not null and p_committee is not null then raise exception 'choose one role scope' using errcode='22023'; end if;
  if (p_unit is not null or p_committee is not null) and p_role not in ('steward','coordinator','advisor','secretary','records') then raise exception 'role does not support that scope' using errcode='22023'; end if;
  if p_unit is not null and not exists(select 1 from private.chapter_units where id=p_unit and chapter_id=p_chapter) then raise exception 'unit outside chapter' using errcode='42501'; end if;
  if p_committee is not null and not exists(select 1 from private.chapter_committees where id=p_committee and chapter_id=p_chapter) then raise exception 'committee outside chapter' using errcode='42501'; end if;
  -- #8589 round 1: while an organization steward grant survives, the chapter
  -- steward unit is what limits it here; refuse removing it with a clear answer.
  if p_role='steward' and not coalesce(p_enabled,false)
     and exists(select 1 from public.organization_role_grants where organization_id=org and user_id=p_user and role='steward') then
    raise exception 'revoke the organization steward grant through organization administration' using errcode='22023';
  end if;
  -- Existing organization-only stewards keep their organization grant.
  -- This path can only update a migrated assignment, never create one.
  if p_role='steward' and exists(select 1 from private.organization_steward_unit_assignments
      where user_id=p_user and chapter_id=p_chapter and organization_id=org) then
    if not coalesce(p_enabled,false) then
      raise exception 'revoke the organization steward grant through organization administration' using errcode='22023';
    end if;
    if not exists(select 1 from public.organization_memberships
        where organization_id=org and user_id=p_user and status='active') then
      raise exception 'active organization membership required' using errcode='42501';
    end if;
    update private.organization_steward_unit_assignments
      set unit_id=p_unit,legacy_chapter_coverage=false
      where user_id=p_user and chapter_id=p_chapter and organization_id=org;
    insert into public.member_admin_audit(actor,action,target_user,detail)
      values(auth.uid(),'role_scope_updated',p_user,pg_catalog.jsonb_build_object(
        'chapterId',p_chapter,'role','steward','unitId',p_unit,
        'organizationGrantBacked',true,'legacyChapterCoverage',false,'enabled',true));
    return pg_catalog.jsonb_build_object('updated',true);
  end if;
  before_state := private.learning_membership_state('public.member_role_chapters', role_key);
  -- The inner role change leaves its journalling to this call, which
  -- journals the role and its scope as one change below.
  perform pg_catalog.set_config('sg.learning_role_scope_writer', '1', true);
  if p_role='steward' and coalesce(p_enabled,false) then
    if not exists(select 1 from public.member_chapter_memberships where user_id=p_user and chapter_id=p_chapter and status='active')
       or not exists(select 1 from public.organization_memberships where user_id=p_user and organization_id=org and status='active') then
      raise exception 'active membership required' using errcode='22023';
    end if;
    -- #8589 stage 148: only a steward grant in this chapter is existing
    -- authority. The organization grant alone is not (a migrated assignment
    -- was updated above), so a first assignment needs an Admin.
    existing_steward:=exists(select 1 from public.member_role_chapters where user_id=p_user and chapter_id=p_chapter and role='steward');
    -- The new chapter-lead path only narrows an existing steward's scope.
    -- A fresh role still requires the same admin authority as the nested setter
    -- (an Admin, or an Advisor in reach since #14661).
    if not existing_steward and not (private.has_organization_role(org,array['admin']) or private.member_has_chapter_role(p_chapter,array['admin']) or as_advisor) then
      raise exception 'admin required for a new steward grant' using errcode='42501';
    end if;
    insert into public.member_roles(user_id,role,chapter_id,granted_by)
    values(p_user,'steward',p_chapter,auth.uid()) on conflict(user_id,role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters(user_id,role,chapter_id,granted_by)
    values(p_user,'steward',p_chapter,auth.uid()) on conflict(user_id,role,chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
    if not existing_steward then
      insert into public.member_admin_audit(actor,action,target_user,detail)
      values(auth.uid(),'grant_role',p_user,pg_catalog.jsonb_build_object('chapterId',p_chapter,'role','steward','changed',changed));
    end if;
  else
    perform public.set_member_chapter_role(p_user,p_chapter,p_role,p_enabled);
  end if;
  perform pg_catalog.set_config('sg.learning_role_scope_writer', '', true);
  if coalesce(p_enabled,false) and (p_unit is not null or p_committee is not null) then
    insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id,committee_id)
    values(p_user,p_chapter,p_role,p_unit,p_committee)
    on conflict(user_id,chapter_id,role) do update set unit_id=excluded.unit_id,committee_id=excluded.committee_id,legacy_chapter_coverage=false;
  else
    delete from private.chapter_role_scopes where user_id=p_user and chapter_id=p_chapter and role=p_role;
  end if;
  insert into public.member_admin_audit(actor,action,target_user,detail) values(auth.uid(),'role_scope_updated',p_user,
    pg_catalog.jsonb_build_object('chapterId',p_chapter,'role',p_role,'unitId',p_unit,'committeeId',p_committee,'enabled',coalesce(p_enabled,false)));
  if not coalesce((before_state ->> 'granted')::boolean, false) and coalesce(p_enabled, false) then
    perform private.learning_membership_journal('chapter_role_grant', 'public.member_role_chapters', role_key, before_state);
  elsif not coalesce(p_enabled, false) then
    perform private.learning_membership_journal('chapter_role_revoke', 'public.member_role_chapters', role_key, before_state);
  else
    perform private.learning_membership_journal('chapter_role_scope', 'public.member_role_chapters', role_key, before_state);
  end if;
  return pg_catalog.jsonb_build_object('updated',true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_member_invitation(p_email text, p_full_name text, p_chapter_id text, p_initial_role text, p_locale text, p_token_hash text, p_unit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  target_chapter text := pg_catalog.btrim(coalesce(p_chapter_id, ''));
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_role text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_initial_role, ''))), '');
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  name_parts text[];
  clean_first text;
  clean_initials text;
  invitation_row public.member_invitations%rowtype;
  as_admin boolean;
  as_advisor boolean;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- An admin may invite into any chapter they administer in the selected
  -- organization. A chapter President may invite only into a chapter they
  -- preside over, and only as a plain member (owner decision, October 4,
  -- 2026). The desk gate above already holds the organization-role lock.
  -- #14661: an Advisor invites into
  -- every chapter they reach, as a plain member or starting as Steward,
  -- Grievance coordinator or Advisor.
  as_admin := private.member_invitation_chapter_administrable(target_chapter);
  as_advisor := not as_admin
    and (clean_role is null or clean_role in ('steward','coordinator','advisor'))
    and private.advisor_reaches_chapter(target_chapter);
  if not as_admin and not as_advisor and (clean_role is not null
     or not private.member_invitation_chapter_presided(target_chapter)) then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  if clean_role is not null and (coalesce(auth.jwt()->>'aal','')<>'aal2' or not private.has_second_factor(caller)) then raise exception 'two-step sign-in required for starting access' using errcode='42501'; end if;

  -- #14659: no Regional rep starting access.
  if clean_role='regional_rep' then
    raise exception 'A Regional rep is given a region by an Advisor or admin, not a chapter. Nothing was changed.' using errcode='22023';
  end if;
  if clean_role='steward' and p_unit_id is null then
    raise exception 'steward invitation requires a chapter unit' using errcode='22023';
  end if;
  if p_unit_id is not null and not exists(select 1 from private.chapter_units
      where id=p_unit_id and chapter_id=target_chapter and organization_id=private.current_member_organization()) then
    raise exception 'unit outside invitation chapter' using errcode='42501';
  end if;
  -- Count before duplicate/existing-account branches. Those branches must not
  -- be a free unbounded address-probing endpoint.
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'create-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_admin_hourly'), interval '1 hour'
  ) or not private.consume_member_invitation_admin_limit(
    'chapter:' || target_chapter, 'chapter-day', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_chapter_daily'), interval '1 day'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  if pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or clean_hash !~ '^[0-9a-f]{64}$'
     or clean_locale not in ('en', 'es')
     or (clean_role is not null and clean_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'vp', 'admin', 'secretary', 'records', 'treasurer')) then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  name_parts := pg_catalog.regexp_split_to_array(clean_name, '[[:space:]]+');
  clean_first := name_parts[1];
  clean_initials := pg_catalog.upper(
    pg_catalog.left(clean_first, 1)
    || case when pg_catalog.array_length(name_parts, 1) > 1
       then pg_catalog.left(name_parts[pg_catalog.array_length(name_parts, 1)], 1)
       else '' end
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509)
  );

  perform private.expire_member_invitation_email(clean_email);

  if exists (
    select 1 from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
  ) or exists (
    select 1 from public.member_invitations i
    where i.normalized_email = clean_email and i.status in ('pending', 'accepting')
  ) then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     expires_at)
  values
    (clean_email, clean_name, clean_first, clean_initials, target_chapter,
     clean_role, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '15 minutes')
  returning * into invitation_row;
  if p_unit_id is not null then
    insert into private.member_invitation_units(invitation_id,unit_id) values(invitation_row.id,p_unit_id);
  end if;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', invitation_row.id::text);

  perform private.audit_member_invitation(
    invitation_row.id, target_chapter, caller, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', target_chapter,
      'initialRole', clean_role, 'locale', clean_locale,
      'deliveryVersion', invitation_row.delivery_version)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.resend_member_invitation(p_invitation_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Installed Main carries this routine wrapped by the reviewed case-graph
  -- entry block of 20260907151000 (gate before declaration initializers);
  -- re-emitting it keeps that outer gate.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  old_row public.member_invitations%rowtype;
  new_row public.member_invitations%rowtype;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'resend-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_resend_admin_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;
  if clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  -- An invitation of any chapter the caller administers in the selected
  -- organization; every other id gets the same no-op answer as a missing one.
  select * into old_row
  from public.member_invitations
  where id = p_invitation_id
    and (private.member_invitation_chapter_administrable(chapter_id)
         or (initial_role is null and kind = 'provision'
             and private.member_invitation_chapter_presided(chapter_id))
         -- #14661: an Advisor manages invitations they could have sent.
         or (kind = 'provision' and (initial_role is null or initial_role in ('steward','coordinator','advisor'))
             and private.advisor_reaches_chapter(chapter_id)))
  for update;
  if not found or old_row.status not in ('pending', 'delivery_failed', 'expired') then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;
  if not private.consume_member_invitation_admin_limit(
    'invitation:' || old_row.id::text, 'invitation-resend-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_resend_per_invite_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  update public.member_invitations
  set status = 'superseded', token_hash = null, failure_code = null
  where id = old_row.id;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     replaces_id, expires_at, kind, source)
  values
    (old_row.normalized_email, old_row.full_name, old_row.first_name,
     old_row.initials, old_row.chapter_id, old_row.initial_role, old_row.locale,
     clean_hash, 'pending', old_row.delivery_version + 1, caller, old_row.id,
     clock_timestamp() + case when old_row.source = 'roster' then interval '7 days' else interval '15 minutes' end,
     old_row.kind, old_row.source)
  returning * into new_row;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', new_row.id::text);

  perform private.audit_member_invitation(
    new_row.id, new_row.chapter_id, caller, 'invite_resent',
    pg_catalog.jsonb_build_object('chapterId', new_row.chapter_id,
      'deliveryVersion', new_row.delivery_version,
      'replacesInvitationId', old_row.id)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', new_row.id,
    'deliveryVersion', new_row.delivery_version,
    'expiresAt', new_row.expires_at,
    'normalizedEmail', new_row.normalized_email,
    'fullName', new_row.full_name,
    'locale', new_row.locale,
    'source', new_row.source
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_member_invitation(p_invitation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  invitation_row public.member_invitations%rowtype;
  learning_before jsonb;
  held boolean;
  held_entry uuid;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  -- An invitation of any chapter the caller administers in the selected
  -- organization; every other id gets the same no-op answer as a missing one.
  select * into invitation_row
  from public.member_invitations
  where id = p_invitation_id
    and (private.member_invitation_chapter_administrable(chapter_id)
         or (initial_role is null and kind = 'provision'
             and private.member_invitation_chapter_presided(chapter_id))
         -- #14661: an Advisor manages invitations they could have sent.
         or (kind = 'provision' and (initial_role is null or initial_role in ('steward','coordinator','advisor'))
             and private.advisor_reaches_chapter(chapter_id)))
  for update;
  if not found or invitation_row.status not in ('pending', 'delivery_failed', 'expired') then
    return pg_catalog.jsonb_build_object('accepted', true, 'revoked', false);
  end if;

  learning_before := private.learning_invitation_state(invitation_row.id);
  held := private.learning_period_running(private.current_mobile_staff_organization()) is not null;
  update public.member_invitations
  set status = 'revoked',
      token_hash = case when held then token_hash end,
      revoked_at = clock_timestamp(),
      failure_code = null,
      learning_revoke_held_at = case when held then clock_timestamp() end
  where id = invitation_row.id;
  if held then
    held_entry := private.learning_journal_append('invitation_revoke', 'public.member_invitations', invitation_row.id::text, null,
      private.learning_fingerprint(private.learning_invitation_state(invitation_row.id)), null, learning_before);
    if held_entry is null then
      -- The period closed while this waited: an ordinary revoke.
      update public.member_invitations
      set token_hash = null, learning_revoke_held_at = null
      where id = invitation_row.id;
    end if;
  end if;

  perform private.audit_member_invitation(
    invitation_row.id, invitation_row.chapter_id, caller, 'invite_revoked',
    pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
      'deliveryVersion', invitation_row.delivery_version)
  );
  -- Outside a period the answer is exactly what it always was.
  return pg_catalog.jsonb_build_object('accepted', true, 'revoked', true)
    || case when held_entry is null then '{}'::jsonb else pg_catalog.jsonb_build_object('learningEntryId', held_entry) end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_member_invitation_delivery(p_invitation_id uuid, p_delivery_version integer, p_outcome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  invitation_row public.member_invitations%rowtype;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;
  if p_outcome not in ('sent', 'failed') then
    raise exception 'invalid delivery outcome' using errcode = '22023';
  end if;

  select * into invitation_row
  from public.member_invitations
  where id = p_invitation_id
    and (private.member_invitation_chapter_administrable(chapter_id)
         or (initial_role is null and kind = 'provision'
             and private.member_invitation_chapter_presided(chapter_id))
         -- #14661: an Advisor manages invitations they could have sent.
         or (kind = 'provision' and (initial_role is null or initial_role in ('steward','coordinator','advisor'))
             and private.advisor_reaches_chapter(chapter_id)))
    and delivery_version = p_delivery_version
  for update;
  if not found or invitation_row.status <> 'pending' then
    return pg_catalog.jsonb_build_object('recorded', false);
  end if;

  if p_outcome = 'sent' then
    update public.member_invitations
    set sent_at = clock_timestamp()
    where id = invitation_row.id;
    perform private.audit_member_invitation(
      invitation_row.id, invitation_row.chapter_id, caller, 'invite_sent',
      pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
        'deliveryVersion', invitation_row.delivery_version)
    );
  else
    update public.member_invitations
    set status = 'delivery_failed', token_hash = null,
        expires_at = clock_timestamp(), failure_code = 'provider_unavailable'
    where id = invitation_row.id;
    perform private.audit_member_invitation(
      invitation_row.id, invitation_row.chapter_id, caller, 'invite_delivery_failed',
      pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
        'deliveryVersion', invitation_row.delivery_version,
        'failureClass', 'provider_unavailable')
    );
  end if;
  return pg_catalog.jsonb_build_object('recorded', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_member_invitations(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.member_invitation_manager_chapter_read();
  cap integer := greatest(1, least(coalesce(p_limit, 50), 100));
  chapter_name text;
  caller_org uuid;
  administrable text[];
  presided text[];
  advised text[];
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id, c.name, c.organization_id into caller_chapter, chapter_name, caller_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if caller_chapter is null or caller_org is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  -- Chapters the caller administers (every invitation, any starting access)
  -- and, separately, chapters the caller presides over without administering
  -- them (plain-member invitations only).
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into administrable
  from public.chapters c
  where c.organization_id = caller_org
    and private.member_invitation_chapter_administrable(c.id);
  -- #14661: chapters an Advisor reaches without administering them (plain
  -- members, or starting as Steward, Grievance coordinator or Advisor).
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into advised
  from public.chapters c
  where c.organization_id = caller_org
    and not (c.id = any(administrable))
    and private.advisor_reaches_chapter(c.id);
  select coalesce(pg_catalog.array_agg(c.id order by c.order_index, c.name, c.id), array[]::text[])
    into presided
  from public.chapters c
  where c.organization_id = caller_org
    and not (c.id = any(administrable))
    and not (c.id = any(advised))
    and private.member_invitation_chapter_presided(c.id);

  return pg_catalog.jsonb_build_object(
    'chapter', pg_catalog.jsonb_build_object('id', caller_chapter, 'name', chapter_name),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name,
          'grantsAccess', c.id = any(administrable),
          -- null: any starting access (grantsAccess); otherwise the only
          -- starting roles this caller may give in the chapter.
          'grantableRoles', case
            when c.id = any(administrable) then null
            when c.id = any(advised) then '["steward","coordinator","advisor"]'::jsonb
            else '[]'::jsonb end)
        order by c.order_index, c.name, c.id)
      from public.chapters c
      where c.id = any(administrable) or c.id = any(advised) or c.id = any(presided)
    ), '[]'::jsonb),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'kind', s.kind,
        'normalizedEmail', s.normalized_email,
        'fullName', s.full_name,
        'chapterId', s.chapter_id,
        'chapterName', s.chapter_name,
        'initialRole', s.initial_role,
        'locale', s.locale,
        'status', case when s.status = 'pending' and s.expires_at <= clock_timestamp()
                  then 'expired' else s.status end,
        'deliveryVersion', s.delivery_version,
        'replacesId', s.replaces_id,
        'expiresAt', s.expires_at,
        'createdAt', s.created_at,
        'acceptedAt', s.accepted_at,
        'revokedAt', s.revoked_at,
        -- #8171: who sent it. A member-sent invitation names its member, even
        -- after an administrator resent it.
        'source', s.source,
        'sentByMemberName', case when s.source = 'member' then (
          select p.full_name from public.member_profiles p
          where p.id = private.member_sent_invitation_sender(s.id)) end
      ) order by s.created_at desc, s.id)
      -- The cap applies per chapter to history, as it did when the desk saw one
      -- chapter; actionable rows are never pushed out by it.
      from pg_catalog.unnest(administrable || advised || presided) as a(chapter_id)
      cross join lateral (
        select i.*, c.name as chapter_name
        from public.member_invitations i
        join public.chapters c on c.id = i.chapter_id
        where i.chapter_id = a.chapter_id and i.status <> 'superseded'
          and (a.chapter_id = any(administrable)
               or (i.kind = 'provision' and (i.initial_role is null
                   or (a.chapter_id = any(advised) and i.initial_role in ('steward','coordinator','advisor')))))
          -- Newest history up to the cap, plus every invitation still
          -- actionable (live, accepting or failed delivery): a roster import
          -- keeps hundreds live for 7 days, and each must stay revocable.
          and (i.id in (
                 select newest.id from public.member_invitations newest
                 where newest.chapter_id = a.chapter_id and newest.status <> 'superseded'
                   and (a.chapter_id = any(administrable)
                        or (newest.kind = 'provision' and (newest.initial_role is null
                            or (a.chapter_id = any(advised) and newest.initial_role in ('steward','coordinator','advisor')))))
                 order by newest.created_at desc, newest.id
                 limit cap)
               or i.status in ('accepting', 'delivery_failed')
               or (i.status = 'pending' and i.expires_at > clock_timestamp()))
        order by i.created_at desc, i.id
      ) s
    ), '[]'::jsonb)
  );
end;
end;
$function$;

do $assert_advisor_reach_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the Advisor reach change: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_advisor_reach_lifecycle$;

notify pgrst, 'reload schema';
commit;

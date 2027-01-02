-- LEDGER-1620: record on each staff role grant and revoke what it changed, and
-- count only proven grants on the Admin desk.
--
-- #13252 (PR #13918) left the Admin desk's "Staff roles granted" History
-- unavailable in every period: set_member_chapter_role wrote a grant_role
-- audit row even when both role inserts did nothing, finalize_member_invitation
-- assigned a chapter role with no audit row, and revokes were audited the same
-- way.
--
-- Every writer of a chapter role grant_role or revoke_role audit row now puts
-- in its detail whether it changed a role row ("changed": true or false, from
-- GET DIAGNOSTICS ROW_COUNT on the role inserts or delete); the row is still
-- written when nothing changed, since Recent admin activity lists it.
-- finalize_member_invitation writes a grant_role audit row for the role it
-- assigns, only when that role was actually inserted. Gate r6s1: its audit
-- is bound to the stored invitation chapter and validated pending identity,
-- independently of the inviter's current workspace. The audit trigger retains
-- its ordinary actor-derived and exact recovery exceptions unchanged. Each function is its
-- latest definition with only those audit changes:
--   public.set_member_chapter_role       20261113115000
--   public.set_member_access_role        20261113115000 (its own steward grant)
--   public.finalize_member_invitation    20261113115000
--   private.learning_undo_chapter_role   20261113115000
--   private.finalize_due_chapter_leadership_claims 20261003051000
-- The organization's first admin, granted when it is created (private.grant_founder_organization_admin,
-- public.bootstrap_first_organization, public.create_my_organization, each its
-- live definition), now writes the same organization_role_granted event.
-- The organization-wide writers (set_member_organization_role 20261202234440,
-- learning_undo_organization_role 20261113115000) already write their
-- organization_role_granted/_revoked event only on a real change and are left
-- as they are.
--
-- private.role_grant_provenance_epoch records, once and at apply time, when
-- grants began recording what they changed. public.get_admin_desk_trends
-- (#13252's definition otherwise) counts as roleGrants, for a period that
-- starts at or after it, the chapter grant_role audit rows whose detail says
-- changed true plus the organization-wide granted events; a period that starts
-- before it stays History unavailable. The floor and the partition-D guard are
-- unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
declare
  pin record;
begin
  for pin in
    select * from (values
      ('private.assign_member_admin_audit_organization()', '569531110bb08f085ed7d31e76c5a19c'),
      ('public.set_member_chapter_role(uuid,text,text,boolean)', 'aa200828c600ba34cbb6d5bd9cbf273c'),
      ('public.set_member_access_role(uuid,text,text,boolean,uuid,uuid)', '318ba876b215cb674f7fb7df49528475'),
      ('public.finalize_member_invitation(uuid,uuid)', '709d69dfde1afc5c6a12232826f401e1'),
      ('private.learning_undo_chapter_role(text,jsonb)', '1c4fc904f16b634743307be6a75d5943'),
      ('private.finalize_due_chapter_leadership_claims(integer)', '8e8d08732424579d5c2f2f0592a64469'),
      ('public.get_admin_desk_trends(text,integer)', '5672f1986ed8462d490e1c5a64bd62af'),
      ('private.grant_founder_organization_admin()', '4c64e497ae98a74270e97ecb71c9284c'),
      ('public.bootstrap_first_organization(text,text,uuid,text,text,text,uuid)', 'cb0463dfc40bbc600c3039ef9175afbd'),
      ('public.create_my_organization(text,uuid)', '38b81864eb50058bf11c3a601cb31e16')
    ) as pins(signature, digest)
  loop
    if pg_catalog.to_regprocedure(pin.signature) is null
      or pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
    -- No function here carries a setting beyond its search_path; a later one
    -- would be dropped by the re-emit, so refuse.
    if (select p.proconfig from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(pin.signature))
        is distinct from array['search_path=""'] then
      raise exception 'unreviewed predecessor settings: %', pin.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regclass('private.role_grant_provenance_epoch') is not null then
    raise exception 'role grant provenance epoch already exists' using errcode = '55000';
  end if;
end;
$predecessors$;

-- When staff role grants began recording what they changed: one row, written
-- at apply time. Read by the Admin desk's trend; no API role reaches it.
create table private.role_grant_provenance_epoch (
  singleton boolean primary key default true check (singleton),
  recorded_from timestamptz not null default pg_catalog.now()
);
alter table private.role_grant_provenance_epoch enable row level security;
alter table private.role_grant_provenance_epoch force row level security;
revoke all on table private.role_grant_provenance_epoch from public, anon, authenticated, service_role;
insert into private.role_grant_provenance_epoch (singleton) values (true);
comment on table private.role_grant_provenance_epoch is
  'LEDGER-1620: the instant (migration apply time) from which every chapter role grant_role/revoke_role audit row records detail.changed and invitation role assignments are audited. Staff role grants in periods that start before it are History unavailable on the Admin desk. One row; never updated.';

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
  role_key text := p_user_id::text || ':' || p_role || ':' || p_chapter_id;
  before_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'organizer', 'coordinator', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;

  -- Reject implausible callers without letting them wait on an admin lock.
  org_admin := private.has_organization_role(target_org, array['admin']);
  if not org_admin and p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not org_admin and not (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || target_org::text, 509));

  -- All authoritative authorization and target-membership checks occur after
  -- the tenant authorization lock. This prevents a queued chapter-admin grant
  -- from restoring authority revoked by the transaction ahead of it.
  org_admin := private.has_organization_role(target_org, array['admin']);
  if not org_admin and p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not org_admin and not (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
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
begin
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  org:=private.current_member_organization();
  if not private.has_organization_role(org,array['admin']) and p_chapter is distinct from private.current_member_chapter() then
    raise exception 'own chapter required' using errcode='42501';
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
    -- A fresh role still requires the same admin authority as the nested setter.
    if not existing_steward and not (private.has_organization_role(org,array['admin']) or private.member_has_chapter_role(p_chapter,array['admin'])) then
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

CREATE OR REPLACE FUNCTION private.assign_member_admin_audit_organization()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  selected_org uuid;
  active_org uuid;
  invitation_row public.member_invitations%rowtype;
  invitation_org uuid;
begin
  -- The service finalizer has bound this pending account to its locked
  -- invitation before writing the grant. Use that stored relationship,
  -- never the inviter's current workspace or an organization in JSON detail.
  if new.action = 'grant_role' and new.target_user is not null
     and (select auth.role()) = 'service_role' then
    begin
      select i.* into strict invitation_row
      from public.member_invitations i
      where i.auth_user_id = new.target_user
        and i.status = 'accepting' and i.initial_role is not null;
    exception
      when no_data_found then null;
      when too_many_rows then
        raise exception 'invitation audit binding mismatch' using errcode = '42501';
    end;
    if invitation_row.id is not null then
      select c.organization_id into invitation_org
      from public.chapters c
      join public.organizations o on o.id = c.organization_id and o.status = 'active'
      where c.id = invitation_row.chapter_id;
      if invitation_org is null
         or new.actor is distinct from invitation_row.invited_by
         or new.detail is distinct from pg_catalog.jsonb_build_object(
           'role', invitation_row.initial_role, 'chapterId', invitation_row.chapter_id, 'changed', true)
         or (new.organization_id is not null and new.organization_id is distinct from invitation_org)
         or not exists (
           select 1 from auth.users u
           where u.id = new.target_user
             and pg_catalog.lower(u.email) = invitation_row.normalized_email
             and u.raw_user_meta_data ->> 'union_base_invitation_id' = invitation_row.id::text
             and u.raw_user_meta_data ->> 'chapter_id' = invitation_row.chapter_id
             and u.raw_app_meta_data ->> 'union_ground_provisioning' = 'pending'
             and u.banned_until > pg_catalog.clock_timestamp())
         or not exists (
           select 1 from public.member_profiles p
           where p.id = new.target_user and p.chapter_id = invitation_row.chapter_id)
         or not exists (
           select 1 from public.member_chapter_memberships m
           where m.user_id = new.target_user and m.chapter_id = invitation_row.chapter_id and m.status = 'active')
         or not exists (
           select 1 from public.member_role_chapters r
           where r.user_id = new.target_user and r.chapter_id = invitation_row.chapter_id and r.role = invitation_row.initial_role) then
        raise exception 'invitation audit binding mismatch' using errcode = '42501';
      end if;
      new.organization_id := invitation_org;
      return new;
    end if;
  end if;

  if new.actor is null then
    if new.organization_id is not null then
      raise exception 'audit organization requires an actor' using errcode = '42501';
    end if;
    return new;
  end if;

  select c.organization_id into selected_org
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id
  where p.id = new.actor;

  if selected_org is null then
    if new.organization_id is not null then
      raise exception 'orphan audit rows cannot name an organization' using errcode = '42501';
    end if;
    new.organization_id := null;
    return new;
  end if;

  select c.organization_id into active_org
  from public.member_profiles p
  join public.chapters c on c.id = p.chapter_id
  join public.organizations o
    on o.id = c.organization_id
   and o.status = 'active'
  join public.member_chapter_memberships cm
    on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
  join public.organization_memberships om
    on om.user_id = p.id
   and om.organization_id = c.organization_id
   and om.status = 'active'
  where p.id = new.actor
    and c.organization_id = selected_org;

  if active_org is null then
    -- #8491: a member's own recovery-code use is recorded even when their
    -- selected organization is not active, unscoped, so the code's
    -- consumption is never rolled back after the factor was removed.
    -- #8552: likewise a member's own completed self-service reset, with its
    -- one boolean detail, so the reset of a suspended or departed member's
    -- account leaves a trace.
    if new.target_user = new.actor
       and new.organization_id is null
       and (select auth.role()) = 'service_role'
       and ((new.action = 'mfa_recovery_code_used'
             and new.detail = '{}'::jsonb)
         or (new.action = 'self_service_password_reset'
             and new.detail in ('{"twoStepEnrolled": true}'::jsonb, '{"twoStepEnrolled": false}'::jsonb))) then
      return new;
    end if;
    raise exception 'active audit organization required' using errcode = '42501';
  end if;
  if new.organization_id is not null
     and new.organization_id is distinct from active_org then
    raise exception 'audit organization is derived from actor' using errcode = '42501';
  end if;

  new.organization_id := active_org;
  return new;
end;
$function$;

revoke all on function private.assign_member_admin_audit_organization() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finalize_member_invitation(p_invitation_id uuid, p_auth_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  invitation_row public.member_invitations%rowtype;
  invitation_org uuid;
  selected_unit uuid;
  role_rows integer := 0;
  changed boolean := false;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select * into invitation_row
  from public.member_invitations
  where id = p_invitation_id and status = 'accepting'
  for update;
  if not found then
    raise exception 'invitation unavailable' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from auth.users u
    where u.id = p_auth_user_id
      and pg_catalog.lower(u.email) = invitation_row.normalized_email
      and u.raw_user_meta_data ->> 'union_base_invitation_id' = invitation_row.id::text
      and u.raw_user_meta_data ->> 'chapter_id' = invitation_row.chapter_id
      and u.raw_app_meta_data ->> 'union_ground_provisioning' = 'pending'
      and u.banned_until > pg_catalog.clock_timestamp()
  ) or not exists (
    select 1
    from public.member_profiles p
    where p.id = p_auth_user_id and p.chapter_id = invitation_row.chapter_id
  ) or not exists (
    select 1
    from public.member_chapter_memberships m
    where m.user_id = p_auth_user_id
      and m.chapter_id = invitation_row.chapter_id
      and m.status = 'active'
  ) then
    raise exception 'invitation identity mismatch' using errcode = '22023';
  end if;

  if invitation_row.initial_role='steward' then
    selected_unit:=private.member_invitation_selected_unit(invitation_row.id,invitation_row.chapter_id);
    if selected_unit is null then raise exception 'steward invitation requires a unit' using errcode='22023'; end if;
  end if;
  if invitation_row.initial_role is not null then
    select c.organization_id into invitation_org
    from public.chapters c
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    where c.id = invitation_row.chapter_id;
    if invitation_org is null then
      raise exception 'invitation audit scope unavailable' using errcode = '42501';
    end if;
  end if;
  -- Bind only the identity validated above, on the locked stored invitation.
  -- The audit trigger can then verify the grant without an actor-workspace
  -- override. Any failure rolls this association and the grant back together.
  update public.member_invitations
  set auth_user_id = p_auth_user_id, failure_code = null
  where id = invitation_row.id;

  if invitation_row.initial_role is not null then
    insert into public.member_roles (user_id, role, chapter_id, granted_by)
    values (
      p_auth_user_id, invitation_row.initial_role,
      invitation_row.chapter_id, invitation_row.invited_by
    )
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters
      (user_id, role, chapter_id, granted_by)
    values (
      p_auth_user_id, invitation_row.initial_role,
      invitation_row.chapter_id, invitation_row.invited_by
    )
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
    -- Ledger 1620: the role an invitation assigns is audited like any other
    -- grant, and only when it was actually inserted.
    if changed then
      insert into public.member_admin_audit (actor, action, target_user, organization_id, detail)
      values (invitation_row.invited_by, 'grant_role', p_auth_user_id, invitation_org,
        pg_catalog.jsonb_build_object('role', invitation_row.initial_role,
          'chapterId', invitation_row.chapter_id, 'changed', true));
    end if;
  end if;

  if invitation_row.initial_role='steward' then
    insert into private.chapter_role_scopes(user_id,chapter_id,role,unit_id)
    values(p_auth_user_id,invitation_row.chapter_id,'steward',selected_unit)
    on conflict(user_id,chapter_id,role) do update set unit_id=excluded.unit_id,committee_id=null,legacy_chapter_coverage=false;
  end if;

  return pg_catalog.jsonb_build_object('prepared', true, 'userId', p_auth_user_id);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.learning_undo_chapter_role(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target text := p_entry ->> 'target_id';
  member uuid := pg_catalog.split_part(p_entry ->> 'target_id', ':', 1)::uuid;
  role_name text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 2);
  chapter text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 3);
  image jsonb := p_entry -> 'before_image';
  wanted boolean := (p_entry -> 'before_image' ->> 'granted')::boolean;
  wanted_unit uuid := (p_entry -> 'before_image' ->> 'unit_id')::uuid;
  wanted_committee uuid := (p_entry -> 'before_image' ->> 'committee_id')::uuid;
  chapter_org uuid;
  org_admin boolean;
  current_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  select c.organization_id into chapter_org from public.chapters c where c.id = chapter;
  if p_mode = 'lock' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || chapter_org::text, 509));
    return null;
  elsif p_mode = 'state' then
    return private.learning_membership_state('public.member_role_chapters', target);
  elsif p_mode = 'before' then
    return image;
  end if;
  current_state := private.learning_membership_state('public.member_role_chapters', target);
  if p_mode = 'check' then
    org_admin := private.has_organization_role(chapter_org, array['admin']);
    if chapter_org is null or chapter_org is distinct from private.current_mobile_staff_organization()
       or (not org_admin and (chapter is distinct from private.current_member_chapter()
         or not (private.member_has_chapter_role(chapter, array['admin'])
           or (role_name in ('secretary', 'records', 'treasurer') and private.member_has_chapter_role(chapter, array['vp']))))) then
      raise exception 'you can no longer change this role' using errcode = '42501';
    end if;
    -- A scope is set or cleared only by someone who may scope roles today.
    if (wanted_unit is not null or wanted_committee is not null
        or current_state ->> 'unit_id' is not null or current_state ->> 'committee_id' is not null)
       and not (private.has_organization_role(chapter_org, array['admin']) or private.chapter_access_leadership(chapter)) then
      raise exception 'chapter leadership required' using errcode = '42501';
    end if;
    if wanted then
      if not exists (select 1 from public.member_chapter_memberships m
          where m.user_id = member and m.chapter_id = chapter and m.status = 'active')
         or not exists (select 1 from public.organization_memberships om
          where om.user_id = member and om.organization_id = chapter_org and om.status = 'active') then
        raise exception 'active chapter membership required' using errcode = '22023';
      end if;
      if (wanted_unit is not null and not exists (select 1 from private.chapter_units u where u.id = wanted_unit and u.chapter_id = chapter))
         or (wanted_committee is not null and not exists (select 1 from private.chapter_committees k where k.id = wanted_committee and k.chapter_id = chapter)) then
        raise exception 'role scope no longer exists' using errcode = '22023';
      end if;
      -- #7663: a steward is restored only with exactly one chapter unit; a
      -- before-image recorded with none (or a committee) cannot be put back.
      if role_name = 'steward' and (wanted_unit is null or wanted_committee is not null) then
        raise exception 'steward access requires a chapter and unit' using errcode = '22023';
      end if;
    elsif role_name = 'admin' and member = caller and chapter = private.current_member_chapter() then
      raise exception 'an admin cannot remove the active admin role from this session' using errcode = '22023';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if wanted then
    insert into public.member_roles (user_id, role, granted_by, chapter_id)
    values (member, role_name, caller, chapter)
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
    values (member, role_name, chapter, caller)
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
    if wanted_unit is not null or wanted_committee is not null then
      insert into private.chapter_role_scopes (user_id, chapter_id, role, unit_id, committee_id)
      values (member, chapter, role_name, wanted_unit, wanted_committee)
      on conflict (user_id, chapter_id, role) do update set unit_id = excluded.unit_id, committee_id = excluded.committee_id;
    else
      delete from private.chapter_role_scopes s where s.user_id = member and s.chapter_id = chapter and s.role = role_name;
    end if;
  else
    delete from public.member_role_chapters rc
    where rc.user_id = member and rc.role = role_name and rc.chapter_id = chapter;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    -- #8311: repoint a legacy row that named this chapter to one that still
    -- holds the role, or drop it, as the forward revoke does.
    perform private.reconcile_legacy_member_roles(member, role_name);
  end if;
  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller,
    case when wanted is distinct from (current_state ->> 'granted')::boolean
      then case when wanted then 'grant_role' else 'revoke_role' end else 'role_scope_updated' end,
    member,
    pg_catalog.jsonb_build_object('role', role_name, 'chapterId', chapter, 'unitId', wanted_unit,
      'committeeId', wanted_committee, 'learningUndo', true, 'changed', changed));
  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (chapter_org, case when wanted then 'organization_role_granted' else 'organization_role_revoked' end, caller,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('organizationId', chapter_org::text, 'chapterId', chapter, 'userId', member::text,
      'role', role_name, 'action', 'learning_undo', 'entityId', p_entry ->> 'id'));
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.finalize_due_chapter_leadership_claims(p_limit integer default 50)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  claim public.chapter_leadership_claims%rowtype;
  state jsonb;
  chapter_name text;
  recipient uuid;
  processed integer := 0;
  role_rows integer := 0;
  changed boolean := false;
begin
  for claim in
    select * from public.chapter_leadership_claims pending
    where pending.status = 'pending' and pending.effective_at <= pg_catalog.now()
    order by pending.effective_at, pending.id
    limit greatest(1, least(coalesce(p_limit, 50), 500))
    for update skip locked
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('organization-role:' || claim.organization_id::text, 509));
    state := private.chapter_leadership_recovery_state(claim.claimant_user_id, claim.chapter_id, claim.id);
    chapter_name := coalesce(state ->> 'chapterName', claim.chapter_id);

    if coalesce((state ->> 'eligible')::boolean, false)
       and (state ->> 'organizationId')::uuid = claim.organization_id then
      insert into public.member_roles (user_id, role, granted_by, chapter_id)
      values (claim.claimant_user_id, 'admin', null, claim.chapter_id)
      on conflict (user_id, role) do nothing;
      get diagnostics role_rows = row_count;
      changed := role_rows > 0;
      insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
      values (claim.claimant_user_id, 'admin', claim.chapter_id, null)
      on conflict (user_id, role, chapter_id) do nothing;
      get diagnostics role_rows = row_count;
      changed := changed or role_rows > 0;
      insert into public.member_admin_audit (actor, action, target_user, detail)
      values (null, 'grant_role', claim.claimant_user_id, pg_catalog.jsonb_build_object(
        'role', 'admin', 'chapterId', claim.chapter_id,
        'source', 'chapter_leadership_recovery', 'claimId', claim.id, 'changed', changed));
      update public.chapter_leadership_claims
      set status = 'granted', decided_at = pg_catalog.now()
      where id = claim.id;
      perform private.notify_member(claim.claimant_user_id, 'governance.leadership_claim.granted',
        pg_catalog.jsonb_build_object('chapter', chapter_name), 'general');
      for recipient in select r from private.organization_admin_recipients(claim.organization_id) r loop
        if recipient is distinct from claim.claimant_user_id then
          perform private.notify_member(recipient, 'governance.leadership_claim.granted_admins',
            pg_catalog.jsonb_build_object('chapter', chapter_name), 'general');
        end if;
      end loop;
    else
      update public.chapter_leadership_claims
      set status = 'lapsed', decided_at = pg_catalog.now(),
          lapse_reason = case
            when state ->> 'reason' in ('disabled', 'not_member', 'already_leader', 'chapter_too_new',
              'active_leader_present', 'chapter_unavailable', 'recently_rejected', 'claim_pending')
              then state ->> 'reason'
            else 'chapter_unavailable' end
      where id = claim.id;
      perform private.notify_member(claim.claimant_user_id, 'governance.leadership_claim.lapsed',
        pg_catalog.jsonb_build_object('chapter', chapter_name), 'general');
    end if;
    processed := processed + 1;
  end loop;
  return processed;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_desk_trends(p_unit text default 'month', p_periods integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  audit_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  audit_history_start constant timestamptz := timestamptz '2026-08-22 00:00:00+00';
  grants_proven_from timestamptz := (select e.recorded_from from private.role_grant_provenance_epoch e);
  zone text;
  floor_size integer;
  scope text;
  unit_keys text[];
  periods jsonb;
  event_set jsonb; grant_set jsonb; action_set jsonb;
begin
  if caller is null
     or audit_org is null
     or not private.member_has_chapter_role(private.current_member_chapter(), array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if private.organization_is_platform(audit_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = audit_org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(audit_org, caller_chapter);
  floor_size := private.organization_limit(audit_org, 'limits.analytics.anonymity_floor');

  with periods as materialized (
    select p.* from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  ),
  -- Ledger 1620: a grant is counted only when its audit row says it changed
  -- a role (detail.changed true; every writer records it from the cutover),
  -- plus organization-wide grants, whose events are written only on a real
  -- change. Each audit row is one proven change: no deduplication by target.
  grants as materialized (
    select a.id, a.created_at from public.member_admin_audit a
    join public.chapters chapter on chapter.id = a.detail ->> 'chapterId' and chapter.organization_id = audit_org
    where a.action = 'grant_role' and a.detail ->> 'changed' = 'true'
      and a.detail ->> 'role' in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    union all
    select e.id, e.created_at from public.organization_audit_events e
    where e.organization_id = audit_org and e.event_type = 'organization_role_granted'
      and not (e.metadata ? 'chapterId')
  ),
  actions as materialized (
    select m.id, m.created_at from public.member_admin_audit m
    where m.organization_id is not null and m.organization_id = audit_org
    union all
    select c.id, c.created_at from public.organization_configuration_audit c
    where c.organization_id = audit_org and c.action in ('setting_updated', 'setting_reset')
    union all
    select e.id, e.created_at from public.organization_audit_events e
    where e.organization_id = audit_org
      and e.event_type in ('organization_role_granted', 'organization_role_revoked')
      and not (e.metadata ? 'chapterId')
  ),
  -- One id set per figure and period. An event's id is text; its set holds a
  -- uuid made from it (md5), one per event. Audit rows keep their own ids.
  sets as materialized (
    select p.ordinal, p.start_day, p.end_day,
      (select coalesce(pg_catalog.jsonb_agg(distinct pg_catalog.md5(e.id)::uuid), '[]'::jsonb) from public.member_events e
        where e.chapter_id = caller_chapter and e.cancelled_at is null
          and coalesce(e.starts_at, private.local_day_start(zone, e.event_date)) >= p.start_at
          and coalesce(e.starts_at, private.local_day_start(zone, e.event_date)) < p.end_at) as event_ids,
      -- Ledger 1620: a period that starts before grants recorded what they
      -- changed cannot be proved (invitations assigned roles unaudited and
      -- the writers audited grants that changed nothing until then).
      case when grants_proven_from is null or p.start_at < grants_proven_from then null else
        (select coalesce(pg_catalog.jsonb_agg(distinct g.id), '[]'::jsonb) from grants g
          where g.created_at >= p.start_at and (p.is_current or g.created_at < p.end_at)) end as grant_ids,
      case when p.start_at < audit_history_start then null else
        (select coalesce(pg_catalog.jsonb_agg(distinct a.id), '[]'::jsonb) from actions a
          where a.created_at >= p.start_at and (p.is_current or a.created_at < p.end_at)) end as action_ids
    from periods p
  )
  select pg_catalog.array_agg(p_unit || ':' || f.start_day::text order by f.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', f.start_day, 'end', f.end_day) order by f.ordinal),
    pg_catalog.jsonb_agg(f.event_ids order by f.ordinal),
    pg_catalog.jsonb_agg(f.grant_ids order by f.ordinal),
    pg_catalog.jsonb_agg(f.action_ids order by f.ordinal)
  into unit_keys, periods, event_set, grant_set, action_set
  from sets f;

  scope := 'desk-admin-%s-';
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'eventsHeld', private.staff_desk_trend_figure(audit_org, pg_catalog.format(scope, 'eventsHeld'), 'count', 'up', unit_keys, event_set, floor_size),
      'roleGrants', private.staff_desk_trend_figure(audit_org, pg_catalog.format(scope, 'roleGrants'), 'count', null, unit_keys, grant_set, floor_size),
      'adminActions', private.staff_desk_trend_figure(audit_org, pg_catalog.format(scope, 'adminActions'), 'count', null, unit_keys, action_set, floor_size)));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.grant_founder_organization_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[new.auth_user_id], array[]::uuid[]);

declare
  org_id uuid;
  role_rows integer := 0;
begin
  select c.organization_id into org_id from public.chapters c where c.id = new.chapter_id;
  if org_id is null or new.auth_user_id is null then
    raise exception 'founder invitation incomplete' using errcode = '22023';
  end if;

  -- handle_new_member made the founder an active member of this organization
  -- when the account was created; the grant's foreign key requires it.
  insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
  values (org_id, new.auth_user_id, 'admin', null)
  on conflict (organization_id, user_id, role) do nothing;
  get diagnostics role_rows = row_count;
  if role_rows > 0 then
    -- LEDGER-1620: the organization's first admin is a staff role grant; record
    -- it as set_member_organization_role records a real organization grant.
    insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
    values (org_id, 'organization_role_granted', new.auth_user_id, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', org_id::text, 'userId', new.auth_user_id::text, 'role', 'admin'));
  end if;

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    org_id, 'administration', 'organization_founder_admin_granted', 'grant', new.auth_user_id,
    'role_grant', new.auth_user_id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object(
      'organizationId', org_id::text,
      'chapterId', new.chapter_id,
      'userId', new.auth_user_id::text,
      'role', 'admin',
      'entityType', 'invitation',
      'entityId', new.id::text)
  );
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.bootstrap_first_organization(p_name text, p_slug text, p_creator_user_id uuid, p_first_chapter_id text, p_first_chapter_name text, p_first_chapter_slug text DEFAULT NULL::text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  clean_slug text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_slug, '')));
  clean_chapter_id text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_first_chapter_id, '')));
  clean_chapter_name text := pg_catalog.btrim(coalesce(p_first_chapter_name, ''));
  clean_chapter_slug text := pg_catalog.lower(pg_catalog.btrim(coalesce(nullif(p_first_chapter_slug, ''), p_first_chapter_id, '')));
  existing jsonb;
  org_id uuid;
  result jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_creator_user_id is null then
    raise exception 'provisioned user required' using errcode = '22023';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  if clean_slug !~ '^[a-z0-9][a-z0-9-]{0,63}$'
     or pg_catalog.char_length(clean_name) < 2
     or pg_catalog.char_length(clean_name) > 120
     or clean_name ~ '[[:cntrl:]]' then
    raise exception 'invalid organization' using errcode = '22023';
  end if;
  if clean_chapter_id !~ '^[a-z0-9][a-z0-9-]{0,31}$'
     or clean_chapter_slug !~ '^[a-z0-9][a-z0-9-]{0,63}$'
     or pg_catalog.char_length(clean_chapter_name) < 2
     or pg_catalog.char_length(clean_chapter_name) > 120
     or clean_chapter_name ~ '[[:cntrl:]]' then
    raise exception 'invalid chapter' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_creator_user_id)
     or not exists (select 1 from public.member_profiles p where p.id = p_creator_user_id) then
    raise exception 'provisioned user required' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('mi1:bootstrap-first-organization', 509)
  );

  select pg_catalog.jsonb_build_object(
    'organizationId', e.organization_id,
    'chapterId', e.metadata ->> 'chapterId',
    'slug', e.metadata ->> 'slug',
    'name', e.metadata ->> 'name',
    'userId', e.metadata ->> 'userId',
    'idempotent', true
  )
  into existing
  from public.organization_audit_events e
  where e.idempotency_key = p_idempotency_key
    and e.event_type = 'first_organization_bootstrap';
  if found then
    return existing;
  end if;

  if exists (select 1 from public.organizations) then
    raise exception 'organization already exists' using errcode = '23505';
  end if;
  if exists (select 1 from public.chapters c where c.id = clean_chapter_id) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;

  insert into public.organizations (slug, name, status, created_by)
  values (clean_slug, clean_name, 'active', p_creator_user_id)
  returning id into org_id;

  insert into public.org_security_policy (
    id, organization_id, require_staff_mfa, updated_by
  ) values (
    true, org_id, true, p_creator_user_id
  );

  insert into public.chapters (id, name, region, is_default, order_index, organization_id, slug)
  values (clean_chapter_id, clean_chapter_name, null, true, 1, org_id, clean_chapter_slug);

  insert into public.organization_memberships (organization_id, user_id, status)
  values (org_id, p_creator_user_id, 'active');

  insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
  values (org_id, p_creator_user_id, 'admin', p_creator_user_id);

  -- LEDGER-1620: the organization's first admin is a staff role grant; record
  -- it as set_member_organization_role records a real organization grant.
  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (org_id, 'organization_role_granted', p_creator_user_id, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('organizationId', org_id::text, 'userId', p_creator_user_id::text, 'role', 'admin'));

  insert into public.member_chapter_memberships
    (user_id, chapter_id, status, last_selected_at)
  values (p_creator_user_id, clean_chapter_id, 'active', pg_catalog.now())
  on conflict (user_id, chapter_id) do update
    set status = 'active', revoked_at = null, last_selected_at = pg_catalog.now();

  update public.member_profiles
  set chapter_id = clean_chapter_id
  where id = p_creator_user_id;

  insert into public.organization_audit_events (
    organization_id, event_type, actor_user_id, idempotency_key, metadata
  ) values (
    org_id,
    'first_organization_bootstrap',
    p_creator_user_id,
    p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'organizationId', org_id::text,
      'chapterId', clean_chapter_id,
      'slug', clean_slug,
      'name', clean_name,
      'userId', p_creator_user_id::text
    )
  );

  result := pg_catalog.jsonb_build_object(
    'organizationId', org_id,
    'chapterId', clean_chapter_id,
    'slug', clean_slug,
    'name', clean_name,
    'userId', p_creator_user_id,
    'idempotent', false
  );
  return result;
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_my_organization(p_name text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid;
  clean_name text;
  new_slug text;
  new_chapter text;
  org_id uuid;
  user_scope text;
  replay record;
  -- Raising either cap or changing cohort requires a new owner review and reviewed migration.
  daily_cap constant integer := 5;
  cohort_cap constant integer := 25;
  current_cohort constant text := 'public-launch-2026-10';
begin
  caller := (select auth.uid());
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from auth.users u
    where u.id = caller
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and not coalesce(u.is_anonymous, false)
      and (u.banned_until is null or u.banned_until <= pg_catalog.now())
  ) then
    raise exception 'email confirmation required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.member_profiles p where p.id = caller) then
    raise exception 'account not ready' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_audit_ledger used
    where used.idempotency_key = p_idempotency_key and used.actor_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('organization-self-create', caller::text, p_idempotency_key, null, caller);
  end if;

  -- A replay runs before the membership check: the first call made the
  -- caller a member of the new organization.
  select l.event_type, l.actor_user_id, l.organization_id, l.metadata ->> 'chapterId' as chapter_id
    into replay
    from public.organization_audit_ledger l
   where l.idempotency_key = p_idempotency_key and l.actor_user_id = caller;
  if found then
    if replay.event_type = 'organization_self_created' and replay.actor_user_id = caller then
      return pg_catalog.jsonb_build_object(
        'status', 'created',
        'organizationId', replay.organization_id,
        'chapterId', replay.chapter_id,
        'slug', (select o.slug from public.organizations o where o.id = replay.organization_id),
        'idempotent', true);
    end if;
    raise exception 'idempotency key reused' using errcode = '22023';
  end if;

  -- Nothing is created until the owner opens the signup period. Not a
  -- counted outcome: it charges no limit.
  if not private.open_signup_is_open() then
    return pg_catalog.jsonb_build_object('status', 'closed');
  end if;

  if exists (
    select 1 from public.organization_memberships om
    where om.user_id = caller and om.status = 'active'
  ) then
    raise exception 'organization membership exists' using errcode = '22023';
  end if;

  -- The organization name is the only free text at signup; the default
  -- chapter takes the same name and is renamed later in the setup review.
  -- Other organizations can see it, so it follows the rules the Phase 4a
  -- placement applies to an unlisted parent name. Collapse every whitespace
  -- run to one space first, then trim, so a tab or newline at either end
  -- never survives into the stored name.
  clean_name := pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(coalesce(p_name, ''), 'NFKC'), '[[:space:]]+', ' ', 'g'));
  if pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or clean_name !~ '[[:alnum:]]'
     -- Invisible and format characters (zero-width, bidirectional controls,
     -- variation selectors, fillers) never appear in a name.
     or clean_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]'
     or pg_catalog.strpos(clean_name, '@') > 0
     or pg_catalog.strpos(clean_name, '://') > 0
     or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_name,
         '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2})|(1[3-9]|2[0-9]|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
         '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
         '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}' then
    raise exception 'invalid organization' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organizations o
    where o.created_by = caller and o.self_serve_created_at is not null
  ) then
    return pg_catalog.jsonb_build_object('status', 'limit_reached');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('open-signup:platform', 509));
  -- A confirmed founder owns a place already. Exclude only that caller's
  -- unconsumed reservation; unreserved direct RPC callers cannot steal it.
  if (select pg_catalog.count(*) from private.open_signup_cohort_admissions a
      where a.admitted_at > pg_catalog.clock_timestamp() - interval '24 hours')
     + (select pg_catalog.count(*) from private.open_signup_intake_reservations r
        where r.consumed_at is null and r.user_id <> caller
          and r.reserved_at > pg_catalog.clock_timestamp() - interval '24 hours') >= daily_cap
     or (select pg_catalog.count(*) from private.open_signup_cohort_admissions a
      where a.cohort = current_cohort)
     + (select pg_catalog.count(*) from private.open_signup_intake_reservations r
        where r.consumed_at is null and r.user_id <> caller and r.cohort = current_cohort) >= cohort_cap then
    return pg_catalog.jsonb_build_object('status', 'unavailable');
  end if;

  -- Capacity refusals charge no user attempt: an older reserved founder
  -- can retry when daily room opens. Other counted outcomes commit a charge.
  user_scope := pg_catalog.encode(
    extensions.digest('open-signup-user:' || caller::text, 'sha256'), 'hex');
  if not private.consume_open_signup_limit_internal(user_scope, 'user-create-day') then
    return pg_catalog.jsonb_build_object('status', 'limit_reached');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-name:' || pg_catalog.lower(clean_name), 509));
  if exists (
    select 1 from public.organizations o
    where pg_catalog.lower(o.name) = pg_catalog.lower(clean_name)
  ) then
    return pg_catalog.jsonb_build_object('status', 'name_unavailable');
  end if;

  new_slug := 'u-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  new_chapter := 'c-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  if exists (select 1 from public.organizations o where o.slug = new_slug)
     or exists (select 1 from public.chapters c where c.id = new_chapter or c.slug = new_chapter) then
    new_slug := 'u-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
    new_chapter := 'c-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  end if;

  begin
    insert into public.organizations (slug, name, status, created_by, self_serve_created_at)
    values (new_slug, clean_name, 'active', caller, pg_catalog.now())
    returning id into org_id;

    insert into private.open_signup_cohort_admissions (organization_id, cohort)
    values (org_id, current_cohort);
    update private.open_signup_intake_reservations
      set consumed_at = pg_catalog.clock_timestamp()
      where user_id = caller and consumed_at is null and cohort = current_cohort;

    insert into public.org_security_policy (id, organization_id, require_staff_mfa, updated_by)
    values (true, org_id, true, caller);

    insert into public.chapters (id, name, region, is_default, order_index, organization_id, slug)
    values (new_chapter, clean_name, null, true, 1, org_id, new_chapter);

    insert into public.organization_memberships (organization_id, user_id, status)
    values (org_id, caller, 'active');

    insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
    values (org_id, caller, 'admin', caller);

    -- LEDGER-1620: the organization's first admin is a staff role grant; record
    -- it as set_member_organization_role records a real organization grant.
    insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
    values (org_id, 'organization_role_granted', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', org_id::text, 'userId', caller::text, 'role', 'admin'));

    insert into public.member_chapter_memberships (user_id, chapter_id, status, last_selected_at)
    values (caller, new_chapter, 'active', pg_catalog.now())
    on conflict (user_id, chapter_id) do update
      set status = 'active', revoked_at = null, last_selected_at = pg_catalog.now();

    update public.member_profiles
    set chapter_id = new_chapter
    where id = caller;

    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org_id, 'administration', 'organization_self_created', 'create', caller,
      'organization', org_id::text, p_idempotency_key,
      pg_catalog.jsonb_build_object(
        'organizationId', org_id::text,
        'chapterId', new_chapter,
        'userId', caller::text,
        'status', 'unverified')
    );
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('status', 'name_unavailable');
  end;

  return pg_catalog.jsonb_build_object(
    'status', 'created',
    'organizationId', org_id,
    'chapterId', new_chapter,
    'slug', new_slug,
    'idempotent', false);
end;
end;
$function$;

comment on function public.get_admin_desk_trends(text, integer) is
  'REQ-UNIONGROUND-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208 (#13252), LEDGER-1620: the Admin desk''s eventsHeld (the selected chapter), roleGrants and adminActions (the organization) per week, month or year in the group''s zone. roleGrants counts the chapter grant_role audit rows whose detail says changed true and the organization-wide organization_role_granted events in a period that starts at or after private.role_grant_provenance_epoch; an earlier period is null with reason history_unavailable. Periods before the audit trail reached every source (August 22, 2026) are history_unavailable for admin actions; values under the small-group floor, or refused by the partition-D guard, are null with reason small_group. Admin role, two-step sign-in, an organization and its chapter required (42501); other units 22023.';

-- Refresh only the reviewed hashes of the functions changed here, and of the
-- unchanged functions their sources now name (set_member_organization_role in
-- the founder writers' comments; the learning-period journal helpers): the
-- review links functions by every name in their source.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
    ('set_member_chapter_role','set_member_access_role','finalize_member_invitation','get_admin_desk_trends',
     'bootstrap_first_organization','create_my_organization','set_member_organization_role'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) in
    ('assign_member_admin_audit_organization','learning_undo_chapter_role','finalize_due_chapter_leadership_claims','grant_founder_organization_admin',
     'learning_membership_journal','learning_membership_state','learning_fingerprint')))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

commit;

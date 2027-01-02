-- #14661 (REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218), database
-- slice 2: an Advisor's own Undo during a learning period.
-- 20261218279000 (#15128) let an Advisor in reach give and remove Steward,
-- Grievance coordinator and Advisor and manage invitations with those starting
-- roles. During a learning
-- period those changes are journalled and an invitation revoke is held, and
-- only the actor may undo them (undo_my_learning_action). The two Undo checks
-- still admitted only an Admin or President, so the Advisor's own Undo was
-- refused (gate findings r1o1, r3 and r4 of #15128). A President who is also an
-- organization-wide Advisor already reaches this from the President invitation
-- card, which lists the chapters get_member_invitations returns.
--
-- private.learning_undo_chapter_role: the 'check' step admits an Advisor in
--   reach for Steward, Grievance coordinator and Advisor on another member,
--   including setting or clearing the role's unit or committee scope. Admin,
--   President, the offices and the Advisor's own roles stay refused.
-- private.learning_undo_invitation_revoke: the 'check' step admits an Advisor
--   in reach for a provision invitation with no starting role or one of those
--   three, the same invitations revoke_member_invitation lets them revoke.
-- Nothing else in either function changes.
--
-- Rollback: restate the two predecessor bodies (the definitions whose md5s the
-- predecessor block checks). No table, row or grant changes.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.learning_undo_chapter_role(text,jsonb)'))
      is distinct from '8358f2aa58d64e27114c3f537db7bc9a' then
    raise exception 'private.learning_undo_chapter_role(text,jsonb) predecessor changed' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.learning_undo_invitation_revoke(text,jsonb)'))
      is distinct from 'c9fae0bfeca5323633c25b692d7cedd4' then
    raise exception 'private.learning_undo_invitation_revoke(text,jsonb) predecessor changed' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.advisor_reaches_chapter(text)') is null then
    raise exception 'private.advisor_reaches_chapter(text) is missing (20261218279000 first)' using errcode = '55000';
  end if;
end;
$predecessor$;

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
  as_advisor boolean := false;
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
    -- #14661 (gate r1o1 of #15128): an Advisor in reach undoes their own change
    -- to Steward, Grievance coordinator or Advisor, as they may make it today,
    -- and never on their own roles.
    as_advisor := not org_admin
      and role_name in ('steward','coordinator','advisor')
      and member is distinct from caller
      and private.advisor_reaches_chapter(chapter);
    if chapter_org is null or chapter_org is distinct from private.current_mobile_staff_organization()
       or (not org_admin and not as_advisor and (chapter is distinct from private.current_member_chapter()
         or not (private.member_has_chapter_role(chapter, array['admin'])
           or (role_name in ('secretary', 'records', 'treasurer') and private.member_has_chapter_role(chapter, array['vp']))))) then
      raise exception 'you can no longer change this role' using errcode = '42501';
    end if;
    -- #14531 (owner pick 3A, project decision): naming or removing
    -- a roster officer is undone only under the checks of the grant and the
    -- removal: a full session at aal2 with a second factor, and the switch on.
    if role_name = 'roster' then
      perform private.member_pin_require_full_session();
      if not private.roster_office_session() then
        raise exception 'second factor required' using errcode = '42501';
      end if;
      if not private.organization_feature_enabled(chapter_org, 'features.member_invitations.roster_office') then
        raise exception 'roster office unavailable' using errcode = '42501';
      end if;
    end if;
    -- A scope is set or cleared only by someone who may scope roles today.
    if (wanted_unit is not null or wanted_committee is not null
        or current_state ->> 'unit_id' is not null or current_state ->> 'committee_id' is not null)
       and not (private.has_organization_role(chapter_org, array['admin']) or private.chapter_access_leadership(chapter) or as_advisor) then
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

CREATE OR REPLACE FUNCTION private.learning_undo_invitation_revoke(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  invitation_row public.member_invitations%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_invitations i where i.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_invitation_state(target);
  elsif p_mode = 'before' then
    return image;
  elsif p_mode = 'check' then
    select i.* into invitation_row from public.member_invitations i where i.id = target;
    if invitation_row.id is null
       or not (private.member_invitation_chapter_administrable(invitation_row.chapter_id)
               or (invitation_row.initial_role is null and invitation_row.kind = 'provision'
                   and private.member_invitation_chapter_presided(invitation_row.chapter_id))
               -- #14661 (gate r1o1 of #15128): the invitations an Advisor manages.
               or (invitation_row.kind = 'provision'
                   and (invitation_row.initial_role is null or invitation_row.initial_role in ('steward','coordinator','advisor'))
                   and private.advisor_reaches_chapter(invitation_row.chapter_id))) then
      raise exception 'you can no longer manage this invitation' using errcode = '42501';
    end if;
    if invitation_row.learning_revoke_held_at is null
       or (image ->> 'status' = 'pending' and (invitation_row.token_hash is null
           or invitation_row.expires_at <= pg_catalog.clock_timestamp())) then
      raise exception 'this invitation link has expired' using errcode = '55000';
    end if;
    -- Nobody may have become this person since the invitation was sent: no
    -- account owns the address and no invitation to it was accepted or is
    -- being accepted. (A former member's account predates their
    -- reactivation invitation and does not count; any account owning a
    -- provision invitation's address does, however it got the address.)
    if invitation_row.auth_user_id is not null or exists (
      select 1 from auth.users u
      where pg_catalog.lower(u.email) = invitation_row.normalized_email
        and (invitation_row.kind = 'provision' or u.created_at >= invitation_row.created_at)
    ) or exists (
      select 1 from public.member_invitations other
      where other.normalized_email = invitation_row.normalized_email and other.id <> invitation_row.id
        and (other.status = 'accepting' or (other.status = 'accepted' and other.accepted_at >= invitation_row.created_at))
    ) then
      raise exception 'this person has joined since; send a new invitation instead' using errcode = 'PT409';
    end if;
    if image ->> 'status' = 'pending' and exists (
      select 1 from public.member_invitations other
      where other.normalized_email = invitation_row.normalized_email and other.id <> invitation_row.id
        and other.status in ('pending', 'accepting')
    ) then
      raise exception 'a newer invitation to this person is already open' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  update public.member_invitations i
  set status = image ->> 'status',
      revoked_at = null,
      failure_code = image ->> 'failure_code',
      -- Only a pending invitation has a working link; any other earlier state
      -- carries no token, exactly as before the revoke.
      token_hash = case when image ->> 'status' = 'pending' then i.token_hash end,
      learning_revoke_held_at = null
  where i.id = target and i.status = 'revoked' and i.learning_revoke_held_at is not null
  returning i.* into invitation_row;
  perform private.audit_member_invitation(
    invitation_row.id, invitation_row.chapter_id, caller, 'invite_restored',
    pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
      'deliveryVersion', invitation_row.delivery_version));
  return null;
end;
end;
$function$;

do $assert_advisor_undo_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the Advisor Undo change: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_advisor_undo_lifecycle$;

notify pgrst, 'reload schema';
commit;

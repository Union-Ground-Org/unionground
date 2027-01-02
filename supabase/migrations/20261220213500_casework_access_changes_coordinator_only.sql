-- Casework access changes coordinator only.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.casework_may_manage_case_access(uuid)'::regprocedure))
    is distinct from '1bb1a2628e9aed457e9d100e5293e283' then
    raise exception 'unreviewed predecessor: private.casework_may_manage_case_access(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.casework_set_restriction(uuid,boolean,text)'::regprocedure))
    is distinct from '3a68c7115555785373174488b080124f' then
    raise exception 'unreviewed predecessor: public.casework_set_restriction(uuid,boolean,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.casework_grant_access(uuid,uuid,text)'::regprocedure))
    is distinct from 'a1571b0a012f009c68969511da4b7fd5' then
    raise exception 'unreviewed predecessor: public.casework_grant_access(uuid,uuid,text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.learning_undo_case_restriction(text,jsonb)'::regprocedure))
    is distinct from 'd9bd0c304685e59a26d14f79170014f6' then
    raise exception 'unreviewed predecessor: private.learning_undo_case_restriction(text,jsonb)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.casework_revoke_access(uuid)'::regprocedure))
    is distinct from 'c670feee3d9ff6f0fb6f89ac7539e9ac' then
    raise exception 'unreviewed predecessor: public.casework_revoke_access(uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- 1. The caller rule: someone who can already reach the case and holds the
--    grievance coordinator role through any path casework_staff_can_access
--    uses for coordinators (a grant in the case's chapter, an organization
--    grant with or without membership in that chapter, or a chapter role that
--    covers the member), or the organization's Admin or President. Stewards,
--    Advisors and chapter-only Admin and President grants no longer pass.
CREATE OR REPLACE FUNCTION private.casework_may_manage_case_access(p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.member_cases c
    where c.id = p_case_id
      and private.casework_staff_can_access(c.id)
      and (private.member_has_chapter_staff_grant(c.chapter_id, array['coordinator'])
           or private.has_organization_role(c.organization_id, array['coordinator','admin','vp'])
           or (c.organization_id = private.current_member_organization()
               and private.actor_role_covers_member((select auth.uid()), c.chapter_id, 'coordinator', c.user_id, true))));
$function$;

-- 2. Restrict and lift: the same case-not-found refusal for anyone who cannot
--    reach the case; a steward who can is refused by name, before any write.
CREATE OR REPLACE FUNCTION public.casework_set_restriction(p_case_id uuid, p_restricted boolean, p_reason text)
 RETURNS public.member_cases
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare v_case public.member_cases%rowtype; v_before jsonb;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_access(p_case_id) then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.casework_may_manage_case_access(p_case_id) then raise exception 'only the grievance coordinator can change who sees this case' using errcode = '42501', detail = 'casework_access_coordinator_only'; end if;
  if p_restricted and pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 8 and 500 then raise exception 'restriction reason is required' using errcode = '22023'; end if;
  select pg_catalog.jsonb_build_object('is_restricted', c.is_restricted, 'restriction_reason', c.restriction_reason,
      'restricted_at', c.restricted_at, 'restricted_by', c.restricted_by)
    into v_before
  from public.member_cases c where c.id = p_case_id;
  update public.member_cases set
    is_restricted = p_restricted,
    restriction_reason = case when p_restricted then pg_catalog.btrim(p_reason) else null end,
    restricted_at = case when p_restricted then pg_catalog.now() else null end,
    restricted_by = case when p_restricted then (select auth.uid()) else null end,
    updated_at = pg_catalog.now()
  where id = p_case_id returning * into v_case;
  if p_restricted and (not private.casework_staff_can_access(p_case_id) or private.member_case_row_visible(v_case) is not true)
  then raise exception 'restricting this case would remove your own access to it' using errcode = '22023', detail = 'casework_restriction_self_lockout'; end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'restriction_changed', 'case', v_case.id, pg_catalog.jsonb_build_object('restricted', p_restricted));
  -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103.
  if private.learning_case_in_own_organization(v_case.id) then
    perform private.learning_journal_append(
      'case_restriction', 'private.learning_case_restriction', v_case.id::text, null,
      private.learning_fingerprint(private.learning_case_restriction_state(v_case.id)), null,
      v_before || pg_catalog.jsonb_build_object('audit_floor', (
        select pg_catalog.max(a.id) from public.casework_audit_events a
        where a.case_id = v_case.id and a.event_type = 'restriction_changed')));
  end if;
  return v_case;
end;
end;
end;
$function$;

-- 3. Grant: the same split, so a steward on the case reads why.
CREATE OR REPLACE FUNCTION public.casework_grant_access(p_case_id uuid, p_grantee_user_id uuid, p_reason text)
 RETURNS public.casework_access_grants
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_case public.member_cases%rowtype; v_row public.casework_access_grants%rowtype; v_before jsonb;
begin
  perform private.casework_require_mfa();
  select * into v_case from public.member_cases where id = p_case_id for share; if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.casework_staff_can_access(v_case.id)
  then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.casework_may_manage_case_access(v_case.id)
  then raise exception 'only the grievance coordinator can change who sees this case' using errcode = '42501', detail = 'casework_access_coordinator_only'; end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason, ''))) not between 8 and 500
  then raise exception 'grant reason must be 8 to 500 characters' using errcode = '22023', detail = 'casework_grant_reason_invalid'; end if;
  perform private.casework_require_case_access_grantee(v_case.id, p_grantee_user_id);
  select * into v_row from public.casework_access_grants where case_id = v_case.id and grantee_user_id = p_grantee_user_id and revoked_at is null;
  if found then return v_row; end if;
  v_before := private.learning_case_access_state(v_case.id, p_grantee_user_id);
  insert into public.casework_access_grants(case_id, organization_id, chapter_id, grantee_user_id, granted_by, reason)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, p_grantee_user_id, (select auth.uid()), pg_catalog.btrim(p_reason)) returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'access_granted', 'casework_access_grant', v_row.id, pg_catalog.jsonb_build_object('granteeUserId', p_grantee_user_id));
  -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103.
  if private.learning_case_in_own_organization(v_case.id) then
    perform private.learning_journal_append(
      'case_access_grant', 'public.casework_access_grants', v_case.id::text || ':' || p_grantee_user_id::text, null,
      private.learning_fingerprint(private.learning_case_access_state(v_case.id, p_grantee_user_id)), null,
      v_before || pg_catalog.jsonb_build_object('audit_floor', (
        select pg_catalog.max(a.id) from public.casework_audit_events a
        where a.case_id = v_case.id and a.event_type in ('access_granted', 'access_revoked')
          and a.metadata ->> 'granteeUserId' = p_grantee_user_id::text)));
  end if;
  return v_row;
end;
end;
$function$;

-- 4. The learning-period undo of a restriction change rechecks the same rule.
CREATE OR REPLACE FUNCTION private.learning_undo_case_restriction(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  case_row public.member_cases%rowtype;
  restored_by uuid := (p_entry -> 'before_image' ->> 'restricted_by')::uuid;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_restriction_state(target);
  elsif p_mode = 'before' then
    return pg_catalog.jsonb_build_object(
      'is_restricted', image -> 'is_restricted', 'restriction_reason', image -> 'restriction_reason');
  elsif p_mode = 'check' then
    select c.* into case_row from public.member_cases c where c.id = target;
    if case_row.id is null or case_row.organization_id is distinct from (p_entry ->> 'organization_id')::uuid
       or not private.mfa_satisfied() or not private.casework_may_manage_case_access(target) then
      raise exception 'you can no longer change this case''s restriction' using errcode = '42501';
    end if;
    -- Someone else changed the restriction since, even through a path no
    -- learning period journals (and even back to the same values): their
    -- decision stands.
    if exists (
      select 1 from public.casework_audit_events a
      where a.case_id = target and a.event_type = 'restriction_changed'
        and a.id > coalesce((image ->> 'audit_floor')::bigint, 0)
        and a.actor_user_id is distinct from (select auth.uid())
    ) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  -- A restriction put back names who restricted it. When that account is
  -- gone (detached to null, or deleted since the before-image), the person
  -- restoring it now is the attribution.
  if (image ->> 'is_restricted')::boolean
     and (restored_by is null or not exists (select 1 from auth.users u where u.id = restored_by)) then
    restored_by := (select auth.uid());
  end if;
  update public.member_cases set
    is_restricted = (image ->> 'is_restricted')::boolean,
    restriction_reason = image ->> 'restriction_reason',
    restricted_at = case when (image ->> 'is_restricted')::boolean
      then coalesce((image ->> 'restricted_at')::timestamptz, pg_catalog.now()) end,
    restricted_by = case when (image ->> 'is_restricted')::boolean then restored_by end,
    updated_at = pg_catalog.now()
  where id = target returning * into case_row;
  if case_row.is_restricted
     and (not private.casework_staff_can_access(target) or private.member_case_row_visible(case_row) is not true) then
    raise exception 'restricting this case would remove your own access to it' using errcode = '22023', detail = 'casework_restriction_self_lockout';
  end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (case_row.organization_id, case_row.chapter_id, case_row.id, (select auth.uid()), 'restriction_changed', 'case', case_row.id,
    pg_catalog.jsonb_build_object('restricted', case_row.is_restricted));
  return null;
end;
end;
$function$;

-- 5. Revoke: the same split; a steward on the case reads why (revoking also
--    changes who sees the case).
CREATE OR REPLACE FUNCTION public.casework_revoke_access(p_grant_id uuid)
 RETURNS public.casework_access_grants
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_row public.casework_access_grants%rowtype; v_before jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  -- Resolve the parent without a child lock, then acquire case before grant.
  -- Re-read the grant after waiting; the case may have been deleted meanwhile.
  select * into v_row from public.casework_access_grants where id = p_grant_id; if not found then raise exception 'grant not found' using errcode = 'P0002'; end if;
  perform 1 from public.member_cases where id = v_row.case_id for update;
  if not found then raise exception 'grant not found' using errcode = 'P0002'; end if;
  select * into v_row from public.casework_access_grants where id = p_grant_id for update; if not found then raise exception 'grant not found' using errcode = 'P0002'; end if;
  if not private.casework_staff_can_access(v_row.case_id)
  then raise exception 'grant not found' using errcode = 'P0002'; end if;
  if not private.casework_may_manage_case_access(v_row.case_id)
  then raise exception 'only the grievance coordinator can change who sees this case' using errcode = '42501', detail = 'casework_access_coordinator_only'; end if;
  if v_row.revoked_at is not null then return v_row; end if;
  v_before := private.learning_case_access_state(v_row.case_id, v_row.grantee_user_id);
  update public.casework_access_grants set revoked_at = pg_catalog.now(), revoked_by = (select auth.uid()) where id = v_row.id returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()), 'access_revoked', 'casework_access_grant', v_row.id, pg_catalog.jsonb_build_object('granteeUserId', v_row.grantee_user_id));
  -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103.
  if private.learning_case_in_own_organization(v_row.case_id) then
    perform private.learning_journal_append(
      'case_access_revoke', 'public.casework_access_grants', v_row.case_id::text || ':' || v_row.grantee_user_id::text, null,
      private.learning_fingerprint(private.learning_case_access_state(v_row.case_id, v_row.grantee_user_id)), null,
      v_before || pg_catalog.jsonb_build_object('audit_floor', (
        select pg_catalog.max(a.id) from public.casework_audit_events a
        where a.case_id = v_row.case_id and a.event_type in ('access_granted', 'access_revoked')
          and a.metadata ->> 'granteeUserId' = v_row.grantee_user_id::text)));
  end if;
  return v_row;
end;
$function$;

notify pgrst, 'reload schema';
commit;

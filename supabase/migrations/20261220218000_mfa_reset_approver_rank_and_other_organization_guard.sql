-- Mfa reset approver rank and other organization guard.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.admin_approval_reach(uuid,uuid,text,text,uuid)'::regprocedure))
    is distinct from 'aef1bb35335c6f232018b360a77c5b88' then
    raise exception 'unreviewed predecessor: private.admin_approval_reach' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.authorize_mfa_reset(uuid)'::regprocedure))
    is distinct from '930091c1667917746677d0a31c9d4d18' then
    raise exception 'unreviewed predecessor: public.authorize_mfa_reset' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.begin_mfa_reset(uuid)'::regprocedure))
    is distinct from '05ab8e982f0214914b4f5c98a2698729' then
    raise exception 'unreviewed predecessor: public.begin_mfa_reset' using errcode = '55000';
  end if;
end;
$predecessors$;

CREATE OR REPLACE FUNCTION private.admin_approval_reach(p_user uuid, p_org uuid, p_kind text, p_chapter text, p_target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with org_admin as (
    select exists (
      select 1 from public.organization_role_grants g
      join public.organization_memberships m
        on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
      where g.organization_id = p_org and g.user_id = p_user and g.role = 'admin') as yes
  ), chapter_admin as (
    select c.id
    from public.member_role_chapters r
    join public.chapters c on c.id = r.chapter_id and c.organization_id = p_org
    join public.member_chapter_memberships cm
      on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = p_org and om.user_id = r.user_id and om.status = 'active'
    where r.user_id = p_user and r.role = 'admin'
  )
  select p_user is not null and p_org is not null and case p_kind
    when 'grant_organization_admin' then (select yes from org_admin)
    when 'full_export' then (select yes from org_admin)
    when 'grant_chapter_admin' then (select yes from org_admin) or exists (select 1 from chapter_admin where id = p_chapter)
    when 'invite_admin' then (select yes from org_admin) or exists (select 1 from chapter_admin where id = p_chapter)
    -- The approving Admin runs the reset (begin_mfa_reset), so their reach
    -- holds only where that reset can run: never a target who outranks them
    -- in this organization (#15208, owner pick A) and never a target who is
    -- also an active member of another organization.
    when 'reset_admin_mfa' then ((select yes from org_admin) or exists (
      select 1 from chapter_admin a
      join public.member_chapter_memberships t
        on t.chapter_id = a.id and t.user_id = p_target and t.status = 'active'))
      and private.admin_recovery_reaches(p_user, p_target, p_org)
      and not exists (
        select 1 from public.organization_memberships other
        where other.user_id = p_target
          and other.status = 'active'
          and other.organization_id is distinct from p_org)
    else false
  end;
$function$;

CREATE OR REPLACE FUNCTION public.authorize_mfa_reset(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'target required' using errcode = '22023';
  end if;
  if p_user_id = caller then
    raise exception 'an admin cannot reset their own second factor' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.member_profiles p
    where p.id = p_user_id
      and exists (
        select 1
        from public.chapters pc
        where pc.id = p.chapter_id
          and pc.organization_id = private.current_mobile_staff_organization()
      )
      and exists (
        select 1
        from public.member_chapter_memberships m
        join public.chapters c on c.id = m.chapter_id
        where m.user_id = p.id
          and m.status = 'active'
          and c.organization_id = private.current_mobile_staff_organization()
          and (
            private.has_organization_role(c.organization_id, array['admin'])
            or private.member_has_chapter_role(m.chapter_id, array['admin'])
          )
      )
  ) then
    raise exception 'unknown member' using errcode = '22023';
  end if;
  -- Second factors belong to the whole account, so an account that is also
  -- an active member of another organization is never reset by an
  -- organization admin (the rule sign-in recovery and password reissue keep).
  if exists (
    select 1 from public.organization_memberships other
    where other.user_id = p_user_id
      and other.status = 'active'
      and other.organization_id is distinct from private.current_mobile_staff_organization()
  ) then
    raise exception 'mfa reset unavailable' using errcode = '42501';
  end if;
  -- Admin rank (#15208, owner pick A): never the second factor of an Admin
  -- who outranks the caller in this organization.
  if not private.admin_recovery_reaches(caller, p_user_id, private.current_mobile_staff_organization()) then
    raise exception 'admin rank insufficient' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object('userId', p_user_id, 'authorized', true, 'adminRank', 'checked');
end;
$function$;

CREATE OR REPLACE FUNCTION public.begin_mfa_reset(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  boundary_at timestamptz;
  abandoned_claims integer := 0;
  recovery_locks_released integer := 0;
  web_push_removed integer := 0;
  native_push_removed integer := 0;
begin
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'target required' using errcode = '22023';
  end if;
  if p_user_id = caller then
    raise exception 'an admin cannot reset their own second factor' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('member-sessions:' || p_user_id::text));
  perform 1
  from public.member_profiles p
  where p.id = p_user_id
    and exists (
      select 1
      from public.chapters pc
      where pc.id = p.chapter_id
        and pc.organization_id = private.current_mobile_staff_organization()
    )
    and exists (
      select 1
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id
      where m.user_id = p.id
        and m.status = 'active'
        and c.organization_id = private.current_mobile_staff_organization()
        and (
          private.has_organization_role(c.organization_id, array['admin'])
          or private.member_has_chapter_role(m.chapter_id, array['admin'])
        )
    )
  for key share of p;
  if not found then
    raise exception 'unknown member' using errcode = '42501';
  end if;
  -- Second factors belong to the whole account, so an account that is also
  -- an active member of another organization is never reset by an
  -- organization admin (the rule sign-in recovery and password reissue keep).
  if exists (
    select 1 from public.organization_memberships other
    where other.user_id = p_user_id
      and other.status = 'active'
      and other.organization_id is distinct from private.current_mobile_staff_organization()
  ) then
    raise exception 'mfa reset unavailable' using errcode = '42501';
  end if;

  -- Admin rank (#15208, owner pick A): same rule as public.authorize_mfa_reset,
  -- checked under the target's session lock and before any write.
  if not private.admin_recovery_reaches(caller, p_user_id, private.current_mobile_staff_organization()) then
    raise exception 'admin rank insufficient' using errcode = '42501';
  end if;

  boundary_at := pg_catalog.clock_timestamp();
  insert into private.member_mfa_reset_boundaries
    (user_id, invalid_before, reset_by)
  values (p_user_id, boundary_at, caller)
  on conflict (user_id) do update
    set invalid_before = greatest(
          private.member_mfa_reset_boundaries.invalid_before,
          excluded.invalid_before
        ),
        reset_by = excluded.reset_by,
        created_at = pg_catalog.clock_timestamp();

  update public.mfa_recovery_codes
  set claimed_at = null,
      claim_expires_at = null,
      claim_token_hash = null,
      claim_session_handle = null
  where user_id = p_user_id
    and used_at is null
    and claim_token_hash is not null;
  get diagnostics abandoned_claims = row_count;

  delete from private.member_mfa_recovery_locks
  where user_id = p_user_id;
  get diagnostics recovery_locks_released = row_count;

  insert into private.member_session_closing_barriers
    (user_id, session_handle, scope)
  select p_user_id, private.member_session_handle(s.id), 'global'
  from auth.sessions s
  where s.user_id = p_user_id
  on conflict (user_id, session_handle) do update
    set scope = 'global',
        closed_at = pg_catalog.now();

  delete from public.member_push_subscriptions
  where user_id = p_user_id;
  get diagnostics web_push_removed = row_count;
  delete from public.member_native_push_installations
  where user_id = p_user_id;
  get diagnostics native_push_removed = row_count;

  return pg_catalog.jsonb_build_object(
    'userId', p_user_id,
    'authorized', true,
    'staleSessionsBlocked', true,
    'abandonedClaimsInvalidated', abandoned_claims,
    'recoveryLockReleased', recovery_locks_released = 1,
    'pushSubscriptionsRemoved', web_push_removed + native_push_removed,
    'nativePushInstallationsRemoved', native_push_removed,
    'adminRank', 'checked',
    'serverCleanupComplete', true);
end;
end;
$function$;

-- Account deletion refuses while a reviewed function's definition has moved:
-- record the new hashes for the three routines.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function'
  and ((schema_name = 'public' and object_name in (
          'authorize_mfa_reset(p_user_id uuid)',
          'begin_mfa_reset(p_user_id uuid)'))
    or (schema_name = 'private' and object_name =
          'admin_approval_reach(p_user uuid, p_org uuid, p_kind text, p_chapter text, p_target uuid)'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';

commit;

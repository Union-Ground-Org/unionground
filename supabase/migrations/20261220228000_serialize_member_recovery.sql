-- #15196: The two Admin recovery paths share a target lock before taking
-- rate-limit locks. After commit the live ledger row reserves that account
-- through provider work. Only the owning path may retry a live operation,
-- including taking over a stale lease without changing its operation ID.
-- Restate 20261220208000 with grants, tenant and rank checks intact.
-- Rollback: restore those two definitions and refresh their review hashes.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.begin_member_signin_recovery(uuid,text,text)'::regprocedure))
    is distinct from '807442ba9ad8e30706933a9b886ddb09' then
    raise exception 'unreviewed predecessor: public.begin_member_signin_recovery' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.begin_member_password_reissue(uuid)'::regprocedure))
    is distinct from '5a6644a2384f2389c015bac5b09c7abc' then
    raise exception 'unreviewed predecessor: public.begin_member_password_reissue' using errcode = '55000';
  end if;
end;
$predecessors$;

CREATE OR REPLACE FUNCTION public.begin_member_signin_recovery(p_target_user uuid, p_new_email_hash text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  target_chapter text;
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_new_email_hash, '')));
  clean_reason text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_reason, '')));
  operation_row private.member_signin_recoveries%rowtype;
begin
  if caller is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_target_user is null or p_target_user = caller then
    raise exception 'recovery unavailable' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter from public.member_profiles p where p.id = caller;
  select p.chapter_id into target_chapter from public.member_profiles p where p.id = p_target_user;
  if caller_chapter is null or target_chapter is distinct from caller_chapter then
    raise exception 'recovery unavailable' using errcode = '42501';
  end if;
  -- Tenant check: the target must be an active member of the caller's
  -- organization and of the shared chapter, not only someone whose selected
  -- chapter happens to match.
  if not exists (
       select 1
       from public.chapters c
       join public.organization_memberships om
         on om.organization_id = c.organization_id
        and om.user_id = p_target_user
        and om.status = 'active'
       where c.id = caller_chapter
         and c.organization_id is not null
         and c.organization_id = private.current_member_organization()
     )
     or not exists (
       select 1 from public.member_chapter_memberships m
       where m.user_id = p_target_user
         and m.chapter_id = caller_chapter
         and m.status = 'active'
     )
     -- A new sign-in address changes the whole account, so an account that
     -- is also an active member of another organization is never recovered
     -- by an organization admin.
     or exists (
       select 1 from public.organization_memberships other
       where other.user_id = p_target_user
         and other.status = 'active'
         and other.organization_id is distinct from private.current_member_organization()
     ) then
    raise exception 'recovery unavailable' using errcode = '42501';
  end if;
  -- Admin rank (#15208, owner pick A): never the sign-in address of an
  -- Admin who outranks the caller in this organization.
  if not private.admin_recovery_reaches(caller, p_target_user, private.current_member_organization()) then
    raise exception 'recovery unavailable' using errcode = '42501';
  end if;
  if clean_hash !~ '^[0-9a-f]{64}$'
     or clean_reason not in ('lost_inbox', 'address_retired') then
    raise exception 'recovery unavailable' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-signin-recovery-target:' || p_target_user::text, 509)
  );
  if exists (
    select 1 from private.member_password_reissues
    where target_user = p_target_user and status = 'delivering'
  ) then
    raise exception 'recovery unavailable' using errcode = '22023';
  end if;

  if not private.consume_member_signin_recovery_limit(
    'admin:' || caller::text, 'admin-hour', 5, interval '1 hour'
  ) or not private.consume_member_signin_recovery_limit(
    'target:' || p_target_user::text, 'target-day', 3, interval '1 day'
  ) then
    raise exception 'recovery rate limited' using errcode = 'P0001';
  end if;

  select * into operation_row
  from private.member_signin_recoveries
  where target_user = p_target_user and status = 'changing'
  for update;

  -- During the lease only the original Admin can retry the exact request.
  -- After 15 quiet minutes a currently authorized Admin can supply a
  -- corrected address without knowing a predecessor's typo.
  if found and (
    operation_row.chapter_id <> caller_chapter
    or (operation_row.updated_at > pg_catalog.clock_timestamp() - interval '15 minutes'
        and (operation_row.actor <> caller
             or operation_row.new_email_hash <> clean_hash
             or operation_row.reason <> clean_reason))
  ) then
    raise exception 'recovery unavailable' using errcode = '22023';
  end if;

  -- A changed proposal must pass the same collision checks as a new one.
  -- An unchanged address may already have been installed by this operation.
  if operation_row.new_email_hash is distinct from clean_hash and (exists (
    select 1 from auth.users u
    where u.email is not null
      and pg_catalog.encode(
        extensions.digest(pg_catalog.lower(pg_catalog.btrim(u.email)), 'sha256'), 'hex'
      ) = clean_hash
  ) or exists (
    select 1 from public.member_invitations i
    where i.status in ('pending', 'accepting')
      and pg_catalog.encode(extensions.digest(i.normalized_email, 'sha256'), 'hex') = clean_hash
  )) then
    raise exception 'recovery unavailable' using errcode = '22023';
  end if;

  if operation_row.id is not null then
    -- Never release the reservation between attempts. Its ID also owns
    -- any Auth ban that the endpoint must reconcile before finalizing.
    update private.member_signin_recoveries
    set actor = caller, new_email_hash = clean_hash, reason = clean_reason,
        attempts = least(attempts + 1, 20), updated_at = pg_catalog.clock_timestamp()
    where id = operation_row.id;
    return pg_catalog.jsonb_build_object(
      'accepted', true, 'operationId', operation_row.id, 'retry', true, 'adminRank', 'checked'
    );
  end if;

  insert into private.member_signin_recoveries
    (actor, target_user, chapter_id, new_email_hash, reason)
  values (caller, p_target_user, caller_chapter, clean_hash, clean_reason)
  returning * into operation_row;

  return pg_catalog.jsonb_build_object(
    'accepted', true, 'operationId', operation_row.id, 'retry', false, 'adminRank', 'checked'
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.begin_member_password_reissue(p_target_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  operation private.member_password_reissues%rowtype;
  live_operation_found boolean := false;
begin
  if caller is null or not private.mfa_satisfied()
     or not private.member_has_chapter_role(chapter, array['admin'])
     or p_target_user is null or p_target_user = caller
     or not exists (
       select 1 from public.member_chapter_memberships m
       where m.user_id = p_target_user and m.chapter_id = chapter and m.status = 'active'
     )
     -- Tenant check: the target is an active member of this chapter's
     -- organization, and any chapter they have selected is inside it.
     or not exists (
       select 1
       from public.chapters cc
       join public.organization_memberships om
         on om.organization_id = cc.organization_id
        and om.user_id = p_target_user
        and om.status = 'active'
       join public.member_profiles tp on tp.id = p_target_user
       left join public.chapters tc on tc.id = tp.chapter_id
       where cc.id = chapter
         and cc.organization_id is not null
         and (tp.chapter_id is null or tc.organization_id = cc.organization_id)
     )
     -- A new password changes the whole account, so a member of another
     -- organization as well is never reissued from here.
     or exists (
       select 1
       from public.organization_memberships other
       join public.chapters cc on cc.id = chapter
       where other.user_id = p_target_user
         and other.status = 'active'
         and other.organization_id is distinct from cc.organization_id
     ) then
    raise exception 'password reissue unavailable' using errcode = '42501';
  end if;

  -- Admin rank (#15208, owner pick A): never the password of an Admin who
  -- outranks the caller in this chapter's organization.
  if not private.admin_recovery_reaches(caller, p_target_user,
       (select cc.organization_id from public.chapters cc where cc.id = chapter)) then
    raise exception 'password reissue unavailable' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-signin-recovery-target:' || p_target_user::text, 509)
  );
  if exists (
    select 1 from private.member_signin_recoveries
    where target_user = p_target_user and status = 'changing'
  ) then
    raise exception 'password reissue unavailable' using errcode = 'P0001';
  end if;

  select * into operation from private.member_password_reissues
  where target_user = p_target_user and status = 'delivering' for update;
  live_operation_found := found;

  if live_operation_found and operation.chapter_id <> chapter then
    raise exception 'password reissue unavailable' using errcode = '42501';
  end if;

  if live_operation_found
     and operation.updated_at > pg_catalog.clock_timestamp() - interval '15 minutes' then
    raise exception 'password reissue already in progress' using errcode = 'P0001';
  end if;

  if not private.consume_member_signin_recovery_limit(
    'admin:' || caller::text, 'admin-hour', 5, interval '1 hour'
  ) then
    raise exception 'password reissue rate limited' using errcode = 'P0001';
  end if;

  -- A stale operation already consumed the target's daily allowance when it
  -- was created. Taking over that lease must not consume another target slot,
  -- or three provider failures could prevent the required recovery attempt.
  if not live_operation_found and not private.consume_member_signin_recovery_limit(
    'target:' || p_target_user::text, 'target-day', 3, interval '1 day'
  ) then
    raise exception 'password reissue rate limited' using errcode = 'P0001';
  end if;

  if live_operation_found then
    update private.member_password_reissues
    set actor = caller, attempts = least(attempts + 1, 20), updated_at = pg_catalog.clock_timestamp()
    where id = operation.id;
    return pg_catalog.jsonb_build_object('accepted', true, 'operationId', operation.id, 'retry', true, 'adminRank', 'checked');
  end if;

  insert into private.member_password_reissues (actor, target_user, chapter_id)
  values (caller, p_target_user, chapter) returning * into operation;
  return pg_catalog.jsonb_build_object('accepted', true, 'operationId', operation.id, 'retry', false, 'adminRank', 'checked');
end;
end;
$function$;

-- Account deletion refuses while a reviewed function's definition has moved:
-- record the new hashes for every routine here the review surface reaches.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function'
  and schema_name = 'public'
  and object_name in (
    'begin_member_signin_recovery(p_target_user uuid, p_new_email_hash text, p_reason text)',
    'begin_member_password_reissue(p_target_user uuid)')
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

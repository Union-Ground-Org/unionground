-- Rollback for supabase/migrations/20261221001000_retry_incomplete_mfa_reset_notice.sql (#15190).
-- Restores the three two-step reset routines and removes the retry of the notice
-- that a reset did not finish. Roll back 20261221006000 first.
-- It refuses while a member is still owed that notice (incomplete_notice_due_at).
-- The dispatcher sends it on its next minute; let it finish, then retry.
-- incomplete_notice_sent goes with its column. It repeats what the member's own
-- notifications show, and the earlier routine reads those.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.member_mfa_reset_boundaries in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.deliver_incomplete_mfa_reset_notice(uuid)', 'd731c5f6fa7d9a1be46a3c2dad110590'),
    ('public.begin_mfa_reset(uuid)', 'c1bd8b06d3dc7214934f2ff1caaa33cd'),
    ('public.claim_account_notice_mail(uuid,integer)', 'caa1a8176023ff156da50a9439d6c8fc'),
    ('public.notify_member_mfa_reset_incomplete(uuid)', 'e706925ef5c3e4465775731434ad6a41')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from private.member_mfa_reset_boundaries where incomplete_notice_due_at is not null) then
    raise exception 'a reset notice is still owed to a member' using errcode = '55000';
  end if;
end;
$guard$;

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

CREATE OR REPLACE FUNCTION public.claim_account_notice_mail(p_user_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  cap integer := greatest(0, least(coalesce(p_limit, 20), 50));
  claimed jsonb;
begin
  -- Retention: every row, sent or not, is kept seven days from when it was
  -- queued; the dispatcher's sweep (no account given) then deletes it.
  if p_user_id is null then
    delete from private.account_notice_mail m
    where m.created_at < pg_catalog.now() - interval '7 days';
  end if;
  if cap = 0 then
    return '[]'::jsonb;
  end if;

  with candidates as (
    select m.id
    from private.account_notice_mail m
    where m.sent_at is null
      and m.created_at > pg_catalog.now() - interval '23 hours'
      and m.next_attempt_at <= pg_catalog.now()
      and (p_user_id is null or m.user_id = p_user_id)
    order by m.next_attempt_at, m.created_at, m.id
    limit cap
    for update skip locked
  ), leased as (
    update private.account_notice_mail m
    set attempts = m.attempts + 1,
        next_attempt_at = pg_catalog.now() + interval '2 minutes'
    from candidates c
    where m.id = c.id
    returning m.id, m.notice, m.attempts, m.email, m.lang, m.next_attempt_at, m.created_at
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', l.id,
      'notice', l.notice,
      'attempt', l.attempts,
      'email', l.email,
      'lang', l.lang)
    order by l.created_at, l.id), '[]'::jsonb)
  into claimed
  from leased l;
  return claimed;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_member_mfa_reset_incomplete(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  reset_at timestamptz;
  member_lang text;
  notice_title text;
  notice_body text;
  inserted integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not (public.member_has_role(array['admin'])
      or (private.current_member_chapter() is null and private.mfa_satisfied()
          and private.has_organization_role(private.current_mobile_staff_organization(), array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id = caller then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  -- Same target scope as the sibling MFA-reset authorities (20260924100000):
  -- the tenant check plus the chapter-scope predicate on an active membership.
  select coalesce(p.language, 'en') into member_lang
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
    );
  if member_lang is null then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  -- Bound to a reset this caller just began: begin_mfa_reset wrote the
  -- boundary and named itself in reset_by.
  select b.invalid_before into reset_at
  from private.member_mfa_reset_boundaries b
  where b.user_id = p_user_id
    and b.reset_by = caller
    and b.invalid_before >= pg_catalog.clock_timestamp() - interval '15 minutes'
  for update;
  if not found then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.member_notifications n
    where n.user_id = p_user_id
      and n.created_at >= reset_at
      and n.title in ('Two-step sign-in was reset by an administrator',
                      'Un administrador restableció la verificación en dos pasos',
                      'Two-step sign-in reset did not finish',
                      'El restablecimiento de la verificación en dos pasos no terminó')
  ) then
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'notified', false, 'duplicate', true);
  end if;

  if member_lang = 'es' then
    notice_title := 'El restablecimiento de la verificación en dos pasos no terminó';
    notice_body := 'Un administrador empezó a restablecer la verificación en dos pasos de tu cuenta y cerró tus sesiones abiertas, pero el restablecimiento no terminó. Tu autenticador no se quitó y sigue funcionando: vuelve a iniciar sesión con el código de tu aplicación de autenticación. Si no lo pediste, contacta a tu oficina local de inmediato.';
  else
    notice_title := 'Two-step sign-in reset did not finish';
    notice_body := 'An administrator started resetting two-step sign-in on your account and signed out your open sessions, but the reset did not finish. Your authenticator was not removed and still works: sign in again with the code from your authenticator app. If you did not ask for this, contact your local office immediately.';
  end if;

  insert into public.member_notifications (user_id, title, body, kind)
  values (p_user_id, notice_title, notice_body, 'general');
  get diagnostics inserted = row_count;

  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'notified', inserted = 1, 'duplicate', false);
end;
$function$;

-- Nothing outside this migration may still name what is dropped next.
do $dependents$
declare
  dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(deliver_incomplete_mfa_reset_notice|incomplete_notice_due_at|incomplete_notice_sent)\M'
    and p.oid <> all (array[
      'private.deliver_incomplete_mfa_reset_notice(uuid)'
    ]::regprocedure[]::oid[]);
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

drop function private.deliver_incomplete_mfa_reset_notice(uuid) restrict;

drop index private.member_mfa_reset_incomplete_due restrict;
alter table private.member_mfa_reset_boundaries
  drop column incomplete_notice_due_at restrict,
  drop column incomplete_notice_sent restrict;

do $review$
declare
  affected integer;
begin
  update private.account_lifecycle_trigger_review r set definition_hash = s.definition_hash
  from private.account_lifecycle_trigger_surface() s
  where (r.kind, r.schema_name, r.table_name, r.object_name) = (s.kind, s.schema_name, s.table_name, s.object_name)
    and (s.kind, s.schema_name, s.table_name, s.object_name) in (
      ('function', 'public', '', 'begin_mfa_reset(p_user_id uuid)')
    );
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'unexpected trigger review rows' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

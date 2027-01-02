-- #15190 line 2. The ordinary reset debt says an authenticator was removed.
-- A failed inventory needs the opposite copy. Keep this work on the same
-- account-owned boundary, independently of any earlier removal debt.
-- A newer reset supersedes advice that the old authenticator still works.
-- Rollback: drain outstanding notices, restore the three pinned definitions
-- and their lifecycle receipts, then remove the helper, index and columns.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.begin_mfa_reset(uuid)'::regprocedure))
    is distinct from 'efc519d01391cfa297db94d554e76d6e' then
    raise exception 'unreviewed predecessor: public.begin_mfa_reset' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.notify_member_mfa_reset_incomplete(uuid)'::regprocedure)
    is distinct from '3747e2a70da9afe4218fce53c053e365' then
    raise exception 'unreviewed predecessor: public.notify_member_mfa_reset_incomplete' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.claim_account_notice_mail(uuid,integer)'::regprocedure)
    is distinct from 'cbe2337b084653215893185bf1dd03e3' then
    raise exception 'unreviewed predecessor: public.claim_account_notice_mail' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table private.member_mfa_reset_boundaries
  add column incomplete_notice_due_at timestamptz,
  add column incomplete_notice_sent boolean not null default false;

create index member_mfa_reset_incomplete_due
  on private.member_mfa_reset_boundaries (incomplete_notice_due_at, user_id)
  where incomplete_notice_due_at is not null;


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
        incomplete_notice_due_at = null,
        incomplete_notice_sent = false,
        created_at = pg_catalog.clock_timestamp()
  returning invalid_before into boundary_at;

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
    'resetAt', boundary_at,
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

-- Both callers hold the graph and boundary locks. The dispatcher has no
-- administrator session: it can deliver only a previously marked row.
create function private.deliver_incomplete_mfa_reset_notice(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  reset_at timestamptz;
  member_lang text;
  notice_title text;
  notice_body text;
  inserted integer := 0;
begin
  select b.invalid_before, p.language into reset_at, member_lang
  from private.member_mfa_reset_boundaries b
  join public.member_profiles p on p.id = b.user_id
  where b.user_id = p_user_id and b.incomplete_notice_due_at is not null
  for update of b;
  if not found then
    raise exception 'no pending reset notice' using errcode = '55000';
  end if;

  if not exists (
    select 1 from public.member_notifications n
    where n.user_id = p_user_id
      and n.created_at >= reset_at
      and n.title in ('Two-step sign-in was reset by an administrator',
                      'Un administrador restableció la verificación en dos pasos',
                      'Two-step sign-in reset did not finish',
                      'El restablecimiento de la verificación en dos pasos no terminó')
  ) then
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
    if inserted <> 1 then
      raise exception 'incomplete reset notice not inserted' using errcode = '55000';
    end if;
  end if;

  update private.member_mfa_reset_boundaries
  set incomplete_notice_due_at = null, incomplete_notice_sent = true
  where user_id = p_user_id;
  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'notified', inserted = 1, 'duplicate', inserted = 0);
end;
end;
$function$;
revoke all on function private.deliver_incomplete_mfa_reset_notice(uuid)
  from public, anon, authenticated, service_role;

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
  headers jsonb;
  already_sent boolean;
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
  headers := nullif(pg_catalog.current_setting('request.headers', true), '')::jsonb;
  select b.invalid_before, b.incomplete_notice_sent into reset_at, already_sent
  from private.member_mfa_reset_boundaries b
  where b.user_id = p_user_id
    and b.reset_by = caller
    and b.invalid_before >= pg_catalog.clock_timestamp() - interval '15 minutes'
  for update;
  -- Older callers send no headers. A retry may narrow the authorized
  -- boundary to one instant; it can never select another caller's reset.
  if not found or (headers ? 'x-ug-reset-at'
      and (headers ->> 'x-ug-reset-at')::timestamptz is distinct from reset_at) then
    raise exception 'invalid target' using errcode = '42501';
  end if;

  if already_sent then
    return pg_catalog.jsonb_build_object('userId', p_user_id, 'notified', false, 'duplicate', true);
  end if;

  update private.member_mfa_reset_boundaries
  set incomplete_notice_due_at = coalesce(incomplete_notice_due_at, pg_catalog.clock_timestamp())
  where user_id = p_user_id;
  if headers ->> 'x-ug-queue-only' = '1' and headers ? 'x-ug-reset-at' then
    return pg_catalog.jsonb_build_object('userId', p_user_id, 'pending', true);
  end if;

  -- A failed insert rolls back only the delivery, even if the earlier
  -- queue request was lost before it reached Postgres.
  begin
    return private.deliver_incomplete_mfa_reset_notice(p_user_id);
  exception when others then
    return pg_catalog.jsonb_build_object('userId', p_user_id, 'notified', false, 'pending', true);
  end;
end;
$function$;

create or replace function public.claim_account_notice_mail(p_user_id uuid default null, p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  cap integer := greatest(0, least(coalesce(p_limit, 20), 50));
  claimed jsonb;
  target uuid;
begin
  -- Retention: every row, sent or not, is kept seven days from when it was
  -- queued; the dispatcher's sweep (no account given) then deletes it.
  if p_user_id is null then
    delete from private.account_notice_mail m
    where m.created_at < pg_catalog.now() - interval '7 days';
  end if;
  if cap = 0 then
    -- The dispatcher calls (null, 0) even with email disabled. Isolate
    -- failed rows and move them behind other work for the next tick.
    if p_user_id is null then
      for target in
        select b.user_id from private.member_mfa_reset_boundaries b
        where b.incomplete_notice_due_at <= pg_catalog.clock_timestamp()
        order by b.incomplete_notice_due_at, b.user_id
        limit 20 for update skip locked
      loop
        begin
          perform private.deliver_incomplete_mfa_reset_notice(target);
        exception when others then
          update private.member_mfa_reset_boundaries
          set incomplete_notice_due_at = pg_catalog.clock_timestamp() + interval '1 minute'
          where user_id = target;
        end;
      end loop;
    end if;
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

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function'
  and ((schema_name = 'public' and object_name in (
          'begin_mfa_reset(p_user_id uuid)',
          'notify_member_mfa_reset_incomplete(p_user_id uuid)',
          'claim_account_notice_mail(p_user_id uuid, p_limit integer)'))
    or (schema_name = 'private' and object_name = 'deliver_incomplete_mfa_reset_notice(p_user_id uuid)'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$assert_lifecycle$;

notify pgrst, 'reload schema';
commit;

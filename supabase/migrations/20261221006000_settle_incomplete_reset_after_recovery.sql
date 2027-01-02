-- #15368: recovery removes the factor that the incomplete notice recommends.
-- Rollback: restore both definitions and their lifecycle receipts from
-- 20261221001000; no table, privilege or ordinary removal receipt changes.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.deliver_incomplete_mfa_reset_notice(uuid)'::regprocedure)
    is distinct from '3704ca2568fb7aa942cca087d6003f3e' then
    raise exception 'unreviewed predecessor: private.deliver_incomplete_mfa_reset_notice' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.notify_member_mfa_reset_incomplete(uuid)'::regprocedure)
    is distinct from '0ec9941c8c7eb92e8ca1306f699b5fe9' then
    raise exception 'unreviewed predecessor: public.notify_member_mfa_reset_incomplete' using errcode = '55000';
  end if;
end;
$predecessors$;

create or replace function private.deliver_incomplete_mfa_reset_notice(p_user_id uuid)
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

  -- Finalization writes its audit under the same graph lock. Compare to
  -- the reset, not the retry time (which moves on every failed insert).
  if exists (
    select 1 from public.member_admin_audit a
    where a.target_user = p_user_id and a.actor = p_user_id
      and a.action = 'mfa_recovery_code_used' and a.created_at > reset_at
  ) then
    update private.member_mfa_reset_boundaries
    set incomplete_notice_due_at = null
    where user_id = p_user_id;
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'notified', false, 'duplicate', false, 'pending', false);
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

  -- A delayed queue-only request bypasses delivery. Check it here too
  -- so it cannot re-arm a receipt after the sweep has settled it.
  if headers ->> 'x-ug-queue-only' = '1' and headers ? 'x-ug-reset-at' and exists (
    select 1 from public.member_admin_audit a
    where a.target_user = p_user_id and a.actor = p_user_id
      and a.action = 'mfa_recovery_code_used' and a.created_at > reset_at
  ) then
    update private.member_mfa_reset_boundaries
    set incomplete_notice_due_at = null
    where user_id = p_user_id;
    return pg_catalog.jsonb_build_object(
      'userId', p_user_id, 'notified', false, 'duplicate', false, 'pending', false);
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

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function'
  and ((schema_name = 'public' and object_name = 'notify_member_mfa_reset_incomplete(p_user_id uuid)')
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

-- Rollback for supabase/migrations/20261221006000_settle_incomplete_reset_after_recovery.sql (#15368).
-- Restores the 20261221001000 bodies of the two notice routines. No table, row
-- or grant changes. Afterwards a member who already recovered with a code can
-- again be told that the old authenticator still works. If any notice is owed
-- (member_mfa_reset_boundaries.incomplete_notice_due_at), let the dispatcher
-- settle it before running this; it refuses until then.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.deliver_incomplete_mfa_reset_notice(uuid)', '01c7a546752a289e96aaedad3a6273e6'),
    ('public.notify_member_mfa_reset_incomplete(uuid)', 'e515fb5f58625c8e39333623ed14f1a8')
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

CREATE OR REPLACE FUNCTION private.deliver_incomplete_mfa_reset_notice(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

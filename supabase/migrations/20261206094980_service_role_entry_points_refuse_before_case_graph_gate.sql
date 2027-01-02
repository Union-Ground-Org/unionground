-- Service role entry points refuse before case graph gate.
begin;

-- -- (#12677), area 1: the 21 service-role job entry points.
--
-- Each of these functions took private.lock_case_graph (the message-lifecycle
-- gate, then the global exclusive advisory lock (509, 700)) before refusing a
-- caller that is not service_role or a malformed argument. A refused call
-- therefore queued behind every case-graph writer and then held all of them
-- until its transaction ended. Each function below now runs its leading
-- refusals that read no table (the role check and argument checks on its own
-- parameters) before the gate, then takes the gate exactly as before.
--
-- Every body is the latest definition with only those leading IF blocks moved
-- above `perform private.lock_case_graph(...)`; nothing else changes, so the
-- answers, error codes and messages stay the same. A check that reads a
-- declared variable stays after the gate:
-- * public.finalize_mfa_recovery_code: its claim-token check reads the
--   trimmed token declared in the inner block, so only the role check moves.
-- * public.record_knowledge_conversion: its provenance check reads values
--   parsed from p_conversion first, so it stays after the gate; a role-only
--   copy of its first condition, with the same message and code, now runs
--   before the gate.
--
-- scripts/account-case-graph-inventory.mjs (helperFirst) admits exactly this
-- refusal-only prefix: IF blocks whose condition and RAISE or RETURN read no
-- table, write nothing, assign nothing and call only auth.uid(), auth.jwt(),
-- auth.role() or listed pure pg_catalog built-ins.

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

create or replace function public.claim_organization_calendar_oauth_state(p_state text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  state private.organization_calendar_oauth_states%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' or p_state is null
     or pg_catalog.char_length(p_state) > 200 then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  delete from private.organization_calendar_oauth_states source
  where source.state_hash = pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_state, 'UTF8'), 'sha256'), 'hex'
  ) and source.expires_at > pg_catalog.now()
  returning * into state;
  if not found then
    raise exception 'invalid oauth state' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object(
    'organizationId', state.organization_id,
    'userId', state.requested_by,
    'codeVerifier', state.code_verifier,
    'redirectUri', state.redirect_uri
  );
end;
$function$;

create or replace function public.claim_organization_export_deliveries(p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service_role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  claimed jsonb;
begin
  with candidates as (
    select run.id
    from public.organization_coordination_export_runs run
    where private.organization_is_union(run.organization_id)
      and run.delivery_mode in ('email_unset', 'sftp_unset')
      and (
        run.status = 'queued'
        or (run.status = 'running' and run.delivery_claimed_at < pg_catalog.now() - interval '15 minutes')
      )
    order by run.created_at, run.id
    limit greatest(1, least(coalesce(p_limit, 25), 100))
    for update skip locked
  ), updated as (
    update public.organization_coordination_export_runs run
    set status = 'running', delivery_claimed_at = pg_catalog.now()
    from candidates
    where run.id = candidates.id
    returning run.*
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'runId', u.id,
    'organizationId', u.organization_id,
    'dataset', u.dataset,
    'format', u.format,
    'deliveryMode', u.delivery_mode,
    'expiresAt', u.expires_at,
    'organizationName', o.name,
    'recipient', (
      select pg_catalog.jsonb_build_object('email', au.email, 'lang', coalesce(p.language, 'en'))
      from public.organization_coordination_records schedule
      join auth.users au on au.id = schedule.created_by
      left join public.member_profiles p on p.id = au.id
      where schedule.id = u.schedule_id
        and au.email is not null
        and exists (
          select 1 from public.organization_memberships m
          where m.organization_id = u.organization_id and m.user_id = au.id and m.status = 'active'
        )
        and exists (
          select 1 from public.organization_role_grants g
          where g.organization_id = u.organization_id and g.user_id = au.id
            and g.role = any(private.organization_export_dataset_roles(u.dataset))
        )
    )
  ) order by u.created_at, u.id), '[]'::jsonb)
  into claimed
  from updated u
  join public.organizations o on o.id = u.organization_id;
  return claimed;
end;
end;
$function$;

create or replace function public.complete_account_notice_mail(p_id uuid, p_attempt integer, p_sent boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_id is null or p_attempt is null or p_sent is null then
    return false;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  changed integer := 0;
begin
  update private.account_notice_mail m
  set sent_at = case when p_sent then pg_catalog.now() end,
      next_attempt_at = case when p_sent then m.next_attempt_at
        else pg_catalog.now() + least(interval '1 hour',
          interval '5 minutes' * (1 << least(greatest(m.attempts - 1, 0), 4))) end
  where m.id = p_id
    and m.attempts = p_attempt
    and m.sent_at is null;
  get diagnostics changed = row_count;
  return changed = 1;
end;
end;
$function$;

create or replace function public.complete_organization_calendar_oauth(
  p_organization_id uuid,
  p_user_id uuid,
  p_refresh_token text,
  p_scopes text,
  p_account_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  secret_id uuid;
  old_ref uuid;
begin
  if (select auth.role()) is distinct from 'service_role'
     or p_organization_id is null or p_user_id is null
     or pg_catalog.char_length(coalesce(p_refresh_token, '')) not between 20 and 4096
     or pg_catalog.char_length(coalesce(p_scopes, '')) > 2000
     or pg_catalog.strpos(coalesce(p_scopes, ''), 'https://www.googleapis.com/auth/calendar.events') = 0
     or pg_catalog.char_length(coalesce(p_account_email, '')) > 320 then
    raise exception 'invalid oauth completion' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if not exists (
    select 1
    from public.organization_memberships membership
    join public.organizations organization
      on organization.id = membership.organization_id and organization.status = 'active'
    join public.organization_role_grants role
      on role.organization_id = membership.organization_id and role.user_id = membership.user_id
    where membership.organization_id = p_organization_id
      and membership.user_id = p_user_id and membership.status = 'active'
      and role.role in ('admin', 'vp')
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select c.credential_ref into old_ref
  from private.organization_calendar_push_connections c
  where c.organization_id = p_organization_id
  for update;
  secret_id := vault.create_secret(
    p_refresh_token,
    'organization-calendar-' || p_organization_id::text || '-' || extensions.gen_random_uuid()::text,
    'Organization-owned Google Calendar OAuth refresh token (event copies)'
  );
  insert into private.organization_calendar_push_connections (
    organization_id, status, credential_ref, account_email, scopes, connected_at, last_error_code, updated_at
  ) values (
    p_organization_id, 'connected', secret_id,
    nullif(pg_catalog.btrim(coalesce(p_account_email, '')), ''), p_scopes, pg_catalog.now(), null, pg_catalog.now()
  )
  on conflict (organization_id) do update
    set status = 'connected',
        credential_ref = excluded.credential_ref,
        account_email = excluded.account_email,
        scopes = excluded.scopes,
        connected_at = excluded.connected_at,
        last_error_code = null,
        updated_at = pg_catalog.now();
  if old_ref is not null and old_ref is distinct from secret_id then
    delete from vault.secrets where id = old_ref;
  end if;
  perform private.mi1_write_tenant_audit(p_organization_id, 'integration_provider_changed', pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id, 'provider', 'google_calendar_push', 'status', 'connected',
    'userId', p_user_id
  ));
  return pg_catalog.jsonb_build_object('status', 'connected', 'provider', 'google_calendar_push');
end;
$function$;

create or replace function public.complete_organization_export_delivery(p_run_id uuid, p_status text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service_role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  finished public.organization_coordination_export_runs%rowtype;
begin
  if exists (select 1 from public.organization_coordination_export_runs r
    where r.id = p_run_id and not private.organization_is_union(r.organization_id)) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if p_status not in ('delivered', 'not_configured', 'failed')
     or (p_status = 'delivered' and p_note is not null)
     or (p_status <> 'delivered' and (p_note is null or p_note not in (
       'email_transport_unset', 'sftp_transport_unavailable', 'no_recipient', 'email_send_failed'
     ))) then
    raise exception 'invalid export delivery outcome' using errcode = '22023';
  end if;
  update public.organization_coordination_export_runs run
  set status = p_status,
      delivery_note = p_note,
      delivered_at = case when p_status = 'delivered' then pg_catalog.now() end
  where run.id = p_run_id
    and run.status = 'running'
    and run.delivery_mode in ('email_unset', 'sftp_unset')
  returning run.* into finished;
  if finished.id is null then
    raise exception 'claimed export delivery unavailable' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object('runId', finished.id, 'status', finished.status, 'note', finished.delivery_note);
end;
end;
$function$;

create or replace function public.finalize_mfa_recovery_code(p_user_id uuid, p_claim_token text)
 RETURNS boolean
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
  clean_claim_token text := pg_catalog.btrim(coalesce(p_claim_token, ''));
  expected_claim_hash text;
  recovery_code_id uuid;
  changed integer := 0;
  released integer := 0;
  member_lang text;
begin
  if p_user_id is null or clean_claim_token !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  expected_claim_hash := pg_catalog.encode(
    extensions.digest(clean_claim_token, 'sha256'), 'hex');

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('member-sessions:' || p_user_id::text));

  select c.id into recovery_code_id
  from public.mfa_recovery_codes c
  where c.user_id = p_user_id
    and c.used_at is null
    and c.claim_expires_at > pg_catalog.now()
    and c.claim_token_hash = expected_claim_hash
  for update;
  if recovery_code_id is null or not exists (
    select 1
    from private.member_mfa_recovery_locks l
    where l.user_id = p_user_id
      and l.claim_token_hash = expected_claim_hash
  ) then
    return false;
  end if;

  update public.mfa_recovery_codes c
  set used_at = pg_catalog.now()
  where c.id = recovery_code_id
    and c.used_at is null;
  get diagnostics changed = row_count;
  if changed <> 1 then
    return false;
  end if;

  delete from private.member_mfa_recovery_locks l
  where l.user_id = p_user_id
    and l.claim_token_hash = expected_claim_hash;
  get diagnostics released = row_count;
  if released <> 1 then
    return false;
  end if;

  -- #8491: a used code leaves one audit row and one notice to the
  -- member. Neither carries the code, its hash, an address or a device.
  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (p_user_id, 'mfa_recovery_code_used', p_user_id, '{}'::jsonb);

  select coalesce(p.language, 'en') into member_lang
  from public.member_profiles p
  where p.id = p_user_id;
  if member_lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (p_user_id, 'Se usó un código de recuperación en tu cuenta',
      'Se usó uno de tus códigos de recuperación: se quitó la verificación en dos pasos de tu cuenta y se cerraron todas tus sesiones. Vuelve a configurarla desde Ajustes. Si no fuiste tú, cambia tu contraseña y contacta a tu oficina local de inmediato.',
      'general');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (p_user_id, 'A recovery code was used on your account',
      'One of your recovery codes was used: two-step sign-in was removed from your account and every session was signed out. Set it up again from Settings. If this was not you, change your password and contact your local office immediately.',
      'general');
  end if;

  -- #9036: the email to the account's own address is owed from the same
  -- commit, so a lost reply to this call cannot lose it. The address and
  -- language are fixed now, so every try sends the identical message.
  insert into private.account_notice_mail (user_id, notice, email, lang)
  select p_user_id, 'recovery_code_used', pg_catalog.btrim(coalesce(u.email, '')),
    case when member_lang = 'es' then 'es' else 'en' end
  from auth.users u
  where u.id = p_user_id;
  return true;
end;
end;
$function$;

create or replace function public.get_event_notification_email(p_delivery_id uuid, p_attempt integer, p_lease_epoch bigint, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  notice public.member_notifications%rowtype;
  source private.member_notification_event_sources%rowtype;
  ev public.member_events%rowtype;
  recipient_lang text;
  recipient_zone text;
  binding jsonb;
begin
  -- Follow the canonical graph-before-row lock order for the private snapshot
  -- update. This also serializes its first presentation with account deletion.
  perform private.lock_case_graph(array[(select user_id from public.member_notification_deliveries
    where id = p_delivery_id)], array[]::uuid[]);
  select notification.* into notice
    from public.member_notification_deliveries delivery
    join public.member_notifications notification on notification.id = delivery.notification_id
      and notification.user_id = delivery.user_id and notification.kind = 'events'
    join public.member_profiles profile on profile.id = delivery.user_id
    join auth.users recipient on recipient.id = delivery.user_id
    join private.notification_controls controls on controls.id and controls.outbound_enabled
    where delivery.id = p_delivery_id and delivery.channel = 'email' and delivery.status = 'sending'
      and p_attempt > 0 and delivery.attempts = p_attempt
      and p_lease_epoch > 0 and delivery.delivery_lease_epoch = p_lease_epoch
      and delivery.updated_at > pg_catalog.statement_timestamp() - interval '15 minutes'
      and delivery.created_at >= pg_catalog.statement_timestamp() - interval '48 hours'
      and recipient.email = p_email and recipient.email_confirmed_at is not null
      and recipient.deleted_at is null
      and (recipient.banned_until is null or recipient.banned_until <= pg_catalog.statement_timestamp())
      and (profile.notification_prefs -> 'events') is distinct from 'false'::jsonb
      and not private.member_focus_blocks(delivery.user_id, 'events');
  if not found then return pg_catalog.jsonb_build_object('status', 'refused'); end if;
  select case when profile.language = 'es' then 'es' else 'en' end,
         coalesce(profile.quiet_hours_timezone, private.person_time_zone(profile.id))
    into recipient_lang, recipient_zone
    from public.member_profiles profile where profile.id = notice.user_id;
  binding := pg_catalog.jsonb_build_object('deliveryId', p_delivery_id, 'attempt', p_attempt,
    'leaseEpoch', p_lease_epoch, 'email', p_email, 'lang', recipient_lang);
  select * into source from private.member_notification_event_sources
    where notification_id = notice.id for update;
  if not found then
    return binding || pg_catalog.jsonb_build_object('status', 'generic');
  end if;
  if source.user_id is distinct from notice.user_id
    or notice.copy_key is distinct from 'event.' || source.source_event_change then
    return pg_catalog.jsonb_build_object('status', 'refused');
  end if;
  select event.* into ev from public.member_events event
    join public.chapters chapter on chapter.id = event.chapter_id
    where event.id = source.source_event_id
      and event.created_at = source.source_event_created_at
      and event.chapter_id = source.source_event_chapter_id
      and chapter.organization_id = source.source_event_organization_id
      and private.member_can_access_event_scope_for_user(notice.user_id,
        event.chapter_id, event.is_public, event.is_public_across_agencies)
      and pg_catalog.isfinite(event.starts_at)
      and pg_catalog.char_length(event.title) between 3 and 120
      and event.title !~ '[[:cntrl:]]'
      -- Do not send a superseded cancellation or a live-event notice after cancellation.
      and (event.cancelled_at is not null) = (source.source_event_change = 'cancelled');
  if not found then return pg_catalog.jsonb_build_object('status', 'refused'); end if;
  -- Freeze the first authorized presentation, not live event or preference
  -- values on every retry. The delivery-only provider key must keep its copy
  -- even after an ambiguous acceptance followed by a title/date/locale edit.
  -- Every earlier access, lease, account and cancellation check still runs.
  if source.email_projection is null then
    if recipient_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names
      where name = recipient_zone) then
      return pg_catalog.jsonb_build_object('status', 'refused');
    end if;
    source.email_projection := pg_catalog.jsonb_build_object('title', ev.title,
      'startsAt', ev.starts_at, 'change', source.source_event_change,
      'lang', recipient_lang, 'timeZone', recipient_zone, 'email', p_email);
    update private.member_notification_event_sources set email_projection = source.email_projection
      where notification_id = notice.id and email_projection is null;
  end if;
  -- A newly confirmed address must not reuse another address's provider key.
  if source.email_projection ->> 'email' is distinct from p_email then
    return pg_catalog.jsonb_build_object('status', 'refused');
  end if;
  return binding || source.email_projection || pg_catalog.jsonb_build_object('status', 'authorized');
end;
end;
$function$;

create or replace function public.prepare_account_notice_mail(p_id uuid, p_attempt integer, p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_id is null or p_attempt is null then
    return null;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  stored jsonb;
begin
  -- Stored once: the first try's request is the one every try sends. It must
  -- be the five provider fields, addressed to the address stored at queueing.
  update private.account_notice_mail m
  set request = p_request
  where m.id = p_id
    and m.attempts = p_attempt
    and m.sent_at is null
    and m.request is null
    and pg_catalog.jsonb_typeof(p_request) = 'object'
    and (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_request) k)
      = array['from', 'html', 'subject', 'text', 'to']
    and p_request -> 'to' = pg_catalog.jsonb_build_array(m.email)
    and pg_catalog.pg_column_size(p_request) <= 65536;

  select m.request into stored
  from private.account_notice_mail m
  where m.id = p_id
    and m.attempts = p_attempt
    and m.sent_at is null;
  return stored;
end;
end;
$function$;

create or replace function public.queue_sign_in_method_linked_notices(p_limit integer default 50)
returns integer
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
  cap integer := greatest(0, least(coalesce(p_limit, 50), 200));
  queued integer := 0;
begin
  delete from private.sign_in_method_link_notices_seen s
  where s.seen_at < pg_catalog.now() - interval '3 days';
  if cap = 0 then
    return 0;
  end if;

  with fresh as (
    select i.id as identity_id, i.user_id
    from auth.identities i
    where i.created_at > pg_catalog.now() - interval '2 days'
      and not exists (
        select 1 from private.sign_in_method_link_notices_seen s where s.identity_id = i.id)
      -- Not the account's first identity: that one is its creation.
      and exists (
        select 1 from auth.identities o
        where o.user_id = i.user_id and o.id <> i.id
          and (o.created_at, o.id) < (i.created_at, i.id))
    order by i.created_at, i.id
    limit cap
  ), marked as (
    insert into private.sign_in_method_link_notices_seen (identity_id)
    select f.identity_id from fresh f
    on conflict (identity_id) do nothing
    returning identity_id
  ), added as (
    insert into private.account_notice_mail (user_id, notice, email, lang)
    select f.user_id, 'sign_in_method_linked', pg_catalog.btrim(u.email),
      case when p.language = 'es' then 'es' else 'en' end
    from fresh f
    join marked m on m.identity_id = f.identity_id
    join auth.users u on u.id = f.user_id
    left join public.member_profiles p on p.id = f.user_id
    where coalesce(pg_catalog.btrim(u.email), '') <> ''
    returning 1
  )
  select pg_catalog.count(*)::integer into queued from added;
  return queued;
end;
end;
$function$;

create or replace function public.reconcile_pending_account_deletions(p_limit integer default 25)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reconciled integer := 0;
  current_key_fingerprint text;
  key_snapshot bytea;
  installed_source_md5 text;
  installed_contract_valid boolean;
  request private.member_account_deletions%rowtype;
begin
  -- The absence arm is safe only while both inputs to the pseudonym are the
  -- same ones that produced each durable request. A missing key or a changed
  -- helper is global: no request in the database can be evaluated, so the run
  -- fails closed. A per-request key-fingerprint mismatch is NOT global -- it
  -- strands only that one request -- so it must never abort the run for every
  -- other request (see the per-row parking step below).
  -- One immutable snapshot supplies EVERY hash and fingerprint in this call.
  select secret.secret, pg_catalog.encode(extensions.digest(secret.secret, 'sha256'), 'hex')
    into key_snapshot, current_key_fingerprint
    from private.member_account_lifecycle_secret secret
   where secret.id
     and pg_catalog.length(secret.secret) = 32;
  select pg_catalog.md5(p.prosrc),
         p.prosecdef
           and p.provolatile = 's'
           and p.proconfig @> array['search_path=""']::text[]
    into installed_source_md5, installed_contract_valid
    from pg_catalog.pg_proc p
   where p.oid = pg_catalog.to_regprocedure('private.member_lifecycle_subject_hash(uuid)');
  if key_snapshot is null
     or installed_source_md5 is distinct from '331e256ef56ee61c13fd1b4e82ae0b1b'
     or installed_contract_valid is distinct from true then
    raise exception 'account lifecycle subject-hash contract unavailable or changed' using errcode = '55000';
  end if;

  -- Per-row fail-closed, not whole-table. A request whose durable key
  -- fingerprint no longer matches the installed key cannot have its absence
  -- arm evaluated honestly, so it is parked: it stays visibly `processing`,
  -- keeps its null finalized_at, gains no audit event, and is never completed.
  -- The visible `subject-key-rotated` failure_code is what an operator reads
  -- (see the operator runbook). Parking one
  -- stranded request must not disable reconciliation for every other request,
  -- including requests that already carry an auth_deleted_at marker and never
  -- need the subject hash at all.
  with picked as materialized (
     select stranded.id as row_key
       from private.member_account_deletions stranded
      where stranded.status in ('authorized', 'processing')
        and stranded.auth_deleted_at is null
        and stranded.subject_hash_key_fingerprint is distinct from current_key_fingerprint
        and stranded.failure_code is distinct from 'subject-key-rotated'
      limit 100
      for update skip locked
   )
  update private.member_account_deletions parked
     set failure_code = 'subject-key-rotated'
   where parked.id in (select picked.row_key from picked);

  -- If the original key is restored, the park marker is stale evidence and is
  -- withdrawn before the candidate scan runs.
  with picked as materialized (
     select recovered.id as row_key
       from private.member_account_deletions recovered
      where recovered.status in ('authorized', 'processing')
        and recovered.failure_code = 'subject-key-rotated'
        and recovered.subject_hash_key_fingerprint = current_key_fingerprint
      limit 100
      for update skip locked
   )
  update private.member_account_deletions restored
     set failure_code = null
   where restored.id in (select picked.row_key from picked);

  for request in
    select candidate.*
    from private.member_account_deletions candidate
    where candidate.status = 'processing'
      and (
        candidate.auth_deleted_at is not null
        or (
          candidate.subject_hash_key_fingerprint = current_key_fingerprint
          and not exists (
            select 1
            from auth.users u
            where pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(u.id::text, 'UTF8'), key_snapshot, 'sha256'), 'hex') = candidate.subject_hash
          )
        )
      )
    order by coalesce(candidate.auth_deleted_at, candidate.claimed_at)
    limit least(greatest(coalesce(p_limit, 25), 0), 25)
    for update skip locked
  loop
    update private.member_account_deletions
       set status = 'completed',
           auth_deleted_at = coalesce(request.auth_deleted_at, now()),
           finalized_at = now(),
           failure_code = null
     where id = request.id;
    insert into private.member_account_lifecycle_audit (subject_hash, event_type)
    values (request.subject_hash, 'deletion_completed');
    reconciled := reconciled + 1;
  end loop;
  return reconciled;
end;
end;
$$;

create or replace function public.record_constant_contact_sync_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid Constant Contact sync run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('constant-contact-sync-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'constant_contact_sync_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled Constant Contact sync failed.' end
  where organization_id is null and job_name = 'constant-contact-sync-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;
  -- A lost terminal reply may be retried idempotently. Never create a run
  -- without an observed start or allow a later report to overwrite its outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'constant-contact-sync-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

create or replace function public.record_intake_topic_dispatch_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid intake dispatch run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('intake-topic-send-dispatch-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'intake_dispatch_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled intake dispatch failed.' end
  where organization_id is null and job_name = 'intake-topic-send-dispatch-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;
  -- A lost terminal reply may be retried idempotently. Never create a run
  -- without an observed start or allow a later report to overwrite its outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'intake-topic-send-dispatch-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

create or replace function public.record_knowledge_conversion(
  p_organization_id uuid, p_source_id uuid, p_actor_user_id uuid, p_conversion jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  source public.organization_knowledge_sources%rowtype;
  previous public.organization_knowledge_conversions%rowtype;
  next_attempt integer;
  digest text;
  raw_byte_size text;
  byte_size bigint;
  source_format text;
  converter_name text;
  converter_version text;
  pipeline_version text;
  outcome text;
  error_code text;
  metadata jsonb;
  manual_correction boolean;
  change_kind text;
  inserted public.organization_knowledge_conversions%rowtype;
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'invalid conversion provenance' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  digest := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'sourceSha256', '')), '');
  raw_byte_size := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'sourceByteSize', '')), '');
  source_format := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'sourceFormat', '')), '');
  converter_name := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'converterName', '')), '');
  converter_version := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'converterVersion', '')), '');
  pipeline_version := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'pipelineVersion', '')), '');
  outcome := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'outcome', '')), '');
  error_code := nullif(pg_catalog.btrim(coalesce(p_conversion ->> 'errorCode', '')), '');
  metadata := coalesce(p_conversion -> 'metadata', '{}'::jsonb);
  manual_correction := coalesce((p_conversion ->> 'manualCorrection')::boolean, false);
  if (select auth.role()) <> 'service_role'
     or p_organization_id is null or p_source_id is null or p_actor_user_id is null
     or pg_catalog.jsonb_typeof(coalesce(p_conversion, 'null'::jsonb)) <> 'object'
     or digest is null or raw_byte_size is null or raw_byte_size !~ '^[0-9]{1,10}$'
     or source_format is null
     or converter_name is null or converter_version is null or pipeline_version is null
     or outcome is null then
    raise exception 'invalid conversion provenance' using errcode = '22023';
  end if;
  byte_size := raw_byte_size::bigint;

  select * into source from public.organization_knowledge_sources row
  where row.id = p_source_id and row.organization_id = p_organization_id
  for update;
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;

  -- The same staff authorization the ingest completion demands. A conversion
  -- attributed to somebody who could not have started it is worse than none.
  if not exists (
    select 1 from public.organization_memberships membership
    join public.organization_role_grants role
      on role.organization_id = membership.organization_id and role.user_id = membership.user_id
    where membership.organization_id = p_organization_id
      and membership.user_id = p_actor_user_id and membership.status = 'active'
      and role.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
  ) then raise exception 'not authorized' using errcode = '42501'; end if;

  select * into previous from public.organization_knowledge_conversions row
  where row.source_id = source.id
  order by row.attempt desc limit 1;

  next_attempt := coalesce(previous.attempt, 0) + 1;
  if manual_correction then
    change_kind := 'manual-correction';
  elsif previous.id is null then
    change_kind := 'initial';
  elsif previous.source_sha256 is distinct from digest then
    change_kind := 'changed-source';
  elsif previous.converter_name is distinct from converter_name
     or previous.converter_version is distinct from converter_version
     or previous.pipeline_version is distinct from pipeline_version then
    change_kind := 'changed-converter';
  else
    change_kind := 'identical-input';
  end if;

  insert into public.organization_knowledge_conversions (
    organization_id, source_id, file_id, attempt, source_sha256, source_byte_size,
    source_format, converter_name, converter_version, pipeline_version,
    outcome, error_code, change_kind, conversion_metadata
  ) values (
    p_organization_id, source.id, source.file_id, next_attempt, digest, byte_size,
    source_format, converter_name, converter_version, pipeline_version,
    outcome, error_code, change_kind, metadata
  ) returning * into inserted;

  return pg_catalog.jsonb_build_object(
    'id', inserted.id,
    'sourceId', inserted.source_id,
    'attempt', inserted.attempt,
    'changeKind', inserted.change_kind,
    'outcome', inserted.outcome
  );
end;
$function$;

create or replace function public.record_organization_calendar_push_result(
  p_organization_id uuid,
  p_event_id text,
  p_outcome text,
  p_google_event_id text,
  p_calendar_id text,
  p_content_hash text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_organization_id is null or coalesce(p_event_id, '') = '' or pg_catalog.char_length(p_event_id) > 200
     or p_outcome not in ('upserted', 'deleted', 'failed') then
    raise exception 'invalid push result' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if not exists (
    select 1 from private.organization_calendar_push_connections c
    where c.organization_id = p_organization_id and c.status <> 'revoked'
  ) then
    -- Disconnected while the job ran: keep nothing.
    return;
  end if;
  if p_outcome = 'upserted' then
    if coalesce(p_google_event_id, '') !~ '^[A-Za-z0-9_-]+$' or pg_catalog.char_length(p_google_event_id) > 1024
       or coalesce(p_calendar_id, '') !~ '^[A-Za-z0-9._@#+-]{1,255}$'
       or coalesce(p_content_hash, '') !~ '^[0-9a-f]{32}$' then
      raise exception 'invalid push result' using errcode = '22023';
    end if;
    insert into private.organization_calendar_event_pushes (
      organization_id, event_id, google_event_id, calendar_id, content_hash, pushed_at,
      failure_count, last_failed_at, last_error_code, updated_at
    ) values (
      p_organization_id, p_event_id, p_google_event_id, p_calendar_id, p_content_hash, pg_catalog.now(),
      0, null, null, pg_catalog.now()
    )
    on conflict (organization_id, event_id) do update
      set google_event_id = excluded.google_event_id,
          calendar_id = excluded.calendar_id,
          content_hash = excluded.content_hash,
          pushed_at = excluded.pushed_at,
          failure_count = 0, last_failed_at = null, last_error_code = null,
          updated_at = pg_catalog.now();
    update private.organization_calendar_push_connections
    set pushed_total = least(pushed_total + 1, 2000000000), updated_at = pg_catalog.now()
    where organization_id = p_organization_id;
  elsif p_outcome = 'deleted' then
    delete from private.organization_calendar_event_pushes
    where organization_id = p_organization_id and event_id = p_event_id;
  else
    if coalesce(p_error_code, '') !~ '^[a-z0-9_]{1,60}$' then
      raise exception 'invalid push result' using errcode = '22023';
    end if;
    insert into private.organization_calendar_event_pushes (
      organization_id, event_id, failure_count, last_failed_at, last_error_code, updated_at
    ) values (p_organization_id, p_event_id, 1, pg_catalog.now(), p_error_code, pg_catalog.now())
    on conflict (organization_id, event_id) do update
      set failure_count = least(private.organization_calendar_event_pushes.failure_count + 1, 1000000),
          last_failed_at = pg_catalog.now(),
          last_error_code = excluded.last_error_code,
          updated_at = pg_catalog.now();
  end if;
end;
$function$;

create or replace function public.record_organization_calendar_push_run(
  p_organization_id uuid,
  p_status text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_organization_id is null or p_status not in ('ok', 'error')
     or (p_status = 'error' and coalesce(p_error_code, '') !~ '^[a-z0-9_]{1,60}$') then
    raise exception 'invalid push run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  update private.organization_calendar_push_connections
  set status = case when p_status = 'ok' then 'connected' else 'error' end,
      last_error_code = case when p_status = 'ok' then null else p_error_code end,
      last_run_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where organization_id = p_organization_id and status <> 'revoked';
end;
$function$;

create or replace function public.record_scheduled_job_alerts_run(p_run_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_run_id is null or p_status is null or p_status not in ('in_progress', 'completed', 'failed') then
    raise exception 'invalid scheduled job alert monitor run' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_status = 'in_progress' then
    insert into public.organization_job_runs (job_name, run_id, status, started_at)
      values ('scheduled-job-alerts-tick', p_run_id::text, p_status, pg_catalog.clock_timestamp())
      on conflict (job_name, run_id, organization_id) do nothing;
    return true;
  end if;

  update public.organization_job_runs set
    status = p_status,
    finished_at = greatest(started_at, pg_catalog.clock_timestamp()),
    failure_code = case when p_status = 'failed' then 'scheduled_job_alerts_failed' end,
    redacted_summary = case when p_status = 'failed' then 'Scheduled job alert monitor failed.' end
  where organization_id is null and job_name = 'scheduled-job-alerts-tick'
    and run_id = p_run_id::text and status = 'in_progress';
  if found then
    return true;
  end if;

  -- Retry a lost terminal acknowledgement without creating an unobserved
  -- run or changing a run that already has a different terminal outcome.
  return exists (
    select 1 from public.organization_job_runs
    where organization_id is null and job_name = 'scheduled-job-alerts-tick'
      and run_id = p_run_id::text and status = p_status
  );
end;
$function$;

create or replace function public.reserve_google_drive_filing_folder(
  p_organization_id uuid, p_root_folder_id text, p_parent_folder_id text,
  p_target_key text, p_folder_name text, p_proposed_folder_id text default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  reserved_id text;
  expected_parent text;
  target_id text;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_root_folder_id is null or p_parent_folder_id is null or p_target_key is null or p_folder_name is null
     or p_root_folder_id !~ '^[A-Za-z0-9_-]+$' or char_length(p_root_folder_id) > 256
     or p_parent_folder_id !~ '^[A-Za-z0-9_-]+$' or char_length(p_parent_folder_id) > 256
     or char_length(p_folder_name) not between 1 and 200
     or (p_proposed_folder_id is not null and (p_proposed_folder_id !~ '^[A-Za-z0-9_-]+$' or char_length(p_proposed_folder_id) > 256)) then
    raise exception 'invalid folder reservation' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if not private.organization_feature_enabled(p_organization_id, 'features.integrations.drive_case_meeting_folders')
     or not exists (select 1 from public.organization_integrations i where i.organization_id = p_organization_id
       and i.provider = 'google_drive' and i.status = 'connected' and i.credential_ref is not null
       and i.default_settings ->> 'rootFolderId' = p_root_folder_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_target_key in ('group:Cases', 'group:Meetings') then
    expected_parent := p_root_folder_id;
  else
    target_id := substring(p_target_key from position(':' in p_target_key) + 1);
    if p_target_key like 'case:%' and target_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and exists (select 1 from public.member_cases c where c.id = target_id::uuid and c.learning_undone_at is null
         and c.organization_id = p_organization_id and not c.is_restricted) then
      select f.folder_id into expected_parent from private.google_drive_filing_folders f
      where f.organization_id = p_organization_id and f.root_folder_id = p_root_folder_id and f.target_key = 'group:Cases';
    elsif p_target_key like 'meeting:%' and char_length(target_id) between 1 and 200
       and exists (select 1 from public.member_events e join public.chapters ch on ch.id = e.chapter_id
         where e.id = target_id and ch.organization_id = p_organization_id) then
      select f.folder_id into expected_parent from private.google_drive_filing_folders f
      where f.organization_id = p_organization_id and f.root_folder_id = p_root_folder_id and f.target_key = 'group:Meetings';
    else
      raise exception 'not authorized' using errcode = '42501';
    end if;
  end if;
  if expected_parent is null or expected_parent is distinct from p_parent_folder_id then
    raise exception 'folder parent mismatch' using errcode = '42501';
  end if;
  select f.folder_id into reserved_id from private.google_drive_filing_folders f
  where f.organization_id = p_organization_id and f.root_folder_id = p_root_folder_id and f.target_key = p_target_key;
  if reserved_id is null and p_proposed_folder_id is not null then
    insert into private.google_drive_filing_folders as f
      (organization_id, root_folder_id, parent_folder_id, target_key, folder_name, folder_id)
    values (p_organization_id, p_root_folder_id, p_parent_folder_id, p_target_key, p_folder_name, p_proposed_folder_id)
    on conflict (organization_id, root_folder_id, target_key) do update set folder_id = f.folder_id
    returning folder_id into reserved_id;
  end if;
  return pg_catalog.jsonb_build_object('folderId', reserved_id);
end;
$function$;

create or replace function public.retain_compass_training_pair(
  p_request_id uuid, p_user_id uuid, p_kind text, p_prompt text, p_response text, p_notice_version text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  request_row public.member_ai_requests%rowtype;
  org uuid;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_user_id is null or p_request_id is null or p_kind is null or p_kind not in ('question', 'civic-draft')
    or p_notice_version is distinct from 'compass-training-v1' or p_prompt is null or p_response is null
    or char_length(p_prompt) not between 1 and 1200 or char_length(p_response) not between 1 and 8000
    or p_prompt like '%[details withheld]%' or p_response like '%[details withheld]%' then return false; end if;
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-ai-global', 509));
  select * into request_row from public.member_ai_requests
    where id = p_request_id and user_id = p_user_id for update;
  org := request_row.compass_organization_id;
  if org is null or request_row.dispatch_authorized_at is null
    or request_row.dispatch_authorized_at < pg_catalog.now() - interval '10 minutes' then return false; end if;
  perform 1 from public.organizations where id = org and status = 'active' for share;
  if not found then return false; end if;
  if not exists (select 1 from public.organization_memberships where organization_id = org and user_id = p_user_id and status = 'active') then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('compass-training', 509));
  if not exists (select 1 from private.compass_training_organization_consents where organization_id = org and enabled
      and notice_version = p_notice_version and updated_at <= request_row.created_at)
    or not exists (select 1 from private.compass_training_member_consents where organization_id = org and user_id = p_user_id and enabled
      and notice_version = p_notice_version and updated_at <= request_row.created_at) then return false; end if;
  if exists (select 1 from private.compass_training_samples where request_id = p_request_id) then return false; end if;
  -- Keep at most 100 current samples for this person across organizations.
  delete from private.compass_training_samples where user_id = p_user_id and
    (expires_at <= pg_catalog.now() or id in (select id from private.compass_training_samples where user_id = p_user_id order by created_at desc, id desc offset 99));
  insert into private.compass_training_samples(organization_id, user_id, request_id, kind, prompt, response, notice_version)
    values (org, p_user_id, p_request_id, p_kind, p_prompt, p_response, p_notice_version);
  return true;
end;
$$;

create or replace function public.run_due_organization_coordination_exports(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service_role required' using errcode = '42501';
  end if;
  if p_limit not between 1 and 200 then
    raise exception 'export batch limit unavailable' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  schedule public.organization_coordination_records%rowtype;
  run_count integer := 0;
  next_at timestamptz;
  chosen text;
  disabled boolean;
begin
  for schedule in
    select record.*
    from public.organization_coordination_records record
    where private.organization_is_union(record.organization_id)
      and record.kind = 'network_export_schedule' and record.status = 'active'
      and coalesce((record.config ->> 'nextRunAt')::timestamptz, p_now) <= p_now
    order by (record.config ->> 'nextRunAt')::timestamptz nulls first, record.id
    for update skip locked limit p_limit
  loop
    chosen := coalesce(schedule.config ->> 'dataset', 'coordination_records');
    disabled := private.organization_export_restored_dataset(chosen)
      and not private.organization_feature_enabled(schedule.organization_id, 'features.automation.scheduled_dataset_exports');
    insert into public.organization_coordination_export_runs (
      schedule_id, organization_id, requested_by, format, delivery_mode,
      status, row_count, idempotency_key, dataset, delivery_note
    ) values (
      schedule.id, schedule.organization_id, null,
      schedule.config ->> 'format', schedule.config ->> 'deliveryMode',
      case
        when disabled then 'skipped'
        when schedule.config ->> 'deliveryMode' = 'internal_download' then 'ready'
        else 'queued'
      end,
      case
        when disabled then 0
        when chosen = 'coordination_records' then (
          select pg_catalog.count(*)::integer
          from public.organization_coordination_records scoped
          where private.organization_is_union(scoped.organization_id)
      and (scoped.organization_id = schedule.organization_id
            or exists (
              select 1
              from public.organization_coordination_organization_participants participant
              where participant.record_id = scoped.id
                and participant.organization_id = schedule.organization_id
                and participant.status = 'active'
            )))
        else pg_catalog.jsonb_array_length(
          private.organization_export_dataset(schedule.organization_id, chosen) -> 'rows')
      end,
      extensions.gen_random_uuid(),
      chosen,
      case when disabled then 'dataset_disabled' end
    );
    next_at := case schedule.config ->> 'cadence'
      when 'daily' then p_now + interval '1 day'
      when 'weekly' then p_now + interval '7 days'
      when 'monthly' then p_now + interval '1 month'
    end;
    update public.organization_coordination_records
    set config = config || pg_catalog.jsonb_build_object(
      'lastRunAt', p_now, 'nextRunAt', next_at
    ), updated_at = pg_catalog.clock_timestamp()
    where id = schedule.id;
    run_count := run_count + 1;
  end loop;
  return pg_catalog.jsonb_build_object('processed', run_count, 'ranAt', p_now);
end;
end;
$function$;

create or replace function public.run_learning_period_end_job()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  -- Executable by service_role and the scheduler only (grants below).
  if (select auth.role()) in ('authenticated', 'anon') then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  period private.organization_learning_periods%rowtype;
  at timestamptz;
  reminded integer := 0;
  finished integer := 0;
begin
  for period in
    select * from private.organization_learning_periods p
    where p.closed_at is null or p.ended_notice_at is null
    order by p.id
    for update
  loop
    at := pg_catalog.clock_timestamp();
    if at >= coalesce(period.ended_early_at, period.ends_at) then
      perform private.finish_learning_period(period.id);
      finished := finished + 1;
    elsif at >= period.ends_at - interval '24 hours' and period.reminded_one_day_at is null then
      perform private.learning_period_notify(period.id, 'one_day');
      update private.organization_learning_periods p
      set reminded_one_day_at = at, reminded_three_days_at = coalesce(p.reminded_three_days_at, at)
      where p.id = period.id;
      reminded := reminded + 1;
    elsif at >= period.ends_at - interval '72 hours' and at < period.ends_at - interval '24 hours'
          and period.reminded_three_days_at is null then
      perform private.learning_period_notify(period.id, 'three_days');
      update private.organization_learning_periods p set reminded_three_days_at = at where p.id = period.id;
      reminded := reminded + 1;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('reminded', reminded, 'finished', finished);
end;
end;
$function$;

commit;

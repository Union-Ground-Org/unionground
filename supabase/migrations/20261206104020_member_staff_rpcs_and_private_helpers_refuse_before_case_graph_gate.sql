-- Member staff rpcs and private helpers refuse before case graph gate.
begin;

-- -- (#12677), areas 2 and 3: the member and staff RPCs in public and the private
-- helpers and sweeps. Area 1 (the service-role job entry points) is
-- 20261206094980.
--
-- Each function below took private.lock_case_graph (the message-lifecycle gate,
-- then the global exclusive advisory lock (509, 700)) before refusing a missing
-- caller or a malformed argument, so a refused call queued behind every
-- case-graph writer and then held them all. Its leading refusals that read no
-- table now run before the gate:
-- * A refusal that names only parameters moves above the gate unchanged.
-- * A refusal that reads a variable set from a table-free expression first
--   (`caller := (select auth.uid())`, `cap := coalesce(p_limit, 25)`) is
--   copied above the gate with that expression in place of the variable; the
--   original stays where it was.
-- Nothing a refusal jumps over can answer first: no exception handler, no
-- declaration that calls a database function, reads a table or casts. So the
-- answer, code and message of every call are the same, and nothing else in any
-- body changes.
--
-- Converted (49):
--   private.automation_definition_creation_admit,
--   private.automation_preview_admit, private.casework_flag_escalations,
--   private.compass_ai_dispatch_gate, private.dues_settle_stripe_checkout,
--   private.engagement_follow_up_sweep, private.engagement_producer_record,
--   private.issue_new_member_starter_items,
--   private.learning_casework_journal, private.learning_dispatch,
--   private.learning_journal_append, private.learning_restore_intake_report,
--   private.learning_undo_automation, private.message_action_admit,
--   private.mi1_w2_replace_survey_questions, private.notify_member,
--   private.notify_member_event, private.org_structure_write_blocks,
--   private.queue_due_welcome_steps_for,
--   private.queue_first_signin_welcome_emails,
--   private.record_staff_profile_access, private.redact_member_message_row,
--   private.run_due_live_poll_transitions,
--   private.run_due_weekly_question_selections,
--   private.run_survey_operations_sweep, private.scoped_operation_key,
--   private.write_chapter_task_message,
--   public.apply_engagement_email_unsubscribe,
--   public.authenticate_integration_api_key,
--   public.authorize_compass_ai_failover,
--   public.backfill_compass_document_classification,
--   public.backfill_compass_document_scopes, public.bot_production_mark,
--   public.claim_chapter_leadership, public.claim_engagement_delivery_batch,
--   public.claim_notification_deliveries,
--   public.complete_engagement_delivery, public.get_staff_onboarding_guide,
--   public.platform_announcement_request, public.record_member_referral,
--   public.record_notification_delivery_results,
--   public.reject_knowledge_conversion, public.release_member_ai_request,
--   public.remove_my_member_pin, public.review_knowledge_conversion,
--   public.send_reward_peer_message (3-argument form),
--   public.set_my_member_pin, public.set_platform_announcement_follow,
--   public.start_officer_conversation (3-argument form).
--
-- Left as they are, each still gated first (the record allows a reason):
-- * An exception handler in the body could catch a refusal raised before the
--   gate and then write without it:
--   public.create_my_organization, public.dispatch_platform_announcements,
--   private.dispatch_due_workflow_reminders,
--   private.run_due_organization_automations, private.run_welcome_automation.
-- * An inner declaration runs before the refusals and calls a database
--   function, reads a table or casts, so it could answer first:
--   public.reconcile_chapter_task_files,
--   public.record_compass_ai_request_outcome,
--   public.revoke_member_chapter_membership,
--   public.save_organization_analytics_layout,
--   public.set_member_chapter_role,
--   public.set_organization_automation_enabled,
--   public.set_organization_automation_safety_cap,
--   private.learning_undo_message_mark, private.learning_undo_own_preference.
-- * The checked value comes from a table read or a database function:
--   public.mi1_review_automation_definition,
--   public.set_organization_automation_definition_status,
--   private.organization_claim_hold_contested.
-- * The first refusal reads a table or calls a database function:
--   public.send_reward_peer_message (2-argument form).
-- * No cheap refusal leads the body:
--   public.start_officer_conversation (2-argument form).
--
-- scripts/account-case-graph-inventory.mjs (helperFirst) admits only this
-- refusal-only prefix before the gate.

create or replace function public.apply_engagement_email_unsubscribe(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_parts text[];
  v_expected text;
  v_issued bigint;
  v_now bigint;
  v_user uuid;
  v_category text;
begin
  if p_token is null
     or pg_catalog.char_length(p_token) > 160
     or p_token !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](announcements|surveys|welcome)[.][0-9]{10}[.][A-Za-z0-9_-]{43}$' then
    return pg_catalog.jsonb_build_object('applied', false);
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_parts := pg_catalog.string_to_array(p_token, '.');
  v_expected := coalesce(private.engagement_email_unsubscribe_signature(
    v_parts[1] || '.' || v_parts[2] || '.' || v_parts[3]), '');
  -- Compare digests, not the signatures, so the comparison time does not
  -- depend on how many leading characters of a forged signature are right.
  if extensions.digest(v_parts[4], 'sha256') is distinct from extensions.digest(v_expected, 'sha256') then
    return pg_catalog.jsonb_build_object('applied', false);
  end if;
  v_issued := v_parts[3]::bigint;
  v_now := pg_catalog.floor(pg_catalog.date_part('epoch', pg_catalog.now()))::bigint;
  if v_issued > v_now + 300 or v_issued < v_now - 60 * 86400 then
    return pg_catalog.jsonb_build_object('applied', false);
  end if;
  v_user := v_parts[1]::uuid;
  v_category := v_parts[2];
  update public.member_profiles profile
     set notification_prefs = profile.notification_prefs || pg_catalog.jsonb_build_object(v_category, false)
   where profile.id = v_user;
  if not found then
    return pg_catalog.jsonb_build_object('applied', false);
  end if;
  return pg_catalog.jsonb_build_object('applied', true, 'category', v_category);
end;
$function$;

create or replace function public.authenticate_integration_api_key(p_key_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  matched public.integration_api_keys%rowtype;
begin
  select k.* into matched
  from public.integration_api_keys k
  join public.organizations o on o.id = k.organization_id and o.status = 'active'
  where k.key_hash = p_key_hash and k.revoked_at is null
    -- A turned-off customer API refuses every stored key until reactivated.
    and private.integration_provider_enabled(k.organization_id, 'customer_api')
  for update of k;
  if not found then return null; end if;
  update public.integration_api_keys set last_used_at = pg_catalog.now() where id = matched.id;
  return pg_catalog.jsonb_build_object(
    'keyId', matched.id,
    'organizationId', matched.organization_id,
    'name', matched.name
  );
end;
end;
$function$;

create or replace function public.authorize_compass_ai_failover(p_request_id uuid, p_user_id uuid, p_cause text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  request_row public.member_ai_requests%rowtype;
  config private.compass_platform_fireworks%rowtype;
  attestation public.compass_ai_provider_attestations%rowtype;
  gate jsonb;
  secret_value text;
begin
  if p_cause is null or p_cause not in ('transport', 'timeout', 'temporary_http') then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'outage');
  end if;
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-ai-global', 509));
  select * into request_row from public.member_ai_requests
    where id = p_request_id and user_id = p_user_id for update;
  gate := private.compass_ai_dispatch_gate(p_request_id, p_user_id, request_row.compass_gateway,
    request_row.compass_model, true, true, 'failover');
  if (gate ->> 'authorized') is distinct from 'true' then return gate; end if;
  select * into config from private.compass_platform_fireworks where id;
  if config.enabled is not true or config.credential_ref is null then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'fallback_unconfigured');
  end if;
  select * into attestation from public.compass_ai_provider_attestations
    where gateway = 'union-ground-fireworks' and model = config.model
      and zero_data_retention is true and disallow_prompt_training is true
    order by sequence_no desc limit 1;
  if attestation.id is null or attestation.status <> 'verified' or attestation.expires_at <= pg_catalog.now() then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'unattested');
  end if;
  select decrypted_secret into secret_value from vault.decrypted_secrets where id = config.credential_ref;
  if secret_value is null or pg_catalog.char_length(secret_value) not between 16 and 512 then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'fallback_unconfigured');
  end if;
  update public.member_ai_requests set failover_authorized_at = pg_catalog.now(),
    failover_revision = config.revision, failover_model = config.model where id = p_request_id;
  return pg_catalog.jsonb_build_object('authorized', true, 'gateway', 'union-ground-fireworks',
    'model', config.model, 'api_key', secret_value,
    'isolation_scope', coalesce(request_row.compass_organization_id, p_user_id));
end;
$$;

create or replace function public.backfill_compass_document_classification(p_after uuid default null, p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'invalid limit' using errcode = '22023'; end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  declare row record; classified jsonb; n integer := 0; ready_count integer := 0; review_count integer := 0; excluded_count integer := 0; cursor uuid;
  begin
  for row in select a.id from public.member_kb_articles a
    where (p_after is null or a.id > p_after) order by a.id limit p_limit for update loop
    update public.member_kb_articles set compass_classification = null where id = row.id
      returning compass_classification into classified;
    -- The trigger overwrites null with a fresh classification. Reset through
    -- the dedicated classifier so existing receipts cannot be submitted as text.
    n := n + 1; cursor := row.id;
    if classified ->> 'status' = 'ready' then ready_count := ready_count + 1;
    elsif classified ->> 'status' = 'review-required' then review_count := review_count + 1;
    else excluded_count := excluded_count + 1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('selected', n, 'ready', ready_count, 'reviewRequired', review_count,
    'excluded', excluded_count, 'nextCursor', case when n = 0 then null else cursor end);
  end;
end;
$$;

create or replace function public.backfill_compass_document_scopes(p_after uuid default null, p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare row record; n integer; scoped integer; unresolved integer;
  chunks integer; changed integer; cursor uuid; path text[];
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  n := 0; scoped := 0; unresolved := 0; chunks := 0;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid limit' using errcode = '22023';
  end if;
  for row in select a.id from public.member_kb_articles a
    where p_after is null or a.id > p_after order by a.id limit p_limit for update loop
    update public.member_kb_articles set compass_scope_path = '{}' where id = row.id
      returning compass_scope_path into path;
    n := n + 1; cursor := row.id;
    if pg_catalog.cardinality(path) > 0 then scoped := scoped + 1; else unresolved := unresolved + 1; end if;
    -- This writes metadata on existing vectors only. Their body/classification
    -- and model gates still decide whether the old chunk is usable.
    update public.member_kb_article_embeddings set compass_scope_path = '{}' where article_id = row.id;
    get diagnostics changed = row_count; chunks := chunks + changed;
  end loop;
  return pg_catalog.jsonb_build_object('selected', n, 'scoped', scoped, 'unresolved', unresolved,
    'chunksWritten', chunks, 'nextCursor', case when n = 0 then null else cursor end);
end;
$$;

create or replace function public.bot_production_mark(p_kind text, p_record_ids text[], p_kit text, p_run_id text)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if p_kind is distinct from 'founder_key' then
    raise exception 'bot_production_mark accepts founder_key only' using errcode = '22023';
  end if;
  if p_record_ids is null or pg_catalog.cardinality(p_record_ids) = 0 or pg_catalog.cardinality(p_record_ids) > 200 then
    raise exception 'bot_production_mark needs 1 to 200 ids' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  marked integer := 0;
  v_id text;
begin
  foreach v_id in array p_record_ids loop
    if v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'bot_production_mark ids must be UUIDs' using errcode = '22023';
    end if;
    if exists (select 1 from public.organization_audit_ledger l where l.idempotency_key::text = pg_catalog.lower(v_id)) then
      -- A retry of this kit's own create (its response was lost) replays
      -- through the founder RPC; any other used key is refused.
      if exists (select 1 from private.bot_production_marks m
                  where m.kind = 'founder_key' and m.record_id = pg_catalog.lower(v_id)
                    and m.kit = p_kit and m.run_id = p_run_id) then
        marked := marked + 1;
        continue;
      end if;
      raise exception 'bot_production_mark refuses a key that has already been used' using errcode = '22023';
    end if;
    perform private.bot_production_mark_row(p_kind, pg_catalog.lower(v_id), p_kit, p_run_id);
    marked := marked + 1;
  end loop;
  return marked;
end;
end;
$function$;

create or replace function public.claim_chapter_leadership(p_chapter_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if ((select auth.uid())) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  state jsonb;
  saved public.chapter_leadership_claims%rowtype;
  recipient uuid;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- MFA-assured: an AAL2 session, not only the factor-absent MFA floor.
  if not private.mfa_satisfied() or coalesce((select auth.jwt()) ->> 'aal', '') <> 'aal2' then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_chapter_id is null or p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter unavailable' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('chapter-leadership-claim:' || p_chapter_id, 509));

  state := private.chapter_leadership_recovery_state(caller, p_chapter_id, null);
  if not coalesce((state ->> 'eligible')::boolean, false) then
    raise exception 'leadership claim unavailable: %', state ->> 'reason' using errcode = '22023';
  end if;

  insert into public.chapter_leadership_claims (
    organization_id, chapter_id, claimant_user_id, inactivity_months, cooling_off_hours,
    inactive_leader_count, activity_cutoff, claimed_at, effective_at
  ) values (
    (state ->> 'organizationId')::uuid, p_chapter_id, caller,
    (state ->> 'inactivityMonths')::integer, (state ->> 'coolingOffHours')::integer,
    (state ->> 'inactiveLeaderCount')::integer, (state ->> 'activityCutoff')::timestamptz,
    pg_catalog.now(),
    pg_catalog.now() + pg_catalog.make_interval(hours => (state ->> 'coolingOffHours')::integer)
  )
  returning * into saved;

  -- Organization admins are told at once; the claimant is never one of them
  -- (an organization admin does not need this path).
  for recipient in select r from private.organization_admin_recipients(saved.organization_id) r loop
    if recipient is distinct from caller then
      perform private.notify_member(recipient, 'governance.leadership_claim.submitted',
        pg_catalog.jsonb_build_object('chapter', state ->> 'chapterName', 'hours', saved.cooling_off_hours::text),
        'general');
    end if;
  end loop;

  return private.chapter_leadership_claim_json(saved);
end;
end;
$function$;

create or replace function public.claim_engagement_delivery_batch(
  p_lease_token uuid,
  p_limit integer default 25,
  p_lease_seconds integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_lease_token is null
     or p_limit not between 1 and 100
     or p_lease_seconds not between 30 and 900 then
    raise exception 'invalid delivery lease request' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  claimed jsonb;
  -- A fixed duration between instants: 14 days of 24 hours, independent of
  -- the session time zone and daylight saving time.
  stale_before timestamptz := pg_catalog.now() - pg_catalog.make_interval(hours => 336);
begin
  -- Mail more than 14 days past its due time is never sent: it ends here,
  -- before any lease, with its reason. Only claimable rows are taken, and
  -- rows another transaction holds are skipped, so overlapping claims are
  -- idempotent.
  with stale as (
    select outbox.id
    from public.engagement_delivery_outbox outbox
    where (
      outbox.state in ('queued', 'failed')
      or (outbox.state = 'leased' and outbox.lease_expires_at < pg_catalog.now())
    )
      and outbox.available_at < stale_before
      and outbox.attempt_count < 20
    for update skip locked
  ), skipped as (
    update public.engagement_delivery_outbox outbox
    set state = 'suppressed', last_error_code = 'skipped_stale',
        lease_token = null, lease_expires_at = null, updated_at = pg_catalog.now()
    from stale
    where outbox.id = stale.id
    returning case when outbox.source_kind = 'survey' then outbox.source_id end as survey_source_id,
      outbox.recipient_user_id
  )
  update public.organization_survey_deliveries delivery
  set state = 'suppressed', last_error_code = 'skipped_stale', updated_at = pg_catalog.now()
  from skipped
  where skipped.survey_source_id is not null
    and delivery.survey_id::text = skipped.survey_source_id
    and delivery.recipient_user_id = skipped.recipient_user_id
    and delivery.state in ('queued', 'leased', 'failed');
  with candidates as (
    select outbox.id
    from public.engagement_delivery_outbox outbox
    where (
      outbox.state in ('queued', 'failed')
      or (outbox.state = 'leased' and outbox.lease_expires_at < pg_catalog.now())
    )
      and outbox.available_at <= pg_catalog.now()
      and outbox.available_at >= stale_before
      and outbox.attempt_count < 20
    order by outbox.available_at, outbox.created_at, outbox.id
    for update skip locked
    limit p_limit
  ), leased as (
    update public.engagement_delivery_outbox outbox
    set state = 'leased', lease_token = p_lease_token,
        lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds),
        attempt_count = outbox.attempt_count + 1,
        updated_at = pg_catalog.now()
    from candidates
    where outbox.id = candidates.id
    returning outbox.*
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', leased.id,
    'organizationId', leased.organization_id,
    'recipientUserId', leased.recipient_user_id,
    'deliveryKind', leased.delivery_kind,
    'sourceKind', leased.source_kind,
    'sourceId', leased.source_id,
    'locale', leased.locale,
    'attemptCount', leased.attempt_count
  ) order by leased.created_at, leased.id), '[]'::jsonb)
  into claimed from leased;
  return claimed;
end;
end;
$function$;

create or replace function public.claim_notification_deliveries(p_channel text, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_channel is null or p_channel not in ('email', 'push', 'sms') then
    raise exception 'unknown channel' using errcode = '22023';
  end if;
  -- Preserve the installed case-graph wrapper before any defaults or row locks.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  cap integer := greatest(1, least(coalesce(p_limit, 200), 500));
  max_subscriptions constant integer := 10;
  max_native_installations constant integer := 10;
  outbound_on boolean;
  claimed jsonb;
begin
  select c.outbound_enabled into outbound_on from private.notification_controls c where c.id;
  if not coalesce(outbound_on, false) then return '[]'::jsonb; end if;

  with candidates as (
    select d.id from public.member_notification_deliveries d
    join public.member_notifications n on n.id = d.notification_id
    left join public.member_profiles recipient on recipient.id = d.user_id
    cross join lateral (
      select case when n.kind = 'general' then private.general_notice_outbound_topic(n.copy_key) else n.kind end as kind
    ) transport
    where transport.kind is not null
      and (n.kind <> 'general' or (recipient.notification_prefs -> transport.kind) is distinct from 'false'::jsonb)
      and d.channel = p_channel and (d.attempts < 6 or (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours'))
      and d.created_at >= pg_catalog.now() - interval '48 hours'
      and ((d.status = 'pending' and d.next_attempt_at <= pg_catalog.now())
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
      and ((n.kind = 'workload' and n.workload_event = 'receipt')
        or not private.member_focus_blocks(d.user_id, transport.kind))
    order by d.next_attempt_at limit cap for update of d skip locked
  ), flipped as (
    update public.member_notification_deliveries d set
      status = 'sending', attempts = d.attempts + 1,
      delivery_lease_epoch = d.delivery_lease_epoch + 1,
      updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.attempts, d.delivery_lease_epoch
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'deliveryId', f.id,
    'kind', n.kind,
    'lang', coalesce(pr.language, 'en'),
    -- Keys select fixed code-owned templates; never project source data or
    -- the rendered notification. A key for another kind grants nothing.
    'copyKey', case
      when n.kind = 'general' and private.general_notice_outbound_topic(n.copy_key) is not null then n.copy_key
      when p_channel = 'email' and n.kind = 'votes' and n.copy_key in
        ('vote.opened', 'vote.closing', 'vote.results', 'poll.results') then n.copy_key
      when p_channel = 'email' and n.kind = 'messages' and n.peer_conversation_id is null and n.copy_key in
        ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword', 'reminder.here') then n.copy_key
    end,
    'attempt', f.attempts,
    'leaseEpoch', f.delivery_lease_epoch,
    'event', n.workload_event,
    'receiptCode', n.workload_receipt_code,
    'source', case when n.peer_conversation_id is not null then 'peer' end,
    -- #9507: the producing organization's own office address for the email
    -- footer; null when the notice has no organization or none is on file.
    'postalAddress', case when p_channel = 'email' then (
      select lp.office_address from private.organization_local_profiles lp
      where lp.organization_id = n.organization_id) end,
    'email', case when p_channel = 'email' then u.email end,
    'subscriptions', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_key,
        'targetKey', s.target_key))
      from (select s2.endpoint, s2.p256dh, s2.auth_key,
          'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex') as target_key
        from public.member_push_subscriptions s2 where s2.user_id = f.user_id
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex')
          )
        order by s2.last_seen_at desc limit max_subscriptions) s
    ) end,
    'nativeInstallations', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'installationId', i.installation_id,
        'provider', i.provider,
        'environment', i.environment,
        'token', i.device_token,
        'tokenHash', i.token_hash,
        'sessionHandle', i.session_handle,
        'targetKey', i.target_key))
      from (select i2.installation_id, i2.provider, i2.environment, i2.device_token, i2.token_hash, i2.session_handle,
          'native:' || i2.installation_id::text as target_key
        from public.member_native_push_installations i2 where i2.user_id = f.user_id
          and private.native_push_session_eligible(i2.user_id, i2.session_handle)
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'native:' || i2.installation_id::text
          )
        order by i2.last_seen_at desc limit max_native_installations) i
    ) end)), '[]'::jsonb)
  into claimed from flipped f
  join public.member_notifications n on n.id = f.notification_id
  left join public.member_profiles pr on pr.id = f.user_id
  left join auth.users u on u.id = f.user_id;
  return claimed;
end;
end;
$function$;

create or replace function public.complete_engagement_delivery(
  p_delivery_id uuid,
  p_lease_token uuid,
  p_success boolean,
  p_error_code text default null,
  p_retry_after_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not p_success and pg_catalog.lower(pg_catalog.btrim(coalesce(p_error_code, ''))) !~ '^[a-z0-9._:-]{1,80}$' then
    raise exception 'bounded error code required' using errcode = '22023';
  end if;
  if p_retry_after_seconds not between 60 and 86400 then
    raise exception 'invalid retry delay' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  row public.engagement_delivery_outbox%rowtype;
  suppress boolean;
  survey_closed boolean;
  next_state text;
  claimed_code text;
begin
  select * into row from public.engagement_delivery_outbox outbox
  where outbox.id = p_delivery_id and outbox.state = 'leased' and outbox.lease_token = p_lease_token
  for update;
  if not found then raise exception 'delivery lease not found' using errcode = 'P0002'; end if;
  -- An opted-out or no-longer-eligible recipient is terminal, never a retry.
  -- The dispatcher's claim is believed only when the database agrees.
  claimed_code := pg_catalog.lower(pg_catalog.btrim(coalesce(p_error_code, '')));
  -- A survey email the payload refused because the survey closed is terminal
  -- too, again only when the database agrees the survey is not open now.
  survey_closed := not p_success and claimed_code = 'payload_unavailable' and row.source_kind = 'survey'
    and not exists (
      select 1 from public.organization_surveys survey
      where survey.id::text = row.source_id and survey.organization_id = row.organization_id
        and survey.status = 'open'
        and (survey.closes_at is null or survey.closes_at > pg_catalog.now())
    );
  if survey_closed then claimed_code := 'skipped_survey_closed'; end if;
  suppress := survey_closed or (not p_success and (
    (claimed_code = 'recipient_opted_out'
      and private.engagement_email_opted_out(row.recipient_user_id, row.delivery_kind))
    or (claimed_code in ('recipient_opted_out', 'recipient_access_revoked')
      and not private.engagement_delivery_recipient_eligible(
        row.organization_id, row.recipient_user_id, row.source_kind, row.source_id))
  ));
  next_state := case when p_success then 'sent' when suppress then 'suppressed' else 'failed' end;
  update public.engagement_delivery_outbox outbox
  set state = next_state,
      sent_at = case when p_success then pg_catalog.now() else null end,
      last_error_code = case when p_success then null else claimed_code end,
      available_at = case when p_success or suppress then outbox.available_at else pg_catalog.now() + pg_catalog.make_interval(secs => p_retry_after_seconds) end,
      lease_token = null, lease_expires_at = null, updated_at = pg_catalog.now()
  where outbox.id = row.id
  returning * into row;
  if row.source_kind = 'survey' then
    update public.organization_survey_deliveries
    set state = next_state,
        attempt_count = row.attempt_count,
        last_attempt_at = pg_catalog.now(),
        sent_at = case when p_success then coalesce(sent_at, pg_catalog.now()) else sent_at end,
        last_error_code = row.last_error_code,
        updated_at = pg_catalog.now()
    where survey_id = row.source_id::uuid and recipient_user_id = row.recipient_user_id;
  end if;
  return pg_catalog.jsonb_build_object('id', row.id, 'state', row.state);
end;
end;
$function$;

create or replace function public.get_staff_onboarding_guide()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  roles jsonb;
  units jsonb;
begin
  if ((select auth.uid())) is null then
    raise exception 'authenticated session required' using errcode = '42501';
  end if;
  -- Case-graph gate first, like every reader and writer of an identity-linked table.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null then
    raise exception 'authenticated session required' using errcode = '42501';
  end if;
  -- Without two-step sign-in the caller learns nothing, not even their roles.
  if not private.mfa_satisfied() then
    return pg_catalog.jsonb_build_object('state', 'hidden');
  end if;
  roles := private.staff_onboarding_roles();
  org := private.current_mobile_staff_organization();
  if org is null or pg_catalog.jsonb_array_length(roles) = 0 then
    return pg_catalog.jsonb_build_object('state', 'hidden');
  end if;
  if not private.organization_feature_enabled(org, 'features.guidance_onboarding.feature_guides') then
    return pg_catalog.jsonb_build_object('state', 'off', 'organizationId', org);
  end if;
  -- The selected chapter's unit setup, for its lead only (absent otherwise).
  units := private.staff_onboarding_chapter_units(org, roles);
  return pg_catalog.jsonb_build_object(
    'state', 'active',
    'organizationId', org,
    'roles', roles,
    'steps', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'stepId', p.step_id,
        'seenAt', p.seen_at,
        'gotAt', p.got_at,
        'reopenedAt', p.reopened_at,
        'completedAt', p.completed_at
      ) order by p.step_id)
      from private.staff_onboarding_progress p
      where p.organization_id = org and p.user_id = caller
    ), '[]'::jsonb)
  ) || case when units is null then '{}'::jsonb else pg_catalog.jsonb_build_object('chapterUnits', units) end;
end;
$function$;

create or replace function public.platform_announcement_request(p_organization_id uuid,p_action text,p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare org uuid; platform_action boolean; containment boolean; admin_action boolean;
begin
 if p_action is null or p_args is null or jsonb_typeof(p_args)<>'object' then
  raise exception 'platform updates unavailable' using errcode='42501';
 end if;
 perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
 platform_action:=p_action in ('get_platform_announcement_publisher_workspace','list_platform_follow_status',
  'save_platform_announcement_draft','review_platform_announcement','publish_platform_announcement','withdraw_platform_announcement');
 containment:=p_action in ('get_platform_announcement_follow_settings','get_platform_announcement_publisher_workspace','list_platform_follow_status','withdraw_platform_announcement','set_my_platform_announcement_preference','hide_organization_platform_announcement')
  or (p_action='set_platform_announcement_follow' and not coalesce((p_args->>'p_enabled')::boolean,true));
 admin_action:=p_action in ('get_platform_announcement_follow_settings','set_platform_announcement_follow','hide_organization_platform_announcement');
 org:=private.platform_announcement_context(platform_action,admin_action,containment);
 if org is distinct from p_organization_id then raise exception 'platform updates unavailable' using errcode='42501'; end if;
 case p_action
 when 'list_my_platform_announcements' then return public.list_my_platform_announcements(p_args->>'p_locale',(p_args->>'p_before')::timestamptz,(p_args->>'p_before_id')::uuid,coalesce((p_args->>'p_limit')::integer,20));
 when 'get_platform_announcement_follow_settings' then return public.get_platform_announcement_follow_settings();
 when 'set_platform_announcement_follow' then return public.set_platform_announcement_follow((p_args->>'p_enabled')::boolean,(p_args->>'p_expected_generation')::bigint,p_args->>'p_consent_version');
 when 'set_my_platform_announcement_preference' then return public.set_my_platform_announcement_preference((p_args->>'p_hidden')::boolean);
 when 'get_platform_announcement_publisher_workspace' then return public.get_platform_announcement_publisher_workspace(coalesce((p_args->>'p_limit')::integer,20),(p_args->>'p_after_id')::uuid,(p_args->>'p_audit_before')::bigint);
 when 'list_platform_follow_status' then return public.list_platform_follow_status((p_args->>'p_after')::uuid,coalesce((p_args->>'p_limit')::integer,20));
 when 'save_platform_announcement_draft' then return public.save_platform_announcement_draft((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer,p_args->>'p_title_en',p_args->>'p_title_es',p_args->>'p_body_en',p_args->>'p_body_es',(p_args->>'p_expires_at')::timestamptz,(p_args->>'p_supersedes_id')::uuid);
 when 'review_platform_announcement' then return public.review_platform_announcement((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer);
 when 'publish_platform_announcement' then return public.publish_platform_announcement((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer);
 when 'withdraw_platform_announcement' then return public.withdraw_platform_announcement((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer);
 when 'hide_organization_platform_announcement' then perform public.hide_organization_platform_announcement((p_args->>'p_id')::uuid);return '{}'::jsonb;
 else raise exception 'platform updates unavailable' using errcode='42501';
 end case;
end;
$function$;

create or replace function public.record_member_referral(p_invitation_id uuid, p_code text)
returns pg_catalog.jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_referred uuid;
  v_organization uuid;
  v_code pg_catalog.text;
  v_referrer uuid;
begin
  if (pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')))) !~ '^[0-9A-F]{12}$' then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid-code');
  end if;
  perform private.lock_case_graph(array[(select i.auth_user_id from public.member_invitations i where i.id = p_invitation_id)], array[]::uuid[]);
  v_code := pg_catalog.upper(pg_catalog.btrim(coalesce(p_code, '')));
  if v_code !~ '^[0-9A-F]{12}$' then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invalid-code');
  end if;
  select i.auth_user_id, c.organization_id into v_referred, v_organization
    from public.member_invitations i
    join public.chapters c on c.id = i.chapter_id
   where i.id = p_invitation_id and i.status = 'accepted' and i.auth_user_id is not null;
  if v_referred is null then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'invitation-not-accepted');
  end if;
  select m.user_id into v_referrer
    from public.organization_memberships m
   where m.organization_id = v_organization and m.status = 'active'
     and m.user_id <> v_referred
     and private.member_referral_code(m.user_id) = v_code
   limit 1;
  -- Confirm an existing credit even if its referrer is no longer active.
  -- Current membership is required only when recording a new referral.
  if exists (
    select 1 from private.member_referrals r
     where r.referred_user_id = v_referred
       and r.organization_id = v_organization
       and r.code = v_code
       and private.member_referral_code(r.referrer_user_id) = v_code
       and (v_referrer is null or r.referrer_user_id = v_referrer)
  ) then
    return pg_catalog.jsonb_build_object('recorded', true);
  end if;
  if v_referrer is null then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'no-member');
  end if;
  insert into private.member_referrals (referrer_user_id, referred_user_id, organization_id, code)
  values (v_referrer, v_referred, v_organization, v_code)
  on conflict on constraint member_referrals_referred_once do nothing;
  if not found then
    return pg_catalog.jsonb_build_object('recorded', false, 'reason', 'different-referral');
  end if;
  if exists (
    select 1 from public.member_point_events e
     where e.user_id = v_referred and e.action_kind = 'checkin') then
    perform private.award_member_referral(v_referred);
  end if;
  return pg_catalog.jsonb_build_object('recorded', true);
end
$fn$;

create or replace function public.record_notification_delivery_results(p_results jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_results is null or pg_catalog.jsonb_typeof(p_results) <> 'array' then
    raise exception 'p_results must be a json array' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_results) > 500 then
    raise exception 'too many results' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  item jsonb;
  target_item jsonb;
  v_id uuid;
  v_attempt integer;
  v_lease_epoch bigint;
  v_status text;
  v_target_key text;
  v_first_delivered_at timestamptz;
  v_has_current_receipt boolean;
  v_rows integer;
  applied integer := 0;
  ignored integer := 0;
begin
  for item in select value from pg_catalog.jsonb_array_elements(p_results)
  loop
    v_status := item ->> 'status';
    if v_status is null or v_status not in ('sent', 'failed', 'skipped', 'deferred') then
      raise exception 'unknown result status' using errcode = '22023';
    end if;
    if coalesce(pg_catalog.jsonb_typeof(item -> 'deliveryId'), '') <> 'string'
       or coalesce(pg_catalog.jsonb_typeof(item -> 'attempt'), '') <> 'number'
       or coalesce(item ->> 'attempt', '') !~ '^[1-9][0-9]{0,8}$'
       or coalesce(pg_catalog.jsonb_typeof(item -> 'leaseEpoch'), '') <> 'number'
       or coalesce(item ->> 'leaseEpoch', '') !~ '^[1-9][0-9]{0,17}$'
       or (item ? 'deliveredTargetKeys'
         and pg_catalog.jsonb_typeof(item -> 'deliveredTargetKeys') <> 'array')
       or pg_catalog.jsonb_array_length(coalesce(item -> 'deliveredTargetKeys', '[]'::jsonb)) > 20 then
      raise exception 'malformed result entry' using errcode = '22023';
    end if;
    v_id := (item ->> 'deliveryId')::uuid;
    v_attempt := (item ->> 'attempt')::integer;
    v_lease_epoch := (item ->> 'leaseEpoch')::bigint;
    v_has_current_receipt := pg_catalog.jsonb_array_length(
      coalesce(item -> 'deliveredTargetKeys', '[]'::jsonb)) > 0;
    select pg_catalog.min(r.delivered_at)
      into v_first_delivered_at
      from private.member_notification_push_target_receipts r
      where r.delivery_id = v_id;

    if v_status = 'sent' then
      update public.member_notification_deliveries d
        set status = 'sent', sent_at = pg_catalog.now(),
            provider_message_id = pg_catalog.left(coalesce(item ->> 'providerMessageId', ''), 200),
            last_error = null, updated_at = pg_catalog.now()
        where d.id = v_id and d.status = 'sending' and d.attempts = v_attempt
          and d.delivery_lease_epoch = v_lease_epoch;
    elsif v_status = 'skipped' then
      update public.member_notification_deliveries d
        set status = case when v_first_delivered_at is null then 'skipped' else 'sent' end,
            sent_at = case when v_first_delivered_at is null then d.sent_at else v_first_delivered_at end,
            last_error = case
              when v_first_delivered_at is null
                then pg_catalog.left(coalesce(item ->> 'error', 'skipped'), 500)
              else null
            end,
            updated_at = pg_catalog.now()
        where d.id = v_id and d.status = 'sending' and d.attempts = v_attempt
          and d.delivery_lease_epoch = v_lease_epoch;
    elsif v_status = 'deferred' then
      update public.member_notification_deliveries d
        set status = 'pending',
            attempts = greatest(0, d.attempts - 1),
            -- A deferral sends nothing, so it keeps a provider outage recorded
            -- before it: the 23-hour replay mark depends on that cause.
            last_error = case
              when d.channel = 'email' and coalesce(d.last_error, '') ~ '^resend (http (5[0-9]{2}|429)|timeout|network|error)$'
                then d.last_error
              else pg_catalog.left(coalesce(item ->> 'error', 'provider unavailable'), 500)
            end,
            next_attempt_at = pg_catalog.now() + interval '15 minutes',
            updated_at = pg_catalog.now()
        where d.id = v_id and d.status = 'sending' and d.attempts = v_attempt
          and d.delivery_lease_epoch = v_lease_epoch;
    else
      update public.member_notification_deliveries d
        set status = case
              when d.attempts >= 6
                and (v_first_delivered_at is not null or v_has_current_receipt) then 'sent'
              when d.attempts >= 6 and not (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours'
                and coalesce(item ->> 'error', '') ~ '^resend (http (5[0-9]{2}|429)|timeout|network|error)$') then 'failed'
              else 'pending'
            end,
            sent_at = case
              when d.attempts >= 6
                and (v_first_delivered_at is not null or v_has_current_receipt)
                then coalesce(v_first_delivered_at, pg_catalog.now())
              else d.sent_at
            end,
            last_error = case
              when d.attempts >= 6
                and (v_first_delivered_at is not null or v_has_current_receipt) then null
              when d.attempts >= 6 and d.channel = 'email' and d.created_at < pg_catalog.now() - interval '23 hours'
                and coalesce(item ->> 'error', '') ~ '^resend (http (5[0-9]{2}|429)|timeout|network|error)$'
                then pg_catalog.left('mail provider unavailable for 23 hours; replay needed: ' || (item ->> 'error'), 500)
              else pg_catalog.left(coalesce(item ->> 'error', 'send failed'), 500)
            end,
            next_attempt_at = pg_catalog.now()
              + least(60, pg_catalog.power(2, least(d.attempts, 10))::integer) * interval '1 minute',
            updated_at = pg_catalog.now()
        where d.id = v_id and d.status = 'sending' and d.attempts = v_attempt
          and d.delivery_lease_epoch = v_lease_epoch;
    end if;

    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      if pg_catalog.jsonb_array_length(
           coalesce(item -> 'deliveredTargetKeys', '[]'::jsonb)) > 0
         and not exists (
           select 1 from public.member_notification_deliveries d
           where d.id = v_id and d.channel = 'push'
         ) then
        raise exception 'target receipts require push delivery' using errcode = '22023';
      end if;
      for target_item in
        select value from pg_catalog.jsonb_array_elements(
          coalesce(item -> 'deliveredTargetKeys', '[]'::jsonb))
      loop
        if pg_catalog.jsonb_typeof(target_item) <> 'string' then
          raise exception 'malformed target receipt' using errcode = '22023';
        end if;
        v_target_key := target_item #>> '{}';
        if v_target_key !~ '^web:[0-9a-f]{64}$'
           and v_target_key !~ '^native:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
          raise exception 'malformed target receipt' using errcode = '22023';
        end if;
        insert into private.member_notification_push_target_receipts (delivery_id, target_key)
        values (v_id, v_target_key)
        on conflict (delivery_id, target_key) do nothing;
      end loop;
      applied := applied + 1;
    else
      ignored := ignored + 1;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('applied', applied, 'ignored', ignored);
end;
end;
$function$;

create or replace function public.reject_knowledge_conversion(
  p_organization_id uuid, p_conversion_id uuid, p_reason text
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  reviewer uuid;
  reason text;
  row_out public.organization_knowledge_conversions%rowtype;
begin
  if ((select auth.uid())) is null or p_organization_id is null or p_conversion_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  reviewer := (select auth.uid());
  reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if reviewer is null or p_organization_id is null or p_conversion_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not (select private.mfa_satisfied()) then
    raise exception 'reauthentication required' using errcode = '42501';
  end if;
  -- Refuse before validating, exactly as public.review_knowledge_conversion
  -- does: a caller who may not write this organization's reviews must learn
  -- that and nothing else, whatever they sent as a reason.
  -- The same predicate as organization_knowledge_conversions_staff_read:
  -- active membership, a staff grant in THIS organization, the caller's
  -- selected staff organization, and the staff second factor.
  if not private.has_organization_role(
    p_organization_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then raise exception 'not authorized' using errcode = '42501'; end if;
  if pg_catalog.char_length(reason) not between 1 and 280 then
    raise exception 'invalid conversion rejection' using errcode = '22023';
  end if;

  update public.organization_knowledge_conversions
  set conversion_reviewed_at = pg_catalog.now(),
      conversion_reviewed_by = reviewer,
      review_status = 'rejected',
      rejection_reason = reason
  where id = p_conversion_id
    and organization_id = p_organization_id
    and conversion_reviewed_at is null
  returning * into row_out;
  if not found then
    raise exception 'conversion is not awaiting review' using errcode = 'P0002';
  end if;

  return pg_catalog.jsonb_build_object(
    'id', row_out.id,
    'sourceId', row_out.source_id,
    'attempt', row_out.attempt,
    'reviewedAt', row_out.conversion_reviewed_at,
    'reviewedBy', row_out.conversion_reviewed_by,
    'reviewStatus', row_out.review_status,
    'rejectionReason', row_out.rejection_reason
  );
end;
$function$;

create or replace function public.release_member_ai_request(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare deleted_count integer;
begin
  if p_request_id is null then return false; end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delete from public.member_ai_requests where id = p_request_id and failover_authorized_at is null;
  get diagnostics deleted_count = row_count;
  return deleted_count = 1;
end;
$$;

create or replace function public.remove_my_member_pin()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
begin
  if ((select auth.uid())) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  delete from private.member_pin_credentials where user_id = caller;
  if found then
    insert into private.member_pin_audit (subject_hash, action)
    values (private.member_lifecycle_subject_hash(caller), 'pin_removed');
    perform private.notify_member(caller, 'security.member_pin_removed', '{}'::jsonb, 'general');
  end if;
  -- Removing the PIN ends every other session signed in with it; the caller's
  -- own session stays (a PIN session that removes the PIN stays restricted).
  if exists (
    select 1 from private.member_pin_sessions m
    where m.user_id = caller and m.session_id is distinct from private.member_pin_jwt_session_id()
  ) then
    perform private.member_pin_end_sessions(caller, private.member_pin_jwt_session_id());
  end if;
  return pg_catalog.jsonb_build_object('hasPin', false);
end;
$function$;

create or replace function public.review_knowledge_conversion(
  p_organization_id uuid, p_conversion_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  reviewer uuid;
  row_out public.organization_knowledge_conversions%rowtype;
begin
  if ((select auth.uid())) is null or p_organization_id is null or p_conversion_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  reviewer := (select auth.uid());
  if reviewer is null or p_organization_id is null or p_conversion_id is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not (select private.mfa_satisfied()) then
    raise exception 'reauthentication required' using errcode = '42501';
  end if;
  -- The same predicate as organization_knowledge_conversions_staff_read:
  -- active membership, a staff grant in THIS organization, the caller's
  -- selected staff organization, and the staff second factor.
  if not private.has_organization_role(
    p_organization_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then raise exception 'not authorized' using errcode = '42501'; end if;

  update public.organization_knowledge_conversions
  set conversion_reviewed_at = pg_catalog.now(),
      conversion_reviewed_by = reviewer,
      review_status = 'approved'
  where id = p_conversion_id
    and organization_id = p_organization_id
    and conversion_reviewed_at is null
  returning * into row_out;
  if not found then
    raise exception 'conversion is not awaiting review' using errcode = 'P0002';
  end if;

  return pg_catalog.jsonb_build_object(
    'id', row_out.id,
    'sourceId', row_out.source_id,
    'attempt', row_out.attempt,
    'reviewedAt', row_out.conversion_reviewed_at,
    'reviewedBy', row_out.conversion_reviewed_by,
    'reviewStatus', row_out.review_status
  );
end;
$function$;

create or replace function public.send_reward_peer_message(p_conversation_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_operation_id is null then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(), (select case when c.user_low = auth.uid() then c.user_high else c.user_low end
    from public.member_peer_conversations c
    where c.id = p_conversation_id and (c.user_low = auth.uid() or c.user_high = auth.uid()))], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return private.write_peer_message(p_conversation_id, p_body, p_operation_id, null) - 'officerStartCreated';
end;
$function$;

create or replace function public.set_my_member_pin(p_pin text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue text;
  existed boolean;
  saved private.member_pin_credentials%rowtype;
begin
  if ((select auth.uid())) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- D5-3: a PIN session may remove the PIN but never set or change it.
  perform private.member_pin_require_full_session();
  if private.member_pin_ineligibility(caller) is not null then
    raise exception 'member-pin-unavailable' using errcode = '42501';
  end if;
  if not private.member_pin_recent_authentication() then
    raise exception 'member-pin-reauthentication-required' using errcode = '42501';
  end if;
  issue := private.member_pin_format_issue(p_pin);
  if issue is not null then
    raise exception '%', issue using errcode = '22023';
  end if;
  if private.member_pin_matches_phone(caller, p_pin) then
    raise exception 'member-pin-matches-phone' using errcode = '22023';
  end if;

  existed := exists (select 1 from private.member_pin_credentials c where c.user_id = caller);
  insert into private.member_pin_credentials (user_id, pin_hash, set_at, updated_at)
  values (caller, extensions.crypt(p_pin, extensions.gen_salt('bf', 12)), pg_catalog.now(), pg_catalog.now())
  on conflict (user_id) do update set
    pin_hash = excluded.pin_hash,
    updated_at = excluded.updated_at
  returning * into saved;
  -- A new PIN starts with a clean counter and no lockout, and sessions signed
  -- in with the previous PIN end.
  delete from private.member_pin_attempt_state where user_id = caller;
  if exists (select 1 from private.member_pin_sessions m where m.user_id = caller) then
    perform private.member_pin_end_sessions(caller, null);
  end if;
  insert into private.member_pin_audit (subject_hash, action)
  values (private.member_lifecycle_subject_hash(caller), case when existed then 'pin_changed' else 'pin_set' end);
  perform private.notify_member(caller,
    case when existed then 'security.member_pin_changed' else 'security.member_pin_set' end,
    '{}'::jsonb, 'general');
  return pg_catalog.jsonb_build_object('hasPin', true, 'setAt', saved.set_at, 'updatedAt', saved.updated_at);
end;
$function$;

create or replace function public.set_platform_announcement_follow(p_enabled boolean,p_expected_generation bigint,p_consent_version text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare org uuid; platform uuid; f private.platform_organization_follows;
begin
 if p_enabled is null or p_expected_generation is null or p_expected_generation<0 then raise exception 'invalid platform update control' using errcode='22023'; end if;
 perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
 org:=private.platform_announcement_context(false,true,not p_enabled);
 select * into f from private.platform_organization_follows where organization_id=org order by generation desc limit 1 for update;
 if p_expected_generation<>coalesce(f.generation*2-case when f.revoked_at is null then 1 else 0 end,0) then raise exception 'platform update generation changed' using errcode='PT409'; end if;
 if p_enabled then
  if p_consent_version is distinct from 'platform-updates-v1' then raise exception 'invalid platform update consent' using errcode='22023'; end if;
  platform:=private.platform_announcement_platform(false);
  if platform is null then raise exception 'platform updates unavailable' using errcode='42501'; end if;
  if f.organization_id is not null and f.revoked_at is null then return public.get_platform_announcement_follow_settings(); end if;
  insert into private.platform_organization_follows(organization_id,platform_organization_id,generation,consent_version)
   values(org,platform,coalesce(f.generation,0)+1,p_consent_version) returning * into f;
 else
  if f.organization_id is null or f.revoked_at is not null then return public.get_platform_announcement_follow_settings(); end if;
  update private.platform_organization_follows set revoked_at=clock_timestamp()
   where organization_id=org and generation=f.generation;
 end if;
 insert into private.platform_announcement_audit(organization_id,actor_user_id,action,generation)
  values(org,auth.uid(),case when p_enabled then 'follow' else 'revoke' end,f.generation);
 return public.get_platform_announcement_follow_settings();
end;
$function$;

create or replace function public.start_officer_conversation(p_officer_user_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_operation_id is null then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid(), p_officer_user_id], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return private.write_officer_first_message(p_officer_user_id, p_body, p_operation_id);
end;
$function$;

create or replace function private.automation_definition_creation_admit(p_org uuid)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  live_definitions integer;
  recent_creations integer;
begin
  if p_org is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  select count(*)::integer into live_definitions
  from public.organization_automation_definitions d
  where d.organization_id = p_org
    and d.status <> 'archived';
  -- 200 non-archived definitions per organization.
  if live_definitions >= 200 then
    raise exception 'automation definition limit reached: 200 per organization' using errcode = '54000';
  end if;
  select count(*)::integer into recent_creations
  from public.organization_automation_definitions d
  where d.organization_id = p_org
    and d.created_at > pg_catalog.now() - interval '1 hour';
  -- 100 new definitions per organization per rolling hour.
  if recent_creations >= 100 then
    raise exception 'automation definition creation rate limited: 100 per hour' using errcode = '54000';
  end if;
end;
$function$;

create or replace function private.automation_preview_admit(p_org uuid, p_actor uuid)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  recent_previews integer;
begin
  if p_org is null or p_actor is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('automation-preview:' || p_org::text || ':' || p_actor::text, 509)
  );
  select count(*)::integer into recent_previews
  from public.organization_automation_runs r
  where r.organization_id = p_org
    and r.initiated_by = p_actor
    and r.mode = 'preview'
    and r.created_at > pg_catalog.now() - interval '10 minutes';
  -- 60 previews per organization and actor per rolling 10 minutes.
  if recent_previews >= 60 then
    raise exception 'automation preview limit reached: 60 per 10 minutes' using errcode = '54000';
  end if;
end;
$function$;

create or replace function private.casework_flag_escalations(p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid escalation limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  flag record;
  recipient uuid;
  changed integer := 0;
begin
  -- Clear every flag whose deadline no longer qualifies (met, extended,
  -- waived, removed, case no longer active, switch off, or out of window).
  delete from private.casework_escalation_flags f
  where not exists (
    select 1
    from public.casework_deadlines d
    join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id and c.status = 'active'
    where d.id = f.deadline_id
      and d.status in ('active', 'missed')
      and (d.due_at < pg_catalog.now()
        or (d.kind <> 'follow_up'
          and d.due_at <= pg_catalog.now() + pg_catalog.make_interval(hours => private.organization_limit(d.organization_id, 'limits.casework.gc_escalation_due_hours'))))
      and private.organization_feature_enabled(d.organization_id, 'features.casework.gc_escalation_flags')
  );

  -- Raise or escalate flags (old gc_flag_escalations: overdue first, then
  -- high/urgent within the window, which today are the contractual kinds).
  insert into private.casework_escalation_flags as f (deadline_id, organization_id, chapter_id, case_id, reason)
  select d.id, d.organization_id, d.chapter_id, d.case_id,
         case when d.due_at < pg_catalog.now() then 'overdue' else 'critical_deadline' end
  from public.casework_deadlines d
  join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id and c.status = 'active'
  join public.organizations o on o.id = d.organization_id and o.status = 'active'
  where d.status in ('active', 'missed')
    and d.due_at <= pg_catalog.now() + interval '336 hours'
    and (d.due_at < pg_catalog.now()
      or (d.kind <> 'follow_up'
        and d.due_at <= pg_catalog.now() + pg_catalog.make_interval(hours => private.organization_limit(d.organization_id, 'limits.casework.gc_escalation_due_hours'))))
    and private.organization_feature_enabled(d.organization_id, 'features.casework.gc_escalation_flags')
    and not exists (
      select 1 from private.casework_escalation_flags existing
      where existing.deadline_id = d.id
        and existing.reason = case when d.due_at < pg_catalog.now() then 'overdue' else 'critical_deadline' end
    )
  order by d.due_at, d.id
  limit p_limit
  on conflict (deadline_id) do update
    set reason = excluded.reason, flagged_at = pg_catalog.now();

  -- Notify once per new or escalated reason.
  for flag in
    select f.*
    from private.casework_escalation_flags f
    where f.notified_reason is distinct from f.reason
    order by f.flagged_at, f.deadline_id
    limit p_limit
    for update of f skip locked
  loop
    if private.organization_feature_enabled(flag.organization_id, 'features.casework.gc_escalation_notify') then
      for recipient in
        select distinct candidate.user_id
        from (
          select c.coordinator_user_id as user_id, 0 as rank
          from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null
          union all
          select g.user_id, 1
          from public.member_role_chapters g
          join public.member_chapter_memberships cm
            on cm.user_id = g.user_id and cm.chapter_id = g.chapter_id and cm.status = 'active'
          where g.chapter_id = flag.chapter_id and g.role = 'coordinator'
            and not exists (select 1 from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null)
          union all
          select g.user_id, 1
          from public.organization_role_grants g
          where g.organization_id = flag.organization_id and g.role = 'coordinator'
            and not exists (select 1 from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null)
        ) candidate
        where private.casework_reminder_owner_can_read(candidate.user_id, flag.case_id)
        order by candidate.user_id
        limit 10
      loop
        perform private.notify_member(recipient,
          case flag.reason when 'overdue' then 'casework.escalation.overdue' else 'casework.escalation.critical' end,
          '{}'::jsonb, 'deadlines');
      end loop;
    end if;
    update private.casework_escalation_flags
       set notified_reason = flag.reason, notified_at = pg_catalog.now()
     where deadline_id = flag.deadline_id;
    changed := changed + 1;
  end loop;
  return changed;
end;
end;
$function$;

create or replace function private.compass_ai_dispatch_gate(
  p_request_id uuid,
  p_user_id uuid,
  p_gateway text,
  p_model text,
  p_zero_data_retention boolean,
  p_disallow_prompt_training boolean,
  p_phase text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_request_id is null or p_user_id is null then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'reservation');
  end if;
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
declare
  request_row public.member_ai_requests%rowtype;
  policy public.compass_ai_policy%rowtype;
  latest_attestation public.compass_ai_provider_attestations%rowtype;

  quota_organization uuid;
  quota_resolution text;
  organization_cap integer;
  assigned_role_count integer := 0;
  configured_role_count integer := 0;
  effective_limit integer;
  recent_user_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-ai-global', 509)
  );

  select q.organization_id, q.resolution into quota_organization, quota_resolution
  from private.compass_quota_organization(p_user_id) q;

  select r.* into request_row
  from public.member_ai_requests r
  where r.id = p_request_id and r.user_id = p_user_id
  for update;
  if request_row.id is null
     or request_row.compass_role is null
     or request_row.compass_limit is null
     or p_phase not in ('embedding', 'primary', 'failover')
     or request_row.created_at < pg_catalog.now() - interval '5 minutes'
     or request_row.compass_gateway is distinct from p_gateway
     or request_row.compass_model is distinct from p_model
     or quota_resolution in ('ambiguous', 'unresolved')
     or request_row.compass_organization_id is distinct from quota_organization
     or (p_phase in ('embedding', 'primary') and request_row.dispatch_authorized_at is not null)
     or (p_phase = 'embedding' and request_row.embedding_authorized_at is not null)
     or (p_phase = 'failover' and (request_row.dispatch_authorized_at is null or request_row.failover_authorized_at is not null))
     or not exists (select 1 from auth.users u where u.id = p_user_id and u.deleted_at is null
       and (u.banned_until is null or u.banned_until <= pg_catalog.now())) then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'reservation');
  end if;

  select p.* into policy
  from public.compass_ai_policy p
  where p.id = true;
  if policy.id is null
     or not (p_zero_data_retention is true
             and p_disallow_prompt_training is true)
     or not private.compass_ai_provider_permitted(p_user_id, p_gateway, p_model, policy.gateway, policy.model)
     or not (policy.zero_data_retention is true
             and policy.disallow_prompt_training is true) then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'config');
  end if;
  if policy.enabled is not true then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'disabled');
  end if;
  -- The organization switch is re-read in EVERY phase (embedding, primary and
  -- failover). A pause is a terminal refusal, never a reason to fail over.
  if quota_organization is not null
     and not private.organization_feature_enabled(quota_organization, 'features.ai_assistant.enabled') then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'disabled');
  end if;

  select a.* into latest_attestation
  from public.compass_ai_provider_attestations a
  where a.gateway = policy.gateway
    and a.model = policy.model
    and a.zero_data_retention = policy.zero_data_retention
    and a.disallow_prompt_training = policy.disallow_prompt_training
  order by sequence_no desc
  limit 1;
  if latest_attestation.id is null
     or not (latest_attestation.status = 'verified'
             and latest_attestation.expires_at > now()) then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'unattested');
  end if;

  select pg_catalog.count(*)::integer into assigned_role_count
  from public.organization_role_grants r
  where r.user_id = p_user_id
    and r.organization_id = quota_organization
    and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp');
  if assigned_role_count = 0 then
    select l.hourly_limit into effective_limit
    from public.compass_ai_role_limits l where l.role = 'member';
    configured_role_count := case when found then 1 else 0 end;
    if configured_role_count <> 1 then
      return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'role_unconfigured');
    end if;
  else
    select pg_catalog.count(*)::integer, pg_catalog.min(l.hourly_limit)
      into configured_role_count, effective_limit
    from public.organization_role_grants r
    join public.compass_ai_role_limits l on l.role = r.role
    where r.user_id = p_user_id
    and r.organization_id = quota_organization
      and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp');
    if configured_role_count <> assigned_role_count then
      return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'role_unconfigured');
    end if;
  end if;

  -- Same final calculation as the reservation: the reward bonus on the
  -- platform entitlement, then the current organization cap and the ceiling.
  -- A cap lowered to 0 after the reservation stops the dispatch.
  organization_cap := private.compass_organization_cap(p_user_id, quota_organization);
  if organization_cap is null or organization_cap <= 0 then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'disabled');
  end if;
  effective_limit := least(
    200,
    effective_limit + private.compass_ai_reward_quota_bonus(p_user_id),
    organization_cap
  );

  select pg_catalog.count(*)::integer into recent_user_count
  from public.member_ai_requests
  where user_id = p_user_id
    and created_at >= now() - interval '1 hour';
  if effective_limit is null or recent_user_count > effective_limit then
    return pg_catalog.jsonb_build_object('authorized', false, 'cause', 'role');
  end if;

  if p_phase = 'primary' then
    update public.member_ai_requests set dispatch_authorized_at = now(), compass_limit = effective_limit
      where id = request_row.id;
    perform private.mesh_usage_bump(p_user_id, 'compass_requests');
  elsif p_phase = 'embedding' then
    update public.member_ai_requests set embedding_authorized_at = now() where id = request_row.id;
  end if;

  return pg_catalog.jsonb_build_object('authorized', true, 'cause', null,
                                       'evidence_ref', latest_attestation.evidence_ref, 'organization_id', quota_organization);
end;
end;
$$;

create or replace function private.dues_settle_stripe_checkout(p_reservation_id uuid, p_stripe_session_id text, p_payment_intent text, p_payment_status text, p_amount_total integer, p_currency text, p_connected_account_id text, p_client_reference_id uuid, p_metadata_reservation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_stripe_session_id !~ '^[A-Za-z0-9_:-]{3,255}$'
     or p_connected_account_id !~ '^[A-Za-z0-9_:-]{3,255}$'
     or (p_payment_intent is not null and p_payment_intent !~ '^[A-Za-z0-9_:-]{3,255}$')
     or p_payment_status <> 'paid'
     or p_amount_total is null or p_amount_total <= 0
     or p_currency is null or p_currency !~ '^[a-z]{3}$'
     or p_client_reference_id is distinct from p_reservation_id
     or p_metadata_reservation_id is distinct from p_reservation_id then
    raise exception 'invalid Stripe settlement' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reservation public.dues_checkout_reservations%rowtype;
  obligation public.dues_obligations%rowtype;
  existing public.dues_ledger_events%rowtype;
  receipt text;
  balance integer;
  reference text := 'stripe-session:' || p_stripe_session_id;
begin
  select * into reservation
  from public.dues_checkout_reservations row
  where row.id = p_reservation_id
  for update;
  if not found
     or reservation.stripe_session_id is distinct from p_stripe_session_id
     or reservation.connected_account_id is distinct from p_connected_account_id
     or reservation.reserved_cents is distinct from p_amount_total
     or reservation.checkout_currency is distinct from p_currency then
    raise exception 'dues checkout settlement unavailable' using errcode = '42501';
  end if;
  select * into existing
  from public.dues_ledger_events event
  where event.organization_id = reservation.organization_id
    and event.external_reference = reference
  for update;
  if found then
    if existing.obligation_id <> reservation.obligation_id
       or existing.event_kind <> 'payment'
       or existing.payment_method <> 'stripe'
       or existing.amount_cents <> reservation.reserved_cents then
      raise exception 'dues Stripe settlement conflict' using errcode = '22023';
    end if;
    update public.dues_checkout_reservations
    set state = 'settled', reconcile_lease_owner = null,
        reconcile_lease_expires_at = null, reconcile_lease_kind = null,
        definitive_failure_class = null, updated_at = now()
    where id = reservation.id;
    return pg_catalog.jsonb_build_object(
      'reservationId', reservation.id,
      'receiptNumber', existing.receipt_number,
      'idempotent', true
    );
  end if;
  select * into obligation
  from public.dues_obligations row
  where row.organization_id = reservation.organization_id
    and row.id = reservation.obligation_id
  for update;
  if not found then
    raise exception 'dues obligation unavailable' using errcode = '42501';
  end if;
  balance := private.dues_balance_cents(
    reservation.organization_id, reservation.obligation_id
  );
  if balance <> reservation.reserved_cents then
    raise exception 'dues checkout balance changed' using errcode = '55000';
  end if;
  -- fixed-zone: unchanged from 20261113145000; #9446 moves the dues day to the group's zone.
  receipt := private.dues_receipt_number(reservation.organization_id, private.dues_obligation_day(reservation.organization_id, reservation.obligation_id));
  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, payment_method, external_reference, receipt_number,
    idempotency_key, created_by
  ) values (
    reservation.organization_id, reservation.obligation_id, 'payment',
    -- fixed-zone: unchanged from 20261113145000; #9446 moves the dues day to the group's zone.
    reservation.reserved_cents, private.dues_obligation_day(reservation.organization_id, reservation.obligation_id), 'Stripe Checkout settlement',
    'stripe', reference, receipt,
    'dues-stripe-session:' || p_stripe_session_id, null
  ) returning * into existing;
  update public.dues_checkout_reservations
  set state = 'settled', reconcile_lease_owner = null,
      reconcile_lease_expires_at = null, reconcile_lease_kind = null,
      definitive_failure_class = null, updated_at = now()
  where id = reservation.id;
  return pg_catalog.jsonb_build_object(
    'reservationId', reservation.id,
    'receiptNumber', receipt,
    'idempotent', false
  );
end;
end;
$function$;

create or replace function private.engagement_follow_up_sweep(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid follow-up limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  since timestamptz;
  ev record;
  poll record;
  voter uuid;
  voters integer;
  notified integer;
  threshold integer;
  drafts integer := 0;
  polls integer := 0;
  location_line text;
  event_zone text;
begin
  select s.installed_at into since from private.automation_follow_up_state s where s.singleton;
  if since is null then
    return pg_catalog.jsonb_build_object('drafts', 0, 'polls', 0);
  end if;

  -- New event -> one draft announcement for the event chapter's stewards.
  for ev in
    select e.id, e.title, e.starts_at, e.location, e.chapter_id, ch.organization_id
    from public.member_events e
    join public.chapters ch on ch.id = e.chapter_id
    join public.organizations o on o.id = ch.organization_id and o.status = 'active'
    where e.cancelled_at is null
      and e.created_at >= since
      and e.created_at >= pg_catalog.now() - interval '1 day'
      and e.starts_at > pg_catalog.now()
      and not exists (
        select 1 from private.engagement_follow_ups f
        where f.source_kind = 'event' and f.source_id = e.id and f.kind = 'announcement_draft'
      )
      and private.organization_feature_enabled(ch.organization_id, 'features.automation.event_announcement_drafts')
    order by e.created_at, e.id
    limit p_limit
  loop
    event_zone := private.group_time_zone(ev.organization_id, ev.chapter_id);
    location_line := case when pg_catalog.btrim(coalesce(ev.location, '')) <> ''
      then pg_catalog.chr(10) || 'Location: ' || pg_catalog.btrim(ev.location) else '' end;
    insert into private.engagement_follow_ups (
      organization_id, chapter_id, source_kind, source_id, kind, state, title, body
    ) values (
      ev.organization_id, ev.chapter_id, 'event', ev.id, 'announcement_draft', 'draft',
      pg_catalog.left('Upcoming: ' || pg_catalog.btrim(ev.title), 120),
      pg_catalog.left(pg_catalog.btrim(ev.title) || pg_catalog.chr(10) || pg_catalog.chr(10)
        || 'Starts: ' || pg_catalog.to_char(ev.starts_at at time zone event_zone, 'Mon FMDD, YYYY, FMHH12:MI AM')
        || ' (' || event_zone || ')'
        || location_line || pg_catalog.chr(10) || pg_catalog.chr(10)
        || 'RSVP in the app under Events.', 4000)
    ) on conflict (source_kind, source_id, kind) do nothing;
    if found then drafts := drafts + 1; end if;
  end loop;

  -- Closed live poll -> results notice to voters, low-participation alert to
  -- its creator.
  for poll in
    select p.id, p.organization_id, p.chapter_id, p.created_by, p.results_visibility
    from public.organization_live_polls p
    join public.organizations o on o.id = p.organization_id and o.status = 'active'
    where p.state = 'closed'
      and p.closed_at >= since
      and p.closed_at >= pg_catalog.now() - interval '7 days'
      and not exists (
        select 1 from private.engagement_follow_ups f
        where f.source_kind = 'live_poll' and f.source_id = p.id::text and f.kind = 'poll_results_notice'
      )
    order by p.closed_at, p.id
    limit p_limit
  loop
    select pg_catalog.count(distinct v.voter_user_id) into voters
    from public.organization_live_poll_votes v
    where v.poll_id = poll.id and v.organization_id = poll.organization_id;

    notified := 0;
    if poll.results_visibility <> 'staff_only'
       and private.organization_feature_enabled(poll.organization_id, 'features.automation.poll_results_notice') then
      for voter in
        select distinct v.voter_user_id
        from public.organization_live_poll_votes v
        join public.organization_memberships m
          on m.organization_id = v.organization_id and m.user_id = v.voter_user_id
         and m.status = 'active' and m.revoked_at is null
        where v.poll_id = poll.id and v.organization_id = poll.organization_id
      loop
        perform private.notify_member(voter, 'poll.results', '{}'::jsonb, 'votes');
        notified := notified + 1;
      end loop;
    end if;
    insert into private.engagement_follow_ups (organization_id, chapter_id, source_kind, source_id, kind, state, recipients)
    values (poll.organization_id, poll.chapter_id, 'live_poll', poll.id::text, 'poll_results_notice',
      case when notified > 0 then 'sent' else 'skipped' end, notified)
    on conflict (source_kind, source_id, kind) do nothing;

    threshold := private.organization_limit(poll.organization_id, 'limits.automation.poll_low_participation_threshold');
    notified := 0;
    if voters < threshold
       and poll.created_by is not null
       and private.organization_feature_enabled(poll.organization_id, 'features.automation.poll_low_participation_alert')
       and exists (
         select 1 from public.organization_memberships m
         where m.organization_id = poll.organization_id and m.user_id = poll.created_by
           and m.status = 'active' and m.revoked_at is null
       )
       and (
         exists (
           select 1 from public.organization_role_grants g
           where g.organization_id = poll.organization_id and g.user_id = poll.created_by
             and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
         )
         or exists (
           select 1 from public.member_role_chapters r
           join public.chapters ch on ch.id = r.chapter_id and ch.organization_id = poll.organization_id
           join public.member_chapter_memberships cm
             on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
           where r.user_id = poll.created_by
             and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
         )
       ) then
      perform private.notify_member(poll.created_by, 'poll.low_participation', '{}'::jsonb, 'general');
      notified := 1;
    end if;
    insert into private.engagement_follow_ups (organization_id, chapter_id, source_kind, source_id, kind, state, recipients)
    values (poll.organization_id, poll.chapter_id, 'live_poll', poll.id::text, 'poll_low_participation_alert',
      case when notified > 0 then 'sent' else 'skipped' end, notified)
    on conflict (source_kind, source_id, kind) do nothing;
    polls := polls + 1;
  end loop;

  return pg_catalog.jsonb_build_object('drafts', drafts, 'polls', polls);
end;
end;
$function$;

create or replace function private.engagement_producer_record(
  p_organization_id uuid,
  p_user_id uuid,
  p_chapter_id text,
  p_event_type text,
  p_source text,
  p_occurred_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_organization_id is null or p_user_id is null or p_source is null then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  event_chapter text := p_chapter_id;
begin
  if not exists (
    select 1 from public.organization_memberships membership
    where membership.organization_id = p_organization_id
      and membership.user_id = p_user_id
      and membership.status = 'active'
  ) then
    return;
  end if;
  if not private.organization_feature_enabled(p_organization_id, 'features.analytics.engagement_event_producers') then
    return;
  end if;
  if event_chapter is null or not exists (
    select 1 from public.chapters chapter
    where chapter.id = event_chapter and chapter.organization_id = p_organization_id
  ) then
    select profile.chapter_id into event_chapter
    from public.member_profiles profile
    join public.chapters chapter
      on chapter.id = profile.chapter_id and chapter.organization_id = p_organization_id
    where profile.id = p_user_id;
  end if;
  insert into public.organization_engagement_events
    (organization_id, user_id, chapter_id, event_type, source_id, occurred_at)
  values (
    p_organization_id, p_user_id, event_chapter, p_event_type,
    private.engagement_source_key(p_source), coalesce(p_occurred_at, pg_catalog.now())
  )
  on conflict (organization_id, user_id, event_type, source_id) do nothing;
end;
end;
$function$;

create or replace function private.issue_new_member_starter_items(
  p_organization_id uuid, p_user_id uuid, p_added_by uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_organization_id is null or p_user_id is null then
    return false;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  v_chapter text;
  v_chapter_name text;
  v_name text;
  v_lang text;
  v_checklist text;
  v_line text;
  v_workstream text;
  v_claims text;
  v_claim_sub text;
begin
  if not private.organization_feature_enabled(p_organization_id, 'features.guidance_onboarding.new_member_starter_items') then
    return false;
  end if;
  -- Resolve the member's active chapter before claiming issuance. A member
  -- without one can be retried after chapter assignment.
  select nullif(pg_catalog.btrim(p.full_name), ''), case when p.language = 'es' then 'es' else 'en' end, c.id, c.name
  into v_name, v_lang, v_chapter, v_chapter_name
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id and c.organization_id = p_organization_id
    and exists (select 1 from public.member_chapter_memberships m
      where m.user_id = p.id and m.chapter_id = c.id and m.status = 'active')
  where p.id = p_user_id;

  if v_chapter is null then
    return false;
  end if;
  -- Exactly one set per membership, claimed only when a task can be created.
  update public.organization_memberships
  set starter_items_issued_at = pg_catalog.clock_timestamp()
  where organization_id = p_organization_id and user_id = p_user_id
    and status = 'active' and starter_items_issued_at is null;
  if not found then
    return false;
  end if;

    -- The organization's own active onboarding steps become the checklist,
    -- within the task description bound.
    v_checklist := '';
    for v_line in
      select '- [ ] ' || pg_catalog.btrim(s.title) from public.organization_onboarding_steps s
      where s.organization_id = p_organization_id and s.active
      order by s.position, s.id limit 100
    loop
      exit when pg_catalog.char_length(v_checklist) + pg_catalog.char_length(v_line) + 1 > 2000;
      v_checklist := v_checklist || case when v_checklist = '' then '' else pg_catalog.chr(10) end || v_line;
    end loop;
    -- A task must name one of the chapter's workstreams. 'General' is the
    -- column default every chapter was given when workstreams were introduced
    -- (20260728221223); a chapter created since then that has none gets it
    -- here, exactly as that migration did, rather than a task that cannot be
    -- filed.
    select w.name into v_workstream from public.chapter_workstreams w
    where w.chapter_id = v_chapter and w.archived_at is null
    order by (w.name = 'General') desc, w.created_at, w.name
    limit 1;
    if v_workstream is null then
      insert into public.chapter_workstreams (chapter_id, name, created_by)
      values (v_chapter, 'General', null)
      on conflict (chapter_id, name) do nothing;
      v_workstream := 'General';
    end if;
    v_claims := pg_catalog.current_setting('request.jwt.claims', true);
    v_claim_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user_id::text, true);
    insert into public.chapter_tasks (
      chapter_id, title, description, status, priority, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index, task_type
    ) values (
      v_chapter, case when v_lang = 'es' then 'Primeros pasos' else 'Get started' end,
      v_checklist, 'to_do', 'medium', v_workstream,
      p_user_id, null, null, 0, false, false, 0, 'general'
    );
    perform pg_catalog.set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(v_claim_sub, ''), true);
  -- The mentor prompt goes to the person who added the member, only while
  -- they are still an active member of the same organization.
  if p_added_by is not null and p_added_by <> p_user_id and v_name is not null and exists (
    select 1 from public.organization_memberships om
    where om.organization_id = p_organization_id and om.user_id = p_added_by and om.status = 'active'
  ) then
    perform private.notify_member(p_added_by, 'member.mentor_pairing',
      pg_catalog.jsonb_build_object('name', v_name, 'chapter', coalesce(v_chapter_name, '')), 'general');
  end if;
  return true;
end;

end;
$function$;

create or replace function private.learning_casework_journal(p_kind text, p_case_id uuid, p_any_case boolean default false, p_case_image jsonb default '{}'::jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if ((select auth.uid())) is null then return null; end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  parent uuid;
  written private.casework_record_versions[];
  v private.casework_record_versions%rowtype;
begin
  if caller is null then return null; end if;
  select coalesce(pg_catalog.array_agg(r order by r.id), array[]::private.casework_record_versions[]) into written
    from private.casework_record_versions r
    where r.actor = caller and r.at >= pg_catalog.statement_timestamp()
      and (p_any_case or r.case_id is not distinct from p_case_id)
      and r.record_table = any(array['casework_step_transitions', 'casework_deadlines', 'casework_deadline_extensions', 'casework_checklists', 'casework_checklist_items', 'casework_reminders', 'casework_intake_drafts', 'casework_strength_analyses', 'member_cases']::text[])
      and not exists (select 1 from private.learning_action_journal j where j.before_ref = r.id)
      and not (r.record_table = 'member_cases' and r.op = 'INSERT' and exists (
        select 1 from private.learning_action_journal j
        where j.target_table = 'public.member_cases' and j.target_id = r.record_id and j.action_kind = 'case_create'))
      and not (r.record_table = 'member_cases' and r.op = 'DELETE');
  if pg_catalog.cardinality(written) = 0 then return null; end if;
  parent := private.learning_journal_append(p_kind, 'public.member_cases', 'action:' || extensions.gen_random_uuid()::text);
  if parent is null then return null; end if;
  foreach v in array written
  loop
    if v.record_table = 'member_cases' then
      if v.op = 'INSERT' then
        perform private.learning_journal_append('case_create', 'public.member_cases', v.record_id, parent,
          private.learning_fingerprint(private.learning_case_state_from(v.new_row)), null, coalesce(p_case_image, '{}'::jsonb));
      elsif v.op = 'UPDATE' then
        perform private.learning_journal_append('case_edit', 'public.member_cases', v.record_id, parent,
          private.learning_fingerprint(private.learning_case_state_from(v.new_row)), v.id, null);
      end if;
    else
      perform private.learning_journal_append('casework_' || pg_catalog.substr(v.record_table, 10) || '_change',
        'public.' || v.record_table, v.record_id, parent,
        private.learning_fingerprint(case when v.new_row is null then '{"absent": true}'::jsonb else private.learning_casework_stable(v.record_table, v.new_row) end), v.id, null);
    end if;
  end loop;
  return parent;
end;
end;
$function$;

create or replace function private.learning_dispatch(p_handler text, p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if p_mode is null or p_mode not in ('lock', 'state', 'before', 'check', 'apply') or p_entry is null then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  -- Handlers write graph tables, so the dispatcher takes the lock first too.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  case p_handler
    when 'private.learning_undo_own_preference' then return private.learning_undo_own_preference(p_mode, p_entry);
    else return private.learning_dispatch_before_preferences(p_handler, p_mode, p_entry);
  end case;
end;
$function$;

create or replace function private.learning_journal_append(
  p_action_kind text,
  p_target_table text,
  p_target_id text,
  p_parent_entry_id uuid default null,
  p_after_fingerprint text default null,
  p_before_ref bigint default null,
  p_before_image jsonb default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if ((select auth.uid())) is null then return null; end if;
  -- Re-entrant: the calling domain RPC already holds it.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  period uuid;
  kind private.learning_action_kinds%rowtype;
  entry uuid;
begin
  if caller is null then return null; end if;
  org := private.current_mobile_staff_organization();
  if org is null then return null; end if;
  select * into kind from private.learning_action_kinds k where k.action_kind = p_action_kind;
  if not found then
    raise exception 'unregistered learning action: %', p_action_kind using errcode = '22023';
  end if;
  if kind.disposition = 'excluded' then return null; end if;
  if kind.target_table is distinct from p_target_table then
    raise exception 'learning action % does not write %', p_action_kind, p_target_table using errcode = '22023';
  end if;
  period := private.learning_period_running(org);
  if period is null then return null; end if;
  -- Hold the period against a concurrent close until this transaction ends,
  -- then read the clock again: a close that committed while this waited
  -- has ended the period, and the write is a real one, not practice.
  perform 1 from private.organization_learning_periods p where p.id = period for share;
  if private.learning_period_running(org) is distinct from period then return null; end if;
  if p_parent_entry_id is not null and not exists (
    select 1 from private.learning_action_journal j
    where j.id = p_parent_entry_id and j.organization_id = org and j.period_id = period and j.actor_user_id = caller
  ) then
    raise exception 'invalid parent learning entry' using errcode = '22023';
  end if;
  if kind.disposition = 'permanent' then
    if p_after_fingerprint is not null or p_before_ref is not null or p_before_image is not null then
      raise exception 'a permanent learning entry is metadata only' using errcode = '22023';
    end if;
  elsif kind.disposition = 'reverse' then
    if p_after_fingerprint is null or (p_before_ref is null and p_before_image is null) then
      raise exception 'a reversible learning entry needs its fingerprint and before state' using errcode = '22023';
    end if;
    if p_before_image is not null and (
      pg_catalog.jsonb_typeof(p_before_image) <> 'object'
      or exists (select 1 from pg_catalog.jsonb_object_keys(p_before_image) k(name) where not (k.name = any(kind.before_image_columns)))
    ) then
      raise exception 'before-image column not allowed for %', p_action_kind using errcode = '22023';
    end if;
  elsif p_before_ref is not null or p_before_image is not null then
    raise exception 'a simulated learning entry keeps no before state' using errcode = '22023';
  end if;
  insert into private.learning_action_journal
    (organization_id, period_id, actor_user_id, action_kind, target_table, target_id, parent_entry_id,
     after_fingerprint, before_ref, before_image, state, kept_at)
  values
    (org, period, caller, p_action_kind, p_target_table, p_target_id, p_parent_entry_id,
     p_after_fingerprint, p_before_ref, p_before_image,
     case when kind.disposition = 'permanent' then 'kept' else 'active' end,
     case when kind.disposition = 'permanent' then pg_catalog.clock_timestamp() end)
  returning id into entry;
  return entry;
end;
end;
$function$;

create or replace function private.learning_restore_intake_report(p_image jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if p_image is null then return; end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  update public.member_intake_reports r
  set status = p_image -> 'before' ->> 'status',
      assigned_to = (p_image -> 'before' ->> 'assigned_to')::uuid,
      case_id = (p_image -> 'before' ->> 'case_id')::uuid,
      task_id = (p_image -> 'before' ->> 'task_id')::uuid,
      thread_id = (p_image -> 'before' ->> 'thread_id')::uuid
  where r.id = (p_image ->> 'id')::uuid and private.learning_intake_report_fields(r) = p_image -> 'after';
end;
$function$;

create or replace function private.learning_undo_automation(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if (p_entry ->> 'target_table') not in ('public.organization_automation_definitions', 'public.organization_automation_settings') then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_table text := p_entry ->> 'target_table';
  target text := p_entry ->> 'target_id';
  image jsonb := p_entry -> 'before_image';
  org uuid;
  saved_definition public.organization_automation_definitions%rowtype;
  saved_settings public.organization_automation_settings%rowtype;
begin
  if target_table not in ('public.organization_automation_definitions', 'public.organization_automation_settings') then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if p_mode = 'lock' then
    if target_table = 'public.organization_automation_definitions' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-automation:' || d.organization_id::text, 0))
      from public.organization_automation_definitions d where d.id::text = target;
      perform 1 from public.organization_automation_definitions d where d.id::text = target for update;
    else
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-automation:' || target, 0));
      perform 1 from public.organization_automation_settings s where s.organization_id::text = target for update;
    end if;
    return null;
  elsif p_mode = 'state' then
    return private.learning_automation_state(target_table, target);
  elsif p_mode = 'before' then
    return image - 'next_run_at';
  elsif p_mode = 'check' then
    -- Today's rule for each control: an approver for an automation's status,
    -- an operator for the organization's switch and limit.
    if target_table = 'public.organization_automation_definitions' then
      org := private.automation_v3_require_approver();
      if not exists (select 1 from public.organization_automation_definitions d where d.id::text = target and d.organization_id = org) then
        raise exception 'you can no longer change this automation' using errcode = '42501';
      end if;
    elsif private.cr108_require_operator()::text is distinct from target then
      raise exception 'you can no longer change automation for this organization' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if target_table = 'public.organization_automation_definitions' then
    update public.organization_automation_definitions d
    set status = image ->> 'status',
        next_run_at = case when image ->> 'status' = 'active'
          then coalesce((image ->> 'next_run_at')::timestamptz, pg_catalog.now()) end,
        updated_by = caller,
        updated_at = pg_catalog.now()
    where d.id::text = target
    returning d.* into saved_definition;
    perform private.cr108_record_audit(saved_definition.organization_id, 'automation_definition_status_changed', 'update',
      'automation_definition', saved_definition.id::text, caller,
      pg_catalog.jsonb_build_object('status', saved_definition.status, 'reviewStatus', saved_definition.review_status,
        'version', saved_definition.version),
      extensions.gen_random_uuid());
  else
    update public.organization_automation_settings s
    set enabled = (image ->> 'enabled')::boolean,
        max_effects_per_run = (image ->> 'max_effects_per_run')::smallint,
        updated_by = caller,
        updated_at = pg_catalog.now()
    where s.organization_id::text = target
    returning s.* into saved_settings;
    perform private.cr108_record_audit(saved_settings.organization_id, 'automation_kill_switch_changed', 'settings_change',
      'organization', saved_settings.organization_id::text, caller,
      pg_catalog.jsonb_build_object('status', case when saved_settings.enabled then 'enabled' else 'paused' end),
      extensions.gen_random_uuid());
  end if;
  return null;
end;
end;
$function$;

create or replace function private.message_action_admit()
returns void
language plpgsql
set search_path = ''
as $function$
declare
  actor uuid;
  recent_writes integer;
begin
  if ((select auth.uid())) is null then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  actor := (select auth.uid());
  if actor is null then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('message-action:' || actor::text, 509)
  );
  select count(*)::integer into recent_writes
  from public.organization_audit_ledger l
  where l.actor_user_id = actor
    and l.domain = 'privacy'
    and l.event_type like 'message.%'
    and l.occurred_at > pg_catalog.now() - interval '5 minutes';
  -- 150 message action writes per actor per rolling 5 minutes.
  if recent_writes >= 150 then
    raise exception 'message action limit reached: 150 per 5 minutes' using errcode = '54000';
  end if;
end;
$function$;

create or replace function private.mi1_w2_replace_survey_questions(
  p_org uuid,
  p_survey uuid,
  p_questions jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if pg_catalog.jsonb_typeof(coalesce(p_questions, '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_array_length(coalesce(p_questions, '[]'::jsonb)) not between 1 and 85 then
    raise exception 'survey requires 1 to 85 questions' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  item jsonb;
  option_item jsonb;
  idx integer := 0;
  question_type text;
  label text;
  current_client_key text;
  current_branch_key text;
  branch_value text;
  question_options jsonb;
  normalized_options jsonb;
  option_value text;
  authored_option_label text;
  stored_option jsonb;
  option_values text[];
  max_selections integer;
begin
  delete from public.organization_survey_questions q
  where q.survey_id = p_survey and q.organization_id = p_org;

  for item in select value from pg_catalog.jsonb_array_elements(p_questions)
  loop
    question_type := coalesce(item ->> 'type', item ->> 'questionType', '');
    if question_type = 'textarea' then question_type := 'paragraph'; end if;
    if question_type = 'slider-10' then question_type := 'scale'; end if;
    if question_type = 'yes/no' then question_type := 'yes_no'; end if;
    if question_type in ('single-select', 'radio-branch') then question_type := 'radio'; end if;

    label := pg_catalog.btrim(coalesce(item ->> 'label', item ->> 'text', ''));
    current_client_key := pg_catalog.btrim(coalesce(item ->> 'clientKey', 'question-' || idx::text));
    question_options := coalesce(item -> 'options', '[]'::jsonb);
    normalized_options := '[]'::jsonb;
    option_values := array[]::text[];
    max_selections := nullif(item ->> 'maxSelections', '')::integer;

    if question_type not in ('text', 'paragraph', 'radio', 'checkbox', 'dropdown', 'scale', 'rating', 'yes_no')
       or pg_catalog.char_length(label) not between 1 and 400
       or current_client_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
       or pg_catalog.jsonb_typeof(question_options) <> 'array'
       or (question_type <> 'dropdown' and pg_catalog.jsonb_array_length(question_options) > 20) then
      raise exception 'invalid survey question' using errcode = '22023';
    end if;

    if question_type = 'dropdown'
       and pg_catalog.jsonb_array_length(question_options) not between 2 and 50 then
      raise exception 'dropdown questions require 2 to 50 options' using errcode = '22023';
    end if;
    if question_type in ('radio', 'checkbox')
       and pg_catalog.jsonb_array_length(question_options) not between 2 and 20 then
      raise exception 'choice questions require 2 to 20 options' using errcode = '22023';
    end if;
    if question_type in ('text', 'paragraph')
       and pg_catalog.jsonb_array_length(question_options) <> 0 then
      raise exception 'text questions do not accept options' using errcode = '22023';
    end if;
    if question_type = 'yes_no'
       and pg_catalog.jsonb_array_length(question_options) not in (0, 2) then
      raise exception 'yes/no questions use the standard choices or two labels' using errcode = '22023';
    end if;
    if max_selections is not null and (
      question_type <> 'checkbox'
      or max_selections < 1
      or max_selections > pg_catalog.jsonb_array_length(question_options)
    ) then
      raise exception 'invalid multiple-choice selection limit' using errcode = '22023';
    end if;

    for option_item in select value from pg_catalog.jsonb_array_elements(question_options)
    loop
      option_value := case pg_catalog.jsonb_typeof(option_item)
        when 'string' then option_item #>> '{}'
        when 'number' then option_item #>> '{}'
        when 'object' then coalesce(option_item ->> 'value', option_item ->> 'label')
        else null
      end;
      option_value := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(option_value, ''), '[[:cntrl:]]', ' ', 'g'));
      if pg_catalog.char_length(option_value) not between 1 and 160 then
        raise exception 'invalid survey option' using errcode = '22023';
      end if;
      if option_value = any(option_values) then
        raise exception 'survey option values must be unique' using errcode = '22023';
      end if;
      option_values := pg_catalog.array_append(option_values, option_value);
      if pg_catalog.jsonb_typeof(option_item) = 'object' and option_item ? 'value' then
        authored_option_label := pg_catalog.btrim(coalesce(option_item ->> 'label', option_value));
        if pg_catalog.char_length(authored_option_label) not between 1 and 160
           or authored_option_label ~ '[[:cntrl:]]' then
          raise exception 'invalid survey option' using errcode = '22023';
        end if;
        stored_option := pg_catalog.jsonb_build_object(
          'value', option_value,
          'label', authored_option_label,
          'translations', private.organization_survey_translations(option_item -> 'translations', '{"label":160}'::jsonb)
        );
      else
        -- Keep accepting requests from existing clients which send plain options.
        stored_option := pg_catalog.to_jsonb(option_value);
      end if;
      normalized_options := normalized_options || pg_catalog.jsonb_build_array(stored_option);
    end loop;

    insert into public.organization_survey_questions (
      organization_id, survey_id, sort_index, client_key, question_type, label,
      required, options, section_key, section_title,
      branch_value, scale_min_label, scale_max_label, max_selections, translations
    ) values (
      p_org, p_survey, idx, current_client_key, question_type, label,
      coalesce((item ->> 'required')::boolean, false), normalized_options,
      coalesce(nullif(pg_catalog.btrim(item ->> 'sectionKey'), ''), 'section-1'),
      nullif(pg_catalog.btrim(item ->> 'sectionTitle'), ''),
      nullif(pg_catalog.btrim(item ->> 'branchValue'), ''),
      nullif(pg_catalog.btrim(item ->> 'scaleMinLabel'), ''),
      nullif(pg_catalog.btrim(item ->> 'scaleMaxLabel'), ''),
      max_selections, private.organization_survey_translations(
        item -> 'translations', '{"label":400,"sectionTitle":200,"scaleMinLabel":120,"scaleMaxLabel":120}'::jsonb
      )
    );
    idx := idx + 1;
  end loop;

  -- Resolve branch keys only after every server-owned question ID exists.
  idx := 0;
  for item in select value from pg_catalog.jsonb_array_elements(p_questions)
  loop
    current_client_key := pg_catalog.btrim(coalesce(item ->> 'clientKey', 'question-' || idx::text));
    current_branch_key := nullif(pg_catalog.btrim(coalesce(item ->> 'branchParentKey', '')), '');
    branch_value := nullif(pg_catalog.btrim(coalesce(item ->> 'branchValue', '')), '');
    if current_branch_key is not null then
      if branch_value is null then
        raise exception 'conditional questions require a comparison value' using errcode = '22023';
      end if;
      update public.organization_survey_questions child
      set branch_parent_id = parent.id
      from public.organization_survey_questions parent
      where child.organization_id = p_org
        and child.survey_id = p_survey
        and child.client_key = current_client_key
        and parent.organization_id = p_org
        and parent.survey_id = p_survey
        and parent.client_key = current_branch_key
        and parent.sort_index < child.sort_index
        and parent.question_type in ('radio', 'checkbox', 'dropdown', 'scale', 'rating', 'yes_no');
      if not found then
        raise exception 'branch parent must be an earlier selectable question' using errcode = '22023';
      end if;
    elsif branch_value is not null then
      raise exception 'branch value requires a parent question' using errcode = '22023';
    end if;
    idx := idx + 1;
  end loop;
end;
end;
$function$;

create or replace function private.notify_member(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'general'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_user_id is null then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
begin
  if p_kind in ('deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments')
    and exists (
      select 1
      from private.member_stress_ledger l
      where l.user_id = p_user_id
    )
  then
    return;
  end if;

  select coalesce(p.language, 'en') into recipient_lang
  from public.member_profiles p where p.id = p_user_id;

  select * into copy_row
  from private.notification_copy c
  where c.key = p_key and c.lang = coalesce(recipient_lang, 'en');

  if copy_row.key is null then
    select * into copy_row
    from private.notification_copy c
    where c.key = p_key and c.lang = 'en';
  end if;

  if copy_row.key is null then
    raise exception 'unknown notification copy key: %', p_key;
  end if;

  rendered_title := copy_row.title;
  rendered_body := copy_row.body;

  for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb) - 'notice_ballot_id')
  loop
    rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
    rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
  end loop;

  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, notice_ballot_id)
  values (p_user_id, rendered_title, rendered_body, p_kind, p_key, private.current_member_chapter(),
    case when p_kind = 'votes' and p_key in ('vote.opened', 'vote.closing', 'vote.results')
      then nullif(p_args ->> 'notice_ballot_id', '') end);
end;
end;
$function$;

create or replace function private.notify_member_event(p_user_id uuid, p_event_id text, p_change text)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  if p_user_id is null or p_change is null
    or p_change not in ('created', 'rescheduled', 'cancelled', 'restored', 'reminder') then return; end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  ev public.member_events%rowtype;
  notification_id uuid;
  organization_id uuid;
  recipient_lang text;
  copy_row private.notification_copy%rowtype;
begin
  select * into ev from public.member_events where id = p_event_id;
  if not found or not private.member_can_access_event_scope_for_user(
      p_user_id, ev.chapter_id, ev.is_public, ev.is_public_across_agencies)
    or exists (select 1 from private.member_stress_ledger where user_id = p_user_id)
    then return; end if;
  select chapter.organization_id into organization_id from public.chapters chapter where chapter.id = ev.chapter_id;
  if organization_id is null then return; end if;
  select case when profile.language = 'es' then 'es' else 'en' end into recipient_lang
    from public.member_profiles profile where profile.id = p_user_id;
  select * into copy_row from private.notification_copy
    where key = 'event.' || p_change and lang = recipient_lang;
  if not found then
    select * into copy_row from private.notification_copy where key = 'event.' || p_change and lang = 'en';
  end if;
  if not found then raise exception 'event notification copy unavailable' using errcode = '55000'; end if;
  -- Same generic in-app copy, stress guard and enqueue trigger as notify_member.
  -- The notification and its private provenance commit together. No public
  -- notification columns or client/realtime projection change.
  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id)
  values (p_user_id, copy_row.title, copy_row.body, 'events', copy_row.key, private.current_member_chapter())
  returning id into notification_id;
  insert into private.member_notification_event_sources (notification_id, user_id,
    source_event_id, source_event_chapter_id, source_event_organization_id, source_event_created_at, source_event_change)
  values (notification_id, p_user_id, ev.id, ev.chapter_id, organization_id, ev.created_at, p_change);
end;
end;
$function$;

create or replace function private.org_structure_write_blocks(
  p_organization_id uuid,
  p_section_id uuid,
  p_parent_block_id uuid,
  p_blocks jsonb,
  p_depth integer
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  written integer;
  block jsonb;
  block_id uuid;
begin
  if pg_catalog.jsonb_typeof(p_blocks) <> 'array' then return 0; end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  written := 0;
  if pg_catalog.jsonb_typeof(p_blocks) <> 'array' then return 0; end if;
  for idx in 0 .. pg_catalog.jsonb_array_length(p_blocks) - 1 loop
    block := p_blocks -> idx;
    block_id := extensions.gen_random_uuid();
    insert into public.organization_reference_blocks (
      id, organization_id, section_id, parent_block_id, block_type, depth, sort_order, payload
    ) values (
      block_id, p_organization_id, p_section_id, p_parent_block_id, block ->> 'blockType',
      p_depth, coalesce((block ->> 'sortOrder')::integer, idx),
      coalesce(block -> 'payload', '{}'::jsonb)
    );
    written := written + 1;
    if block ? 'blocks' then
      written := written + private.org_structure_write_blocks(
        p_organization_id, p_section_id, block_id, block -> 'blocks', p_depth + 1);
    end if;
  end loop;
  return written;
end;
$function$;

create or replace function private.queue_due_welcome_steps_for(p_org uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (p_org) is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid welcome queue request' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid := p_org;
  queued integer := 0;
  enrollment record;
  step_row public.organization_welcome_campaign_steps%rowtype;
  following_position integer;
  following_delay integer;
  member_locale text;
begin
  if org is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid welcome queue request' using errcode = '22023';
  end if;
  for enrollment in
    select active.* from public.member_welcome_enrollments active
    join public.organization_welcome_campaigns campaign
      on campaign.id = active.campaign_id and campaign.organization_id = active.organization_id
    join public.organization_memberships membership
      on membership.organization_id = active.organization_id
      and membership.user_id = active.member_user_id
    where active.organization_id = org and active.state = 'active' and active.next_due_at <= pg_catalog.now()
      and campaign.state = 'active' and membership.status = 'active' and membership.revoked_at is null
    order by active.next_due_at, active.id for update skip locked limit p_limit
  loop
    select coalesce(operational.preferred_language, profile.language, 'en')
    into member_locale
    from public.member_profiles profile
    left join public.organization_member_operational_profiles operational
      on operational.organization_id = org
     and operational.member_user_id = profile.id
    where profile.id = enrollment.member_user_id;
    select * into step_row from public.organization_welcome_campaign_steps step
    where step.campaign_id = enrollment.campaign_id and step.organization_id = org
      and step.position = enrollment.next_step_position and step.active
    order by case when step.locale = member_locale then 0 else 1 end,
      step.locale, step.id limit 1;
    if not found then
      select next_step.position, next_step.delay_days
      into following_position, following_delay
      from public.organization_welcome_campaign_steps next_step
      where next_step.campaign_id = enrollment.campaign_id
        and next_step.organization_id = org
        and next_step.active
        and next_step.position > enrollment.next_step_position
        and next_step.position = (
          select pg_catalog.min(candidate.position)
          from public.organization_welcome_campaign_steps candidate
          where candidate.campaign_id = enrollment.campaign_id
            and candidate.organization_id = org
            and candidate.active
            and candidate.position > enrollment.next_step_position
        )
      order by case when next_step.locale = member_locale then 0 else 1 end,
        next_step.locale,
        next_step.id
      limit 1;
      if following_position is null then
        update public.member_welcome_enrollments
        set state = 'completed', completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = enrollment.id and organization_id = org;
      else
        update public.member_welcome_enrollments
        set next_step_position = following_position,
            next_due_at = enrollment.enrolled_at + pg_catalog.make_interval(days => following_delay),
            updated_at = pg_catalog.now()
        where id = enrollment.id and organization_id = org;
      end if;
      continue;
    end if;
    -- An opted-out member's step is consumed without an email, so turning
    -- announcements back on later never replays an old welcome step.
    if not private.engagement_email_opted_out(enrollment.member_user_id, 'welcome') then
      insert into public.engagement_delivery_outbox (
        organization_id, recipient_user_id, delivery_kind, source_kind, source_id, locale,
        subject_snapshot, body_snapshot, action_path_snapshot
      ) values (
        org, enrollment.member_user_id, 'welcome', 'welcome_campaign',
        enrollment.id::text || ':' || step_row.id::text, step_row.locale,
        step_row.subject, step_row.body, '/m/support?welcome=' || enrollment.id::text
      ) on conflict (delivery_kind, source_id, recipient_user_id) do nothing;
      if found then queued := queued + 1; end if;
    end if;
    select next_step.position, next_step.delay_days
    into following_position, following_delay
    from public.organization_welcome_campaign_steps next_step
    where next_step.campaign_id = enrollment.campaign_id and next_step.organization_id = org
      and next_step.active and next_step.position > enrollment.next_step_position
      and next_step.position = (select pg_catalog.min(candidate.position)
        from public.organization_welcome_campaign_steps candidate
        where candidate.campaign_id = enrollment.campaign_id and candidate.organization_id = org
          and candidate.active and candidate.position > enrollment.next_step_position)
    order by case when next_step.locale = member_locale then 0 else 1 end,
      next_step.locale,
      next_step.id
    limit 1;
    if following_position is null then
      update public.member_welcome_enrollments
      set state = 'completed', completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
      where id = enrollment.id and organization_id = org;
    else
      update public.member_welcome_enrollments
      set next_step_position = following_position,
          next_due_at = enrollment.enrolled_at + pg_catalog.make_interval(days => following_delay),
          updated_at = pg_catalog.now()
      where id = enrollment.id and organization_id = org;
    end if;
  end loop;
  return queued;
end;
end;
$function$;

create or replace function private.queue_first_signin_welcome_emails(p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid first sign-in welcome request' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  since timestamptz;
  candidate record;
  queued integer := 0;
  org_name text;
  opted_out boolean;
begin
  select s.first_signin_since into since from private.welcome_automation_state s where s.singleton;
  if since is null then
    return 0;
  end if;
  for candidate in
    select m.organization_id, m.user_id, o.name,
           case when coalesce(op.preferred_language, p.language, 'en') = 'es' then 'es' else 'en' end as locale
    from public.organization_memberships m
    join public.organizations o on o.id = m.organization_id and o.status = 'active'
    join auth.users u on u.id = m.user_id
    left join public.member_profiles p on p.id = m.user_id
    left join public.organization_member_operational_profiles op
      on op.organization_id = m.organization_id and op.member_user_id = m.user_id
    where m.status = 'active'
      and m.revoked_at is null
      and m.created_at >= since
      and m.created_at >= pg_catalog.now() - interval '30 days'
      and u.last_sign_in_at is not null
      and u.last_sign_in_at >= m.created_at
      and not exists (
        select 1 from public.engagement_delivery_outbox x
        where x.delivery_kind = 'welcome' and x.source_kind = 'first_signin_welcome'
          and x.source_id = m.organization_id::text and x.recipient_user_id = m.user_id
      )
      and private.organization_feature_enabled(m.organization_id, 'features.automation.first_signin_welcome_email')
    order by u.last_sign_in_at, m.organization_id, m.user_id
    limit p_limit
  loop
    org_name := pg_catalog.left(pg_catalog.btrim(candidate.name), 150);
    opted_out := private.engagement_email_opted_out(candidate.user_id, 'welcome');
    insert into public.engagement_delivery_outbox (
      organization_id, recipient_user_id, delivery_kind, source_kind, source_id, locale,
      subject_snapshot, body_snapshot, action_path_snapshot, state, last_error_code
    ) values (
      candidate.organization_id, candidate.user_id, 'welcome', 'first_signin_welcome',
      candidate.organization_id::text, candidate.locale,
      case candidate.locale
        when 'es' then 'Te damos la bienvenida a ' || org_name
        else 'Welcome to ' || org_name end,
      -- Old copy (de7df4b57c^:lib/email-templates/welcome.ts), without the
      -- member's name or any record detail.
      case candidate.locale
        when 'es' then 'Ya iniciaste sesión en Union Ground con ' || org_name || '. Así puedes aprovecharlo:'
          || pg_catalog.chr(10) || pg_catalog.chr(10)
          || '1. Lee el contrato. Encuentra el lenguaje que te protege sobre horas extra, disciplina, carga de trabajo y licencias antes de necesitarlo.'
          || pg_catalog.chr(10)
          || '2. Conoce a tu delegado o delegada. Puede responder preguntas sobre el contrato y acompañarte en una queja.'
          || pg_catalog.chr(10)
          || '3. Conoce tus derechos. Si algo en el trabajo no parece correcto, anótalo en la app para que nada quede sin registrar.'
          || pg_catalog.chr(10) || pg_catalog.chr(10)
          || '¿Preguntas? Inicia sesión y envía un mensaje a tu delegado o delegada.'
        else 'You are now signed in to Union Ground with ' || org_name || '. Here is how to put it to work:'
          || pg_catalog.chr(10) || pg_catalog.chr(10)
          || '1. Read the contract. Find the language that protects you on overtime, discipline, workload and leave before you need it.'
          || pg_catalog.chr(10)
          || '2. Meet your steward. Your steward can answer contract questions and walk a grievance with you.'
          || pg_catalog.chr(10)
          || '3. Know your rights. If something at work feels wrong, write it down in the app so nothing goes undocumented.'
          || pg_catalog.chr(10) || pg_catalog.chr(10)
          || 'Questions? Sign in and send a message to your steward.'
      end,
      '/m',
      case when opted_out then 'suppressed' else 'queued' end,
      case when opted_out then 'recipient_opted_out' end
    ) on conflict (delivery_kind, source_id, recipient_user_id) do nothing;
    if found and not opted_out then
      queued := queued + 1;
    end if;
  end loop;
  return queued;
end;
end;
$function$;

create or replace function private.record_staff_profile_access(
  p_organization_id uuid,
  p_subject_user_id uuid,
  p_action text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if ((select auth.uid())) is null or p_subject_user_id is null or ((select auth.uid())) = p_subject_user_id
     or p_organization_id is null or p_action not in ('viewed_profile', 'updated_profile') then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  actor_role text;
begin
  if actor is null or p_subject_user_id is null or actor = p_subject_user_id
     or p_organization_id is null or p_action not in ('viewed_profile', 'updated_profile') then
    return;
  end if;
  actor_role := private.member_access_actor_role(p_organization_id, actor);
  if actor_role is null then
    return;
  end if;
  if p_action = 'viewed_profile' and exists (
      select 1 from public.member_access_events e
      where e.organization_id = p_organization_id and e.subject_user_id = p_subject_user_id
        and e.actor_user_id = actor and e.action in ('viewed_profile', 'updated_profile')
        and e.occurred_at > pg_catalog.now() - interval '10 minutes'
    ) then
    return;
  end if;
  if p_action = 'updated_profile' and exists (
      select 1 from public.member_access_events e
      where e.organization_id = p_organization_id and e.subject_user_id = p_subject_user_id
        and e.actor_user_id = actor and e.action = 'updated_profile'
        and e.occurred_at = pg_catalog.now()
    ) then
    return;
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    p_organization_id, p_subject_user_id, actor, actor_role, p_action, 'member', null
  );
end;
end;
$function$;

create or replace function private.redact_member_message_row(
  p_message_id uuid,
  p_reason text,
  p_actor uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  message_row public.member_messages%rowtype;
begin
  if p_reason not in ('sender_removed', 'staff_removed', 'retention_expired', 'account_closed') then
    raise exception 'unsupported redaction reason' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_member_message_conversation(m.conversation_id)
  from public.member_messages m where m.id = p_message_id;
  select m.* into message_row
  from public.member_messages m
  where m.id = p_message_id
  for update;
  if message_row.id is null then
    return false;
  end if;
  if message_row.redacted_at is not null then
    return false;
  end if;
  if private.member_message_under_legal_hold(message_row.conversation_id) then
    raise exception 'conversation is under a preservation order' using errcode = '42501';
  end if;

  update public.member_messages m
    set body = '',
        body_sha256 = pg_catalog.encode(
          extensions.digest(message_row.body, 'sha256'), 'hex'),
        original_length = pg_catalog.char_length(message_row.body),
        redacted_at = pg_catalog.now(),
        redacted_by = p_actor,
        redaction_reason = p_reason,
        learning_removal_held_at = null
    where m.id = message_row.id;

  -- Sweep the dispatched copy; section 6 invalidates persisted briefings.
  update public.member_scheduled_messages s
    set body = '', redacted_at = pg_catalog.now()
    where s.sent_message_id = message_row.id and s.redacted_at is null;

  -- #12629: earlier versions of a staff-written message are further copies
  -- of its text, destroyed here with the body, so retention expiry and
  -- account closure leave no copy behind.
  delete from private.member_message_revisions r where r.message_id = message_row.id;

  return true;
end;
$function$;

create or replace function private.run_due_live_poll_transitions(p_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (coalesce(p_limit, 200)) not between 1 and 1000 then
    raise exception 'invalid live poll scheduler limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  cap integer := coalesce(p_limit, 200);
  poll public.organization_live_polls%rowtype;
  next_state text;
  transition_action text;
  opened integer := 0;
  closed integer := 0;
begin
  if cap not between 1 and 1000 then
    raise exception 'invalid live poll scheduler limit' using errcode = '22023';
  end if;
  -- Switched-off organizations are excluded before LIMIT: their due polls
  -- stay for a manual open/close and never occupy the scheduler's batch.
  for poll in
    select candidate.*
    from public.organization_live_polls candidate
    where ((
        candidate.state = 'scheduled'
        and (
          (candidate.opens_at is not null and candidate.opens_at <= pg_catalog.now())
          or (candidate.closes_at is not null and candidate.closes_at <= pg_catalog.now())
        )
      ) or (
        candidate.state = 'open'
        and candidate.closes_at is not null and candidate.closes_at <= pg_catalog.now()
      ))
      and private.organization_feature_enabled(candidate.organization_id, 'features.engagement_voice.live_poll_auto_open_close')
    order by coalesce(candidate.closes_at, candidate.opens_at), candidate.id
    for update skip locked
    limit cap
  loop
    if poll.closes_at is not null and poll.closes_at <= pg_catalog.now() then
      next_state := 'closed';
      transition_action := 'close';
    else
      next_state := 'open';
      transition_action := 'open';
    end if;
    update public.organization_live_polls
    set state = next_state,
        opens_at = case when next_state = 'open' then coalesce(opens_at, pg_catalog.now()) else opens_at end,
        closed_at = case when next_state = 'closed' then pg_catalog.now() else null end,
        updated_at = pg_catalog.now()
    where id = poll.id returning * into poll;
    perform private.recalculate_organization_live_poll(poll.id);
    -- actor_user_id is NOT NULL: the scheduled transition is attributed to the
    -- poll's author, whose schedule authorized it. An authorless poll still
    -- transitions; it is not audited rather than failing the whole tick.
    if poll.created_by is not null then
      insert into public.organization_audit_events (
        organization_id, event_type, actor_user_id, idempotency_key, metadata
      ) values (
        poll.organization_id, 'live_poll_transitioned', poll.created_by, extensions.gen_random_uuid(),
        pg_catalog.jsonb_build_object(
          'organizationId', poll.organization_id, 'pollId', poll.id, 'userId', poll.created_by,
          'status', next_state, 'action', transition_action, 'count', poll.vote_count, 'reasonCode', 'scheduled'
        )
      );
    end if;
    if next_state = 'open' then opened := opened + 1; else closed := closed + 1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('opened', opened, 'closed', closed);
end;
end;
$function$;

create or replace function private.run_due_weekly_question_selections(p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (coalesce(p_limit, 25)) not between 1 and 100 then
    raise exception 'invalid weekly scheduler limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  cap integer := coalesce(p_limit, 25);
  target public.weekly_question_selection_policies%rowtype;
  pool_count integer;
  draw jsonb;
  draw_seed uuid;
  result jsonb;
  processed integer := 0;
  reserved integer := 0;
begin
  if cap not between 1 and 100 then
    raise exception 'invalid weekly scheduler limit' using errcode = '22023';
  end if;
  for target in
    select policy.*
    from public.weekly_question_selection_policies policy
    where policy.enabled and policy.next_run_at is not null
      and policy.next_run_at <= pg_catalog.now()
    order by policy.next_run_at, policy.organization_id, policy.chapter_id
    for update skip locked
    limit cap
  loop
    select pg_catalog.count(*) into pool_count
    from public.member_weekly_questions question
    where question.chapter_id = target.chapter_id and question.editorial_state = 'submitted';
    draw_seed := extensions.gen_random_uuid();
    if pool_count >= target.minimum_pool_size then
      draw := private.reserve_weekly_questions(
        target.organization_id, target.chapter_id, target.priority_rule, target.selection_count, draw_seed
      );
    else
      draw := pg_catalog.jsonb_build_object(
        'selectedIds', '[]'::jsonb, 'selectedCount', 0, 'priorityIds', '[]'::jsonb,
        'rule', target.priority_rule, 'seed', draw_seed
      );
    end if;
    result := draw || pg_catalog.jsonb_build_object(
      'poolCount', pool_count,
      'ranAt', pg_catalog.now(),
      'mode', 'scheduled',
      'reason', case when pool_count < target.minimum_pool_size then 'minimum_pool_not_met' else null end
    );
    update public.weekly_question_selection_policies
    set last_run_at = pg_catalog.now(), last_result = result,
        next_run_at = pg_catalog.now() + pg_catalog.make_interval(days => cadence_days),
        updated_at = pg_catalog.now()
    where organization_id = target.organization_id and chapter_id = target.chapter_id;
    -- actor_user_id is NOT NULL, so the scheduled row is attributed to the
    -- staff member whose standing policy authorized the run. A policy whose
    -- author was deleted still runs; it is not audited rather than failing
    -- the whole tick.
    if target.updated_by is not null then
      insert into public.organization_audit_events (
        organization_id, event_type, actor_user_id, idempotency_key, metadata
      ) values (
        target.organization_id, 'weekly_question_selection_run', target.updated_by, extensions.gen_random_uuid(),
        pg_catalog.jsonb_build_object(
          'organizationId', target.organization_id, 'chapterId', target.chapter_id,
          'userId', target.updated_by, 'status', 'reserved', 'reasonCode', 'scheduled',
          'count', (draw ->> 'selectedCount')::integer,
          'kind', target.priority_rule, 'runId', draw_seed
        )
      );
    end if;
    processed := processed + 1;
    reserved := reserved + (draw ->> 'selectedCount')::integer;
  end loop;
  return pg_catalog.jsonb_build_object('processed', processed, 'reserved', reserved);
end;
end;
$function$;

create or replace function private.run_survey_operations_sweep(p_limit integer DEFAULT 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (coalesce(p_limit, 100)) not between 1 and 500 then
    raise exception 'invalid survey sweep limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  cap integer := coalesce(p_limit, 100);
  survey public.organization_surveys%rowtype;
  attention jsonb;
  created integer := 0;
  marked integer := 0;
  escalated integer := 0;
  reminders integer := 0;
  step integer;
  actor uuid;
begin
  if cap not between 1 and 500 then
    raise exception 'invalid survey sweep limit' using errcode = '22023';
  end if;
  -- Switched-off organizations are excluded before LIMIT, and the durable
  -- per-survey cursor puts the least recently swept surveys first, so neither
  -- a disabled tenant nor the oldest 100 surveys can starve the rest.
  for survey in
    select candidate.*
    from public.organization_surveys candidate
    where (candidate.status = 'open'
       or (candidate.status = 'closed' and candidate.operations_state <> 'complete'))
      and private.organization_feature_enabled(candidate.organization_id, 'features.engagement_voice.survey_follow_up_automation')
    order by candidate.operations_swept_at nulls first, candidate.id
    for update skip locked
    limit cap
  loop
    update public.organization_surveys
    set operations_swept_at = pg_catalog.now()
    where id = survey.id;
    attention := private.survey_operations_state(survey.id);

    if (attention ->> 'reviewReady')::boolean then
      if private.open_survey_follow_up_task(survey, 'response_review', null) then created := created + 1; end if;
    end if;
    if (attention ->> 'closeoutDue')::boolean then
      if private.open_survey_follow_up_task(survey, 'closeout', null) then created := created + 1; end if;
    end if;
    if (attention #>> '{lowResponse,due}')::boolean then
      if private.open_survey_follow_up_task(survey, 'low_response', null) then created := created + 1; end if;
    end if;
    if attention #>> '{escalation,level}' in ('elevated', 'urgent') then
      if private.open_survey_follow_up_task(survey, 'coverage_escalation', pg_catalog.now()) then created := created + 1; end if;
    end if;

    -- A survey past its close time takes no answers, so it gets no more
    -- reminders either (REQ-UNIONGROUND-SURVEY-AND-POLL-BUILDER-OPTIONS-20261030).
    if survey.status = 'open' and (survey.closes_at is null or survey.closes_at > pg_catalog.now()) then
      -- Reminder cadence: unanswered deliveries become reminder_due once the
      -- survey's reminder date passes, then escalated when a due reminder is
      -- still unanswered after the progress window.
      if (attention #>> '{reminder,due}')::boolean then
        update public.organization_survey_deliveries delivery
        set escalation_state = 'reminder_due', updated_at = pg_catalog.now()
        where delivery.survey_id = survey.id and delivery.engaged_at is null
          and (
            delivery.state in ('queued', 'sent', 'failed')
            -- Ended only because its email was too late or its survey was
            -- closed at the time (20261117133000): still remindable.
            or (delivery.state = 'suppressed' and delivery.last_error_code in ('skipped_stale', 'skipped_survey_closed'))
          )
          and delivery.escalation_state = 'none';
        get diagnostics step = row_count;
        marked := marked + step;
      end if;
      update public.organization_survey_deliveries delivery
      set escalation_state = 'escalated', updated_at = pg_catalog.now()
      where delivery.survey_id = survey.id and delivery.engaged_at is null
        and delivery.escalation_state = 'reminder_due'
        and delivery.updated_at <= pg_catalog.now() - pg_catalog.make_interval(days => (attention ->> 'progressStaleDays')::integer);
      get diagnostics step = row_count;
      escalated := escalated + step;

      if private.organization_feature_enabled(survey.organization_id, 'features.engagement_voice.survey_scheduled_reminders') then
        with candidates as (
          select delivery.recipient_user_id
          from public.organization_survey_deliveries delivery
          where delivery.survey_id = survey.id and delivery.engaged_at is null
            and (
              delivery.state in ('queued', 'sent', 'failed')
              or (delivery.state = 'suppressed' and delivery.last_error_code in ('skipped_stale', 'skipped_survey_closed'))
            )
            and delivery.escalation_state in ('reminder_due', 'escalated')
            -- Same producer-side opt-out as the manual Remind button
            -- (20261002021000); the lease-time payload check stays the backstop.
            and not private.engagement_email_opted_out(delivery.recipient_user_id, 'survey_reminder')
            and not exists (
              select 1 from public.engagement_delivery_outbox outbox
              where outbox.delivery_kind = 'survey_reminder' and outbox.source_id = survey.id::text
                and outbox.recipient_user_id = delivery.recipient_user_id
            )
        ), inserted as (
          insert into public.engagement_delivery_outbox (
            organization_id, recipient_user_id, delivery_kind, source_kind, source_id
          )
          select survey.organization_id, candidates.recipient_user_id, 'survey_reminder', 'survey', survey.id::text
          from candidates
          on conflict (delivery_kind, source_id, recipient_user_id) do nothing
          returning recipient_user_id
        )
        select pg_catalog.count(*)::integer into step from inserted;
        if step > 0 then
          reminders := reminders + step;
          actor := coalesce(survey.owner_user_id, survey.created_by);
          if actor is not null then
            insert into public.organization_audit_events (
              organization_id, event_type, actor_user_id, idempotency_key, metadata
            ) values (
              survey.organization_id, 'survey_reminders_queued', actor, extensions.gen_random_uuid(),
              pg_catalog.jsonb_build_object(
                'organizationId', survey.organization_id, 'surveyId', survey.id,
                'userId', actor, 'count', step, 'reasonCode', 'scheduled'
              )
            );
          end if;
        end if;
      end if;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object(
    'tasksCreated', created, 'remindersDue', marked, 'escalated', escalated, 'remindersQueued', reminders
  );
end;
end;
$function$;

create or replace function private.scoped_operation_key(p_namespace text, p_scope text, p_key uuid, p_organization_id uuid, p_actor_user_id uuid)
returns uuid language plpgsql set search_path='' as $scope_key$
begin
  if p_namespace is null or p_scope is null or p_key is null
     or (p_organization_id is null and p_actor_user_id is null) then
    raise exception 'operation scope and key required' using errcode='22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare result uuid;
begin
  insert into private.scoped_operation_keys(namespace,scope_key,request_key,organization_id,actor_user_id)
  values(p_namespace,p_scope,p_key,p_organization_id,p_actor_user_id)
  on conflict (namespace,scope_key,request_key) do nothing;
  -- A separate command sees a concurrent committed insert after ON CONFLICT
  -- waits. Replays do not UPDATE or lock another scope's mapping or product row.
  select k.storage_key into strict result from private.scoped_operation_keys k
  where k.namespace=p_namespace and k.scope_key=p_scope and k.request_key=p_key;
  return result;
end;
end;
$scope_key$;

create or replace function private.write_chapter_task_message(
  p_task_id uuid,
  p_body text,
  p_operation_id uuid,
  p_require_operation_id boolean
)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'message must be between 1 and 2000 characters'
      using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_name text;
  task_row public.chapter_tasks%rowtype;
  recipient uuid;
  inserted public.chapter_task_messages%rowtype;
begin
  select t.*
    into task_row
  from public.chapter_tasks t
  join public.member_profiles caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = t.chapter_id
  where t.id = p_task_id
  for update of t;

  if task_row.id is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;

  if caller is distinct from task_row.created_by
     and caller is distinct from task_row.assignee_id then
    raise exception 'task unavailable' using errcode = '22023';
  end if;

  if caller = task_row.assignee_id then
    recipient := task_row.created_by;
  else
    recipient := task_row.assignee_id;
  end if;

  if recipient is null or recipient = caller then
    raise exception 'task has no message recipient' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.member_profiles recipient_profile
    where recipient_profile.id = recipient
      and recipient_profile.chapter_id = task_row.chapter_id
  ) then
    raise exception 'message recipient is unavailable' using errcode = '22023';
  end if;

  -- Resolve current access and the current recipient before looking up a
  -- receipt. The task row is locked, so equal keys serialize on this task.
  if p_require_operation_id and p_operation_id is null then
    raise exception 'task reply requires an operation key' using errcode = '22023';
  end if;

  if p_operation_id is not null then
    select m.* into inserted
    from public.chapter_task_messages m
    where m.task_id = task_row.id
      and m.sender_id = caller
      and m.send_operation_id = p_operation_id;

    if found and (inserted.recipient_id is distinct from recipient
                   or inserted.chapter_id is distinct from task_row.chapter_id
                   or inserted.body is distinct from btrim(p_body)) then
      raise exception 'task reply retry does not match the original send' using errcode = '22023';
    end if;
  end if;

  if inserted.id is null then
    insert into public.chapter_task_messages (
      task_id, chapter_id, sender_id, recipient_id, body, send_operation_id
    )
    values (
      task_row.id, task_row.chapter_id, caller, recipient, btrim(p_body), p_operation_id
    )
    returning * into inserted;

    select p.full_name into caller_name
    from public.member_profiles p where p.id = caller;

    perform private.notify_member(
      recipient, 'task.message',
      pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');

    perform private.learning_journal_append('task_message', 'public.chapter_task_messages', inserted.id::text);
  end if;

  return jsonb_build_object(
    'id', inserted.id,
    'taskId', inserted.task_id,
    'chapterId', inserted.chapter_id,
    'senderId', inserted.sender_id,
    'recipientId', inserted.recipient_id,
    'body', inserted.body,
    'createdAt', inserted.created_at
  );
end;
end
$$;

-- Refresh the existing account-lifecycle review receipts of exactly the
-- definitions replaced here (private.notify_member and
-- private.redact_member_message_row are reached from triggers), without
-- creating new exceptions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and (n.nspname || '.' || p.proname, p.pronargs::integer) in (values
    ('public.apply_engagement_email_unsubscribe', 1),
    ('public.authenticate_integration_api_key', 1),
    ('public.authorize_compass_ai_failover', 3),
    ('public.backfill_compass_document_classification', 2),
    ('public.backfill_compass_document_scopes', 2),
    ('public.bot_production_mark', 4),
    ('public.claim_chapter_leadership', 1),
    ('public.claim_engagement_delivery_batch', 3),
    ('public.claim_notification_deliveries', 2),
    ('public.complete_engagement_delivery', 5),
    ('public.get_staff_onboarding_guide', 0),
    ('public.platform_announcement_request', 3),
    ('public.record_member_referral', 2),
    ('public.record_notification_delivery_results', 1),
    ('public.reject_knowledge_conversion', 3),
    ('public.release_member_ai_request', 1),
    ('public.remove_my_member_pin', 0),
    ('public.review_knowledge_conversion', 2),
    ('public.send_reward_peer_message', 3),
    ('public.set_my_member_pin', 1),
    ('public.set_platform_announcement_follow', 3),
    ('public.start_officer_conversation', 3),
    ('private.automation_definition_creation_admit', 1),
    ('private.automation_preview_admit', 2),
    ('private.casework_flag_escalations', 1),
    ('private.compass_ai_dispatch_gate', 7),
    ('private.dues_settle_stripe_checkout', 9),
    ('private.engagement_follow_up_sweep', 1),
    ('private.engagement_producer_record', 6),
    ('private.issue_new_member_starter_items', 3),
    ('private.learning_casework_journal', 4),
    ('private.learning_dispatch', 3),
    ('private.learning_journal_append', 7),
    ('private.learning_restore_intake_report', 1),
    ('private.learning_undo_automation', 2),
    ('private.message_action_admit', 0),
    ('private.mi1_w2_replace_survey_questions', 3),
    ('private.notify_member', 4),
    ('private.notify_member_event', 3),
    ('private.org_structure_write_blocks', 5),
    ('private.queue_due_welcome_steps_for', 2),
    ('private.queue_first_signin_welcome_emails', 1),
    ('private.record_staff_profile_access', 3),
    ('private.redact_member_message_row', 3),
    ('private.run_due_live_poll_transitions', 1),
    ('private.run_due_weekly_question_selections', 1),
    ('private.run_survey_operations_sweep', 1),
    ('private.scoped_operation_key', 5),
    ('private.write_chapter_task_message', 4)
   )
   and reviewed.schema_name = n.nspname
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;

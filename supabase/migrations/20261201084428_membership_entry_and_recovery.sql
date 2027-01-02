-- Membership entry and recovery.
begin;

set local lock_timeout = '5s';

-- --
-- api/invite-request.js emails the support mailbox. Its limits lived only in
-- public.submit_invite_request, which runs on the invite-request-store legal
-- path; while that path is held (and whenever the store could not run) the
-- route emailed support for every well-formed anonymous request. This adds a
-- service-only check the route runs before that email: the landing form's
-- network window, the request-an-invite per-address day cap, and a total
-- for the route, plus a service-only release of the address slot after a
-- send the provider did not accept. It stores only the same server-HMAC
-- scope digests the landing forms already keep for two days, and no request
-- content.

-- The limiter admits one more operation, the route's total; same check and
-- same limiter body as 20261119120000, plus that one operation.
alter table private.public_interest_submission_limits
  drop constraint public_interest_submission_limits_operation_check;

alter table private.public_interest_submission_limits
  add constraint public_interest_submission_limits_operation_check
  check (operation in (
    'network-15m',
    'email-interest-day',
    'stop-network-15m',
    'stop-email-day',
    'claim-network-hour',
    'claim-email-day',
    'claim-org-day',
    'claim-confirm-network-15m',
    'unsubscribe-network-15m',
    'invite-email-total-hour'
  ));

create or replace function private.consume_public_interest_submission_limit(
  p_scope_hash text,
  p_operation text,
  p_limit integer,
  p_window interval
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_row private.public_interest_submission_limits%rowtype;
  moment timestamptz := clock_timestamp();
begin
  if p_scope_hash is null
     or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_operation not in (
       'network-15m',
       'email-interest-day',
       'stop-network-15m',
       'stop-email-day',
       'claim-network-hour',
       'claim-email-day',
       'claim-org-day',
       'claim-confirm-network-15m',
       'unsubscribe-network-15m',
       'invite-email-total-hour'
     )
     or p_limit < 1
     or p_window <= interval '0 seconds' then
    raise exception 'invalid public interest rate limit' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'public-interest-rate:' || p_operation || ':' || p_scope_hash,
      509
    )
  );

  select * into current_row
  from private.public_interest_submission_limits
  where scope_hash = p_scope_hash and operation = p_operation
  for update;

  if not found then
    insert into private.public_interest_submission_limits
      (scope_hash, operation, window_started_at, request_count)
    values (p_scope_hash, p_operation, moment, 1);
    return true;
  end if;

  if current_row.window_started_at + p_window <= moment then
    update private.public_interest_submission_limits
    set window_started_at = moment, request_count = 1
    where scope_hash = p_scope_hash and operation = p_operation;
    return true;
  end if;

  if current_row.request_count >= p_limit then
    return false;
  end if;

  update private.public_interest_submission_limits
  set request_count = request_count + 1
  where scope_hash = p_scope_hash and operation = p_operation;
  return true;
end;
$$;

revoke all on function private.consume_public_interest_submission_limit(text, text, integer, interval)
  from public, anon, authenticated, service_role;

-- The check before a support email. The network window and the per-address
-- day cap are the ones submit_invite_request applies (the same operations, so
-- the counts carry over when the store is released); the total bounds what
-- every network together can send in an hour.
--
-- Every bucket is locked first, in the order submit_invite_request takes the
-- first two (network, address), then the route total; the same lock keys as
-- the limiter, so concurrent callers queue. All three are read before any is
-- charged. A full network window or a full hourly total answers 'limited'
-- for every address alike and charges nothing. Otherwise the request is
-- admitted and charges the network window and the total whatever the
-- address did before. Only a 'send' also charges the address. A capped
-- address returns 'quiet' and the route sends nothing. Both verdicts get
-- the same neutral response, independent of the provider's result.
--
-- Answers {"verdict": "limited" | "quiet" | "send"}; a send also carries
-- "window", the start of the address window it charged, which the release
-- must name.
create function public.consume_invite_request_email_limit(
  p_scope_hash text,
  p_email_scope_hash text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  total_scope_hash constant text := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to('invite-request-email-total-v1', 'UTF8')), 'hex'
  );
  moment timestamptz := clock_timestamp();
  answer jsonb;
  charged_window timestamptz;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public-interest-rate:network-15m:' || p_scope_hash, 509)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public-interest-rate:email-interest-day:' || p_email_scope_hash, 509)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public-interest-rate:invite-email-total-hour:' || total_scope_hash, 509)
  );

  if exists (
    select 1
    from private.public_interest_submission_limits as window_row
    where (window_row.scope_hash = p_scope_hash and window_row.operation = 'network-15m'
           and window_row.window_started_at + interval '15 minutes' > moment
           and window_row.request_count >= 20)
       or (window_row.scope_hash = total_scope_hash and window_row.operation = 'invite-email-total-hour'
           and window_row.window_started_at + interval '1 hour' > moment
           and window_row.request_count >= 30)
  ) then
    answer := pg_catalog.jsonb_build_object('verdict', 'limited');
  else
    -- Under the locks above none of these can refuse; if one ever does, the
    -- whole call fails and the route sends nothing. A plain exception, not
    -- 40001: PostgREST retries 40001 without limit, and a retry is not the
    -- remedy here (20261106220000).
    if not private.consume_public_interest_submission_limit(p_scope_hash, 'network-15m', 20, interval '15 minutes')
       or not private.consume_public_interest_submission_limit(total_scope_hash, 'invite-email-total-hour', 30, interval '1 hour') then
      raise exception 'invite request limit moved under its lock';
    end if;
    if exists (
      select 1
      from private.public_interest_submission_limits as window_row
      where window_row.scope_hash = p_email_scope_hash and window_row.operation = 'email-interest-day'
        and window_row.window_started_at + interval '1 day' > moment
        and window_row.request_count >= 3
    ) then
      answer := pg_catalog.jsonb_build_object('verdict', 'quiet');
    else
      if not private.consume_public_interest_submission_limit(p_email_scope_hash, 'email-interest-day', 3, interval '1 day') then
        raise exception 'invite request limit moved under its lock';
      end if;
      select window_row.window_started_at into charged_window
      from private.public_interest_submission_limits as window_row
      where window_row.scope_hash = p_email_scope_hash and window_row.operation = 'email-interest-day';
      answer := pg_catalog.jsonb_build_object('verdict', 'send', 'window', charged_window);
    end if;
  end if;

  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash, total_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return answer;
end;
$$;

revoke all on function public.consume_invite_request_email_limit(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.consume_invite_request_email_limit(text, text)
  to service_role;

comment on function public.consume_invite_request_email_limit(text, text) is
  'Service-only check before a request-an-invite support email: locks and reads the landing network window (20 per 15 minutes) and the route total (30 an hour) before charging; limited (either full) charges nothing and answers alike for every address; otherwise both are charged whatever the address did, and the per-address day cap (3) decides quiet or send, only send charging the address and naming the address window it charged. Stores only server-HMAC scope digests.';

-- After a send the provider definitely did not accept, the route gives the
-- address back the slot of the window it charged; the network and total
-- charges stay, since the provider was called. Under the same lock key as
-- the limiter, only in that exact window (a newer window after a rollover
-- is never touched), and never below one charge: a window holding only this
-- charge is removed. If this call fails the slot stays spent: fewer emails,
-- never more.
create function public.release_invite_request_email_limit(
  p_email_scope_hash text,
  p_window_started_at timestamptz
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' or p_window_started_at is null then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public-interest-rate:email-interest-day:' || p_email_scope_hash, 509)
  );
  update private.public_interest_submission_limits as window_row
  set request_count = window_row.request_count - 1
  where window_row.scope_hash = p_email_scope_hash
    and window_row.operation = 'email-interest-day'
    and window_row.window_started_at = p_window_started_at
    and window_row.request_count > 1
    and window_row.window_started_at + interval '1 day' > clock_timestamp();
  if found then
    return true;
  end if;
  -- request_count stays above zero (the table's check), so a window whose
  -- only charge was this send is removed, as if it had never been charged.
  delete from private.public_interest_submission_limits as window_row
  where window_row.scope_hash = p_email_scope_hash
    and window_row.operation = 'email-interest-day'
    and window_row.window_started_at = p_window_started_at
    and window_row.request_count = 1
    and window_row.window_started_at + interval '1 day' > clock_timestamp();
  return found;
end;
$$;

revoke all on function public.release_invite_request_email_limit(text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.release_invite_request_email_limit(text, timestamptz)
  to service_role;

comment on function public.release_invite_request_email_limit(text, timestamptz) is
  'Service-only: returns one per-address day slot after a request-an-invite support email the provider definitely did not accept, only in the exact address window that send charged, under the limiter lock, never below zero or into an ended window; network and total charges stay.';

-- BUG-UNIONGROUND-REFERRAL-RPC-CANNOT-CONFIRM-EXISTING-CREDIT-20261130 (#11086).
-- Keep the referral row private and the existing function signature and grants.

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

-- REQ-UNIONGROUND-ROSTER-IMPORT-SERVER-LOOKUP-OF-A-BATCH-BY-ITS-KEY-20261130
-- (#11103): the Imports screen stages each batch with one idempotency key.
-- When a stage reply is lost, or arrives without a
-- batch id, the client cannot tell whether the server kept that batch. This
-- read answers it from the stage receipt that stage_member_operations_import
-- stores in the same transaction as the batch: for the caller's selected
-- organization and one key it returns that batch's id, state, row count and
-- creation time; 'missing' when the receipt names a batch that no longer
-- exists; null when the server never kept a batch for that key. It reads the
-- same organization and admin check as staging, writes nothing, and never
-- returns another organization's batch or any row contents.

create function public.get_member_operations_import_batch_for_key(p_idempotency_key uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.require_member_operations_admin();
  receipt jsonb;
  found_batch public.organization_import_batches%rowtype;
begin
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  select stored.result into receipt
  from private.mi1_w2_operation_receipts stored
  where stored.organization_id = org
    and stored.operation = 'stage_member_operations_import'
    and stored.idempotency_key = p_idempotency_key;
  if not found then
    return null;
  end if;
  select batch.* into found_batch
  from public.organization_import_batches batch
  where batch.organization_id = org
    and batch.id = (receipt ->> 'id')::uuid;
  if not found then
    return pg_catalog.jsonb_build_object('id', receipt ->> 'id', 'state', 'missing');
  end if;
  return pg_catalog.jsonb_build_object(
    'id', found_batch.id,
    'state', found_batch.state,
    'rowCount', found_batch.row_count,
    'createdAt', found_batch.created_at
  );
end;
$function$;

revoke all on function public.get_member_operations_import_batch_for_key(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_member_operations_import_batch_for_key(uuid)
  to authenticated;

commit;

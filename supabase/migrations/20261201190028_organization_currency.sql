-- REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): an organization
-- bills in its own currency.
--
-- Until now every amount was US dollars: three checks refused any other
-- currency (dues_assessment_batches.currency, dues_checkout_reservations
-- .checkout_currency, private.chapter_financial_requests.currency) and the
-- Stripe settlement refused any session not in 'usd'. Now:
--   1. limits.money.currency is an organization setting (ISO 4217, upper
--      case), US dollars by default, so every existing organization and every
--      stored row keeps meaning what it meant. Its only allowed value is US
--      dollars until #11327 (money writes name their currency) opens the rest. Its allowed values are the
--      currencies whose minor unit ISO 4217 and Stripe Checkout agree on
--      (src/lib/money.js SUPPORTED_CURRENCIES; a test pins the two lists).
--      Setting it from an organization's country is #9493's work.
--   2. The three checks accept any ISO code, and a row's currency is the
--      organization's: a BEFORE INSERT trigger fills it when the writer leaves
--      it out (every writer does) and refuses a different one; no update may
--      change it. A checkout reservation takes its obligation's batch
--      currency. A chapter financial request in a currency without a minor
--      unit takes a whole amount.
--   3. The organization's currency cannot change while it has a dues batch,
--      checkout reservation or chapter financial request in another currency,
--      or any money recorded without a currency of its own (a chapter budget,
--      a budget document, member economics figures, a pay scale, a timeline
--      amount such as a payroll snapshot), and the platform default stays US
--      dollars, so stored amounts never change meaning. A transaction-scoped
--      advisory lock orders a currency change against new money rows for the
--      same organization; share locks on the currencyless tables do the same
--      for theirs.
--   4. private.dues_settle_stripe_checkout accepts any three-letter lower-case
--      session currency; it already refuses one that differs from the
--      reservation's, so a settlement is still in the currency it was billed in.
-- Amounts stay integers in the currency's minor unit (cents, or whole yen),
-- so no stored amount is rewritten.
--   5. The dues preview and issue fingerprints carry the organization's
--      currency instead of a literal 'USD' (unchanged for a US organization),
--      and issuing reads it under the shared currency lock, so a preview made
--      before a currency change no longer issues after it. The preview also
--      returns that currency, so a client whose form parsed the amount in
--      another currency refuses it instead of issuing a re-preview.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.dues_settle_stripe_checkout(uuid,text,text,text,integer,text,text,uuid,uuid)'::regprocedure)
    is distinct from '1da74d0e47494e2a60fec4a1748d2c37' then
    raise exception 'unreviewed predecessor: private.dues_settle_stripe_checkout' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.dues_fingerprint(uuid,text,text,text,text,integer,date)'::regprocedure)
    is distinct from '682ffd3e415d170bad310be8be84cf1c' then
    raise exception 'unreviewed predecessor: private.dues_fingerprint' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.issue_dues_assessment_batch(text,text,text,text,integer,date,text,text,text)'::regprocedure)
    is distinct from '509480e3838ad49a2b2dca6a86223ed1' then
    raise exception 'unreviewed predecessor: public.issue_dues_assessment_batch' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.preview_dues_assessment_batch(text,text,text,text,integer,date,text)'::regprocedure)
    is distinct from '1853128992458405835d0cd8464561b8' then
    raise exception 'unreviewed predecessor: public.preview_dues_assessment_batch' using errcode = '55000';
  end if;
  if exists (select 1 from public.platform_setting_definitions d where d.key = 'limits.money.currency') then
    raise exception 'limits.money.currency already defined' using errcode = '55000';
  end if;
end
$preflight$;

-- 1. The setting. Member-visible, so every screen can name the currency.
insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible)
values
  ('limits.money.currency', 'text', 'Billing currency',
   'The currency this organization bills dues and records chapter money in. US dollars for now: other currencies open once every money write names its currency (#11327).',
   '"USD"', null, null,
   -- Held at US dollars (the maintainers ruling, Dec 1, 2026, 9:06 PM ET): a client
   -- still parses amounts with its cached currency, so no organization may pick
   -- another until #11327 makes every money write name its currency. The
   -- triggers, guard and formatter below already handle every currency in
   -- src/lib/money.js SUPPORTED_CURRENCIES.
   array['USD'],
   120, 'general', true);

-- The platform default is the currency of every organization without its own
-- value, including every stored row today; it stays US dollars.
alter table public.platform_setting_definitions
  add constraint platform_setting_definitions_money_currency_default
  check (key <> 'limits.money.currency' or default_value = '"USD"'::jsonb);

create function private.organization_currency(p_organization_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_currency text;
begin
  v_currency := pg_catalog.upper(private.organization_setting_text(p_organization_id, 'limits.money.currency'));
  if v_currency is null or v_currency !~ '^[A-Z]{3}$' then
    raise exception 'organization currency unavailable' using errcode = '55000';
  end if;
  return v_currency;
end;
$function$;
comment on function private.organization_currency(uuid) is
  'REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): the organization''s ISO 4217 currency (limits.money.currency, upper case; USD by default).';
revoke all on function private.organization_currency(uuid) from public, anon, authenticated, service_role;

-- Digits after the decimal point in the currency's minor unit. The allowed
-- list has three currencies without one; every other has two.
create function private.currency_minor_digits(p_currency text)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select case when p_currency in ('JPY', 'KRW', 'CLP') then 0 else 2 end
$function$;
revoke all on function private.currency_minor_digits(text) from public, anon, authenticated, service_role;

-- 2. The three checks accept the organization's currency; the triggers below
-- supply it, so the columns lose their US-dollar defaults.
alter table public.dues_assessment_batches
  drop constraint dues_assessment_batches_currency_check,
  add constraint dues_assessment_batches_currency_check check (currency ~ '^[A-Z]{3}$'),
  alter column currency drop default;
alter table public.dues_checkout_reservations
  drop constraint dues_checkout_reservations_checkout_currency_check,
  add constraint dues_checkout_reservations_checkout_currency_check check (checkout_currency ~ '^[a-z]{3}$'),
  alter column checkout_currency drop default;
alter table private.chapter_financial_requests
  drop constraint chapter_financial_requests_currency_check,
  add constraint chapter_financial_requests_currency_check check (currency ~ '^[A-Z]{3}$'),
  alter column currency drop default;

-- A money row takes the organization's currency. The shared advisory lock
-- waits for a currency change in flight for the same organization, and the
-- currency is read after it, so a row never lands in a currency the change is
-- replacing.
create function private.dues_batch_currency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expected text;
begin
  -- The case-graph gate first, as every money writer takes it, then the currency lock.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if tg_op = 'UPDATE' then
    if new.currency is distinct from old.currency then
      raise exception 'dues currency cannot change' using errcode = '22023';
    end if;
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || new.organization_id::text, 0));
  v_expected := private.organization_currency(new.organization_id);
  if new.currency is null then
    new.currency := v_expected;
  elsif new.currency is distinct from v_expected then
    raise exception 'dues currency must be the organization currency' using errcode = '22023';
  end if;
  return new;
end;
$function$;
comment on function private.dues_batch_currency() is
  'REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): BEFORE INSERT OR UPDATE OF currency on public.dues_assessment_batches. Fills the organization''s currency when the writer leaves it out, refuses another, and refuses a change.';
revoke all on function private.dues_batch_currency() from public, anon, authenticated, service_role;
create trigger b20_dues_batch_currency
  before insert or update of currency on public.dues_assessment_batches
  for each row execute function private.dues_batch_currency();

create function private.dues_checkout_currency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expected text;
begin
  -- The case-graph gate first, as every money writer takes it, then the currency lock.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if tg_op = 'UPDATE' then
    if new.checkout_currency is distinct from old.checkout_currency then
      raise exception 'dues checkout currency cannot change' using errcode = '22023';
    end if;
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || new.organization_id::text, 0));
  -- The currency the obligation was billed in; Stripe takes the lower-case code.
  select pg_catalog.lower(batch.currency) into v_expected
  from public.dues_obligations obligation
  join public.dues_assessment_batches batch
    on batch.organization_id = obligation.organization_id and batch.id = obligation.batch_id
  where obligation.organization_id = new.organization_id and obligation.id = new.obligation_id;
  if v_expected is null then
    raise exception 'dues obligation unavailable' using errcode = '42501';
  end if;
  if new.checkout_currency is null then
    new.checkout_currency := v_expected;
  elsif new.checkout_currency is distinct from v_expected then
    raise exception 'dues checkout currency must be the obligation currency' using errcode = '22023';
  end if;
  return new;
end;
$function$;
comment on function private.dues_checkout_currency() is
  'REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): BEFORE INSERT OR UPDATE OF checkout_currency on public.dues_checkout_reservations. Fills the lower-case currency of the obligation''s batch, refuses another, and refuses a change.';
revoke all on function private.dues_checkout_currency() from public, anon, authenticated, service_role;
create trigger b20_dues_checkout_currency
  before insert or update of checkout_currency on public.dues_checkout_reservations
  for each row execute function private.dues_checkout_currency();

create function private.chapter_financial_request_currency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expected text;
begin
  -- The case-graph gate first, as every money writer takes it, then the currency lock.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if tg_op = 'UPDATE' then
    if new.currency is distinct from old.currency then
      raise exception 'financial request currency cannot change' using errcode = '22023';
    end if;
    return new;
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || new.organization_id::text, 0));
  v_expected := private.organization_currency(new.organization_id);
  if new.currency is null then
    new.currency := v_expected;
  elsif new.currency is distinct from v_expected then
    raise exception 'invalid financial request' using errcode = '22023';
  end if;
  -- A currency without a minor unit (yen) takes a whole amount.
  if new.amount is not null and new.amount <> pg_catalog.round(new.amount, private.currency_minor_digits(new.currency)) then
    raise exception 'invalid financial request' using errcode = '22023';
  end if;
  return new;
end;
$function$;
comment on function private.chapter_financial_request_currency() is
  'REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): BEFORE INSERT OR UPDATE OF currency on private.chapter_financial_requests. Fills the organization''s currency, refuses another or an amount finer than its minor unit, and refuses a change.';
revoke all on function private.chapter_financial_request_currency() from public, anon, authenticated, service_role;
create trigger b20_chapter_financial_request_currency
  before insert or update of currency on private.chapter_financial_requests
  for each row execute function private.chapter_financial_request_currency();

-- 3. The organization's currency cannot change while money in another
-- currency exists, or while money without a currency of its own exists at all
-- (it was recorded in the current currency). The exclusive advisory lock
-- waits for dues and request rows in flight and holds new ones until this
-- change commits or rolls back; share locks do the same for the currencyless
-- tables, whose writers take no currency lock.
create function private.organization_currency_change_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_organization uuid;
  v_current text;
  v_next text;
begin
  -- The case-graph gate first, as every money writer takes it, then the currency lock.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (tg_op = 'DELETE' or new.setting_key is distinct from 'limits.money.currency')
     and (tg_op = 'INSERT' or old.setting_key is distinct from 'limits.money.currency') then
    return coalesce(new, old);
  end if;
  -- A currency row keeps its key and organization; an update that changes
  -- neither nor the value (a cleared updated_by) changes nothing.
  if tg_op = 'UPDATE' then
    if (new.setting_key, new.organization_id) is distinct from (old.setting_key, old.organization_id) then
      raise exception 'organization currency in use' using errcode = '55000';
    end if;
    if new.value is not distinct from old.value then
      return new;
    end if;
  end if;
  v_organization := coalesce(new.organization_id, old.organization_id);
  -- An organization being deleted takes its settings and money with it.
  if tg_op = 'DELETE' and not exists (select 1 from public.organizations o where o.id = v_organization) then
    return old;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-currency:' || v_organization::text, 0));
  if tg_op = 'DELETE' then
    -- With no organization the reader returns the setting's default.
    v_next := pg_catalog.upper(private.organization_setting_effective(null, 'limits.money.currency', 'text') #>> '{}');
  else
    v_next := pg_catalog.upper(new.value #>> '{}');
  end if;
  if exists (select 1 from public.dues_assessment_batches b where b.organization_id = v_organization and b.currency is distinct from v_next)
     or exists (select 1 from public.dues_checkout_reservations r where r.organization_id = v_organization and pg_catalog.upper(r.checkout_currency) is distinct from v_next)
     or exists (select 1 from private.chapter_financial_requests f where f.organization_id = v_organization and f.currency is distinct from v_next) then
    raise exception 'organization currency in use' using errcode = '55000';
  end if;
  -- Money stored without a currency reads in the organization's current one.
  v_current := private.organization_currency(v_organization);
  if v_next is distinct from v_current then
    lock table private.chapter_budgets, private.chapter_financial_documents, private.content_member_economics_items,
      public.pay_scale_steps, public.organization_timeline_events in share mode;
    if exists (select 1 from private.chapter_budgets b where b.organization_id = v_organization)
       or exists (select 1 from private.chapter_financial_documents d where d.organization_id = v_organization and d.kind = 'budget')
       or exists (select 1 from private.content_member_economics_items i where i.organization_id = v_organization)
       or exists (select 1 from public.pay_scale_steps p where p.organization_id = v_organization)
       or exists (select 1 from public.organization_timeline_events e where e.organization_id = v_organization and e.amount_cents is not null) then
      raise exception 'organization currency in use' using errcode = '55000';
    end if;
  end if;
  return coalesce(new, old);
end;
$function$;
comment on function private.organization_currency_change_guard() is
  'REQ-UNIONGROUND-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): BEFORE INSERT OR UPDATE OR DELETE on public.organization_setting_values. Refuses a limits.money.currency value (or its reset to the default) while the organization has a dues batch, checkout reservation or chapter financial request in another currency, or any money stored without a currency (chapter budgets, budget documents, member economics items, pay scale steps, timeline amounts).';
revoke all on function private.organization_currency_change_guard() from public, anon, authenticated, service_role;
create trigger b20_organization_currency_change_guard
  before insert or update or delete on public.organization_setting_values
  for each row execute function private.organization_currency_change_guard();

-- 4. Settlement in the reservation's currency: any three-letter lower-case
-- session currency passes the shape check; the reservation comparison below it
-- (checkout_currency is distinct from p_currency) keeps it to the one billed.
-- Nothing else in the body changes.
CREATE OR REPLACE FUNCTION private.dues_settle_stripe_checkout(p_reservation_id uuid, p_stripe_session_id text, p_payment_intent text, p_payment_status text, p_amount_total integer, p_currency text, p_connected_account_id text, p_client_reference_id uuid, p_metadata_reservation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reservation public.dues_checkout_reservations%rowtype;
  obligation public.dues_obligations%rowtype;
  existing public.dues_ledger_events%rowtype;
  receipt text;
  balance integer;
  reference text := 'stripe-session:' || p_stripe_session_id;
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
  receipt := private.dues_receipt_number(reservation.organization_id, (select private.eastern_day()));
  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, payment_method, external_reference, receipt_number,
    idempotency_key, created_by
  ) values (
    reservation.organization_id, reservation.obligation_id, 'payment',
    -- fixed-zone: unchanged from 20261113145000; #9446 moves the dues day to the group's zone.
    reservation.reserved_cents, (select private.eastern_day()), 'Stripe Checkout settlement',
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

-- 5. The dues preview and issue fingerprints carry the organization's
-- currency (a US organization's fingerprint is unchanged). Nothing else in
-- either body changes.
CREATE OR REPLACE FUNCTION private.dues_fingerprint(p_organization_id uuid, p_title text, p_description text, p_scope_kind text, p_chapter_id text, p_amount_cents integer, p_due_on date)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with eligible as materialized (
    select subject.id
    from public.dues_member_subjects subject
    join public.organization_memberships membership
      on membership.organization_id = subject.organization_id
     and membership.user_id = subject.user_id
     and membership.status = 'active'
    where subject.organization_id = p_organization_id
      and (
        p_scope_kind = 'organization'
        or exists (
          select 1
          from public.member_chapter_memberships chapter_membership
          join public.chapters chapter
            on chapter.id = chapter_membership.chapter_id
           and chapter.organization_id = subject.organization_id
          where chapter_membership.user_id = membership.user_id
            and chapter_membership.status = 'active'
            and chapter_membership.chapter_id = p_chapter_id
        )
      )
    order by subject.id
  )
  select pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'organizationId', p_organization_id,
          'title', p_title,
          'description', p_description,
          'scopeKind', p_scope_kind,
          'chapterId', p_chapter_id,
          'memberSubjectIds', coalesce((select pg_catalog.jsonb_agg(id) from eligible), '[]'::jsonb),
          'amountCents', p_amount_cents,
          'dueOn', p_due_on,
          'currency', private.organization_currency(p_organization_id),
          'kind', 'assessment',
          'reminderPolicy', 'monthly-overdue-v1'
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  )
$function$;

CREATE OR REPLACE FUNCTION public.issue_dues_assessment_batch(p_title text, p_description text, p_scope_kind text, p_chapter_id text, p_amount_cents integer, p_due_on date, p_preview_fingerprint text, p_idempotency_key text, p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  normalized_title text := nullif(pg_catalog.btrim(pg_catalog.normalize(p_title)), '');
  normalized_description text := nullif(pg_catalog.btrim(pg_catalog.normalize(coalesce(p_description, ''))), '');
  existing public.dues_assessment_batches%rowtype;
  created public.dues_assessment_batches%rowtype;
  subject_ids uuid[];
  fingerprint text;
  eligible_count integer;
begin
  perform private.dues_validate_idempotency_key(p_idempotency_key);
  if normalized_title is null or pg_catalog.char_length(normalized_title) > 160
     or (normalized_description is not null and pg_catalog.char_length(normalized_description) > 4000)
     or p_scope_kind not in ('organization', 'chapter')
     or p_amount_cents is null or p_amount_cents <= 0
     or p_due_on is null
     or p_preview_fingerprint !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid dues assessment' using errcode = '22023';
  end if;
  if (p_scope_kind = 'organization' and p_chapter_id is not null)
     or (p_scope_kind = 'chapter' and not exists (
       select 1 from public.chapters chapter
       where chapter.organization_id = org and chapter.id = p_chapter_id
     )) then
    raise exception 'dues chapter scope invalid' using errcode = '22023';
  end if;

  select * into existing
  from public.dues_assessment_batches batch
  where batch.organization_id = org and batch.idempotency_key = p_idempotency_key
  for update;
  if found then
    if existing.title is distinct from normalized_title
       or existing.description is distinct from normalized_description
       or existing.scope_kind is distinct from p_scope_kind
       or existing.chapter_id is distinct from p_chapter_id
       or existing.amount_cents is distinct from p_amount_cents
       or existing.due_on is distinct from p_due_on
       or existing.eligibility_fingerprint is distinct from p_preview_fingerprint then
      raise exception 'dues idempotency payload mismatch' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'issued', true, 'idempotent', true);
  end if;

  -- One MATERIALIZED membership snapshot drives both the fingerprint and the
  -- INSERT fanout. It is never rebuilt in a second visible query.
  with eligible as materialized (
    select subject.id
    from public.dues_member_subjects subject
    join public.organization_memberships membership
      on membership.organization_id = subject.organization_id
     and membership.user_id = subject.user_id
     and membership.status = 'active'
    where subject.organization_id = org
      and (
        p_scope_kind = 'organization'
        or exists (
          select 1
          from public.member_chapter_memberships chapter_membership
          join public.chapters chapter
            on chapter.id = chapter_membership.chapter_id
           and chapter.organization_id = subject.organization_id
          where chapter_membership.user_id = membership.user_id
            and chapter_membership.status = 'active'
            and chapter_membership.chapter_id = p_chapter_id
        )
      )
    order by subject.id
  )
  select coalesce(array_agg(id), array[]::uuid[]) into subject_ids from eligible;
  eligible_count := cardinality(subject_ids);
  if eligible_count = 0 then
    raise exception 'dues assessment has no eligible members' using errcode = '22023';
  end if;
  -- #9495: the currency the preview approved is part of the fingerprint. It is
  -- read under the organization's shared currency lock, which the batch
  -- trigger takes again, so no currency change lands between this check and
  -- the insert.
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || org::text, 0));
  fingerprint := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'organizationId', org,
      'title', normalized_title,
      'description', normalized_description,
      'scopeKind', p_scope_kind,
      'chapterId', p_chapter_id,
      'memberSubjectIds', pg_catalog.to_jsonb(subject_ids),
      'amountCents', p_amount_cents,
      'dueOn', p_due_on,
      'currency', private.organization_currency(org),
      'kind', 'assessment',
      'reminderPolicy', 'monthly-overdue-v1'
    )::text, 'UTF8'), 'sha256'), 'hex'
  );
  if fingerprint is distinct from p_preview_fingerprint then
    raise exception 'dues assessment preview changed' using errcode = 'PT409';
  end if;

  insert into public.dues_assessment_batches (
    organization_id, chapter_id, title, description, scope_kind, amount_cents,
    due_on, eligibility_fingerprint, idempotency_key, created_by
  ) values (
    org, p_chapter_id, normalized_title, normalized_description, p_scope_kind, p_amount_cents,
    p_due_on, fingerprint, p_idempotency_key, (select auth.uid())
  ) on conflict (organization_id, idempotency_key) do nothing
  returning * into created;
  if created.id is null then
    select * into existing
    from public.dues_assessment_batches batch
    where batch.organization_id = org and batch.idempotency_key = p_idempotency_key
    for update;
    if existing.id is null
       or existing.title is distinct from normalized_title
       or existing.description is distinct from normalized_description
       or existing.scope_kind is distinct from p_scope_kind
       or existing.chapter_id is distinct from p_chapter_id
       or existing.amount_cents is distinct from p_amount_cents
       or existing.due_on is distinct from p_due_on
       or existing.eligibility_fingerprint is distinct from p_preview_fingerprint then
      raise exception 'dues idempotency payload mismatch' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'issued', true, 'idempotent', true);
  end if;

  insert into public.dues_obligations (
    organization_id, batch_id, member_subject_id, chapter_id, issued_cents, due_on
  )
  select org, created.id, subject_id, p_chapter_id, p_amount_cents, p_due_on
  from unnest(subject_ids) as subject_id;

  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, idempotency_key, created_by
  )
  select obligation.organization_id, obligation.id, 'assessment', obligation.issued_cents,
    p_due_on, normalized_title, 'dues-assessment:' || created.id::text || ':' || obligation.id::text,
    (select auth.uid())
  from public.dues_obligations obligation
  where obligation.organization_id = org and obligation.batch_id = created.id;

  perform private.mi1_write_tenant_audit(org, 'dues_assessment_issued', pg_catalog.jsonb_build_object(
    'batchId', created.id, 'scopeKind', p_scope_kind, 'eligibleCount', eligible_count, 'amountCents', p_amount_cents
  ));
  return pg_catalog.jsonb_build_object(
    'id', created.id, 'issued', true, 'idempotent', false,
    'eligibleCount', eligible_count, 'totalCents', eligible_count * p_amount_cents
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.preview_dues_assessment_batch(p_title text, p_description text, p_scope_kind text, p_chapter_id text, p_amount_cents integer, p_due_on date, p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  normalized_title text := nullif(pg_catalog.btrim(pg_catalog.normalize(p_title)), '');
  normalized_description text := nullif(pg_catalog.btrim(pg_catalog.normalize(coalesce(p_description, ''))), '');
  eligible_count integer;
  fingerprint text;
begin
  if normalized_title is null or pg_catalog.char_length(normalized_title) > 160
     or (normalized_description is not null and pg_catalog.char_length(normalized_description) > 4000)
     or p_scope_kind not in ('organization', 'chapter')
     or p_amount_cents is null or p_amount_cents <= 0
     or p_due_on is null then
    raise exception 'invalid dues assessment preview' using errcode = '22023';
  end if;
  if (p_scope_kind = 'organization' and p_chapter_id is not null)
     or (p_scope_kind = 'chapter' and not exists (
       select 1 from public.chapters chapter
       where chapter.organization_id = org and chapter.id = p_chapter_id
     )) then
    raise exception 'dues chapter scope invalid' using errcode = '22023';
  end if;
  if exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = org
      and membership.status = 'active'
      and not exists (
        select 1 from public.dues_member_subjects subject
        where subject.organization_id = membership.organization_id
          and subject.user_id = membership.user_id
      )
  ) then
    raise exception 'dues subject provisioning incomplete' using errcode = '55000';
  end if;
  select count(*) into eligible_count
  from public.dues_member_subjects subject
  join public.organization_memberships membership
    on membership.organization_id = subject.organization_id
   and membership.user_id = subject.user_id
   and membership.status = 'active'
  where subject.organization_id = org
    and (
      p_scope_kind = 'organization'
      or exists (
        select 1
        from public.member_chapter_memberships chapter_membership
        join public.chapters chapter
          on chapter.id = chapter_membership.chapter_id
         and chapter.organization_id = subject.organization_id
        where chapter_membership.user_id = membership.user_id
          and chapter_membership.status = 'active'
          and chapter_membership.chapter_id = p_chapter_id
      )
    );
  -- #9495: the preview names the currency its fingerprint carries, read under
  -- the shared currency lock so the two agree; a client whose form parsed the
  -- amount in another currency refuses the preview.
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || org::text, 0));
  fingerprint := private.dues_fingerprint(
    org, normalized_title, normalized_description, p_scope_kind, p_chapter_id, p_amount_cents, p_due_on
  );
  return pg_catalog.jsonb_build_object(
    'eligibleCount', eligible_count,
    'excludedCount', 0,
    'totalCents', eligible_count * p_amount_cents,
    'fingerprint', fingerprint,
    'currency', private.organization_currency(org)
  );
end;
end;
$function$;

-- The account-lifecycle trigger review follows the changed settlement function
-- and every new trigger and function a lifecycle trigger reaches.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where (surface.kind = 'function' and pg_catalog.split_part(surface.object_name, '(', 1) in (
        'dues_settle_stripe_checkout', 'organization_currency', 'currency_minor_digits', 'dues_batch_currency',
        'dues_checkout_currency', 'chapter_financial_request_currency', 'organization_currency_change_guard',
        'dues_fingerprint', 'issue_dues_assessment_batch', 'preview_dues_assessment_batch'))
   or (surface.kind = 'trigger' and surface.object_name in (
        'b20_dues_batch_currency', 'b20_dues_checkout_currency', 'b20_chapter_financial_request_currency',
        'b20_organization_currency_change_guard'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

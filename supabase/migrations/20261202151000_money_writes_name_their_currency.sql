-- REQ-UNIONGROUND-MONEY-WRITES-NAME-THEIR-CURRENCY-20261201 (#11327), part 1:
-- every money write names the currency its amount was parsed in.
--
-- #11278 (#9495) made currency an organization setting, held at US dollars.
-- A client parses a typed amount into minor units with the currency in its
-- cached member configuration, and until now the server stored the integer
-- without knowing which currency that was. A client still holding an old
-- currency could therefore store an amount at the wrong scale.
--
-- Each write below gains a trailing `p_currency text default null`, the ISO
-- code the client parsed in. private.money_currency_require compares it with
-- the organization's currency under the shared currency lock and refuses a
-- mismatch (22023 'money currency mismatch'). A missing currency counts as
-- US dollars, which every client built before this change assumes, so those
-- clients keep working while an organization bills in US dollars and are
-- refused when it does not.
--
-- Unit rules ride the same check: a budget line takes the currency's own
-- smallest unit, a pay-scale rate in a currency without a minor unit is whole
-- units (pay math keeps hundredths), and member economics pay steps are whole
-- minor units. Opening the setting to other currencies is part 2 (#11327).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.preview_dues_assessment_batch(text,text,text,text,integer,date,text)'::regprocedure)
    is distinct from '8868179d2a1d7917ff158beb7e4d66e1' then
    raise exception 'unreviewed predecessor: public.preview_dues_assessment_batch' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.issue_dues_assessment_batch(text,text,text,text,integer,date,text,text,text)'::regprocedure)
    is distinct from 'f2db49eb39c772dc2aed8e79b40c9315' then
    raise exception 'unreviewed predecessor: public.issue_dues_assessment_batch' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.record_dues_manual_payment(uuid,integer,date,text,text,text,text,text)'::regprocedure)
    is distinct from 'efbc7987c6d047e3745c91da1e33d0dd' then
    raise exception 'unreviewed predecessor: public.record_dues_manual_payment' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.apply_dues_credit_event(uuid,text,integer,text,text,text)'::regprocedure)
    is distinct from 'f1f1dd7c9be3972952d30e8d621c2823' then
    raise exception 'unreviewed predecessor: public.apply_dues_credit_event' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.save_organization_timeline_event(text,uuid,text,text,text,text,date,date,bigint,text,text,date)'::regprocedure)
    is distinct from '1297bdcef308c6dd3c97763f239eed63' then
    raise exception 'unreviewed predecessor: public.save_organization_timeline_event' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.import_organization_structure(text,jsonb,boolean)'::regprocedure)
    is distinct from 'a621ed04d421f6ace9e7835fccda31d9' then
    raise exception 'unreviewed predecessor: public.import_organization_structure' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb)'::regprocedure)
    is distinct from 'fda3ed6df261c932d447c45879ff26c8' then
    raise exception 'unreviewed predecessor: public.save_chapter_budget' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.submit_chapter_financial_request(uuid,text,uuid,text,text,text,numeric)'::regprocedure)
    is distinct from 'c4c1124232665e2bacfa39a50198a5d9' then
    raise exception 'unreviewed predecessor: public.submit_chapter_financial_request' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.upsert_pay_scale_step(uuid,text,date,integer,integer)'::regprocedure)
    is distinct from '123eeb0d59ebd334e8fd4631b946e0e7' then
    raise exception 'unreviewed predecessor: public.upsert_pay_scale_step' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.import_member_economics_items(jsonb,uuid)'::regprocedure)
    is distinct from '0aba540c8c4bf7ec6df7522059f8afbd' then
    raise exception 'unreviewed predecessor: public.import_member_economics_items' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.money_currency_require(uuid,text)') is not null then
    raise exception 'private.money_currency_require already exists' using errcode = '55000';
  end if;
end
$preflight$;

-- The one check every money write makes.
create function private.money_currency_require(p_organization uuid, p_currency text)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expected text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('organization-currency:' || p_organization::text, 0));
  v_expected := private.organization_currency(p_organization);
  if pg_catalog.upper(coalesce(nullif(pg_catalog.btrim(p_currency), ''), 'USD')) is distinct from v_expected then
    raise exception 'money currency mismatch' using errcode = '22023';
  end if;
  return private.currency_minor_digits(v_expected);
end;
$function$;
comment on function private.money_currency_require(uuid, text) is
  'REQ-UNIONGROUND-MONEY-WRITES-NAME-THEIR-CURRENCY-20261201 (#11327): under the organization''s shared currency lock, refuses a money write whose currency (null = USD) is not the organization''s; returns that currency''s minor digits.';
revoke all on function private.money_currency_require(uuid, text) from public, anon, authenticated, service_role;

drop function public.preview_dues_assessment_batch(text,text,text,text,integer,date,text);
CREATE FUNCTION public.preview_dues_assessment_batch(p_title text, p_description text, p_scope_kind text, p_chapter_id text, p_amount_cents integer, p_due_on date, p_selected_hat text, p_currency text DEFAULT NULL)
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
  -- #11327: the amount was parsed in this currency.
  perform private.money_currency_require(org, p_currency);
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
revoke all on function public.preview_dues_assessment_batch(text,text,text,text,integer,date,text, text) from public, anon, authenticated, service_role;
grant execute on function public.preview_dues_assessment_batch(text,text,text,text,integer,date,text, text) to authenticated;

drop function public.issue_dues_assessment_batch(text,text,text,text,integer,date,text,text,text);
CREATE FUNCTION public.issue_dues_assessment_batch(p_title text, p_description text, p_scope_kind text, p_chapter_id text, p_amount_cents integer, p_due_on date, p_preview_fingerprint text, p_idempotency_key text, p_selected_hat text, p_currency text DEFAULT NULL)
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
  -- #11327: the amount was parsed in this currency. A replayed key has
  -- already returned its stored batch above.
  perform private.money_currency_require(org, p_currency);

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
revoke all on function public.issue_dues_assessment_batch(text,text,text,text,integer,date,text,text,text, text) from public, anon, authenticated, service_role;
grant execute on function public.issue_dues_assessment_batch(text,text,text,text,integer,date,text,text,text, text) to authenticated;

drop function public.record_dues_manual_payment(uuid,integer,date,text,text,text,text,text);
CREATE FUNCTION public.record_dues_manual_payment(p_obligation_id uuid, p_amount_cents integer, p_paid_on date, p_payment_method text, p_reason text, p_external_reference text, p_idempotency_key text, p_selected_hat text, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  obligation public.dues_obligations%rowtype;
  existing public.dues_ledger_events%rowtype;
  balance integer;
  receipt text;
begin
  perform private.dues_validate_idempotency_key(p_idempotency_key);
  if p_amount_cents is null or p_amount_cents <= 0 or p_paid_on is null
     or p_payment_method not in ('manual_cash', 'manual_check', 'manual_other')
     or nullif(pg_catalog.btrim(coalesce(p_reason, '')), '') is null
     or pg_catalog.char_length(pg_catalog.btrim(p_reason)) > 500 then
    raise exception 'invalid manual dues payment' using errcode = '22023';
  end if;
  select * into existing
  from public.dues_ledger_events event
  where event.organization_id = org and event.idempotency_key = p_idempotency_key
  for update;
  if found then
    if existing.event_kind <> 'payment' or existing.obligation_id <> p_obligation_id
       or existing.amount_cents <> p_amount_cents
       or existing.effective_on <> p_paid_on
       or existing.payment_method <> p_payment_method
       or existing.reason <> pg_catalog.btrim(p_reason)
       or existing.external_reference is distinct from
         nullif(pg_catalog.btrim(coalesce(p_external_reference, '')), '') then
      raise exception 'dues idempotency payload mismatch' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'receiptNumber', existing.receipt_number, 'idempotent', true);
  end if;
  -- #11327: the amount was parsed in this currency. A replayed key has
  -- already returned its stored payment above.
  perform private.money_currency_require(org, p_currency);
  select * into obligation
  from public.dues_obligations row
  where row.organization_id = org and row.id = p_obligation_id
  for update;
  if not found then
    raise exception 'dues obligation not found' using errcode = '42501';
  end if;
  balance := private.dues_balance_cents(org, obligation.id);
  if p_amount_cents > balance then
    raise exception 'dues overpayment rejected' using errcode = '22023';
  end if;
  receipt := private.dues_receipt_number(org, p_paid_on);
  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, payment_method, external_reference, receipt_number, idempotency_key, created_by
  ) values (
    org, obligation.id, 'payment', p_amount_cents, p_paid_on,
    pg_catalog.btrim(p_reason), p_payment_method, nullif(pg_catalog.btrim(coalesce(p_external_reference, '')), ''),
    receipt, p_idempotency_key, (select auth.uid())
  ) returning * into existing;
  perform private.mi1_write_tenant_audit(org, 'dues_manual_payment_recorded', pg_catalog.jsonb_build_object(
    'obligationId', obligation.id, 'amountCents', p_amount_cents, 'receiptNumber', receipt
  ));
  return pg_catalog.jsonb_build_object('id', existing.id, 'receiptNumber', receipt, 'idempotent', false);
end;
end;
$function$;
revoke all on function public.record_dues_manual_payment(uuid,integer,date,text,text,text,text,text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_dues_manual_payment(uuid,integer,date,text,text,text,text,text, text) to authenticated;

drop function public.apply_dues_credit_event(uuid,text,integer,text,text,text);
CREATE FUNCTION public.apply_dues_credit_event(p_obligation_id uuid, p_event_kind text, p_amount_cents integer, p_reason text, p_idempotency_key text, p_selected_hat text, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.dues_require_financial_hat(p_selected_hat);
  obligation public.dues_obligations%rowtype;
  existing public.dues_ledger_events%rowtype;
  balance integer;
begin
  perform private.dues_validate_idempotency_key(p_idempotency_key);
  if p_event_kind not in ('waiver', 'credit_adjustment', 'debit_adjustment')
     or p_amount_cents is null or p_amount_cents <= 0
     or nullif(pg_catalog.btrim(coalesce(p_reason, '')), '') is null
     or pg_catalog.char_length(pg_catalog.btrim(p_reason)) > 500 then
    raise exception 'invalid dues credit event' using errcode = '22023';
  end if;
  select * into existing
  from public.dues_ledger_events event
  where event.organization_id = org and event.idempotency_key = p_idempotency_key
  for update;
  if found then
    if existing.event_kind <> p_event_kind or existing.obligation_id <> p_obligation_id
       or existing.amount_cents <> p_amount_cents
       -- fixed-zone: unchanged from the live body; #9446 moves the dues day to the group's zone.
       or existing.effective_on <> (select private.eastern_day())
       or existing.reason <> pg_catalog.btrim(p_reason) then
      raise exception 'dues idempotency payload mismatch' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'idempotent', true);
  end if;
  -- #11327: the amount was parsed in this currency. A replayed key has
  -- already returned its stored event above.
  perform private.money_currency_require(org, p_currency);
  select * into obligation
  from public.dues_obligations row
  where row.organization_id = org and row.id = p_obligation_id
  for update;
  if not found then
    raise exception 'dues obligation not found' using errcode = '42501';
  end if;
  balance := private.dues_balance_cents(org, obligation.id);
  if p_event_kind in ('waiver', 'credit_adjustment') and p_amount_cents > balance then
    raise exception 'dues credit exceeds balance' using errcode = '22023';
  end if;
  insert into public.dues_ledger_events (
    organization_id, obligation_id, event_kind, amount_cents, effective_on,
    reason, idempotency_key, created_by
  ) values (
    -- fixed-zone: unchanged from the live body; #9446 moves the dues day to the group's zone.
    org, obligation.id, p_event_kind, p_amount_cents, (select private.eastern_day()),
    pg_catalog.btrim(p_reason), p_idempotency_key, (select auth.uid())
  ) returning * into existing;
  perform private.mi1_write_tenant_audit(org, 'dues_credit_event_applied', pg_catalog.jsonb_build_object(
    'obligationId', obligation.id, 'eventKind', p_event_kind, 'amountCents', p_amount_cents
  ));
  return pg_catalog.jsonb_build_object('id', existing.id, 'idempotent', false);
end;
end;
$function$;
revoke all on function public.apply_dues_credit_event(uuid,text,integer,text,text,text, text) from public, anon, authenticated, service_role;
grant execute on function public.apply_dues_credit_event(uuid,text,integer,text,text,text, text) to authenticated;

drop function public.save_organization_timeline_event(text,uuid,text,text,text,text,date,date,bigint,text,text,date);
CREATE FUNCTION public.save_organization_timeline_event(p_selected_hat text, p_id uuid, p_chapter_id text, p_event_kind text, p_title text, p_detail text, p_effective_on date, p_ended_on date, p_amount_cents bigint, p_amount_basis text, p_source_label text, p_source_as_of date, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_selected_organization();
  caller uuid := (select auth.uid());
  record_id uuid := coalesce(p_id, extensions.gen_random_uuid());
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if p_selected_hat not in ('advisor', 'admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat]) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #11327: an amount was parsed in this currency (a leadership term has none).
  if p_amount_cents is not null then
    perform private.money_currency_require(org, p_currency);
  end if;
  if p_event_kind not in ('leadership_term', 'payroll_snapshot')
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 180
     or p_effective_on is null or (p_ended_on is not null and p_ended_on < p_effective_on)
     or (p_amount_cents is not null and p_amount_cents not between 0 and 1000000000000000) then
    raise exception 'invalid timeline event' using errcode = '22023';
  end if;
  if p_event_kind = 'payroll_snapshot' and (
    p_amount_cents is null
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_amount_basis, ''))) not between 1 and 80
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_source_label, ''))) not between 1 and 180
    or p_source_as_of is null
  ) then raise exception 'payroll source is required' using errcode = '22023'; end if;
  if p_chapter_id is not null and not exists (
    select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = org
  ) then raise exception 'invalid chapter' using errcode = '22023'; end if;
  if p_id is not null and not exists (
    select 1 from public.organization_timeline_events e where e.id = p_id and e.organization_id = org
  ) then raise exception 'timeline event not found' using errcode = 'P0002'; end if;
  insert into public.organization_timeline_events (
    id, organization_id, chapter_id, event_kind, title, detail, effective_on,
    ended_on, amount_cents, amount_basis, source_label, source_as_of,
    created_by, updated_by
  ) values (
    record_id, org, p_chapter_id, p_event_kind, pg_catalog.btrim(p_title),
    nullif(pg_catalog.btrim(coalesce(p_detail, '')), ''), p_effective_on, p_ended_on,
    p_amount_cents, nullif(pg_catalog.btrim(coalesce(p_amount_basis, '')), ''),
    nullif(pg_catalog.btrim(coalesce(p_source_label, '')), ''), p_source_as_of,
    caller, caller
  ) on conflict (id) do update set
    chapter_id = excluded.chapter_id,
    event_kind = excluded.event_kind,
    title = excluded.title,
    detail = excluded.detail,
    effective_on = excluded.effective_on,
    ended_on = excluded.ended_on,
    amount_cents = excluded.amount_cents,
    amount_basis = excluded.amount_basis,
    source_label = excluded.source_label,
    source_as_of = excluded.source_as_of,
    updated_by = caller,
    updated_at = pg_catalog.now()
  where organization_timeline_events.organization_id = org;
  perform private.write_organization_intelligence_audit(
    org, 'timeline_event_saved', 'timeline_event', record_id::text,
    pg_catalog.jsonb_build_object('eventKind', p_event_kind, 'chapterId', p_chapter_id)
  );
  return pg_catalog.jsonb_build_object('id', record_id, 'organizationId', org);
end;
end;
$function$;
revoke all on function public.save_organization_timeline_event(text,uuid,text,text,text,text,date,date,bigint,text,text,date, text) from public, anon, authenticated, service_role;
grant execute on function public.save_organization_timeline_event(text,uuid,text,text,text,text,date,date,bigint,text,text,date, text) to authenticated;

drop function public.import_organization_structure(text,jsonb,boolean);
CREATE FUNCTION public.import_organization_structure(p_selected_hat text, p_payload jsonb, p_dry_run boolean DEFAULT true, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid;
  caller uuid;
  report jsonb;
  v_counts jsonb;
  keys jsonb;
  import_id uuid;
  audit_events integer;
  committed boolean;
  dry boolean;
  kind text;
  entity text;
  entry jsonb;
  node jsonb;
  child jsonb;
  v_node_id uuid;
  target_id uuid;
  v_section_id uuid;
  chapter_key text;
  chapter_row text;
  key_text text;
  attestation jsonb;
  preserved_root_id uuid;
  payload_nodes jsonb;
  walk_id uuid;
  walk_key text;
  root_path text;
  hops integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  org := private.mi1_require_selected_organization();
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_selected_hat is null or p_selected_hat not in ('advisor', 'admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat]) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #11327: timeline amounts in the payload were written in this currency
  -- (a structure without amounts needs none).
  if pg_catalog.jsonb_path_exists(p_payload, '$.timelineEvents[*] ? (@.amountCents != null || @.secondaryAmountCents != null)') then
    perform private.money_currency_require(org, p_currency);
  end if;

  dry := coalesce(p_dry_run, true);
  report := private.org_structure_validate(org, p_payload);
  if pg_catalog.jsonb_typeof(p_payload) = 'object' then
    if p_payload ? 'selectedHat' and (p_payload ->> 'selectedHat') is distinct from p_selected_hat then
      report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
        report -> 'errors', 'selectedHat', 'hat_disagreement',
        'the payload names a different hat than the call'));
    end if;
    -- A payload that asks for a dry run may not be committed by the argument.
    if (p_payload -> 'dryRun') = 'true'::jsonb and not dry then
      report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
        report -> 'errors', 'dryRun', 'dry_run_disagreement',
        'the payload asks for a dry run, so this call cannot commit'));
    end if;
  end if;

  v_counts := report -> 'counts';
  -- cat.root is the setup wizard's shared anchor, not a replacement record.
  -- Keep it in the key map so newly added units still resolve their parent.
  -- Validation and authorization above apply even to a preserved root.
  if pg_catalog.jsonb_array_length(report -> 'errors') = 0 then
    select item into node
    from pg_catalog.jsonb_array_elements(coalesce(p_payload #> '{charts,union,nodes}', '[]'::jsonb)) item
    where item ->> 'nodeKey' = 'cat.root';
    if node is not null then
      select n.id into preserved_root_id
      from public.organization_chart_nodes n
      where n.organization_id = org and n.chart_kind = 'union' and n.import_key = 'cat.root';
      if preserved_root_id is not null then
        -- Report only rows this import will write, in dry runs and commits.
        v_counts := v_counts || pg_catalog.jsonb_build_object(
          'chart_node', (v_counts ->> 'chart_node')::integer - 1,
          'chart_node_contact', (v_counts ->> 'chart_node_contact')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'contacts', '[]'::jsonb)),
          'chart_node_note', (v_counts ->> 'chart_node_note')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'notes', '[]'::jsonb)),
          'chart_node_metric', (v_counts ->> 'chart_node_metric')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'metrics', '[]'::jsonb)),
          'chart_cross_reference', (v_counts ->> 'chart_cross_reference')::integer - pg_catalog.jsonb_array_length(coalesce(node -> 'crossReferences', '[]'::jsonb))
        );
      end if;
    end if;

    -- Validate the chart this import leaves behind, not only the payload. The
    -- kept anchor keeps its saved parent and member, and rows the payload does
    -- not name keep theirs, so a dry run must refuse whatever the write would
    -- turn into a cycle or a unique-identity failure.
    payload_nodes := pg_catalog.jsonb_build_object('union', '{}'::jsonb, 'agency', '{}'::jsonb);
    foreach kind in array array['union', 'agency'] loop
      if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
      for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
        node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
        payload_nodes := pg_catalog.jsonb_set(payload_nodes, array[kind, node ->> 'nodeKey'],
          pg_catalog.jsonb_build_object('parentKey', node -> 'parentKey', 'index', idx), true);
      end loop;
    end loop;

    -- Payload parents only name payload nodes, so a new cycle has to pass
    -- through the anchor's saved parent. Walk up from it: saved rows keep their
    -- saved parent until the walk meets a payload node, after which the
    -- payload decides every remaining parent.
    if preserved_root_id is not null then
      root_path := 'charts.union.nodes[' || (((payload_nodes -> 'union') -> 'cat.root') ->> 'index') || ']';
      select n.parent_id into walk_id from public.organization_chart_nodes n where n.id = preserved_root_id;
      walk_key := null;
      hops := 0;
      while walk_id is not null and hops < 64 loop
        if walk_id = preserved_root_id then
          report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
            report -> 'errors', root_path, 'cycle', 'the saved chart already loops through cat.root'));
          exit;
        end if;
        select n.import_key into walk_key
        from public.organization_chart_nodes n
        where n.id = walk_id and n.organization_id = org and n.chart_kind = 'union';
        exit when walk_key is not null and (payload_nodes -> 'union') ? walk_key;
        walk_key := null;
        select n.parent_id into walk_id from public.organization_chart_nodes n where n.id = walk_id;
        hops := hops + 1;
      end loop;
      while walk_key is not null and hops < 64 loop
        node := (payload_nodes -> 'union') -> walk_key;
        if (node ->> 'parentKey') = 'cat.root' then
          report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
            report -> 'errors', 'charts.union.nodes[' || (node ->> 'index') || '].parentKey', 'cycle',
            'cat.root is kept with its saved parent, so this parent would close a cycle'));
          exit;
        end if;
        walk_key := node ->> 'parentKey';
        hops := hops + 1;
      end loop;
      if hops >= 64 then
        report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
          report -> 'errors', root_path, 'chain_too_deep', 'the saved parent chain above cat.root does not end'));
      end if;
    end if;

    -- A member stays bound to a kept row: report the clash instead of letting
    -- the write fail on the one-node-per-identity index.
    foreach kind in array array['union', 'agency'] loop
      if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
      for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
        node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
        if pg_catalog.jsonb_typeof(node -> 'memberUserId') is distinct from 'string' then continue; end if;
        if kind = 'union' and (node ->> 'nodeKey') = 'cat.root' and preserved_root_id is not null then continue; end if;
        if exists (
          select 1 from public.organization_chart_nodes n
          where n.organization_id = org and n.chart_kind = kind
            and n.user_id = (node ->> 'memberUserId')::uuid
            and (n.id = preserved_root_id or n.import_key is null
                 or not ((payload_nodes -> kind) ? n.import_key))
        ) then
          report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
            report -> 'errors', 'charts.' || kind || '.nodes[' || idx || '].memberUserId', 'identity_in_use',
            'this member already holds a position this import keeps'));
        end if;
      end loop;
    end loop;
  end if;
  committed := false;
  audit_events := 0;
  import_id := null;

  if pg_catalog.jsonb_array_length(report -> 'errors') = 0 and not dry then
    begin
      attestation := p_payload -> 'attestation';
      keys := pg_catalog.jsonb_build_object('union', '{}'::jsonb, 'agency', '{}'::jsonb);

      -- Chapters first: a chapter node cannot reference a chapter row that does
      -- not exist yet.
      if p_payload ? 'chapters' then
        for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'chapters') - 1 loop
          entry := (p_payload -> 'chapters') -> idx;
          chapter_key := entry ->> 'chapterKey';
          chapter_row := null;
          select c.id into chapter_row
          from public.chapters c
          where c.organization_id = org and (c.slug = chapter_key or c.id = chapter_key)
          limit 1;
          if chapter_row is null then
            insert into public.chapters (
              id, name, region, is_default, order_index, organization_id, slug
            ) values (
              chapter_key, pg_catalog.btrim(entry ->> 'name'),
              nullif(pg_catalog.btrim(coalesce(entry ->> 'region', '')), ''),
              false, (entry ->> 'orderIndex')::integer, org, chapter_key
            );
          else
            update public.chapters set
              name = pg_catalog.btrim(entry ->> 'name'),
              region = nullif(pg_catalog.btrim(coalesce(entry ->> 'region', '')), ''),
              order_index = (entry ->> 'orderIndex')::integer
            where id = chapter_row and organization_id = org;
          end if;
        end loop;
      end if;

      -- Nodes, parents unset: a parent may appear after its child in the payload.
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          key_text := node ->> 'nodeKey';
          if kind = 'union' and key_text = 'cat.root' and preserved_root_id is not null then
            keys := pg_catalog.jsonb_set(keys, array[kind, key_text], pg_catalog.to_jsonb(preserved_root_id::text), true);
            continue;
          end if;
          chapter_row := null;
          if node ? 'chapterKey' and pg_catalog.jsonb_typeof(node -> 'chapterKey') <> 'null' then
            select c.id into chapter_row
            from public.chapters c
            where c.organization_id = org
              and (c.slug = (node ->> 'chapterKey') or c.id = (node ->> 'chapterKey'))
            limit 1;
          end if;
          v_node_id := null;
          select n.id into v_node_id
          from public.organization_chart_nodes n
          where n.organization_id = org and n.chart_kind = kind and n.import_key = key_text;
          if v_node_id is null then
            v_node_id := extensions.gen_random_uuid();
            insert into public.organization_chart_nodes (
              id, organization_id, chapter_id, chart_kind, node_kind, parent_id, label, subtitle,
              position_x, position_y, sort_order, created_by, updated_by, user_id, import_key,
              badge, role_class, vacant, collapsed_by_default, reports_to_label, chip_label,
              source_label, source_as_of
            ) values (
              v_node_id, org, chapter_row, kind, node ->> 'nodeKind', null,
              pg_catalog.btrim(node ->> 'label'),
              nullif(pg_catalog.btrim(coalesce(node ->> 'subtitle', '')), ''),
              0, 0, coalesce((node ->> 'sortOrder')::integer, idx), caller, caller,
              (node ->> 'memberUserId')::uuid, key_text,
              nullif(pg_catalog.btrim(coalesce(node ->> 'badge', '')), ''),
              node ->> 'roleClass',
              coalesce((node ->> 'vacant')::boolean, false),
              coalesce((node ->> 'collapsedByDefault')::boolean, false),
              nullif(pg_catalog.btrim(coalesce(node ->> 'reportsToLabel', '')), ''),
              nullif(pg_catalog.btrim(coalesce(node ->> 'chipLabel', '')), ''),
              nullif(pg_catalog.btrim(coalesce(node ->> 'sourceLabel', '')), ''),
              (node ->> 'sourceAsOf')::date
            );
          else
            update public.organization_chart_nodes set
              chapter_id = chapter_row,
              node_kind = node ->> 'nodeKind',
              label = pg_catalog.btrim(node ->> 'label'),
              subtitle = nullif(pg_catalog.btrim(coalesce(node ->> 'subtitle', '')), ''),
              sort_order = coalesce((node ->> 'sortOrder')::integer, idx),
              user_id = (node ->> 'memberUserId')::uuid,
              badge = nullif(pg_catalog.btrim(coalesce(node ->> 'badge', '')), ''),
              role_class = node ->> 'roleClass',
              vacant = coalesce((node ->> 'vacant')::boolean, false),
              collapsed_by_default = coalesce((node ->> 'collapsedByDefault')::boolean, false),
              reports_to_label = nullif(pg_catalog.btrim(coalesce(node ->> 'reportsToLabel', '')), ''),
              chip_label = nullif(pg_catalog.btrim(coalesce(node ->> 'chipLabel', '')), ''),
              source_label = nullif(pg_catalog.btrim(coalesce(node ->> 'sourceLabel', '')), ''),
              source_as_of = (node ->> 'sourceAsOf')::date,
              updated_by = caller,
              updated_at = pg_catalog.now()
            where id = v_node_id and organization_id = org;
          end if;
          keys := pg_catalog.jsonb_set(keys, array[kind, key_text], pg_catalog.to_jsonb(v_node_id::text), true);
        end loop;
      end loop;

      -- Parents, then the rows that belong to a node. A node's contacts, notes
      -- and metrics are replaced wholesale: the payload is the record of what
      -- the organization publishes, so withdrawing a contact is an import away.
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          v_node_id := ((keys -> kind) ->> (node ->> 'nodeKey'))::uuid;
          -- Do not detach the anchor or replace its contacts, notes or metrics.
          if kind = 'union' and v_node_id = preserved_root_id then continue; end if;
          if node ? 'parentKey' and pg_catalog.jsonb_typeof(node -> 'parentKey') <> 'null' then
            update public.organization_chart_nodes
            set parent_id = ((keys -> kind) ->> (node ->> 'parentKey'))::uuid,
                updated_by = caller,
                updated_at = pg_catalog.now()
            where id = v_node_id and organization_id = org;
          else
            update public.organization_chart_nodes
            set parent_id = null, updated_by = caller, updated_at = pg_catalog.now()
            where id = v_node_id and organization_id = org;
          end if;

          delete from public.organization_chart_node_contacts where organization_id = org and node_id = v_node_id;
          delete from public.organization_chart_node_notes where organization_id = org and node_id = v_node_id;
          delete from public.organization_chart_node_metrics where organization_id = org and node_id = v_node_id;

          if node ? 'contacts' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'contacts') - 1 loop
              child := (node -> 'contacts') -> jdx;
              insert into public.organization_chart_node_contacts (
                organization_id, node_id, contact_kind, contact_value, dial_href,
                confirmation_state, contact_visibility, is_personal_address, consent_source, sort_order
              ) values (
                org, v_node_id, child ->> 'contactKind', pg_catalog.btrim(child ->> 'contactValue'),
                nullif(pg_catalog.btrim(coalesce(child ->> 'dialHref', '')), ''),
                coalesce(child ->> 'confirmationState', 'unconfirmed'),
                coalesce(child ->> 'contactVisibility', 'staff'),
                coalesce((child ->> 'isPersonalAddress')::boolean, false),
                nullif(pg_catalog.btrim(coalesce(child ->> 'consentSource', '')), ''),
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
          if node ? 'notes' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'notes') - 1 loop
              child := (node -> 'notes') -> jdx;
              insert into public.organization_chart_node_notes (
                organization_id, node_id, note_kind, body, sort_order
              ) values (
                org, v_node_id, coalesce(child ->> 'noteKind', 'note'),
                pg_catalog.btrim(child ->> 'body'),
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
          if node ? 'metrics' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'metrics') - 1 loop
              child := (node -> 'metrics') -> jdx;
              insert into public.organization_chart_node_metrics (
                organization_id, node_id, metric_key, metric_label, metric_value, metric_unit, sort_order
              ) values (
                org, v_node_id, child ->> 'metricKey',
                nullif(pg_catalog.btrim(coalesce(child ->> 'metricLabel', '')), ''),
                (child ->> 'metricValue')::numeric,
                child ->> 'metricUnit',
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
        end loop;
      end loop;

      -- Cross-references last among the node rows: a tag may point at a node of
      -- the other chart, which only exists once both charts are written.
      foreach kind in array array['union', 'agency'] loop
        if not (coalesce(p_payload -> 'charts', '{}'::jsonb) ? kind) then continue; end if;
        for idx in 0 .. pg_catalog.jsonb_array_length(((p_payload -> 'charts') -> kind) -> 'nodes') - 1 loop
          node := (((p_payload -> 'charts') -> kind) -> 'nodes') -> idx;
          v_node_id := ((keys -> kind) ->> (node ->> 'nodeKey'))::uuid;
          if kind = 'union' and v_node_id = preserved_root_id then continue; end if;
          delete from public.organization_chart_cross_references
          where organization_id = org and node_id = v_node_id;
          if node ? 'crossReferences' then
            for jdx in 0 .. pg_catalog.jsonb_array_length(node -> 'crossReferences') - 1 loop
              child := (node -> 'crossReferences') -> jdx;
              target_id := null;
              if child ? 'targetNodeKey' and pg_catalog.jsonb_typeof(child -> 'targetNodeKey') <> 'null' then
                target_id := ((keys -> (case when kind = 'union' then 'agency' else 'union' end))
                  ->> (child ->> 'targetNodeKey'))::uuid;
              end if;
              insert into public.organization_chart_cross_references (
                organization_id, node_id, target_node_id, reference_kind, label, sort_order
              ) values (
                org, v_node_id, target_id, child ->> 'referenceKind',
                pg_catalog.btrim(child ->> 'label'),
                coalesce((child ->> 'sortOrder')::integer, jdx)
              );
            end loop;
          end if;
        end loop;
      end loop;

      -- Reference tabs. A section's block tree is replaced wholesale.
      if p_payload ? 'referenceSections' then
        for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'referenceSections') - 1 loop
          entry := (p_payload -> 'referenceSections') -> idx;
          v_section_id := null;
          select s.id into v_section_id
          from public.organization_reference_sections s
          where s.organization_id = org
            and s.chart_kind = (entry ->> 'chartKind')
            and s.section_key = (entry ->> 'sectionKey');
          if v_section_id is null then
            v_section_id := extensions.gen_random_uuid();
            insert into public.organization_reference_sections (
              id, organization_id, chart_kind, section_key, tab_label, panel_title,
              sort_order, source_label, source_as_of
            ) values (
              v_section_id, org, entry ->> 'chartKind', entry ->> 'sectionKey',
              pg_catalog.btrim(entry ->> 'tabLabel'),
              nullif(pg_catalog.btrim(coalesce(entry ->> 'panelTitle', '')), ''),
              coalesce((entry ->> 'sortOrder')::integer, idx),
              nullif(pg_catalog.btrim(coalesce(entry ->> 'sourceLabel', '')), ''),
              (entry ->> 'sourceAsOf')::date
            );
          else
            update public.organization_reference_sections set
              tab_label = pg_catalog.btrim(entry ->> 'tabLabel'),
              panel_title = nullif(pg_catalog.btrim(coalesce(entry ->> 'panelTitle', '')), ''),
              sort_order = coalesce((entry ->> 'sortOrder')::integer, idx),
              source_label = nullif(pg_catalog.btrim(coalesce(entry ->> 'sourceLabel', '')), ''),
              source_as_of = (entry ->> 'sourceAsOf')::date,
              updated_at = pg_catalog.now()
            where id = v_section_id and organization_id = org;
            delete from public.organization_reference_blocks
            where organization_id = org and section_id = v_section_id;
          end if;
          perform private.org_structure_write_blocks(
            org, v_section_id, null, coalesce(entry -> 'blocks', '[]'::jsonb), 0);
        end loop;
      end if;

      -- Timeline events, including the organization's attributed payroll rows.
      if p_payload ? 'timelineEvents' then
        for idx in 0 .. pg_catalog.jsonb_array_length(p_payload -> 'timelineEvents') - 1 loop
          entry := (p_payload -> 'timelineEvents') -> idx;
          v_node_id := null;
          if entry ? 'nodeKey' and pg_catalog.jsonb_typeof(entry -> 'nodeKey') <> 'null' then
            v_node_id := ((keys -> (entry ->> 'chartKind')) ->> (entry ->> 'nodeKey'))::uuid;
          end if;
          chapter_row := null;
          if entry ? 'chapterKey' and pg_catalog.jsonb_typeof(entry -> 'chapterKey') <> 'null' then
            select c.id into chapter_row
            from public.chapters c
            where c.organization_id = org
              and (c.slug = (entry ->> 'chapterKey') or c.id = (entry ->> 'chapterKey'))
            limit 1;
          end if;
          delete from public.organization_timeline_events
          where organization_id = org and import_key = (entry ->> 'importKey');
          insert into public.organization_timeline_events (
            organization_id, chapter_id, node_id, import_key, event_kind, title, detail,
            effective_on, ended_on, amount_cents, amount_basis, secondary_amount_cents,
            partial_period, visibility, source_label, source_as_of, created_by, updated_by
          ) values (
            org, chapter_row, v_node_id, entry ->> 'importKey', entry ->> 'eventKind',
            pg_catalog.btrim(entry ->> 'title'),
            nullif(pg_catalog.btrim(coalesce(entry ->> 'detail', '')), ''),
            (entry ->> 'effectiveOn')::date, (entry ->> 'endedOn')::date,
            (entry ->> 'amountCents')::bigint,
            nullif(pg_catalog.btrim(coalesce(entry ->> 'amountBasis', '')), ''),
            (entry ->> 'secondaryAmountCents')::bigint,
            coalesce((entry ->> 'partialPeriod')::boolean, false),
            coalesce(entry ->> 'visibility', 'staff'),
            nullif(pg_catalog.btrim(coalesce(entry ->> 'sourceLabel', '')), ''),
            (entry ->> 'sourceAsOf')::date, caller, caller
          );
        end loop;
      end if;

      -- The ledger row is the attestation: who supplied this content, when, and
      -- under what authority the organization publishes it.
      import_id := extensions.gen_random_uuid();
      insert into public.organization_structure_imports (
        id, organization_id, schema_version, selected_hat, supplied_by, supplied_on,
        authority, personal_contact_consent, consent_note, sources, counts, actor_user_id
      ) values (
        import_id, org, p_payload ->> 'schemaVersion', p_selected_hat,
        pg_catalog.btrim(attestation ->> 'suppliedBy'),
        (attestation ->> 'suppliedOn')::date,
        pg_catalog.btrim(attestation ->> 'authority'),
        attestation ->> 'personalContactConsent',
        nullif(pg_catalog.btrim(coalesce(attestation ->> 'consentNote', '')), ''),
        coalesce(p_payload -> 'sources', '[]'::jsonb), v_counts, caller
      );

      -- One counted audit event per entity kind this run wrote.
      foreach entity in array array[
        'chapter', 'chart_node', 'chart_node_contact', 'chart_node_note',
        'chart_node_metric', 'chart_cross_reference', 'reference_section',
        'reference_block', 'timeline_event'
      ] loop
        if coalesce((v_counts ->> entity)::integer, 0) > 0 then
          perform private.write_organization_intelligence_audit(
            org, 'structure_imported', entity, import_id::text,
            pg_catalog.jsonb_build_object('rowCount', (v_counts ->> entity)::integer, 'importId', import_id::text)
          );
          audit_events := audit_events + 1;
        end if;
      end loop;
      committed := true;
    exception when others then
      -- Nothing above survives: the block is one subtransaction, so a late
      -- constraint failure takes every row of this run with it.
      committed := false;
      import_id := null;
      audit_events := 0;
      report := pg_catalog.jsonb_set(report, array['errors'], private.org_structure_note(
        report -> 'errors', '', 'write_refused',
        'the import was refused while writing and nothing was written (' || sqlstate || ')'));
    end;
  end if;

  return pg_catalog.jsonb_build_object(
    'schemaVersion', 'org-structure/1',
    'organizationId', org,
    'importId', import_id,
    'dryRun', dry,
    'committed', committed,
    'generatedAt', pg_catalog.now(),
    'counts', v_counts,
    'identity', report -> 'identity',
    'errors', report -> 'errors',
    'warnings', report -> 'warnings',
    'auditEvents', audit_events
  );
end;
end;
$function$;
revoke all on function public.import_organization_structure(text,jsonb,boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.import_organization_structure(text,jsonb,boolean, text) to authenticated;

drop function public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb);
CREATE FUNCTION public.save_chapter_budget(p_expected_org uuid, p_expected_chapter text, p_id uuid, p_revision integer, p_title text, p_period_start date, p_period_end date, p_notes text, p_items jsonb, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ctx record; line jsonb; saved private.chapter_budgets%rowtype; v_digits integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then raise exception 'MFA required' using errcode = '42501'; end if;
  select * into ctx from private.chapter_budget_context(p_expected_org, p_expected_chapter);
  if not ctx.can_read then raise exception 'budget office required' using errcode = '42501'; end if;
  -- #11327: the amounts were parsed in this currency, in its own smallest unit.
  v_digits := private.money_currency_require(ctx.organization_id, p_currency);
  if p_title is null or pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 1 and 160
     or p_period_start is null or p_period_end is null or p_period_end < p_period_start
     or p_notes is null or pg_catalog.char_length(p_notes) > 4000
     or p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid budget' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_items) not between 1 and 100 or pg_catalog.octet_length(p_items::text) > 65536 then
    raise exception 'invalid budget items' using errcode = '22023';
  end if;
  for line in select value from pg_catalog.jsonb_array_elements(p_items) loop
    if pg_catalog.jsonb_typeof(line) <> 'object' or line - array['name','planned','actual'] <> '{}'::jsonb
       or not line ?& array['name','planned','actual']
       or pg_catalog.jsonb_typeof(line->'name') <> 'string'
       or pg_catalog.char_length(pg_catalog.btrim(line->>'name')) not between 1 and 160
       or pg_catalog.jsonb_typeof(line->'planned') <> 'number' or pg_catalog.jsonb_typeof(line->'actual') <> 'number' then
      raise exception 'invalid budget item' using errcode = '22023';
    end if;
    if abs((line->>'planned')::numeric) > 9999999999.99 or abs((line->>'actual')::numeric) > 9999999999.99
       or (line->>'planned')::numeric <> round((line->>'planned')::numeric, v_digits)
       or (line->>'actual')::numeric <> round((line->>'actual')::numeric, v_digits) then
      raise exception 'invalid budget amount' using errcode = '22023';
    end if;
  end loop;
  if p_id is null then
    if p_revision is distinct from 0 then raise exception 'budget conflict' using errcode = 'PT409'; end if;
    insert into private.chapter_budgets (organization_id, chapter_id, title, period_start, period_end, notes, items)
      values (ctx.organization_id, ctx.chapter_id, pg_catalog.btrim(p_title), p_period_start, p_period_end, p_notes, p_items)
      returning * into saved;
  else
    update private.chapter_budgets set title = pg_catalog.btrim(p_title), period_start = p_period_start,
      period_end = p_period_end, notes = p_notes, items = p_items, revision = revision + 1
      where id = p_id and organization_id = ctx.organization_id and chapter_id = ctx.chapter_id and revision = p_revision
      returning * into saved;
    if not found then raise exception 'budget conflict' using errcode = 'PT409'; end if;
  end if;
  insert into public.organization_audit_ledger
    (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
  values (ctx.organization_id, 'administration', 'chapter_budget_saved', case when p_id is null then 'create' else 'update' end,
    (select auth.uid()), 'document', saved.id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('chapterId', ctx.chapter_id));
  return pg_catalog.to_jsonb(saved);
end;
$function$;
revoke all on function public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_budget(uuid,text,uuid,integer,text,date,date,text,jsonb, text) to authenticated;

drop function public.submit_chapter_financial_request(uuid,text,uuid,text,text,text,numeric);
CREATE FUNCTION public.submit_chapter_financial_request(p_org uuid, p_chapter text, p_subject uuid, p_kind text, p_title text, p_description text, p_amount numeric, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target private.chapter_financial_requests%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid(),p_subject],array[]::uuid[]);
  perform private.member_pin_require_full_session();
  perform private.chapter_finance_context(p_org,p_chapter);
  -- #11327: the amount was typed in this currency.
  perform private.money_currency_require(p_org, p_currency);
  if p_subject is distinct from auth.uid() and not (private.chapter_finance_can(p_chapter,'finance_records') and private.chapter_finance_can(p_chapter,'finance_roster')) then raise exception 'finance attribution access required' using errcode='42501'; end if;
  if not exists(select 1 from public.member_chapter_memberships cm join public.organization_memberships om on om.user_id=cm.user_id and om.organization_id=p_org and om.status='active' where cm.user_id=p_subject and cm.chapter_id=p_chapter and cm.status='active') then raise exception 'active chapter member required' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('expense','reimbursement') or p_title is null or char_length(btrim(p_title)) not between 1 and 160
    or p_description is null or char_length(btrim(p_description)) not between 1 and 4000 or p_amount is null or p_amount<=0 or p_amount>9999999999.99 or p_amount<>round(p_amount,2) then raise exception 'invalid financial request' using errcode='22023'; end if;
  insert into private.chapter_financial_requests(organization_id,chapter_id,subject_id,kind,title,description,amount)
    values(p_org,p_chapter,p_subject,p_kind,btrim(p_title),p_description,p_amount) returning * into target;
  insert into public.organization_audit_ledger(organization_id,domain,event_type,action,actor_user_id,entity_type,entity_id,idempotency_key,metadata)
  values(p_org,'administration','chapter_financial_request','create',auth.uid(),'document',target.id::text,extensions.gen_random_uuid(),jsonb_build_object('chapterId',p_chapter,'sourceKind',p_kind));
  return to_jsonb(target);
end;
$function$;
revoke all on function public.submit_chapter_financial_request(uuid,text,uuid,text,text,text,numeric, text) from public, anon, authenticated, service_role;
grant execute on function public.submit_chapter_financial_request(uuid,text,uuid,text,text,text,numeric, text) to authenticated;

drop function public.upsert_pay_scale_step(uuid,text,date,integer,integer);
CREATE FUNCTION public.upsert_pay_scale_step(p_expected_organization_id uuid, p_grade text, p_effective_on date, p_step_number integer, p_hourly_rate_cents integer, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  normalized text := pg_catalog.btrim(p_grade);
  declared_step_count integer;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #11327: the rate was typed in this currency; pay math keeps hundredths of
  -- its unit, so a currency without a minor unit takes whole units only.
  if p_hourly_rate_cents is null
     or p_hourly_rate_cents % (10 ^ (2 - private.money_currency_require(org, p_currency)))::integer <> 0 then
    raise exception 'invalid pay rate' using errcode = '22023';
  end if;
  select g.step_count into declared_step_count
  from public.pay_scale_grades g
  where g.organization_id = org and g.grade = normalized
  for update;
  if not found or (declared_step_count is not null and p_step_number > declared_step_count) then
    raise exception 'scale or step not found' using errcode = 'P0002';
  end if;
  insert into public.pay_scale_steps (
    organization_id, grade, effective_on, step_number, hourly_rate_cents
  ) values (org, normalized, p_effective_on, p_step_number, p_hourly_rate_cents)
  on conflict (organization_id, grade, effective_on, step_number) do update
    set hourly_rate_cents = excluded.hourly_rate_cents;
  perform private.mi1_write_tenant_audit(org, 'pay_scale_step_upserted', pg_catalog.jsonb_build_object(
    'organizationId', org, 'grade', normalized, 'stepNumber', p_step_number,
    'effectiveOn', p_effective_on, 'action', 'upsert_step'
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'organizationId', org, 'grade', normalized);
end;
end;
$function$;
revoke all on function public.upsert_pay_scale_step(uuid,text,date,integer,integer, text) from public, anon, authenticated, service_role;
grant execute on function public.upsert_pay_scale_step(uuid,text,date,integer,integer, text) to authenticated;

drop function public.import_member_economics_items(jsonb,uuid);
CREATE FUNCTION public.import_member_economics_items(p_bundle jsonb, p_expected_organization_id uuid, p_currency text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  item jsonb;
  missing text;
  imported integer;
  previous text;
  saved text;
  outcomes jsonb;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  -- Each call names the organization the page rendered, so a batch sent after
  -- the session switched account or organization is refused, not re-scoped.
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_bundle) is distinct from 'object'
     or p_bundle ->> 'format' is distinct from 'union-ground.member-economics/1'
     or pg_catalog.jsonb_typeof(p_bundle -> 'items') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_bundle -> 'items') not between 1 and 200 then
    raise exception 'invalid member economics bundle' using errcode = '22023';
  end if;
  -- #11327: the bundle's amounts are in this currency, whole minor units.
  perform private.money_currency_require(org, p_currency);
  if pg_catalog.jsonb_path_exists(p_bundle, '$.items[*].payload.plans[*].grades[*].steps[*].biweekly_cents ? (@ != @.floor())') then
    raise exception 'invalid member economics bundle' using errcode = '22023';
  end if;
  imported := 0;
  outcomes := '[]'::jsonb;
  for item in select e.value from pg_catalog.jsonb_array_elements(p_bundle -> 'items') e loop
    if pg_catalog.jsonb_typeof(item -> 'provenance') is distinct from 'object'
       or pg_catalog.jsonb_typeof(item -> 'payload') is distinct from 'object'
       or pg_catalog.jsonb_typeof(item -> 'source_records') is distinct from 'array'
       or pg_catalog.jsonb_typeof(coalesce(item -> 'provenance' -> 'derived_from', '[]'::jsonb)) is distinct from 'array' then
      raise exception 'invalid member economics item' using errcode = '22023';
    end if;
    if not private.member_economics_record_complete(item -> 'provenance')
       or exists (
         select 1 from pg_catalog.jsonb_array_elements(item -> 'source_records') s(record)
          where not private.member_economics_record_complete(s.record)
       ) then
      raise exception 'member economics item carries an incomplete provenance record' using errcode = '22023';
    end if;
    if not private.member_economics_payload_valid(item ->> 'kind', item -> 'payload') then
      raise exception 'member economics item payload is not renderable or shows a cell under five people' using errcode = '22023';
    end if;
    -- Fail closed: every prov- id the item, its payload or any carried record
    -- cites must travel with it, so the whole chain resolves, not one level.
    select r.reference into missing
      from (
        select d.reference
          from pg_catalog.jsonb_array_elements_text(coalesce(item -> 'provenance' -> 'derived_from', '[]'::jsonb)) d(reference)
        union all
        select d.reference
          from pg_catalog.jsonb_array_elements(item -> 'source_records') s(record)
          cross join lateral pg_catalog.jsonb_array_elements_text(coalesce(s.record -> 'derived_from', '[]'::jsonb)) d(reference)
        union all
        select v #>> '{}'
          from pg_catalog.jsonb_path_query(item -> 'payload', 'lax $.**.provenance_id') v
        union all
        select v #>> '{}'
          from pg_catalog.jsonb_path_query(item -> 'payload', 'lax $.**.derived_from[*]') v
      ) r(reference)
     where r.reference like 'prov-%'
       and r.reference is distinct from item -> 'provenance' ->> 'provenance_id'
       and not exists (
         select 1 from pg_catalog.jsonb_array_elements(item -> 'source_records') s(record)
          where s.record ->> 'provenance_id' = r.reference
       )
     limit 1;
    if missing is not null then
      raise exception 'member economics item cites an input without its source record' using errcode = '22023';
    end if;
    -- The stored status before this write, so the caller learns which
    -- published items this import withdrew.
    select i.status into previous
      from private.content_member_economics_items i
     where i.organization_id = org and i.kind = item ->> 'kind' and i.item_key = item ->> 'item_key'
     for update;
    insert into private.content_member_economics_items as t (
      organization_id, kind, item_key, chapter_code, audience, as_of, payload, source_records, provenance
    ) values (
      org, item ->> 'kind', item ->> 'item_key', nullif(item ->> 'chapter_code', ''), item ->> 'audience',
      (item ->> 'as_of')::date, item -> 'payload', item -> 'source_records', item -> 'provenance'
    )
    on conflict (organization_id, kind, item_key) do update
      set chapter_code = excluded.chapter_code,
          audience = excluded.audience,
          as_of = excluded.as_of,
          payload = excluded.payload,
          source_records = excluded.source_records,
          provenance = excluded.provenance,
          imported_at = pg_catalog.now(),
          -- Only a byte-identical re-import keeps its status; any change to
          -- what members would see, or to its sources, returns it to draft.
          status = case
            when (t.chapter_code, t.audience, t.as_of, t.payload, t.source_records, t.provenance)
                 is not distinct from
                 (excluded.chapter_code, excluded.audience, excluded.as_of, excluded.payload, excluded.source_records, excluded.provenance)
              then t.status
            else 'draft'
          end,
          status_changed_at = case
            when (t.chapter_code, t.audience, t.as_of, t.payload, t.source_records, t.provenance)
                 is not distinct from
                 (excluded.chapter_code, excluded.audience, excluded.as_of, excluded.payload, excluded.source_records, excluded.provenance)
              then t.status_changed_at
            else pg_catalog.now()
          end
    returning t.status into saved;
    imported := imported + 1;
    outcomes := outcomes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', item ->> 'kind', 'itemKey', item ->> 'item_key', 'status', saved,
      'returnedToDraft', previous is not distinct from 'published' and saved = 'draft'
    ));
  end loop;
  perform private.mi1_w2_write_audit(org, 'member_economics_items_imported', pg_catalog.jsonb_build_object(
    'organizationId', org, 'entityType', 'member_economics_bundle', 'action', 'import', 'status', 'draft'
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'organizationId', org, 'imported', imported, 'items', outcomes);
end;
$function$;
revoke all on function public.import_member_economics_items(jsonb,uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.import_member_economics_items(jsonb,uuid, text) to authenticated;

-- The account-lifecycle trigger review follows every changed or new function
-- a lifecycle trigger reaches.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function' and pg_catalog.split_part(surface.object_name, '(', 1) in ('money_currency_require', 'preview_dues_assessment_batch', 'issue_dues_assessment_batch', 'record_dues_manual_payment', 'apply_dues_credit_event', 'save_organization_timeline_event', 'import_organization_structure', 'save_chapter_budget', 'submit_chapter_financial_request', 'upsert_pay_scale_step', 'import_member_economics_items')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

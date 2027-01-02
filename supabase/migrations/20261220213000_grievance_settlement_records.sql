-- REQ-UNIONGROUND-GRIEVANCE-SETTLEMENT-RECORDS-20261218 (#14671; project decision
-- 9A of project decision): the
-- database half of grievance settlement records.
--
-- The problem: a grievance coordinator records that a case ended 'settled'
-- (public.member_case_outcomes), but not what the settlement won. Back pay,
-- reinstatement or a policy change, the amounts, the terms and the signed
-- document live outside Union Ground, so nobody on the case can look them up
-- and leadership cannot say what the chapter's grievances won this year.
--
-- The project decision on the #14671 page, Dec 20, 2026 (picks 1A, 2A and 3A,
-- project decision):
-- 1A a settlement (amounts, terms, document) is read by the case's existing
--    readers: the member on their own case, the assigned Steward, the case's
--    Grievance coordinator, Admin and President, an Advisor only while the
--    case is unrestricted, and active case grants. Nobody else.
-- 2A chapter President and Admin, organization Advisor, Admin and President,
--    and Grievance coordinators see, per quarter, how many settlements of
--    each outcome type the chapter reached and the money they won. A
--    restricted case counts in the counts, but its amount is left out of the
--    total for a reader who cannot open the case. A quarter whose included
--    money settlements number fewer than 3 (the named floor) shows its money
--    total withheld.
-- 3A the Settlements card (the last four quarters) is the screens slice,
--    which closes the record; this migration adds no screen.
--
-- What each piece does:
-- 1. private.case_settlements: one settlement per settled case, with the
--    outcome types (back_pay, reinstatement, policy_change, other), the back
--    pay and other money in cents, the terms and an optional document already
--    on the case. RLS forced, no client grants, the case-graph locks; written
--    and read only through the functions below.
-- 2. public.save_case_settlement: the case's Grievance coordinator (exactly
--    as public.coordinator_record_case_outcome reaches the case) or its
--    assigned Steward records or corrects the settlement, once the outcome is
--    recorded as settled. Each save is a coordinator_case_audit row
--    ('settlement_recorded', added to the action check) and an "updated your
--    case" entry in the member's access history (private.record_staff_case_update),
--    as every other staff case write records one. No notification.
-- 3. public.get_case_settlement: the settlement for the case's existing
--    readers (the member on their own case, or staff whom
--    private.casework_staff_can_access admits), always within
--    private.member_case_visible_to_caller, with the document's file name
--    while the document is still on the case, and only while the case's
--    outcome is 'settled'.
-- 4. public.get_case_settlement_summary: the last four calendar quarters on
--    the chapter's own day, counts by outcome type and the money total under
--    the floor of 3 (2A).
-- 5. The demo-seed case digest and activity census read the new table, so a
--    settlement recorded on a seeded case marks it touched.
-- 6. Account lifecycle: the member's settlements go with their account (the
--    case cascades too); the recorder becomes null. Neither is in the
--    member's data export: the member reads the settlement on the case.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_graph_digest(uuid)'::pg_catalog.regprocedure))
     is distinct from 'b052c4eb2f7255e9ec57982d5460c7df' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_graph_digest(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_activity(uuid)'::pg_catalog.regprocedure))
     is distinct from 'b4393135d4f606d456c16f3dc3938c12' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_activity(uuid)' using errcode = '55000';
  end if;
  -- The action check as 20260810200000_coordinator_case_writes.sql left it.
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(c.oid)) from pg_catalog.pg_constraint c
      where c.conrelid = 'public.coordinator_case_audit'::pg_catalog.regclass
        and c.conname = 'coordinator_case_audit_action_check')
     is distinct from 'e5e418368eac8197485c815e4db693ee' then
    raise exception 'unreviewed constraint: coordinator_case_audit_action_check' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.coordinator_case_for_update(uuid)') is null
     or pg_catalog.to_regprocedure('private.member_case_visible_to_caller(uuid)') is null
     or pg_catalog.to_regprocedure('private.casework_staff_can_access(uuid)') is null
     or pg_catalog.to_regprocedure('private.chapter_local_day(text)') is null
     or pg_catalog.to_regprocedure('private.record_staff_case_update(uuid)') is null
     or pg_catalog.to_regprocedure('private.member_pin_require_full_session()') is null then
    raise exception 'missing settlement record dependency' using errcode = '55000';
  end if;
end;
$predecessor$;

-- 1. One settlement per settled case. organization_id and chapter_id are the
--    case's at the last save, for the chapter summary; user_id is the case
--    owner, for the account lifecycle.
create table private.case_settlements (
  case_id uuid primary key references public.member_cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null,
  chapter_id text not null,
  settled_on date not null
    constraint case_settlements_settled_on_check check (settled_on >= date '2000-01-01'),
  -- Non-empty, each a known type, no type twice: with every element one of
  -- the four (no null), the count of distinct types is the sum of four tests.
  outcome_types text[] not null
    constraint case_settlements_outcome_types_check check (
      pg_catalog.cardinality(outcome_types) between 1 and 4
      and outcome_types <@ array['back_pay', 'reinstatement', 'policy_change', 'other']::text[]
      and pg_catalog.cardinality(outcome_types) = ('back_pay' = any (outcome_types))::integer
        + ('reinstatement' = any (outcome_types))::integer
        + ('policy_change' = any (outcome_types))::integer
        + ('other' = any (outcome_types))::integer),
  back_pay_cents bigint
    constraint case_settlements_back_pay_cents_check check (back_pay_cents is null or back_pay_cents between 0 and 1000000000000),
  other_money_cents bigint
    constraint case_settlements_other_money_cents_check check (other_money_cents is null or other_money_cents between 0 and 1000000000000),
  terms text not null
    constraint case_settlements_terms_check check (terms ~ '\S' and pg_catalog.char_length(terms) between 1 and 4000),
  document_id uuid references public.member_case_files (id) on delete set null,
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  -- Back pay has an amount above zero exactly when it is an outcome type.
  constraint case_settlements_back_pay_pair check (
    case when 'back_pay' = any (outcome_types) then coalesce(back_pay_cents > 0, false)
      else back_pay_cents is null end)
);

create index case_settlements_chapter_settled_idx on private.case_settlements (chapter_id, settled_on);
create index case_settlements_user_idx on private.case_settlements (user_id);
create index case_settlements_recorded_by_idx on private.case_settlements (recorded_by) where recorded_by is not null;
create index case_settlements_document_idx on private.case_settlements (document_id) where document_id is not null;

alter table private.case_settlements enable row level security;
alter table private.case_settlements force row level security;
revoke all on table private.case_settlements from public, anon, authenticated, service_role;

create policy mfa_assurance on private.case_settlements
  as restrictive for all to authenticated
  using (private.mfa_satisfied())
  with check (private.mfa_satisfied());

comment on table private.case_settlements is
  '#14671: what a settled grievance won (outcome types, amounts in cents, terms, an optional document on the case); one row per case, no client grants or permissive policies, written by public.save_case_settlement and read only by the settlement definers.';
comment on policy mfa_assurance on private.case_settlements is
  'Restrictive session assurance in addition to RPC full-session checks; no permissive policy, so clients read nothing directly.';

create trigger a00_case_graph_lock before insert or update or delete on private.case_settlements
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.case_settlements
for each row execute function private.lock_case_graph_row_keys('{recorded_by},{user_id}', '{case_id}');

-- 2. The settlement save is audited beside the outcome.
alter table public.coordinator_case_audit
  drop constraint coordinator_case_audit_action_check,
  add constraint coordinator_case_audit_action_check
    check (action = any (array['case_updated', 'note_added', 'contact_logged', 'outcome_recorded', 'settlement_recorded']::text[]));

-- Records or corrects a settled case's settlement. Writers: the case's
-- Grievance coordinator, reached exactly as coordinator_record_case_outcome
-- reaches the case, or the case's assigned Steward. A caller who may not
-- write and a case that does not exist get the same refusal.
create function public.save_case_settlement(
  p_case_id uuid,
  p_settled_on date,
  p_outcome_types text[],
  p_back_pay_cents bigint,
  p_other_money_cents bigint,
  p_terms text,
  p_document_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  c public.member_cases%rowtype;
  prior private.case_settlements%rowtype;
  saved private.case_settlements%rowtype;
  clean_types text[];
  clean_terms text := pg_catalog.btrim(coalesce(p_terms, ''));
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  -- The assigned Steward, in the case's organization, while the case is
  -- visible to them (a restricted or scoped case included only as the case
  -- itself allows) and they are one of its readers (review:
  -- writers stay within readers).
  select x.* into c
  from public.member_cases x
  where x.id = p_case_id
    and x.steward_user_id = caller
    and x.organization_id = private.current_member_organization()
    and public.member_has_role(array['steward'])
    and private.member_case_visible_to_caller(x.id)
    and coalesce(private.casework_staff_can_access(x.id), false)
  for update of x;
  if c.id is null then
    if not public.member_has_role(array['coordinator']) then
      raise exception 'case unavailable' using errcode = '42501';
    end if;
    c := private.coordinator_case_for_update(p_case_id);
  end if;
  if not exists (
    select 1 from public.member_case_outcomes o
    where o.case_id = c.id and o.outcome = 'settled'
  ) then
    raise exception 'Record the case outcome as settled before its settlement.' using errcode = '22023';
  end if;
  if c.organization_id is null or c.chapter_id is null then
    raise exception 'This case has no chapter, so its settlement cannot be recorded.' using errcode = '22023';
  end if;

  if p_outcome_types is null or pg_catalog.cardinality(p_outcome_types) = 0 then
    raise exception 'Outcome types: choose at least one.' using errcode = '22023';
  end if;
  if not p_outcome_types <@ array['back_pay', 'reinstatement', 'policy_change', 'other']::text[] then
    raise exception 'Outcome types: each must be back_pay, reinstatement, policy_change or other.' using errcode = '22023';
  end if;
  -- Each type once, in the order the screens list them.
  clean_types := array(
    select k.kind
    from pg_catalog.unnest(array['back_pay', 'reinstatement', 'policy_change', 'other']::text[]) with ordinality k(kind, n)
    where k.kind = any (p_outcome_types)
    order by k.n
  );
  if 'back_pay' = any (clean_types) then
    if p_back_pay_cents is null or p_back_pay_cents <= 0 then
      raise exception 'Back pay: enter an amount above zero.' using errcode = '22023';
    end if;
    if p_back_pay_cents > 1000000000000 then
      raise exception 'Back pay: the amount is too large.' using errcode = '22023';
    end if;
  elsif p_back_pay_cents is not null then
    raise exception 'Back pay: leave the amount empty unless back pay is an outcome type.' using errcode = '22023';
  end if;
  if p_other_money_cents is not null and p_other_money_cents < 0 then
    raise exception 'Other money: the amount cannot be below zero.' using errcode = '22023';
  end if;
  if p_other_money_cents is not null and p_other_money_cents > 1000000000000 then
    raise exception 'Other money: the amount is too large.' using errcode = '22023';
  end if;
  if p_settled_on is null then
    raise exception 'Settlement date: enter the date the settlement was reached.' using errcode = '22023';
  end if;
  if p_settled_on > private.chapter_local_day(c.chapter_id) then
    raise exception 'Settlement date: it cannot be after today.' using errcode = '22023';
  end if;
  if p_settled_on < date '2000-01-01' then
    raise exception 'Settlement date: it cannot be before January 1, 2000.' using errcode = '22023';
  end if;
  -- Terms of only spaces, tabs or line breaks are blank.
  if clean_terms !~ '\S' or pg_catalog.char_length(clean_terms) > 4000 then
    raise exception 'Terms: enter 1 to 4000 characters.' using errcode = '22023';
  end if;
  if p_document_id is not null and not exists (
    select 1 from public.member_case_files f
    where f.id = p_document_id and f.case_id = c.id
      and f.confirmed_at is not null and f.removal_requested_at is null
  ) then
    raise exception 'That document is not on this case.' using errcode = '22023';
  end if;

  select s.* into prior from private.case_settlements s where s.case_id = c.id;
  insert into private.case_settlements (
    case_id, user_id, organization_id, chapter_id, settled_on, outcome_types,
    back_pay_cents, other_money_cents, terms, document_id, recorded_by
  )
  values (
    c.id, c.user_id, c.organization_id, c.chapter_id, p_settled_on, clean_types,
    p_back_pay_cents, p_other_money_cents, clean_terms, p_document_id, caller
  )
  on conflict (case_id) do update set
    user_id = excluded.user_id,
    organization_id = excluded.organization_id,
    chapter_id = excluded.chapter_id,
    settled_on = excluded.settled_on,
    outcome_types = excluded.outcome_types,
    back_pay_cents = excluded.back_pay_cents,
    other_money_cents = excluded.other_money_cents,
    terms = excluded.terms,
    document_id = excluded.document_id,
    recorded_by = excluded.recorded_by,
    updated_at = pg_catalog.now()
  returning * into saved;

  -- The same shape as the outcome audit: the prior and saved fields, the
  -- terms as the outcome audit keeps its summary.
  insert into public.coordinator_case_audit (case_id, user_id, actor_id, action, before_value, after_value)
  values (c.id, c.user_id, caller, 'settlement_recorded',
    case when prior.case_id is null then null else pg_catalog.jsonb_build_object(
      'settled_on', prior.settled_on, 'outcome_types', pg_catalog.to_jsonb(prior.outcome_types),
      'back_pay_cents', prior.back_pay_cents, 'other_money_cents', prior.other_money_cents,
      'terms', prior.terms, 'document_id', prior.document_id) end,
    pg_catalog.jsonb_build_object(
      'settled_on', saved.settled_on, 'outcome_types', pg_catalog.to_jsonb(saved.outcome_types),
      'back_pay_cents', saved.back_pay_cents, 'other_money_cents', saved.other_money_cents,
      'terms', saved.terms, 'document_id', saved.document_id));
  -- The member's "updated your case" access entry, as every staff case write.
  perform private.record_staff_case_update(c.id);

  return pg_catalog.jsonb_build_object(
    'caseId', saved.case_id,
    'settledOn', saved.settled_on,
    'outcomeTypes', pg_catalog.to_jsonb(saved.outcome_types),
    'backPayCents', saved.back_pay_cents,
    'otherMoneyCents', saved.other_money_cents,
    'terms', saved.terms,
    'documentId', saved.document_id,
    'updatedAt', saved.updated_at
  );
end;
end;
$function$;

-- 3. The settlement of one case, for the case's existing readers (owner
--    pick 1A): the member on their own case, or staff whom
--    private.casework_staff_can_access admits (the assigned Steward or
--    Grievance coordinator, a coordinator who covers the member, the
--    organization's Advisor, Admin or President, a restricted case only for
--    the assigned staff, Admin, President and active grants), always within
--    private.member_case_visible_to_caller (the restriction, scope and
--    identity rules). Visibility alone is a narrowing, not a reader: it is
--    true for any signed-in member on an unrestricted, unmarked case. null
--    when no settlement is recorded, and while the case's outcome is not
--    'settled': a settlement whose outcome changed is
--    hidden, as the summary leaves it out, and reads again, and can be
--    corrected, once the outcome is settled again.
create function public.get_case_settlement(p_case_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  c public.member_cases%rowtype;
  s private.case_settlements%rowtype;
  document_name text;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  select x.* into c from public.member_cases x where x.id = p_case_id;
  if c.id is null
     or not private.member_case_visible_to_caller(c.id)
     or not (c.user_id = (select auth.uid()) or coalesce(private.casework_staff_can_access(c.id), false)) then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  select x.* into s from private.case_settlements x where x.case_id = c.id;
  if s.case_id is null or not exists (
    select 1 from public.member_case_outcomes o
    where o.case_id = c.id and o.outcome = 'settled'
  ) then
    return null;
  end if;
  select f.filename into document_name
  from public.member_case_files f
  where f.id = s.document_id and f.case_id = c.id and f.removal_requested_at is null;
  return pg_catalog.jsonb_build_object(
    'caseId', s.case_id,
    'settledOn', s.settled_on,
    'outcomeTypes', pg_catalog.to_jsonb(s.outcome_types),
    'backPayCents', s.back_pay_cents,
    'otherMoneyCents', s.other_money_cents,
    'terms', s.terms,
    'documentId', case when document_name is null then null else s.document_id end,
    'documentName', document_name,
    'createdAt', s.created_at,
    'updatedAt', s.updated_at
  );
end;
$function$;

-- 4. A chapter's settlements over the last four calendar quarters, on the
--    chapter's own day (project decision). Readers: the chapter's Grievance
--    coordinator, Admin or President, or the organization's Grievance
--    coordinator, Advisor, Admin or President, in the caller's current
--    organization. Every settled case with a settlement counts; a restricted
--    case's amount is in the total only for a reader who can open the case
--    (the reader rule of public.get_case_settlement).
--    A quarter with fewer than 3 included money settlements (the named floor)
--    withholds its money total and that count.
create function public.get_case_settlement_summary(p_chapter_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
  today date;
  first_quarter date;
  result jsonb;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'settlement summary unavailable' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  select ch.organization_id into org from public.chapters ch where ch.id = p_chapter_id;
  if org is null
     or org is distinct from private.current_member_organization()
     or private.organization_is_platform(org)
     or not (coalesce(private.member_has_chapter_role(p_chapter_id, array['coordinator', 'admin', 'vp']), false)
       or coalesce(private.has_organization_role(org, array['coordinator', 'advisor', 'admin', 'vp']), false)) then
    raise exception 'settlement summary unavailable' using errcode = '42501';
  end if;
  today := private.chapter_local_day(p_chapter_id);
  first_quarter := (pg_catalog.date_trunc('quarter', today::timestamp) - interval '9 months')::date;

  with quarters as (
    select q.n, (first_quarter + pg_catalog.make_interval(months => 3 * q.n))::date as starts_on
    from pg_catalog.generate_series(0, 3) q(n)
  ),
  settled as (
    select s.settled_on, s.outcome_types,
      coalesce(s.back_pay_cents, 0) + coalesce(s.other_money_cents, 0) as money,
      (not c.is_restricted
        or (private.member_case_visible_to_caller(c.id)
          and (c.user_id = (select auth.uid()) or coalesce(private.casework_staff_can_access(c.id), false)))) as amount_included
    from private.case_settlements s
    join public.member_cases c on c.id = s.case_id
    join public.member_case_outcomes o on o.case_id = s.case_id and o.outcome = 'settled'
    where s.organization_id = org
      and s.chapter_id = p_chapter_id
      and s.settled_on >= first_quarter
      and c.learning_undone_at is null
  ),
  per_quarter as (
    select q.n, q.starts_on,
      pg_catalog.count(x.settled_on)::integer as settlements,
      (pg_catalog.count(*) filter (where 'back_pay' = any (x.outcome_types)))::integer as back_pay,
      (pg_catalog.count(*) filter (where 'reinstatement' = any (x.outcome_types)))::integer as reinstatement,
      (pg_catalog.count(*) filter (where 'policy_change' = any (x.outcome_types)))::integer as policy_change,
      (pg_catalog.count(*) filter (where 'other' = any (x.outcome_types)))::integer as other,
      coalesce(pg_catalog.sum(x.money) filter (where x.amount_included), 0)::bigint as money_cents,
      (pg_catalog.count(*) filter (where x.amount_included and x.money > 0))::integer as money_settlements
    from quarters q
    left join settled x
      on x.settled_on >= q.starts_on
     and x.settled_on < (q.starts_on + interval '3 months')::date
    group by q.n, q.starts_on
  )
  select pg_catalog.jsonb_build_object(
    'floor', 3,
    'quarters', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'quarter', pg_catalog.to_char(p.starts_on, 'YYYY') || '-Q' || pg_catalog.date_part('quarter', p.starts_on)::integer,
      'startsOn', p.starts_on,
      'settlements', p.settlements,
      'byType', pg_catalog.jsonb_build_object(
        'back_pay', p.back_pay, 'reinstatement', p.reinstatement,
        'policy_change', p.policy_change, 'other', p.other),
      'moneyCents', case when p.money_settlements < 3 then null else p.money_cents end,
      'moneySettlements', case when p.money_settlements < 3 then null else p.money_settlements end,
      'moneyWithheld', p.money_settlements < 3
    ) order by p.n), '[]'::jsonb))
  into result
  from per_quarter p;
  return result;
end;
$function$;

revoke all on function public.save_case_settlement(uuid, date, text[], bigint, bigint, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_case_settlement(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_case_settlement_summary(text) from public, anon, authenticated, service_role;
grant execute on function public.save_case_settlement(uuid, date, text[], bigint, bigint, text, uuid) to authenticated;
grant execute on function public.get_case_settlement(uuid) to authenticated;
grant execute on function public.get_case_settlement_summary(text) to authenticated;

-- 5. A settlement ties private.case_settlements to public.member_cases, so a
-- demo-seed case whose settlement a person recorded reads as touched. Both
-- functions are restated exactly as installed (20261218273000) with only the
-- case_settlements part added to each.

CREATE OR REPLACE FUNCTION private.demo_seed_case_graph_digest(p_case_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'public.member_cases' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['updated_at', 'deadline_notice_7_sent_at', 'deadline_notice_3_sent_at', 'deadline_notice_1_sent_at'])::text,
      '|'), '')) as part
      from public.member_cases x
      where x.id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), ''))
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.casework_access_grants' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_access_grants x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alerts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alerts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alert_acknowledgements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alert_acknowledgements x
      where x.alert_id in (select id from alerts)
    union all
    select 'public.casework_audit_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_audit_events x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklists' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklists x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklist_items' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklist_items x
      where x.checklist_id in (select id from checklists)
    union all
    select 'public.casework_deadlines' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadlines x
      where x.case_id = p_case_id
    union all
    select 'public.casework_deadline_extensions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadline_extensions x
      where x.deadline_id in (select id from deadlines)
    union all
    select 'public.casework_entity_links' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_entity_links x
      where x.source_case_id = p_case_id or x.target_case_id = p_case_id
    union all
    select 'public.casework_intake_drafts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_intake_drafts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_entries x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_addenda' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_addenda x
      where x.entry_id in (select id from entries)
    union all
    select 'public.casework_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_reports x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_pattern_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_pattern_reports x
      where x.report_id in (select id from reports)
    union all
    select 'public.casework_step_transitions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_step_transitions x
      where x.case_id = p_case_id
    union all
    select 'public.casework_strength_analyses' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_strength_analyses x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_vp_case_reviews' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'private.member_draft_steward_shares' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_draft_steward_shares x
      where x.form_id in (select id from forms)
    union all
    select 'public.chapter_threads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_thread_reply_reads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_thread_reply_reads x
      where x.root_post_id in (select id from posts)
    union all
    select 'public.member_message_reactions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'private.member_notification_event_sources' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_event_sources x
      where x.notification_id in (select id from notices)
    union all
    select 'public.member_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.learning_held_meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.learning_held_meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_identity_privacy' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_identity_privacy x
      where x.case_id = p_case_id
    union all
    select 'private.case_row_topic_marks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_row_topic_marks x
      where x.case_id = p_case_id
    union all
    select 'private.casework_escalation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.casework_escalation_flags x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    -- Also sign the marker so a write still in flight during the census
    -- invalidates the plan even if its timestamp predates the census.
    select 'private.demo_seed_case_transient_activity' as tbl,
      coalesce((select extract(epoch from x.changed_at)::text
        from private.demo_seed_case_transient_activity x where x.case_id = p_case_id), '') as part
    union all
    select 'public.member_case_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'private.chapter_workplace_issues' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_settlements x
      where x.case_id = p_case_id
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;
revoke all on function private.demo_seed_case_graph_digest(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.demo_seed_case_activity(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'versions:' || v.record_table as tbl, max(v.at) as at from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
      group by v.record_table
    union all
    select 'versions:other', max(v.at) from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table not in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
    union all
    select 'public.casework_retaliation_flags', max(greatest(x.created_at, x.updated_at, x.reviewed_at))
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates', max(x.created_at)
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts', max(x.created_at)
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes', max(greatest(x.recorded_at, x.updated_at))
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit', max(x.created_at)
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit', max(x.created_at)
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', max(x.created_at)
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.member_vp_case_reviews', max(x.reviewed_at)
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports', max(greatest(x.created_at, x.updated_at))
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes', max(greatest(x.created_at, x.reviewed_at))
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log', max(greatest(x.created_at, x.updated_at, x.archived_at))
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions', max(x.changed_at)
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms', max(greatest(x.created_at, x.updated_at, x.submitted_at, x.reviewed_at, x.filer_signed_at, x.artifact_approved_at))
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners', max(greatest(x.invited_at, x.responded_at, x.signed_at))
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files', max(greatest(x.created_at, x.confirmed_at, x.deletion_requested_at))
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures', max(greatest(x.created_at, x.consented_at))
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'public.chapter_threads', max(greatest(x.created_at, x.updated_at, x.resolved_at))
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts', max(greatest(x.created_at, x.edited_at, x.deleted_at))
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'public.member_message_reactions', max(x.created_at)
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages', max(x.saved_at)
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders', max(greatest(x.created_at, x.delivered_at))
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries', max(x.delivered_at)
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options', max(x.created_at)
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications', max(greatest(x.created_at, x.read_at))
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'public.member_notification_deliveries', max(greatest(x.created_at, x.updated_at, x.sent_at))
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts', max(x.delivered_at)
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries', max(greatest(x.created_at, x.updated_at))
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects', max(greatest(x.created_at, x.rolled_back_at))
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records', max(greatest(x.created_at, x.updated_at, x.archived_at, x.published_at, x.pinned_at))
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions', max(x.created_at)
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance', max(x.recorded_at)
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches', max(greatest(x.created_at, x.delivered_at))
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices', max(greatest(x.created_at, x.updated_at, x.processed_at))
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags', max(greatest(x.created_at, x.updated_at))
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states', max(x.updated_at)
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'public.casework_audit_events:actor', max(x.created_at) from public.casework_audit_events x
      where x.case_id = p_case_id and x.actor_user_id is not null
    union all
    select 'public.casework_entity_links:target', max(x.created_at) from public.casework_entity_links x where x.target_case_id = p_case_id
    union all
    select 'public.member_case_files:seed-file-removed', max(greatest(x.removal_requested_at, x.cleanup_requested_at)) from public.member_case_files x
      join private.demo_seed_case_files r on r.file_id = x.id and r.row_created_at = x.created_at
        and r.object_name = x.object_name and r.uploaded_by = x.uploaded_by
        and r.removal_id is null and r.closed_at is null where x.case_id = p_case_id
    union all
    select 'private.learning_action_journal:case', max(x.created_at) from private.learning_action_journal x
      where x.target_table = 'public.member_cases' and x.target_id = p_case_id::text and x.actor_user_id is not null
    union all
    select 'private.demo_seed_case_transient_activity', x.changed_at
      from private.demo_seed_case_transient_activity x where x.case_id = p_case_id
    union all
    select 'private.chapter_workplace_issues', max(greatest(x.created_at, x.updated_at, x.closed_at))
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members', max(x.added_at)
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events', max(x.at)
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements', max(greatest(x.created_at, x.updated_at))
      from private.case_settlements x
      where x.case_id = p_case_id
  )
  select coalesce(pg_catalog.jsonb_object_agg(tbl, at order by tbl) filter (where at is not null), '{}'::jsonb) from parts
$function$;
revoke all on function private.demo_seed_case_activity(uuid) from public, anon, authenticated, service_role;

-- 6. The member's settlements go with their account, as the case does; the
-- recorder becomes null and the settlement is kept. Neither is exported: the
-- member reads the settlement on the case.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values
  ('private', 'case_settlements', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
   'Staff-recorded casework settlement; the member reads it on the case; not portable member content.',
   'The case owner''s settlements are deleted with the account, as the case is.'),
  ('private', 'case_settlements', 'recorded_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Retained, shared, staff, security, or control attribution is not caller-owned portable content; a dedicated privacy-safe projection is required before inclusion.',
   'The recorder becomes null on account deletion; the settlement is kept.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'case_settlements'
    and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (s.kind = 'function' and s.schema_name = 'public' and s.object_name in (
    'save_case_settlement(p_case_id uuid, p_settled_on date, p_outcome_types text[], p_back_pay_cents bigint, p_other_money_cents bigint, p_terms text, p_document_id uuid)',
    'get_case_settlement(p_case_id uuid)',
    'get_case_settlement_summary(p_chapter_id text)'))
  or (s.kind = 'function' and s.schema_name = 'private'
    and s.object_name in ('demo_seed_case_graph_digest(p_case_id uuid)', 'demo_seed_case_activity(p_case_id uuid)'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $guard$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after grievance settlement records: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$guard$;

notify pgrst, 'reload schema';
commit;

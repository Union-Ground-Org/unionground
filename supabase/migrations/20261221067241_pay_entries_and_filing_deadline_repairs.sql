-- BUG-UNIONGROUND-HELD-RIGHTS-AND-PAY-FEATURES-FIXES-BEFORE-RELEASE-20261223 (#15633)
-- and, in point 2, BUG-UNIONGROUND-CASE-WINDOW-LOSES-THE-FIRST-INPUT-20261224 (#15869).
-- Functions only: no table, no row, no switch. The pay and proof log and the wage
-- claim deadlines stay held.
--
-- 1. A pay and proof entry takes an optional request key. The same key and words
--    from the same member, however late, return the entry they made the first
--    time. Without a key the 10 seconds of 20261221067086 hold as before.
-- 2. Taking back the last move: a filing deadline the program restored with its
--    extension, or marked missed, is not work on the new step. Nor is the
--    deletion of an account, which only clears its name on the extensions it
--    asked for or decided. A person's own request or decision counts, also
--    after their account is deleted.
-- 3. A filing deadline whose reminder was sent, waived by a Steward and reopened
--    after the member's state changed, got a second reminder: the check of its
--    state waives it once more in the same call and clears the sent mark. The
--    second pass now writes back the reminder the first pass left.
-- 4. In a practice period, Undo of a reopening was refused when that check
--    changed the reopened deadline itself. Those changes now join the same
--    practice action, limited to this one deadline.
--
-- The complete definitions are pinned before and after; owners and grants stay.
-- Needs 20261221067086, 20261221067097 and 20261221067228.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $reviewed$
declare
  patch record;
begin
  for patch in select * from (values
    ('public.create_member_evidence_log_entry(text,text,text,timestamptz,numeric,date,text,date,timestamptz,timestamptz,text,integer,text,text,text,text)', 'add080d3bee852966660f3ae623f6bb0'),
    ('private.casework_last_move(uuid)', '618ea39a7de4514973ef0aaa5be5ec9e'),
    ('public.casework_set_deadline_status(uuid,text)', '809da79a9c3cc76f153240e458a99b8d')
  ) v(signature, digest) loop
    if md5(pg_get_functiondef(to_regprocedure(patch.signature))) is distinct from patch.digest then
      raise exception 'unexpected definition: %', patch.signature using errcode = '55000';
    end if;
  end loop;
end;
$reviewed$;

drop function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text);
create function public.create_member_evidence_log_entry(p_entry_kind text, p_title text, p_notes text default null, p_occurred_at timestamptz default null, p_hours_worked numeric default null, p_work_date date default null, p_pay_offer_facility text default null, p_pay_offer_shift_date date default null, p_pay_offer_shift_start timestamptz default null, p_pay_offer_shift_end timestamptz default null, p_pay_offer_role text default null, p_pay_offer_rate_cents integer default null, p_pay_offer_currency text default null, p_pay_offer_agency text default null, p_witness_name text default null, p_witness_contact text default null, p_request_key uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  scope text;
  prior_id uuid;
  prior public.member_evidence_log_entries%rowtype;
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_request_key is not null then
    -- A keyed retry can come much later, even from a new session. Recheck
    -- the same gates as the writer before looking up this member's receipt.
    if auth.uid() is null or not private.mfa_satisfied() then
      raise exception 'authentication required' using errcode = '42501';
    end if;
    perform private.member_pin_require_full_session();
    org := private.current_member_organization();
    if org is null or private.pay_and_proof_log_enabled() is not true then
      raise exception 'pay and proof log off' using errcode = '42501';
    end if;
    scope := org::text || ':' || auth.uid()::text;
    select k.storage_key into prior_id from private.scoped_operation_keys k
      where k.namespace = 'evidence_log_entry' and k.scope_key = scope and k.request_key = p_request_key;
    if found then
      select * into prior from public.member_evidence_log_entries e
        where e.id = prior_id and e.organization_id = org and e.user_id = auth.uid()
          and e.archived_at is null;
      if not found then
        raise exception 'entry unavailable' using errcode = '42501';
      end if;
      -- Compare the fields the writer keeps, not notes copied to a receipt.
      -- Sharing, attachments and the server's timestamp are not draft fields.
      if row(prior.entry_kind, prior.title, prior.notes, prior.occurred_at,
          prior.hours_worked, prior.work_date, prior.pay_offer_facility, prior.pay_offer_shift_date,
          prior.pay_offer_shift_start, prior.pay_offer_shift_end, prior.pay_offer_role,
          prior.pay_offer_rate_cents, prior.pay_offer_currency, prior.pay_offer_agency,
          prior.witness_name, prior.witness_contact)
        is distinct from row(pg_catalog.btrim(p_entry_kind), pg_catalog.btrim(p_title),
          nullif(pg_catalog.btrim(p_notes), ''), p_occurred_at,
          case when prior.entry_kind = 'hours' then pg_catalog.round(p_hours_worked, 2) end,
          case when prior.entry_kind = 'hours' then p_work_date end,
          case when prior.entry_kind = 'pay_offer' then pg_catalog.btrim(p_pay_offer_facility) end,
          case when prior.entry_kind = 'pay_offer' then p_pay_offer_shift_date end,
          case when prior.entry_kind = 'pay_offer' then p_pay_offer_shift_start end,
          case when prior.entry_kind = 'pay_offer' then p_pay_offer_shift_end end,
          case when prior.entry_kind = 'pay_offer' then pg_catalog.btrim(p_pay_offer_role) end,
          case when prior.entry_kind = 'pay_offer' then p_pay_offer_rate_cents end,
          case when prior.entry_kind = 'pay_offer' then coalesce(nullif(pg_catalog.upper(pg_catalog.btrim(p_pay_offer_currency)), ''), 'USD') end,
          case when prior.entry_kind = 'pay_offer' then pg_catalog.btrim(p_pay_offer_agency) end,
          case when prior.entry_kind = 'witness' then nullif(pg_catalog.btrim(p_witness_name), '') end,
          case when prior.entry_kind = 'witness' then nullif(pg_catalog.btrim(p_witness_contact), '') end) then
        raise exception 'request key already used for a different entry' using errcode = '22023';
      end if;
      return private.member_evidence_log_entry_json(prior);
    end if;

    -- The graph lock serializes this member's writes. The entry's own random
    -- UUID is the opaque storage key. Both inserts commit or neither does.
    first_answer := private.create_member_evidence_log_entry_once(p_entry_kind, p_title, p_notes, p_occurred_at, p_hours_worked, p_work_date, p_pay_offer_facility, p_pay_offer_shift_date, p_pay_offer_shift_start, p_pay_offer_shift_end, p_pay_offer_role, p_pay_offer_rate_cents, p_pay_offer_currency, p_pay_offer_agency, p_witness_name, p_witness_contact);
    insert into private.scoped_operation_keys
      (namespace, scope_key, request_key, storage_key, organization_id, actor_user_id)
      values ('evidence_log_entry', scope, p_request_key, (first_answer ->> 'id')::uuid, org, auth.uid());
    return first_answer;
  end if;

  -- Older clients still use the ten-second, same-session guard.
  sent_key := private.repeated_write_key('/rpc/create_member_evidence_log_entry', pg_catalog.jsonb_build_array(p_entry_kind, p_title, p_notes, p_occurred_at, p_hours_worked, p_work_date, p_pay_offer_facility, p_pay_offer_shift_date, p_pay_offer_shift_start, p_pay_offer_shift_end, p_pay_offer_role, p_pay_offer_rate_cents, p_pay_offer_currency, p_pay_offer_agency, p_witness_name, p_witness_contact));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/create_member_evidence_log_entry');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.create_member_evidence_log_entry_once(p_entry_kind, p_title, p_notes, p_occurred_at, p_hours_worked, p_work_date, p_pay_offer_facility, p_pay_offer_shift_date, p_pay_offer_shift_start, p_pay_offer_shift_end, p_pay_offer_role, p_pay_offer_rate_cents, p_pay_offer_currency, p_pay_offer_agency, p_witness_name, p_witness_contact)));
end;
$$;
revoke all on function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text, uuid) to authenticated;

create or replace function private.casework_last_move(p_case_id uuid)
returns table (state text, transition_id uuid, from_step text, to_step text, moved_at timestamptz,
  move_version bigint, deadline_id uuid, checklist_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  c public.member_cases%rowtype;
  t public.casework_step_transitions%rowtype;
  details jsonb;
  move_event bigint;
  procedure_key uuid;
begin
  caller := (select auth.uid());
  select * into c from public.member_cases x where x.id = p_case_id;
  if caller is null or c.id is null or private.casework_staff_can_access(c.id) is not true then
    state := 'not_allowed';
    return next;
    return;
  end if;
  select x.* into t from public.casework_step_transitions x
    where x.case_id = c.id
    order by x.created_at desc,
      (select pg_catalog.max(v.id) from private.casework_record_versions v
        where v.record_table = 'casework_step_transitions' and v.record_id = x.id::text and v.op = 'INSERT') desc nulls last,
      x.id desc
    limit 1;
  if t.id is null then
    state := 'none';
    return next;
    return;
  end if;
  transition_id := t.id;
  from_step := t.from_step;
  to_step := t.to_step;
  moved_at := t.created_at;
  -- "is not true", never "not (...)": a case without a Steward, or a move whose
  -- author has left, makes the first part NULL, and NULL is no permission.
  if (
    (c.steward_user_id = caller and t.transitioned_by = caller)
    or (public.member_has_role(array['coordinator']) and private.member_case_visible_to_caller(c.id)
      and private.coordinator_covers_case_id(c.id))
  ) is not true then
    state := 'not_allowed';
    return next;
    return;
  end if;
  -- Only casework_advance_step writes step_advanced for a move.
  select e.metadata, e.id into details, move_event from public.casework_audit_events e
    where e.case_id = c.id and e.event_type = 'step_advanced' and e.entity_id = t.id
    order by e.id desc limit 1;
  select pg_catalog.max(v.id) into move_version from private.casework_record_versions v
    where v.record_table = 'casework_step_transitions' and v.record_id = t.id::text and v.op = 'INSERT';
  if details is null or move_version is null or c.step is distinct from t.to_step then
    state := 'not_a_move';
    return next;
    return;
  end if;
  if c.status = 'resolved' then
    state := 'closed';
    return next;
    return;
  end if;
  procedure_key := private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type);
  if procedure_key is not null and not exists (
    select 1 from public.casework_procedure_steps s where s.procedure_id = procedure_key and s.key = t.from_step
  ) then
    state := 'step_gone';
    return next;
    return;
  end if;
  -- What the move itself added: its deadline shares the move's created_at and
  -- follows it in the case history; its checklist is named by its audit row.
  select d.id into deadline_id from public.casework_deadlines d
    where d.case_id = c.id and d.kind = 'procedure' and d.created_at = t.created_at
      and exists (select 1 from private.casework_record_versions v
        where v.record_table = 'casework_deadlines' and v.record_id = d.id::text and v.op = 'INSERT' and v.id > move_version)
    limit 1;
  select k.id into checklist_id from public.casework_checklists k
    where k.case_id = c.id and k.id::text = details ->> 'checklistId';
  if exists (
    select 1 from public.casework_checklist_items i
    where i.checklist_id = casework_last_move.checklist_id and i.completed_at is not null
  ) or exists (
    -- The deadline that would be withdrawn: decided, or asked to be extended.
    -- Read from the row itself, because a deleted account leaves no actor.
    select 1 from public.casework_deadlines d
    where d.id = casework_last_move.deadline_id
      and (d.status not in ('active', 'missed')
        or exists (select 1 from public.casework_deadline_extensions e where e.deadline_id = d.id))
  ) or exists (
    -- A person's decision still counts after account deletion nulls the
    -- actor. Compare audit sequence numbers, not transaction timestamps.
    -- Automatic retirements and restorations carry the writer's reason.
    select 1 from public.casework_audit_events a
    join public.casework_deadlines d on d.id = a.entity_id and d.case_id = a.case_id
    where a.case_id = c.id and a.id > move_event and d.kind = 'filing'
      and a.event_type = 'deadline_decided' and a.entity_type = 'deadline'
      and (a.metadata ->> 'reason' in ('filing_state_changed', 'claim_kind_changed',
        'reference_window_withdrawn', 'filing_window_restored')) is not true
      -- The minute sweep's own "missed" names no person and no reason.
      and (a.metadata ->> 'automatic') is distinct from 'true'
  ) or exists (
    -- Any deadline a person added, moved, decided or was asked to extend since.
    -- Settling an earlier step's own deadline is part of moving on, and goes
    -- back with the move. A deleted account leaves no actor on its work either,
    -- so a change without one is work too, except what the minute sweep does by
    -- itself: mark a deadline missed, stamp a reminder, and keep the filing
    -- windows of the case's state (private.casework_filing_deadline_label).
    select 1 from private.casework_record_versions v
    where v.case_id = c.id and v.id > move_version
      and v.record_table in ('casework_deadlines', 'casework_deadline_extensions')
      -- NULL-safe: a step without a clock of its own has no deadline_id.
      and not (v.op = 'INSERT' and v.record_table = 'casework_deadlines' and v.record_id is not distinct from deadline_id::text)
      and not (v.op = 'UPDATE' and v.record_table = 'casework_deadlines'
        and v.new_row ->> 'kind' = 'procedure' and v.record_id is distinct from deadline_id::text
        and v.old_row - array['status', 'updated_at'] = v.new_row - array['status', 'updated_at'])
      -- A deleted account only clears its name on an extension it asked for or
      -- decided (both columns are set null); nothing else of the row changes.
      and not (v.op = 'UPDATE' and v.record_table = 'casework_deadline_extensions'
        and v.old_row - array['requested_by', 'decided_by'] = v.new_row - array['requested_by', 'decided_by']
        and (v.new_row ->> 'requested_by' is null or v.new_row ->> 'requested_by' is not distinct from v.old_row ->> 'requested_by')
        and (v.new_row ->> 'decided_by' is null or v.new_row ->> 'decided_by' is not distinct from v.old_row ->> 'decided_by'))
      and (v.actor is null and v.record_table = 'casework_deadlines' and (
        (v.op = 'UPDATE' and v.new_row ->> 'due_at' = v.old_row ->> 'due_at'
          and (v.new_row ->> 'status' = 'missed' or v.new_row ->> 'status' = v.old_row ->> 'status'))
        or (v.op in ('INSERT', 'UPDATE') and v.new_row ->> 'kind' = 'filing'
          and v.new_row ->> 'label' ~ '^([A-Z]{2}|Federal) filing window: '
          and v.new_row ->> 'status' in ('active', 'waived', 'missed', 'extended'))
      )) is not true
  ) then
    state := 'worked';
    return next;
    return;
  end if;
  state := 'ready';
  return next;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_set_deadline_status(p_deadline_id uuid, p_status text)
 RETURNS public.casework_deadlines
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_previous text;
  v_status text;
  v_window boolean;
  v_reset boolean;
  v_reopened public.casework_deadlines%rowtype;
  v_action uuid;
  v_later private.casework_record_versions%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_staff_can_change(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('met', 'waived', 'active') then
    raise exception 'invalid deadline status' using errcode = '22023';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for update;
  if not found or not private.casework_staff_can_change(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  v_previous := v_deadline.status;
  -- A statutory window casework_upsert_wage_filing_deadlines_for_case added.
  -- Open again, it keeps the date of an extension staff approved.
  v_window := v_deadline.kind = 'filing' and v_deadline.label ~ '^(Federal|[A-Z]{2}) filing window: '
    and v_deadline.created_by is not distinct from (select c.user_id from public.member_cases c where c.id = v_deadline.case_id);
  v_status := case
    when p_status = 'active' and v_window and exists (
      select 1 from public.casework_deadline_extensions e
      where e.deadline_id = v_deadline.id and e.status = 'approved' and e.requested_due_at = v_deadline.due_at
    ) then 'extended'
    else p_status
  end;
  if v_previous = v_status then
    -- Keeping a filing deadline waived that Union Ground waived by itself is a
    -- decision: recorded once, it stops the row from coming back when its
    -- state or claim applies again (#15420 r3o3). Without the writer's
    -- 'expired' the screens no longer offer Keep waived.
    if p_status = 'waived' and v_deadline.kind = 'filing'
       and private.casework_filing_row_decision(v_deadline.case_id, v_deadline.id) = 'automatic' then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
        'deadline_decided', 'deadline', v_deadline.id,
        pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
      update public.casework_deadlines set reminder_disposition = null, reminder_sent_at = null
        where id = v_deadline.id returning * into v_deadline;
    end if;
    return v_deadline;
  end if;
  if p_status in ('met', 'waived') then
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because the deadline was settled.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  -- Reopening a statutory window asks the writer at once whether it applies,
  -- so that a later change of state meets an ordinary row. One that a person
  -- had waived and that no longer applies gets the writer's own waiver on
  -- record first; the second pass then records the person's reopening after it,
  -- and that stands.
  for pass in 1..2 loop
    -- Open again, a window whose reminder never went out gets a fresh one: the
    -- writer clears it, and one that came due while the row was settled is
    -- stale. A person's waiver only clears the writer's mark.
    v_reset := v_window and case p_status
      when 'active' then v_deadline.reminder_at is null or v_deadline.reminder_disposition is distinct from 'sent'
      when 'waived' then v_deadline.reminder_at is null
      else false
    end;
    if pass = 1 then
      update public.casework_deadlines
        set status = v_status, updated_at = pg_catalog.now(),
            reminder_at = case when v_reset and p_status = 'active'
              then private.casework_filing_reminder_at(due_at, pg_catalog.now()) else reminder_at end,
            reminder_disposition = case when v_reset then null else reminder_disposition end,
            reminder_sent_at = case when v_reset then null else reminder_sent_at end
        where id = v_deadline.id returning * into v_deadline;
      v_reopened := v_deadline;
    else
      -- The writer waived the row between the passes and cleared its reminder.
      -- The first pass had settled it: a reminder already sent stays sent.
      update public.casework_deadlines
        set status = v_status, updated_at = pg_catalog.now(),
            reminder_at = v_reopened.reminder_at,
            reminder_disposition = v_reopened.reminder_disposition,
            reminder_sent_at = v_reopened.reminder_sent_at
        where id = v_deadline.id returning * into v_deadline;
    end if;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
      'deadline_decided', 'deadline', v_deadline.id,
      pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
    if pass = 1 then
      -- Before the writer runs: a practice action covers this deadline, never
      -- what the writer then settles beside it.
      v_action := private.learning_casework_journal('casework_deadline_status', v_deadline.case_id);
    end if;
    exit when not v_window or p_status <> 'active';
    perform private.casework_upsert_wage_filing_deadlines_for_case(v_deadline.case_id, null, true, null);
    select * into v_deadline from public.casework_deadlines where id = v_deadline.id;
    exit when v_deadline.status <> 'waived';
    v_previous := 'waived';
  end loop;
  -- What the writer then changed on this deadline itself (its date after a
  -- corrected incident date, or a waiver and the second pass) belongs to the
  -- same practice action. Without it Undo answered that something had changed
  -- since. What it settled on other deadlines stays out.
  if v_action is not null then
    for v_later in
      select r.* from private.casework_record_versions r
      where r.actor = (select auth.uid()) and r.at >= pg_catalog.statement_timestamp()
        and r.case_id = v_deadline.case_id
        and r.record_table = 'casework_deadlines' and r.record_id = v_deadline.id::text and r.op = 'UPDATE'
        and not exists (select 1 from private.learning_action_journal j where j.before_ref = r.id)
      order by r.id
    loop
      perform private.learning_journal_append('casework_deadlines_change', 'public.casework_deadlines', v_later.record_id, v_action,
        private.learning_fingerprint(private.learning_casework_stable('casework_deadlines', v_later.new_row)), v_later.id, null);
    end loop;
  end if;
  return v_deadline;
end;
$function$;

do $reviewed$
declare
  patch record;
begin
  for patch in select * from (values
    ('public.create_member_evidence_log_entry(text,text,text,timestamptz,numeric,date,text,date,timestamptz,timestamptz,text,integer,text,text,text,text,uuid)', '08e5fda81b203f5c1f57726ec98e7752'),
    ('private.casework_last_move(uuid)', '73769e3b0ca44db607d6379094f0c34c'),
    ('public.casework_set_deadline_status(uuid,text)', 'b674ad82311207089a231bd46246e935')
  ) v(signature, digest) loop
    if md5(pg_get_functiondef(to_regprocedure(patch.signature))) is distinct from patch.digest then
      raise exception 'unexpected definition: %', patch.signature using errcode = '55000';
    end if;
  end loop;
end;
$reviewed$;

notify pgrst, 'reload schema';
commit;

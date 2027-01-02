-- BUG-UNIONGROUND-HELD-RIGHTS-AND-PAY-FEATURES-FIXES-BEFORE-RELEASE-20261223 (#15633)
-- Part B, at the end of this file, is #16888: the retaliation filing deadline.
--
-- Part A, #15633. Functions only: no table, no row, no grant, no switch. The pay and proof log and
-- the wage claim deadlines stay held.
--
-- 1. "Or start a new case with this entry" opens one case. An entry that already
--    has a live case is answered with that case, marked alreadyAttached, however
--    late and whatever title is sent. No request key is needed: the entry itself
--    says which case it has. A case that was undone does not count.
-- 2. A Steward who reopens a filing deadline that the program had waived gets no
--    second reminder when one already went out for the same date.
-- 3. In a practice period, Undo of a change to a deadline also puts back whether
--    its reminder was sent.
-- 4. An approved extension gives the new date a reminder of its own. Until now it
--    changed only the date: after a reminder for the old date none came for the
--    new one, and one not yet sent still came at the time of the old date. This
--    is so for every case deadline, not only for the held ones. The automatic
--    notices to staff in the last days before a deadline follow the new date
--    already and are not touched.
--    Only extensions approved from now on. A deadline that was extended before
--    keeps the reminder it has: the minute job reads reminder_at and the mark and
--    never sets a new one. No row is changed here.
--
-- The complete definitions are pinned before and after; owners and grants stay.
-- Needs 20261205190813, 20261221067086, 20261221067228 and 20261221067241.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $reviewed$
declare
  patch record;
begin
  for patch in select * from (values
    ('private.attach_member_evidence_log_to_case_once(uuid,uuid,text,text,boolean)', 'c1b4f18bbaa621c1ea11e76f54217357'),
    ('public.casework_set_deadline_status(uuid,text)', 'b674ad82311207089a231bd46246e935'),
    ('private.learning_undo_casework(text,jsonb)', '26efd572f8209706c04e0b298a09bbce'),
    ('public.casework_decide_deadline_extension(uuid,text,text)', '1d7a02aa606c2a599f0507d5ef0f62f1')
  ) v(signature, digest) loop
    if md5(pg_get_functiondef(to_regprocedure(patch.signature))) is distinct from patch.digest then
      raise exception 'unexpected definition: %', patch.signature using errcode = '55000';
    end if;
  end loop;
end;
$reviewed$;

create or replace function private.attach_member_evidence_log_to_case_once(
  p_entry_id uuid,
  p_case_id uuid default null,
  p_new_case_title text default null,
  p_new_case_type text default 'Pay',
  p_include_notes boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(
    array[(select auth.uid())],
    case when p_case_id is not null then array[p_case_id] else array[]::uuid[] end
  );
declare
  caller uuid := (select auth.uid());
  org uuid;
  entry_row public.member_evidence_log_entries%rowtype;
  case_row public.member_cases%rowtype;
  target_case_id uuid;
  created jsonb;
  clean_title text;
  clean_type text;
  incident_day date;
  updated public.member_evidence_log_entries%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  if org is null or not private.organization_feature_enabled(org, 'features.rights.pay_and_proof_log') then
    raise exception 'pay and proof log off' using errcode = '42501';
  end if;
  select * into entry_row from public.member_evidence_log_entries
  where id = p_entry_id and user_id = caller and organization_id = org and archived_at is null
  for update;
  if entry_row.id is null then
    raise exception 'entry unavailable' using errcode = '42501';
  end if;
  if entry_row.shared_with_steward is distinct from true then
    raise exception 'share this entry with your steward before attaching it to a case' using errcode = '22023';
  end if;

  if p_case_id is not null then
    select * into case_row from public.member_cases c
    where c.id = p_case_id
      and c.user_id = caller
      and c.organization_id = org
      and private.member_case_is_live(c.id)
    for update of c;
    if case_row.id is null then
      raise exception 'case unavailable' using errcode = '22023';
    end if;
    target_case_id := case_row.id;
  elsif entry_row.attached_case_id is not null and private.member_case_is_live(entry_row.attached_case_id) then
    -- The entry already started a case, or was attached to one, and the answer
    -- was lost: this is the same request again, also with another title or
    -- from another sign-in. A case that was undone does not count.
    return private.member_evidence_log_entry_json(entry_row) || pg_catalog.jsonb_build_object('alreadyAttached', true);
  else
    clean_title := pg_catalog.btrim(coalesce(nullif(pg_catalog.btrim(coalesce(p_new_case_title, '')), ''), entry_row.title));
    clean_type := coalesce(nullif(pg_catalog.btrim(coalesce(p_new_case_type, '')), ''), 'Pay');
    incident_day := coalesce(
      entry_row.pay_offer_shift_date,
      entry_row.work_date,
      private.local_day(entry_row.time_zone, coalesce(entry_row.occurred_at, entry_row.recorded_at))
    );
    if incident_day is not null and (
      incident_day < private.local_day(entry_row.time_zone, pg_catalog.now()) - 3650
      or incident_day > private.local_day(entry_row.time_zone, pg_catalog.now())
    ) then
      incident_day := null;
    end if;
    created := public.open_member_case(
      null,
      clean_title,
      clean_type,
      null,
      null,
      case when coalesce(p_include_notes, false) then entry_row.notes else null end,
      incident_day,
      null,
      'informal',
      false
    );
    target_case_id := (created->>'caseId')::uuid;
  end if;

  update public.member_evidence_log_entries
     set attached_case_id = target_case_id,
         attached_at = pg_catalog.now(),
         updated_at = pg_catalog.now()
   where id = entry_row.id
  returning * into updated;

  return private.member_evidence_log_entry_json(updated);
end;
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
  v_sent private.casework_record_versions%rowtype;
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
      -- A reminder that went out for this same date is not sent again. The
      -- writer's own waiver clears the mark, so the moment of sending is read
      -- from the history. A later state of the row does not tell it: an
      -- approved extension moves the date and leaves the old mark beside it.
      if v_reset and p_status = 'active' then
        select r.* into v_sent from private.casework_record_versions r
          where r.case_id = v_deadline.case_id
            and r.record_table = 'casework_deadlines' and r.record_id = v_deadline.id::text and r.op = 'UPDATE'
            and r.new_row ->> 'reminder_disposition' = 'sent' and r.new_row ->> 'reminder_at' is not null
            and r.old_row ->> 'reminder_disposition' is distinct from 'sent'
            and (r.new_row ->> 'due_at')::timestamptz = v_deadline.due_at
          order by r.id desc limit 1;
      end if;
      update public.casework_deadlines
        set status = v_status, updated_at = pg_catalog.now(),
            reminder_at = case when v_sent.id is not null then (v_sent.new_row ->> 'reminder_at')::timestamptz
              when v_reset and p_status = 'active'
              then private.casework_filing_reminder_at(due_at, pg_catalog.now()) else reminder_at end,
            reminder_disposition = case when v_sent.id is not null then 'sent'
              when v_reset then null else reminder_disposition end,
            reminder_sent_at = case when v_sent.id is not null then (v_sent.new_row ->> 'reminder_sent_at')::timestamptz
              when v_reset then null else reminder_sent_at end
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

CREATE OR REPLACE FUNCTION private.learning_undo_casework(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  t text := pg_catalog.substr(p_entry ->> 'target_table', 8);
  target text := p_entry ->> 'target_id';
  v private.casework_record_versions%rowtype;
  v_row jsonb;
begin
  select r.* into v from private.casework_record_versions r where r.id = (p_entry ->> 'before_ref')::bigint;
  v_row := coalesce(v.new_row, v.old_row);
  if p_mode = 'lock' then
    case t
      when 'casework_step_transitions' then perform 1 from public.casework_step_transitions x where x.id::text = target for update;
      when 'casework_deadlines' then perform 1 from public.casework_deadlines x where x.id::text = target for update;
      when 'casework_deadline_extensions' then perform 1 from public.casework_deadline_extensions x where x.id::text = target for update;
      when 'casework_checklists' then perform 1 from public.casework_checklists x where x.id::text = target for update;
      when 'casework_checklist_items' then perform 1 from public.casework_checklist_items x where x.id::text = target for update;
      when 'casework_reminders' then perform 1 from public.casework_reminders x where x.id::text = target for update;
      when 'casework_intake_drafts' then perform 1 from public.casework_intake_drafts x where x.id::text = target for update;
      when 'casework_strength_analyses' then perform 1 from public.casework_strength_analyses x where x.id::text = target for update;
      else null;
    end case;
    return null;
  elsif p_mode = 'state' then
    return private.learning_casework_row_state(t, target);
  elsif p_mode = 'before' then
    return case when v.old_row is null then null else private.learning_casework_stable(t, v.old_row) end;
  elsif p_mode = 'check' then
    if v.id is null or v.record_table is distinct from t or v.record_id is distinct from target then
      raise exception 'this practice action can no longer be undone' using errcode = '55000';
    end if;
    -- Today's rule of the writer that made the change, per table and
    -- operation: a reminder is its owner's while they can still read the
    -- case; a draft is its writer's while they still hold the drafting role
    -- (and the case it names is in scope); an extension request is its
    -- requester's while they may still request one (the case's member or
    -- staff who can work on it); every other workflow change (steps,
    -- deadlines, decisions, checklists, scores) needs staff who can work on
    -- the case today.
    if not private.mfa_satisfied() or not coalesce(case
         when t = 'casework_reminders' then
           (v_row ->> 'owner_user_id')::uuid = caller and private.casework_can_read((v_row ->> 'case_id')::uuid)
         when t = 'casework_intake_drafts' then
           v.actor = caller
           and private.member_has_chapter_staff_grant(v_row ->> 'chapter_id', array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
           and (v_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v_row ->> 'chapter_id', (v_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
           and (v.old_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.old_row ->> 'chapter_id', (v.old_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
           and (v_row ->> 'case_id' is null or private.casework_staff_can_access((v_row ->> 'case_id')::uuid))
           and (v.old_row ->> 'case_id' is null or private.casework_staff_can_access((v.old_row ->> 'case_id')::uuid))
           and (v_row ->> 'case_id' is null or private.casework_scope_matches((v_row ->> 'case_id')::uuid,
             (v_row ->> 'organization_id')::uuid, v_row ->> 'chapter_id'))
         when v.case_id is null then false
         when t = 'casework_deadline_extensions' and v.op = 'INSERT' then
           v.actor = caller and private.casework_can_read(v.case_id)
           and (private.casework_member_owns(v.case_id) or private.casework_staff_can_access(v.case_id))
         else private.casework_staff_can_access(v.case_id)
       end, false) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Taking away a deadline someone asked to extend would detach the request.
    if v.op = 'INSERT' and t = 'casework_deadlines'
       and exists (select 1 from public.casework_deadline_extensions e where e.deadline_id::text = target) then
      raise exception 'this has changed since your practice action' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if v.op = 'INSERT' then
    if t = 'casework_step_transitions' then
      perform private.learning_reverse_transition((v.new_row ->> 'case_id')::uuid, v.new_row ->> 'to_step', v.new_row ->> 'from_step');
    else
      case t
        when 'casework_deadlines' then delete from public.casework_deadlines x where x.id::text = target;
        when 'casework_deadline_extensions' then delete from public.casework_deadline_extensions x where x.id::text = target;
        when 'casework_checklists' then delete from public.casework_checklists x where x.id::text = target;
        when 'casework_checklist_items' then delete from public.casework_checklist_items x where x.id::text = target;
        when 'casework_reminders' then delete from public.casework_reminders x where x.id::text = target;
        when 'casework_intake_drafts' then delete from public.casework_intake_drafts x where x.id::text = target;
        when 'casework_strength_analyses' then delete from public.casework_strength_analyses x where x.id::text = target;
        else null;
      end case;
    end if;
  elsif v.op = 'UPDATE' then
    case t
        when 'casework_step_transitions' then update public.casework_step_transitions x set (case_id, organization_id, chapter_id, from_step, to_step, outcome, transitioned_by, idempotency_key, created_at, procedure_transaction_id) =
          (select r.case_id, r.organization_id, r.chapter_id, r.from_step, r.to_step, r.outcome, r.transitioned_by, r.idempotency_key, r.created_at, r.procedure_transaction_id from pg_catalog.jsonb_populate_record(null::public.casework_step_transitions, v.old_row) r)
          where x.id::text = target;
        when 'casework_deadlines' then
          perform private.restore_case_deadline_zone('casework_deadlines', target::uuid, v.old_row);
          -- The reminder mark comes back too; one that went out since for the same date stays.
          update public.casework_deadlines x set (case_id, organization_id, chapter_id, kind, label, due_at, status, reminder_at, reminder_disposition, reminder_sent_at, created_by, created_at, updated_at) =
          (select r.case_id, r.organization_id, r.chapter_id, r.kind, r.label, r.due_at, r.status, r.reminder_at,
            case when x.reminder_disposition = 'sent' and x.due_at = r.due_at and r.reminder_at is not null then x.reminder_disposition else r.reminder_disposition end,
            case when x.reminder_disposition = 'sent' and x.due_at = r.due_at and r.reminder_at is not null then x.reminder_sent_at else r.reminder_sent_at end,
            r.created_by, r.created_at, r.updated_at from pg_catalog.jsonb_populate_record(null::public.casework_deadlines, v.old_row) r)
          where x.id::text = target;
          -- An unused restore never outlives its statement.
          perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
        when 'casework_deadline_extensions' then update public.casework_deadline_extensions x set (deadline_id, organization_id, requested_by, previous_due_at, requested_due_at, reason, status, decided_by, decided_at, decision_note, idempotency_key, created_at) =
          (select r.deadline_id, r.organization_id, r.requested_by, r.previous_due_at, r.requested_due_at, r.reason, r.status, r.decided_by, r.decided_at, r.decision_note, r.idempotency_key, r.created_at from pg_catalog.jsonb_populate_record(null::public.casework_deadline_extensions, v.old_row) r)
          where x.id::text = target;
        when 'casework_checklists' then update public.casework_checklists x set (case_id, organization_id, chapter_id, template_id, step, title, created_by, created_at, completed_at) =
          (select r.case_id, r.organization_id, r.chapter_id, r.template_id, r.step, r.title, r.created_by, r.created_at, r.completed_at from pg_catalog.jsonb_populate_record(null::public.casework_checklists, v.old_row) r)
          where x.id::text = target;
        when 'casework_checklist_items' then update public.casework_checklist_items x set (checklist_id, organization_id, label, position, required, completed_at, completed_by) =
          (select r.checklist_id, r.organization_id, r.label, r.position, r.required, r.completed_at, r.completed_by from pg_catalog.jsonb_populate_record(null::public.casework_checklist_items, v.old_row) r)
          where x.id::text = target;
        when 'casework_reminders' then update public.casework_reminders x set (case_id, organization_id, chapter_id, owner_user_id, title, remind_at, recurrence, status, completed_at, created_at, updated_at, recurrence_anchor_at, recurrence_time_zone) =
          (select r.case_id, r.organization_id, r.chapter_id, r.owner_user_id, r.title, r.remind_at, r.recurrence, r.status, r.completed_at, r.created_at, r.updated_at, r.recurrence_anchor_at, r.recurrence_time_zone from pg_catalog.jsonb_populate_record(null::public.casework_reminders, v.old_row) r)
          where x.id::text = target;
        when 'casework_intake_drafts' then update public.casework_intake_drafts x set (organization_id, chapter_id, owner_user_id, member_user_id, case_id, payload, revision, created_at, updated_at) =
          (select r.organization_id, r.chapter_id, r.owner_user_id, r.member_user_id, r.case_id, r.payload, r.revision, r.created_at, r.updated_at from pg_catalog.jsonb_populate_record(null::public.casework_intake_drafts, v.old_row) r)
          where x.id::text = target;
        when 'casework_strength_analyses' then update public.casework_strength_analyses x set (case_id, organization_id, chapter_id, analyzed_by, inputs, score, band, recommendations, idempotency_key, created_at) =
          (select r.case_id, r.organization_id, r.chapter_id, r.analyzed_by, r.inputs, r.score, r.band, r.recommendations, r.idempotency_key, r.created_at from pg_catalog.jsonb_populate_record(null::public.casework_strength_analyses, v.old_row) r)
          where x.id::text = target;
      else null;
    end case;
  else
    case t
        when 'casework_step_transitions' then insert into public.casework_step_transitions select * from pg_catalog.jsonb_populate_record(null::public.casework_step_transitions, v.old_row);
        when 'casework_deadlines' then
          perform private.restore_case_deadline_zone('casework_deadlines', target::uuid, v.old_row);
          insert into public.casework_deadlines select * from pg_catalog.jsonb_populate_record(null::public.casework_deadlines, v.old_row);
          perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
        when 'casework_deadline_extensions' then insert into public.casework_deadline_extensions select * from pg_catalog.jsonb_populate_record(null::public.casework_deadline_extensions, v.old_row);
        when 'casework_checklists' then insert into public.casework_checklists select * from pg_catalog.jsonb_populate_record(null::public.casework_checklists, v.old_row);
        when 'casework_checklist_items' then insert into public.casework_checklist_items select * from pg_catalog.jsonb_populate_record(null::public.casework_checklist_items, v.old_row);
        when 'casework_reminders' then insert into public.casework_reminders select * from pg_catalog.jsonb_populate_record(null::public.casework_reminders, v.old_row);
        when 'casework_intake_drafts' then insert into public.casework_intake_drafts select * from pg_catalog.jsonb_populate_record(null::public.casework_intake_drafts, v.old_row);
        when 'casework_strength_analyses' then insert into public.casework_strength_analyses select * from pg_catalog.jsonb_populate_record(null::public.casework_strength_analyses, v.old_row);
      else null;
    end case;
  end if;
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_decide_deadline_extension(p_extension_id uuid, p_decision text, p_note text DEFAULT NULL::text)
 RETURNS public.casework_deadline_extensions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_extension public.casework_deadline_extensions%rowtype;
  v_deadline public.casework_deadlines%rowtype;
  v_sent private.casework_record_versions%rowtype;
  v_reminder_at timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  if p_decision not in ('approved','denied') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  select d.* into v_deadline
  from public.casework_deadline_extensions e
  join public.casework_deadlines d on d.id = e.deadline_id and d.organization_id = e.organization_id
  where e.id = p_extension_id and private.casework_staff_can_change(d.case_id)
  for update of d;
  if not found then raise exception 'extension not found' using errcode = 'P0002'; end if;
  select * into v_extension from public.casework_deadline_extensions
  where id = p_extension_id and deadline_id = v_deadline.id
  for update;
  if not found then raise exception 'extension not found' using errcode = 'P0002'; end if;

  -- A decision already recorded is a receipt, even if the deadline has moved.
  if v_extension.status <> 'requested' then return v_extension; end if;
  if p_decision = 'approved' and (
    v_deadline.status in ('met', 'waived')
    or v_extension.requested_due_at <= v_deadline.due_at
  ) then
    raise exception 'extension is no longer available for approval' using errcode = '22023';
  end if;

  update public.casework_deadline_extensions
  set status = p_decision, decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
      decision_note = nullif(pg_catalog.btrim(p_note), '')
  where id = v_extension.id returning * into v_extension;
  if p_decision = 'approved' then
    -- The new date has a reminder of its own, whatever became of the old one.
    -- One that already went out for this very date (approved, undone in a
    -- practice period and approved again) is not sent twice.
    select r.* into v_sent from private.casework_record_versions r
      where r.case_id = v_deadline.case_id
        and r.record_table = 'casework_deadlines' and r.record_id = v_deadline.id::text and r.op = 'UPDATE'
        and r.new_row ->> 'reminder_disposition' = 'sent' and r.new_row ->> 'reminder_at' is not null
        and r.old_row ->> 'reminder_disposition' is distinct from 'sent'
        and (r.new_row ->> 'due_at')::timestamptz = v_extension.requested_due_at
      order by r.id desc limit 1;
    -- A statutory filing window keeps the program's times. Any other deadline
    -- keeps the time ahead that staff chose, or, when that has passed for the
    -- new date too, the next of the program's times. Without a reminder it
    -- stays without one.
    v_reminder_at := case
      when v_sent.id is not null then (v_sent.new_row ->> 'reminder_at')::timestamptz
      when v_deadline.kind = 'filing' and v_deadline.label ~ '^(Federal|[A-Z]{2}) filing window: '
        and v_deadline.created_by is not distinct from (select c.user_id from public.member_cases c where c.id = v_deadline.case_id)
        then private.casework_filing_reminder_at(v_extension.requested_due_at, pg_catalog.now())
      when v_deadline.reminder_at is null then null
      when v_extension.requested_due_at - (v_deadline.due_at - v_deadline.reminder_at) > pg_catalog.now()
        then v_extension.requested_due_at - (v_deadline.due_at - v_deadline.reminder_at)
      else private.casework_filing_reminder_at(v_extension.requested_due_at, pg_catalog.now())
    end;
    update public.casework_deadlines
    set due_at = v_extension.requested_due_at, status = 'extended', updated_at = pg_catalog.now(),
        reminder_at = v_reminder_at,
        reminder_disposition = case when v_sent.id is not null then 'sent' end,
        reminder_sent_at = case when v_sent.id is not null then (v_sent.new_row ->> 'reminder_sent_at')::timestamptz end
    where id = v_deadline.id;
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because another extension was approved.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()), 'deadline_decided', 'deadline_extension', v_extension.id, pg_catalog.jsonb_build_object('decision', p_decision));
  perform private.learning_casework_journal('casework_extension_decide', v_deadline.case_id);
  return v_extension;
end;
$function$;

do $reviewed$
declare
  patch record;
begin
  for patch in select * from (values
    ('private.attach_member_evidence_log_to_case_once(uuid,uuid,text,text,boolean)', '24025f05a5890afccf3e968db89c00ca'),
    ('public.casework_set_deadline_status(uuid,text)', 'b29c4a435c39903297263884aa516e75'),
    ('private.learning_undo_casework(text,jsonb)', '26d47af98301f1c011384e6196b67400'),
    ('public.casework_decide_deadline_extension(uuid,text,text)', '8f9929172f01e6834243967ac95cfdd0')
  ) v(signature, digest) loop
    if md5(pg_get_functiondef(to_regprocedure(patch.signature))) is distinct from patch.digest then
      raise exception 'unexpected definition: %', patch.signature using errcode = '55000';
    end if;
  end loop;
end;
$reviewed$;


-- ===== Part B, #16888 =====
-- #16888 (BUG-UNIONGROUND-RETALIATION-DETECTOR-DATES-A-DEADLINE-FROM-THE-DAY-A-CASE-WAS-OPENED-20261230).
-- The hourly retaliation detector took the day a Discipline case was opened when
-- the member's form held no date, although the case can hold its own. The unfair
-- labor practice deadline it wrote was then too late.
--  1. A Discipline case gets its day from the member's form, otherwise from its
--     own incident date, up to the day the case was opened. Without either it is no event for the detector: no
--     flag, so no deadline. It is not counted as earlier discipline either.
--  2. Flags already written from the opening day are corrected where a day is
--     known and withdrawn where none is, or where the discipline no longer
--     follows the case. Each gets a history line.
--  3. The two member notices about this deadline call the date an estimate that
--     may be too late, as the screens do. The website and the phones must know
--     the new words first. When, to whom and under which key they go stays.
-- Signature, rights and the detector itself stay. Flags from staff, a member's
-- report or a management entry are not read.

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.casework_retaliation_adverse_events(date)'))
     is distinct from '0a91760e2cfce00febe8e76e5abaaef9' then
    raise exception 'unreviewed function: private.casework_retaliation_adverse_events' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function private.casework_retaliation_adverse_events(p_since date)
returns table(adverse_kind text, adverse_id uuid, organization_id uuid, member_id uuid,
  adverse_at timestamp with time zone, adverse_typed_on date, linked_case_id uuid,
  is_discipline boolean, severity numeric)
language sql
stable security definer
set search_path to ''
as $function$
  select 'management_entry', e.id, e.organization_id, c.user_id,
    e.occurred_at, null::date, e.case_id,
    pg_catalog.lower(pg_catalog.btrim(e.category)) = 'discipline',
    private.casework_retaliation_severity(e.summary)
  from public.casework_management_entries e
  join public.member_cases c on c.id = e.case_id and c.learning_undone_at is null
  where e.case_id is not null
    and pg_catalog.lower(pg_catalog.btrim(e.category)) in ('discipline', 'retaliation')
    and e.occurred_at >= ((p_since - 2)::timestamp at time zone 'UTC') -- utc-day: an instant bound two days wider than any zone's day
  union all
  select 'discipline_case', d.id, d.organization_id, d.user_id,
    d.created_at, known.incident_on,
    null::uuid, true, private.casework_retaliation_severity(d.title)
  from public.member_cases d
  -- #16888: the day the discipline happened. The member's form first, then the
  -- case's own date. The day the case was opened stands in for neither, and a
  -- day after it is not taken: a case is about what has happened.
  cross join lateral (
    select coalesce(
      (select typed.day from (
          select f.created_at, f.id, case when f.answers ->> 'incident_date' ~ '^\d{4}-\d{2}-\d{2}$'
            and pg_catalog.pg_input_is_valid(f.answers ->> 'incident_date', 'date')
            then (f.answers ->> 'incident_date')::date end as day
          from public.member_forms f where f.case_id = d.id and f.user_id = d.user_id) typed
        where typed.day <= opened.latest order by typed.created_at, typed.id limit 1),
      case when d.incident_date <= opened.latest then d.incident_date end) as incident_on
    from (select private.local_day(d.time_zone, d.created_at) as latest) opened
  ) known
  where known.incident_on is not null
    and d.organization_id is not null and d.learning_undone_at is null
    and pg_catalog.lower(pg_catalog.btrim(d.case_type)) = 'discipline'
    and d.created_at >= (((p_since - 2)::timestamp - interval '1 year') at time zone 'UTC'); -- utc-day: an instant bound two days wider than any zone's day
$function$;

-- The account lifecycle review follows the function's new text.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name = 'private'
   and pg_catalog.split_part(s.object_name, '(', 1) = 'casework_retaliation_adverse_events'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review' using errcode = '55000';
  end if;
end;
$inventory$;

-- The member notices said the deadline was approaching or days away. Notices
-- already sent keep their words.
do $copy$
declare v_changed integer;
begin
  update private.notification_copy c set title = v.title, body = v.body
  from (values
    ('casework.ulp.member_warning', 'en', 'A legal filing deadline on your case is approaching', 'Open your case to see the date, and talk with your steward before it passes.', 'Check your filing date now', 'The date in the case is an estimate and the actual deadline may be earlier.'),
    ('casework.ulp.member_warning', 'es', 'Se acerca un plazo legal de presentación en tu caso', 'Abre tu caso para ver la fecha y habla con tu representante antes de que venza.', 'Revisa ahora tu fecha de presentación', 'La fecha en el caso es una estimación y el plazo real puede vencer antes.'),
    ('casework.ulp.member_urgent', 'en', 'A legal filing deadline on your case is days away', 'Contact your steward now. Open your case to see the date.', 'Check your filing date now', 'The date in the case is an estimate and the actual deadline may be earlier.'),
    ('casework.ulp.member_urgent', 'es', 'Faltan pocos días para un plazo legal en tu caso', 'Comunícate con tu representante ahora. Abre tu caso para ver la fecha.', 'Revisa ahora tu fecha de presentación', 'La fecha en el caso es una estimación y el plazo real puede vencer antes.')
  ) v(key, lang, old_title, old_body, title, body)
  where c.key = v.key and c.lang = v.lang and c.title = v.old_title and c.body = v.old_body;
  get diagnostics v_changed = row_count;
  if v_changed <> 4 then
    raise exception 'unreviewed notice text: casework.ulp.member_warning or casework.ulp.member_urgent' using errcode = '55000';
  end if;
end;
$copy$;

-- Last, because every save of a case waits while it is held. It is the gate the
-- hourly detector takes first: a flag it is still writing is finished and seen below.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

-- The deadlines already written from the opening day. Only the detector's own
-- flags for a Discipline case that nobody has reviewed. A flag that a person
-- confirmed, dismissed or opened again is counted and stays exactly as it is.
-- No notice is sent. The warning marks stay: the hourly job warns on the new date.
do $flags$
declare
  v record;
  v_after public.casework_retaliation_flags%rowtype;
  v_period private.reference_ulp_limitation_periods%rowtype;
  v_window integer;
  v_days integer;
  v_reason text;
  v_corrected integer := 0;
  v_withdrawn integer := 0;
  v_reviewed integer := 0;
  v_reviewed_shown integer := 0;
begin
  for v in
    select f.*, known.incident_on as happened_on, private.casework_retaliation_severity(d.title) as title_severity
    from public.casework_retaliation_flags f
    join public.member_cases d on d.id = f.source_id
    -- The same day as in the function above.
    cross join lateral (
      select coalesce(
        (select typed.day from (
            select f.created_at, f.id, case when f.answers ->> 'incident_date' ~ '^\d{4}-\d{2}-\d{2}$'
              and pg_catalog.pg_input_is_valid(f.answers ->> 'incident_date', 'date')
              then (f.answers ->> 'incident_date')::date end as day
            from public.member_forms f where f.case_id = d.id and f.user_id = d.user_id) typed
          where typed.day <= opened.latest order by typed.created_at, typed.id limit 1),
        case when d.incident_date <= opened.latest then d.incident_date end) as incident_on
      from (select private.local_day(d.time_zone, d.created_at) as latest) opened
    ) known
    where f.source = 'timing_detector' and f.adverse_kind = 'discipline_case' and f.status <> 'withdrawn'
      and f.incident_on = private.local_day(f.time_zone, d.created_at)
      and f.incident_on is distinct from known.incident_on
    order by f.id
    for update of f
  loop
    if v.status <> 'open' or v.reviewed_at is not null then
      v_reviewed := v_reviewed + 1;
      if v.status in ('open', 'confirmed') then v_reviewed_shown := v_reviewed_shown + 1; end if;
      continue;
    end if;
    v_days := v.happened_on - v.protected_activity_on;
    v_reason := case
      when v.happened_on is null then 'no day of the discipline up to the opening of its case is known'
      when v_days < 0 then 'the discipline came before this case was opened'
    end;
    if v_reason is not null then
      -- The row stays, so the detector does not write it again.
      update public.casework_retaliation_flags f
         set status = 'withdrawn', updated_at = pg_catalog.now()
       where f.id = v.id
      returning f.* into v_after;
      v_withdrawn := v_withdrawn + 1;
    else
      v_window := v.ulp_window_days;
      if v.ulp_window_basis like 'jurisdiction:%' then
        select * into v_period from private.reference_ulp_limitation_periods r
          where 'jurisdiction:' || r.jurisdiction = v.ulp_window_basis;
        if not found then
          raise exception 'a stored flag''s jurisdiction window has no sourced period; a person must correct it' using errcode = '55000';
        end if;
        v_window := case v_period.period_unit
          when 'month' then (v.happened_on + pg_catalog.make_interval(months => v_period.period_value))::date - v.happened_on
          else v_period.period_value end;
      end if;
      update public.casework_retaliation_flags f
         set incident_on = v.happened_on, ulp_window_days = v_window, days_between = v_days,
             confidence = private.casework_retaliation_confidence(v_days, v.title_severity),
             updated_at = pg_catalog.now()
       where f.id = v.id
      returning f.* into v_after;
      v_corrected := v_corrected + 1;
    end if;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_after.organization_id, v_after.chapter_id, v_after.case_id, null,
      'bulk_updated', 'retaliation_flag', v_after.id,
      pg_catalog.jsonb_build_object(
        'change', 'filing deadline no longer counted from the day the discipline case was opened (#16888)',
        'source', v_after.source, 'adverseKind', v_after.adverse_kind, 'reason', v_reason,
        'previousStatus', v.status, 'status', v_after.status,
        'previousIncidentOn', v.incident_on, 'incidentOn', v_after.incident_on,
        'previousUlpDeadline', v.ulp_deadline, 'ulpDeadline', v_after.ulp_deadline,
        'previousUlpWindowDays', v.ulp_window_days, 'ulpWindowDays', v_after.ulp_window_days,
        'previousDaysBetween', v.days_between, 'daysBetween', v_after.days_between,
        'previousConfidence', v.confidence, 'confidence', v_after.confidence));
  end loop;
  raise notice '#16888 detector flags: corrected %, withdrawn %, left as a person reviewed them % (still shown %)',
    v_corrected, v_withdrawn, v_reviewed, v_reviewed_shown;
end;
$flags$;

commit;

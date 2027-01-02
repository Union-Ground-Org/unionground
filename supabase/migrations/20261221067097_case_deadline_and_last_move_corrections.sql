-- REQ-UNIONGROUND-COORDINATOR-CORRECTS-DEADLINE-AND-LAST-MOVE-20261224 (#15840):
-- two mistakes on a case that could not be corrected
--.
--
-- 1. coordinator_move_case_deadline_earlier: a Grievance coordinator moves a
--    case's deadline to an earlier day, with a reason. The caller names the
--    date they are correcting, so a date a colleague saved meanwhile is never
--    moved earlier unseen. Both dates, who, when and why stay in the history.
--    coordinator_update_case is not touched: it keeps "deadline may only be
--    extended", so an app already installed never shortens a deadline without
--    the question the new form asks, and a deadline still cannot be cleared.
--    The notices of the old date are forgotten by the existing trigger
--    (private.touch_member_case_updated_at), so reminders follow the new one.
--
-- 2. casework_take_back_step: takes back the last move of a case, with a
--    reason, while nothing has happened on the new step. The move stays in the
--    history; a second one, "Taken back: <reason>", goes the other way, as the
--    learning period's reverse transition does. The new step's own deadline
--    and checklist are withdrawn (the case history keeps their versions). The
--    earlier step's checklist was never touched by the move; its deadline goes
--    back to active when somebody settled it after the move.
--    casework_get_last_move tells a screen whether to offer it, by the same
--    rules (private.casework_last_move), so no client repeats them.
--
-- Who may correct a deadline: whoever may change it today
-- (private.coordinator_case_for_update), and nobody else. Who may take back a
-- move: whoever may work on the case today (private.casework_staff_can_access:
-- unit scope, protected identity, chapter and case restriction, with two-step
-- sign-in), and of those the case's own Steward for a move they made themselves,
-- or a Grievance coordinator who may change the case.
--
-- Since 20261221034050 (#15854) that coordinator is found by the case's OWN
-- chapter, not the one its member has open. Without it a member of two chapters
-- would decide who may correct their case, so this file refuses to run first.
--
-- 3. public.get_case_queue_next_actions (follow-up list #15869): What to do next
--    said "needs a contact update, last contact 40 days ago" right after a
--    Steward had logged a contact, because it read contact notes and Steward
--    messages only, never the Contact Log the case window writes to. The
--    automation for quiet members (private.automation_v2_candidates) counts that
--    log already. One more source for a member's last contact: an entry about a
--    contact WITH the member (contact_kind 'member'), not archived, not dated
--    ahead, that the reader may see (private.chapter_contact_entry_allowed). An
--    entry they may not see changes nothing for them. The rest is the body of
--    20261206094920; signature, access, items, ranking and grants do not change.
--
-- That one function is replaced, no other; no row is changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if pg_catalog.to_regprocedure('private.coordinator_covers_case_id(uuid)') is null then
    raise exception 'the rule for a coordinator of a case is missing; 20261221034050 goes first' using errcode = '55000';
  end if;
end;
$check$;

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
       where p.oid = pg_catalog.to_regprocedure('public.get_case_queue_next_actions(text,integer)'))
     is distinct from 'dd65314600ef1e43ed202252729da008' then
    raise exception 'unreviewed predecessor: public.get_case_queue_next_actions' using errcode = '55000';
  end if;
end;
$predecessor$;

insert into private.learning_action_kinds (action_kind, domain, disposition, target_table, creates, handler, before_image_columns, note) values
  ('casework_step_take_back', 'cases', 'simulate', 'public.member_cases', false, null, array[]::text[],
    'Taking back a case''s last move, with the deadline and checklist that move had added. The parent of one entry per row it wrote.');

-- ---------------------------------------------------------------------------
-- 1. An earlier case deadline
-- ---------------------------------------------------------------------------
create function public.coordinator_move_case_deadline_earlier(
  p_case_id uuid, p_expected_deadline date, p_deadline date, p_reason text,
  p_status text default null, p_articles text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_case public.member_cases%rowtype;
  changed public.member_cases%rowtype;
  clean_reason text;
  clean_articles text;
  article_before jsonb;
  article_after jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  -- The one rule for who may change a case's deadline, and its row lock.
  old_case := private.coordinator_case_for_update(p_case_id);
  clean_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if pg_catalog.char_length(clean_reason) not between 1 and 1000 then
    raise exception 'reason must be 1-1000 characters' using errcode = '22023';
  end if;
  if p_deadline is null then
    raise exception 'deadline may not be cleared' using errcode = '22023';
  end if;
  if not pg_catalog.isfinite(p_deadline) then
    raise exception 'invalid deadline' using errcode = '22023';
  end if;
  -- The person confirmed a move from the date they saw. Any other date on the
  -- case now, earlier or later, is one they have not seen.
  if old_case.deadline is distinct from p_expected_deadline then
    raise exception 'case deadline changed' using errcode = 'PT409';
  end if;
  if old_case.deadline is null or p_deadline >= old_case.deadline then
    raise exception 'deadline is not earlier' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('active', 'resolved') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  clean_articles := case when p_articles is null then old_case.articles else pg_catalog.btrim(p_articles) end;
  if p_articles is not null and pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  update public.member_cases
    set status = coalesce(p_status, old_case.status), deadline = p_deadline, articles = clean_articles
    where id = old_case.id returning * into changed;
  article_before := '{}'::jsonb;
  article_after := '{}'::jsonb;
  if old_case.articles is distinct from changed.articles then
    article_before := pg_catalog.jsonb_build_object('articles', old_case.articles);
    article_after := pg_catalog.jsonb_build_object('articles', changed.articles);
  end if;
  insert into public.coordinator_case_audit(case_id, user_id, actor_id, action, before_value, after_value, reason)
  values (old_case.id, old_case.user_id, (select auth.uid()), 'case_updated',
    pg_catalog.jsonb_build_object('status', old_case.status, 'step', old_case.step, 'deadline', old_case.deadline) || article_before,
    pg_catalog.jsonb_build_object('status', changed.status, 'step', changed.step, 'deadline', changed.deadline) || article_after,
    clean_reason);
  perform private.learning_case_journal('case_edit', changed.id, null);
  return pg_catalog.jsonb_build_object('id', changed.id, 'status', changed.status, 'step', changed.step,
    'deadline', changed.deadline, 'articles', changed.articles);
end;
$function$;

-- ---------------------------------------------------------------------------
-- 2. The last move of a case, and whether this person may take it back
-- ---------------------------------------------------------------------------
-- state:
--   none         the case has no move
--   not_allowed  this person may not take it back
--   not_a_move   the last change of step was no ordinary move forward (it was
--                taken back, undone in the learning period or carried over to a
--                new procedure), or the case has left that step since
--   closed       the case is closed
--   step_gone    the earlier step is no longer in the case's procedure
--   worked       something has happened on the new step
--   ready        it can be taken back
-- move_version is the case history's own number of the move: it orders two
-- moves of one transaction (a macro), which share their created_at.
create function private.casework_last_move(p_case_id uuid)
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
  select e.metadata into details from public.casework_audit_events e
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
      and (v.actor is null and v.record_table = 'casework_deadlines' and (
        (v.op = 'UPDATE' and v.new_row ->> 'due_at' = v.old_row ->> 'due_at'
          and (v.new_row ->> 'status' = 'missed' or v.new_row ->> 'status' = v.old_row ->> 'status'))
        or (v.op in ('INSERT', 'UPDATE') and v.new_row ->> 'kind' = 'filing'
          and v.new_row ->> 'label' ~ '^([A-Z]{2}|Federal) filing window: '
          and v.new_row ->> 'status' in ('active', 'waived', 'missed'))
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

-- What a screen needs to offer it, or to say why not: null when there is
-- nothing to offer this person.
create function public.casework_get_last_move(p_case_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  m record;
begin
  perform private.member_pin_require_full_session();
  perform private.casework_require_mfa();
  if (select auth.uid()) is null or private.casework_staff_can_access(p_case_id) is not true then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into m from private.casework_last_move(p_case_id);
  if m.state in ('none', 'not_allowed', 'not_a_move') then return null; end if;
  return pg_catalog.jsonb_build_object(
    'state', m.state, 'transitionId', m.transition_id,
    'fromStep', m.from_step, 'toStep', m.to_step, 'movedAt', m.moved_at,
    'deadline', (select pg_catalog.jsonb_build_object('label', d.label, 'dueAt', d.due_at, 'timeZone', d.time_zone)
      from public.casework_deadlines d where d.id = m.deadline_id),
    'checklist', (select k.title from public.casework_checklists k where k.id = m.checklist_id));
end;
$function$;

create function public.casework_take_back_step(p_case_id uuid, p_transition_id uuid, p_reason text)
returns public.casework_step_transitions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_case public.member_cases%rowtype;
  v_back public.casework_step_transitions%rowtype;
  v_reason text;
  v_deadline public.casework_deadlines%rowtype;
  v_restored uuid[];
  m record;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  if (select auth.uid()) is null or private.casework_staff_can_access(p_case_id) is not true then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  v_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if p_transition_id is null or pg_catalog.char_length(v_reason) not between 3 and 900 then
    raise exception 'reason must be 3-900 characters' using errcode = '22023';
  end if;
  select * into v_case from public.member_cases where id = p_case_id;
  -- The order of casework_advance_step: the procedure, then the case.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('casework-procedure:' || v_case.organization_id::text, 0));
  select * into v_case from public.member_cases where id = p_case_id for update;
  -- The move taken back is the key of the one that takes it back: a repeated
  -- request finds its own answer, and a move is never taken back twice.
  select * into v_back from public.casework_step_transitions x
    where x.case_id = v_case.id and x.transitioned_by = (select auth.uid())
      and x.idempotency_key = p_transition_id and x.outcome = 'Taken back: ' || v_reason;
  if found then return v_back; end if;
  select * into m from private.casework_last_move(p_case_id);
  if m.state = 'not_allowed' then
    raise exception 'only a coordinator or the steward who made the move can take it back' using errcode = '42501';
  end if;
  if m.transition_id is distinct from p_transition_id or m.state = 'not_a_move' then
    raise exception 'case step changed' using errcode = 'PT409';
  end if;
  case m.state
    when 'closed' then raise exception 'case is closed' using errcode = '22023';
    when 'step_gone' then raise exception 'earlier step is no longer in the procedure' using errcode = '22023';
    when 'worked' then raise exception 'work has been done on this step' using errcode = '22023';
    else null;
  end case;

  insert into public.casework_step_transitions
    (case_id, organization_id, chapter_id, from_step, to_step, outcome, transitioned_by, idempotency_key, procedure_transaction_id)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, m.to_step, m.from_step,
    'Taken back: ' || v_reason, (select auth.uid()), p_transition_id, pg_catalog.pg_current_xact_id())
  returning * into v_back;
  delete from public.casework_deadlines d where d.id = m.deadline_id returning * into v_deadline;
  -- Items first: the case history then holds them before their checklist, the
  -- order in which the learning period's undo can put both back.
  delete from public.casework_checklist_items i where i.checklist_id = m.checklist_id;
  delete from public.casework_checklists k where k.id = m.checklist_id;
  -- An earlier step's deadline settled after the move is as it stood at the
  -- move: the status before the first decision a person made since. Only the
  -- sweep marks one missed; every other decision was a person's, also one whose
  -- account is gone.
  with settled as (
    select distinct on (v.record_id) v.record_id, v.old_row ->> 'status' as status
    from private.casework_record_versions v
    where v.case_id = v_case.id and v.id > m.move_version
      and v.record_table = 'casework_deadlines' and v.op = 'UPDATE' and v.new_row ->> 'kind' = 'procedure'
      and (v.actor is not null or v.new_row ->> 'status' is distinct from 'missed')
      and v.old_row ->> 'status' is distinct from v.new_row ->> 'status'
    order by v.record_id, v.id
  ), put_back as (
    update public.casework_deadlines d set status = settled.status, updated_at = pg_catalog.now()
    from settled
    where d.id::text = settled.record_id and d.case_id = v_case.id and d.status is distinct from settled.status
    returning d.id
  )
  select pg_catalog.array_agg(put_back.id order by put_back.id) into v_restored from put_back;
  update public.member_cases set step = m.from_step, updated_at = pg_catalog.now() where id = v_case.id;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'step_taken_back', 'step_transition', v_back.id,
    pg_catalog.jsonb_build_object('fromStep', m.to_step, 'toStep', m.from_step, 'takenBackTransitionId', p_transition_id,
      'withdrawnDeadlineId', v_deadline.id, 'withdrawnDueAt', v_deadline.due_at, 'withdrawnChecklistId', m.checklist_id,
      'restoredDeadlineIds', pg_catalog.to_jsonb(coalesce(v_restored, array[]::uuid[]))));
  perform private.learning_casework_journal('casework_step_take_back', p_case_id);
  return v_back;
end;
$function$;

revoke all on function private.casework_last_move(uuid) from public, anon, authenticated, service_role;
revoke all on function public.coordinator_move_case_deadline_earlier(uuid, date, date, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.casework_get_last_move(uuid) from public, anon, authenticated, service_role;
revoke all on function public.casework_take_back_step(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_move_case_deadline_earlier(uuid, date, date, text, text, text) to authenticated;
grant execute on function public.casework_get_last_move(uuid) to authenticated;
grant execute on function public.casework_take_back_step(uuid, uuid, text) to authenticated;

comment on function public.coordinator_move_case_deadline_earlier(uuid, date, date, text, text, text) is
  'A Grievance coordinator moves a case deadline to an earlier day, with a reason, from the date they saw (#15840). Refuses a cleared, equal or later date, and a date changed meanwhile.';
comment on function private.casework_last_move(uuid) is
  'The last move of a case and whether the caller may take it back now (#15840). One rule for the reader and the writer.';
comment on function public.casework_get_last_move(uuid) is
  'What a case screen needs to offer taking back the last move, or to say why it cannot be; null when there is nothing to offer (#15840).';
comment on function public.casework_take_back_step(uuid, uuid, text) is
  'Takes back the last move of a case while nothing has happened on the new step; both moves stay in the history (#15840).';

-- ---------------------------------------------------------------------------
-- 3. A contact in the Contact Log is the last contact
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_case_queue_next_actions(p_selected_hat text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.case_signals_staff_organization(p_selected_hat);
  hat text := pg_catalog.btrim(p_selected_hat);
  has_mfa boolean := private.mfa_satisfied();
  lookahead integer;
  critical_days integer;
  high_days integer;
  stale_days integer;
  evidence_days integer;
  weak_below integer;
  bounded integer := greatest(1, least(coalesce(p_limit, 25), 100));
  items jsonb;
begin
  if not has_mfa then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.casework.next_action_queue') then
    return pg_catalog.jsonb_build_object('enabled', false, 'items', '[]'::jsonb,
      'summary', pg_catalog.jsonb_build_object('total', 0, 'urgent', 0, 'missingOwner', 0));
  end if;
  lookahead := private.organization_limit(org, 'limits.casework.deadline_lookahead_days');
  critical_days := private.organization_limit(org, 'limits.casework.deadline_risk_critical_days');
  high_days := private.organization_limit(org, 'limits.casework.deadline_risk_high_days');
  stale_days := private.organization_limit(org, 'limits.casework.stale_contact_days');
  evidence_days := private.organization_limit(org, 'limits.casework.evidence_deadline_days');
  weak_below := private.organization_limit(org, 'limits.casework.weak_strength_threshold');

  with cases as (
    select c.id, c.user_id, c.chapter_id, c.reference, c.step, c.steward_user_id, c.deadline as case_deadline, c.time_zone,
      nd.due_on as next_due, nd.days as next_days, nd.kind as next_kind, nd.label as next_label
    from (
      select access_row.* from public.member_cases access_row
      where access_row.learning_undone_at is null and private.casework_staff_can_read(access_row.id)
    ) c
    left join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) nd on true
    -- These organization and owner filters rule out the wrapper's legacy
    -- and self branches. A NULL assurance result still admits no rows.
    where has_mfa
      and c.organization_id = org
      and c.status = 'active'
      and c.user_id <> caller
      and (hat <> 'steward' or c.steward_user_id = caller)
  ),
  enriched as (
    select cs.*,
      -- Which deadline next_due is, and its days left on its own zone:
      -- private.case_next_deadline. The member's My cases card and Home
      -- pick the same one (src/lib/caseNextDeadline.js).
      cs.next_days as due_days,
      cs.next_kind as due_kind,
      cs.next_label as due_label,
      exists (
        select 1 from public.member_case_files f
        where f.case_id = cs.id and f.confirmed_at is not null and f.removal_requested_at is null
          and f.archived_at is null
      ) as has_evidence,
      (
        select a.score from public.casework_strength_analyses a
        where a.case_id = cs.id
        order by a.created_at desc, a.id desc
        limit 1
      ) as strength
    from cases cs
  ),
  -- Keep contact-history lookups shared between the stale filter and scoring.
  members as materialized (
    select e.user_id,
      pg_catalog.count(*) as open_cases,
      (pg_catalog.array_agg(e.id order by e.due_days nulls last, e.reference))[1] as top_case,
      (pg_catalog.array_agg(e.reference order by e.due_days nulls last, e.reference))[1] as top_reference,
      (pg_catalog.array_agg(e.chapter_id order by e.due_days nulls last, e.reference))[1] as top_chapter,
      (pg_catalog.array_agg(e.time_zone order by e.due_days nulls last, e.reference))[1] as top_time_zone,
      greatest(
        (select pg_catalog.max(n.created_at) from public.member_contact_notes n
          join public.chapters ch on ch.id = n.chapter_id and ch.organization_id = org
          where n.member_user_id = e.user_id),
        (select pg_catalog.max(m.created_at) from public.member_messages m
          join public.member_conversations conversation
            on conversation.id = m.conversation_id and conversation.organization_id = org
          where m.user_id = e.user_id and m.sender_kind = 'steward' and m.learning_removal_held_at is null),
        -- #15869: a contact with the member in the Contact Log, on the day it
        -- happened, as far as the reader may see that entry. The newest entry
        -- they may see ends the search.
        (select l.occurred_at from public.chapter_contact_log l
          where l.subject_user_id = e.user_id and l.organization_id = org
            and l.contact_kind = 'member' and l.archived_at is null
            and l.occurred_at <= pg_catalog.now()
            and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
          order by l.occurred_at desc limit 1)
      ) as last_contact
    from enriched e
    group by e.user_id
  ),
  raw_items as (
    -- Deadline risk (workflow-queues.ts:322-361): due within the lookahead,
    -- overdue always included.
    -- #9901 (ledger 870): the deadline item stands for the missing-evidence
    -- item the case no longer raises inside the lookahead (#9782), so it says
    -- whether evidence is missing, with the same test as that item below.
    select pg_catalog.jsonb_build_object(
        'id', 'deadline_risk:' || e.id, 'kind', 'deadline_risk',
        'severity', case when e.due_days <= critical_days then 'critical' when e.due_days <= high_days then 'high' else 'medium' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days,
        'noEvidence', coalesce(e.due_days <= evidence_days and not e.has_evidence, false)) as item,
      e.chapter_id,
      case when e.due_days <= 0 then 500 + pg_catalog.abs(e.due_days) else 360 - e.due_days end::numeric as score
    from enriched e
    where e.due_days is not null and e.due_days <= lookahead
    union all
    -- Owner gap (unassigned case), for queue owners only.
    select pg_catalog.jsonb_build_object(
        'id', 'missing_owner:' || e.id, 'kind', 'missing_owner', 'severity', 'high',
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days),
      e.chapter_id,
      330::numeric
    from enriched e
    where hat <> 'steward' and e.steward_user_id is null
    union all
    -- Stale member contact (workflow-queues.ts:468-541), one item per member.
    select pg_catalog.jsonb_build_object(
        'id', 'stale_contact:' || mb.user_id, 'kind', 'stale_contact', 'severity', 'medium',
        'caseId', mb.top_case, 'reference', mb.top_reference, 'memberId', mb.user_id,
        'memberName', private.member_support_member_label(mb.user_id),
        'openCases', mb.open_cases,
        'lastContactDays', case when mb.last_contact is null then null
          else private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) end),
      mb.top_chapter,
      210 + coalesce(private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact), stale_days + 1)::numeric / 100
    from members mb
    where mb.last_contact is null
       or private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) > stale_days
    union all
    -- Missing evidence before a deadline (workflow-queues.ts:543-590).
    select pg_catalog.jsonb_build_object(
        'id', 'missing_evidence:' || e.id, 'kind', 'missing_evidence',
        'severity', case when e.due_days <= 0 then 'critical' else 'high' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days),
      e.chapter_id,
      case when e.due_days <= 0 then 440 + least(pg_catalog.abs(e.due_days), 9) else 348 - e.due_days end::numeric
    from enriched e
    where e.due_days is not null and e.due_days <= evidence_days and not e.has_evidence
      -- #9782: a case whose deadline already raises a deadline item above is
      -- not listed a second time, as missing evidence, for the same deadline.
      -- With no lookahead setting there is no deadline item, so the evidence
      -- item stays.
      and (lookahead is null or e.due_days > lookahead)
    union all
    -- Weak case strength (workflow-queues.ts:603-645): scored cases only.
    select pg_catalog.jsonb_build_object(
        'id', 'weak_strength:' || e.id, 'kind', 'weak_strength',
        'severity', case when e.strength < weak_below / 2.0 then 'high' else 'medium' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days, 'strength', e.strength),
      e.chapter_id,
      200 + greatest(0, weak_below - e.strength)::numeric / 100
    from enriched e
    where e.strength is not null and e.strength < weak_below
  ),
  ranked as (
    select r.item, r.chapter_id, r.score,
      case r.item ->> 'severity' when 'critical' then 4 when 'high' then 3 when 'medium' then 2 else 1 end as severity_rank
    from raw_items r
  )
  select pg_catalog.jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      -- Resolve chapter names only for the authorized, ranked page.
      select pg_catalog.jsonb_agg(
        top.item || pg_catalog.jsonb_build_object('chapterName', chapter.name)
        order by top.score desc, top.severity_rank desc, top.item ->> 'dueDate' nulls last, top.item ->> 'id'
      )
      from (select * from ranked order by score desc, severity_rank desc, item ->> 'dueDate' nulls last, item ->> 'id' limit bounded) top
      left join public.chapters chapter on chapter.id = top.chapter_id and chapter.organization_id = org
    ), '[]'::jsonb),
    'summary', pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from ranked),
      'urgent', (select pg_catalog.count(*) from ranked where severity_rank >= 3),
      'missingOwner', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_owner'),
      'staleContact', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'stale_contact'),
      'missingEvidence', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_evidence'),
      'weakStrength', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'weak_strength')
    ),
    'settings', pg_catalog.jsonb_build_object('staleContactDays', stale_days, 'evidenceDays', evidence_days, 'weakStrengthBelow', weak_below)
  ) into items;
  return items;
end;
$function$;

-- Last, because its lock holds every save of a case until the commit: the check
-- is swapped without reading the table, then read against the rows there are.
alter table public.casework_audit_events
  drop constraint casework_audit_events_event_type_check;
alter table public.casework_audit_events
  add constraint casework_audit_events_event_type_check check (event_type in (
    'strength_scored', 'deadline_requested', 'deadline_decided', 'checklist_created', 'checklist_item_changed', 'step_advanced', 'restriction_changed', 'access_granted', 'access_revoked', 'alert_created', 'alert_acknowledged', 'alert_escalated', 'behavior_logged', 'retaliation_submitted', 'retaliation_withdrawn', 'pattern_detected', 'draft_saved', 'bulk_updated', 'entity_linked', 'reminder_changed', 'bargaining_changed', 'behavior_addendum_added', 'pattern_reviewed', 'macro_saved', 'macro_applied', 'note_added', 'note_mentioned', 'case_assigned', 'cases_exported', 'deadline_created', 'procedure_starter_loaded', 'case_renamed', 'information_request_logged', 'information_request_answered', 'information_request_withdrawn', 'step_taken_back'
  )) not valid;
alter table public.casework_audit_events
  validate constraint casework_audit_events_event_type_check;

notify pgrst, 'reload schema';
commit;

-- #9544: a decision is based on the locked current deadline. A request,
-- approval or settlement locks that deadline before touching its requests.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
begin
  if md5(pg_get_functiondef('public.casework_decide_deadline_extension(uuid,text,text)'::regprocedure)) is distinct from '6689b98da778c3619ca53b0f0e6cbe3c' then
    raise exception 'unreviewed predecessor: public.casework_decide_deadline_extension' using errcode = '55000';
  end if;
  if md5(pg_get_functiondef('public.casework_request_deadline_extension(uuid,timestamptz,text,uuid)'::regprocedure)) is distinct from 'bed2f79061ff6bdcd71fd73111065457' then
    raise exception 'unreviewed predecessor: public.casework_request_deadline_extension' using errcode = '55000';
  end if;
  if md5(pg_get_functiondef('public.casework_set_deadline_status(uuid,text)'::regprocedure)) is distinct from '2a3a1d779ef5c84dc5bcf44404a7bae2' then
    raise exception 'unreviewed predecessor: public.casework_set_deadline_status' using errcode = '55000';
  end if;
end;
$predecessors$;

create or replace function public.casework_request_deadline_extension(
  p_deadline_id uuid, p_requested_due_at timestamptz, p_reason text, p_idempotency_key uuid
)
returns public.casework_deadline_extensions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_row public.casework_deadline_extensions%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  -- Preserve #8795's equal refusal and the checks before and after locking.
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_can_read(v_deadline.case_id)
    or not (private.casework_member_owns(v_deadline.case_id) or private.casework_staff_can_access(v_deadline.case_id)) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for share;
  if not found or not private.casework_can_read(v_deadline.case_id)
    or not (private.casework_member_owns(v_deadline.case_id) or private.casework_staff_can_access(v_deadline.case_id)) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  if v_deadline.status in ('met', 'waived') then
    -- Replay only the caller's request for this deadline. Keep the same no-op
    -- update and audit path as the open-deadline conflict replay below.
    update public.casework_deadline_extensions set idempotency_key = p_idempotency_key
    where deadline_id = v_deadline.id and organization_id = v_deadline.organization_id
      and requested_by = (select auth.uid()) and idempotency_key = p_idempotency_key
    returning * into v_row;
    if not found then raise exception 'deadline is already settled' using errcode = '22023'; end if;
  else
    if p_requested_due_at <= v_deadline.due_at or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 8 and 2000 then
      raise exception 'invalid extension request' using errcode = '22023';
    end if;
    insert into public.casework_deadline_extensions(deadline_id, organization_id, requested_by, previous_due_at, requested_due_at, reason, idempotency_key)
    values (v_deadline.id, v_deadline.organization_id, (select auth.uid()), v_deadline.due_at, p_requested_due_at, pg_catalog.btrim(p_reason), p_idempotency_key)
    on conflict (organization_id, requested_by, idempotency_key) do update set idempotency_key = excluded.idempotency_key
    returning * into v_row;
  end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()), 'deadline_requested', 'deadline_extension', v_row.id, pg_catalog.jsonb_build_object('deadlineId', v_deadline.id));
  perform private.learning_casework_journal('casework_extension_request', v_deadline.case_id);
  return v_row;
end;
$function$;

create or replace function public.casework_decide_deadline_extension(
  p_extension_id uuid, p_decision text, p_note text default null
)
returns public.casework_deadline_extensions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_extension public.casework_deadline_extensions%rowtype;
  v_deadline public.casework_deadlines%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  if p_decision not in ('approved','denied') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  select d.* into v_deadline
  from public.casework_deadline_extensions e
  join public.casework_deadlines d on d.id = e.deadline_id and d.organization_id = e.organization_id
  where e.id = p_extension_id and private.casework_staff_can_access(d.case_id)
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
    update public.casework_deadlines
    set due_at = v_extension.requested_due_at, status = 'extended', updated_at = pg_catalog.now()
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

create or replace function public.casework_set_deadline_status(p_deadline_id uuid, p_status text)
returns public.casework_deadlines
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_previous text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_staff_can_access(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('met', 'waived', 'active') then
    raise exception 'invalid deadline status' using errcode = '22023';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for update;
  if not found or not private.casework_staff_can_access(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  v_previous := v_deadline.status;
  if v_previous = p_status then return v_deadline; end if;
  update public.casework_deadlines set status = p_status, updated_at = pg_catalog.now()
    where id = v_deadline.id returning * into v_deadline;
  if p_status in ('met', 'waived') then
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because the deadline was settled.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
    'deadline_decided', 'deadline', v_deadline.id,
    pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
  perform private.learning_casework_journal('casework_deadline_status', v_deadline.case_id);
  return v_deadline;
end;
$function$;

commit;

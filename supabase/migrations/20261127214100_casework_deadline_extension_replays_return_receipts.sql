-- #10300: 20261126145933 returned the existing extension by writing it again,
-- then appended another audit event. Only a newly saved request writes history.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(
    'public.casework_request_deadline_extension(uuid,timestamptz,text,uuid)'
  ))) is distinct from 'd24c06ba7102272ba0d4e52f454e670e' then
    raise exception 'unreviewed predecessor: public.casework_request_deadline_extension' using errcode = '55000';
  end if;
end;
$predecessor$;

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
  -- The existing graph lock serializes requests. Check for a matching receipt
  -- before the current deadline can make the original request look stale.
  select * into v_row from public.casework_deadline_extensions
  where deadline_id = v_deadline.id and organization_id = v_deadline.organization_id
    and requested_by = (select auth.uid()) and idempotency_key = p_idempotency_key
    and requested_due_at = p_requested_due_at and reason = pg_catalog.btrim(p_reason);
  if found then return v_row; end if;

  if v_deadline.status in ('met', 'waived') then
    raise exception 'deadline is already settled' using errcode = '22023';
  end if;
  if p_requested_due_at <= v_deadline.due_at or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 8 and 2000 then
    raise exception 'invalid extension request' using errcode = '22023';
  end if;
  insert into public.casework_deadline_extensions(deadline_id, organization_id, requested_by, previous_due_at, requested_due_at, reason, idempotency_key)
  values (v_deadline.id, v_deadline.organization_id, (select auth.uid()), v_deadline.due_at, p_requested_due_at, pg_catalog.btrim(p_reason), p_idempotency_key)
  on conflict (organization_id, requested_by, idempotency_key) do nothing
  returning * into v_row;
  if not found then raise exception 'invalid extension request' using errcode = '22023'; end if;

  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()), 'deadline_requested', 'deadline_extension', v_row.id, pg_catalog.jsonb_build_object('deadlineId', v_deadline.id));
  perform private.learning_casework_journal('casework_extension_request', v_deadline.case_id);
  return v_row;
end;
$function$;

commit;

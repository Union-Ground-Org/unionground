-- BUG-UNIONGROUND-SCHEDULED-SEND-DIGEST-KEPT-AFTER-REDACTION-20261225 (#16346):
-- public.member_scheduled_messages.send_operation_digest holds a SHA-256 of the
-- initial trimmed words and UTC schedule instant so keyed retries still match
-- after legitimate edits (#15782 / 20261221067124). Clear that digest whenever
-- the scheduled row's body is destroyed (undelivered redaction, delivered
-- message redaction, or learning-period removal hold), sweep any row redacted
-- before this migration, and let keyed schedule_member_message retries after
-- redaction return the existing id and status without comparing the cleared
-- digest (matching private.message_sent_with_key).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  expected record;
  actual text;
begin
  for expected in
    select * from (values
      ('private.redact_member_message_row(uuid,text,uuid)', 'ae6df9bac6f43bbbe3fe72dfe4557dda'),
      ('private.redact_member_scheduled_message_row(uuid)', '31e5b43392b5e44d0c7b63be8a96e22c'),
      ('public.redact_member_message(uuid)', 'cdc685f3637c51d8479e12b91938a75b'),
      ('public.schedule_member_message(uuid,text,timestamptz,uuid)', '22071671a07fa9a31818fd504458d974')
    ) as t(sig, digest)
  loop
    select pg_catalog.md5(p.prosrc) into actual
    from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.sig);
    if actual is distinct from expected.digest then
      raise exception 'unreviewed predecessor: %', expected.sig using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

create or replace function private.redact_member_scheduled_message_row(p_scheduled_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  scheduled_row public.member_scheduled_messages%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_member_message_conversation(s.conversation_id)
  from public.member_scheduled_messages s where s.id = p_scheduled_id;
  select s.* into scheduled_row
  from public.member_scheduled_messages s
  where s.id = p_scheduled_id
  for update;
  if scheduled_row.id is null then
    return false;
  end if;
  if scheduled_row.redacted_at is not null then
    return false;
  end if;
  -- A dispatched draft is the delivered message's second copy and is governed by
  -- that message's redaction, so the two paths can never both destroy one body.
  if scheduled_row.sent_message_id is not null then
    return false;
  end if;
  if private.member_message_under_legal_hold(scheduled_row.conversation_id) then
    raise exception 'conversation is under a preservation order' using errcode = '42501';
  end if;

  update public.member_scheduled_messages s
    set body = '', send_operation_digest = null, redacted_at = pg_catalog.now()
    where s.id = scheduled_row.id;

  return true;
end;
$function$;

revoke all on function private.redact_member_scheduled_message_row(uuid) from public, anon, authenticated, service_role;

create or replace function private.redact_member_message_row(
  p_message_id uuid,
  p_reason text,
  p_actor uuid
)
returns boolean
language plpgsql
security definer
set search_path to ''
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
    set body = '',
        send_operation_digest = null,
        redacted_at = coalesce(s.redacted_at, pg_catalog.now())
    where s.sent_message_id = message_row.id
      and (s.redacted_at is null or s.send_operation_digest is not null);

  -- #12629: earlier versions of a staff-written message are further copies
  -- of its text, destroyed here with the body, so retention expiry and
  -- account closure leave no copy behind.
  delete from private.member_message_revisions r where r.message_id = message_row.id;

  return true;
end;
$function$;

revoke all on function private.redact_member_message_row(uuid, text, uuid) from public, anon, authenticated, service_role;

create or replace function public.redact_member_message(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  caller uuid;
  message_row public.member_messages%rowtype;
  org uuid;
  reason text;
  removed boolean;
  held_at timestamptz;
  held_entry uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select m.* into message_row
  from public.member_messages m
  where m.id = p_message_id;
  if message_row.id is null then
    -- Flat denial: an unauthorized caller must not learn that an id exists.
    raise exception 'not permitted' using errcode = '42501';
  end if;

  if message_row.user_id = caller and message_row.sender_kind = 'member' then
    -- #12620: only a member removes a message, and only one they wrote as a
    -- member in their own conversation. A message written as staff (a
    -- steward's reply here included) is kept as part of the union's record:
    -- no one removes it, its author included, and staff no longer remove a
    -- member's message. The capacity a message was written in decides, so a
    -- member who is also a steward still removes what they wrote as a member.
    reason := 'sender_removed';
  else
    raise exception 'not permitted' using errcode = '42501';
  end if;

  -- Your own message, while your organization's learning period runs: hold.
  if (reason = 'sender_removed' or message_row.sender_id = caller)
     and private.learning_period_running(private.current_mobile_staff_organization()) is not null then
    perform private.lock_member_message_conversation(message_row.conversation_id);
    select m.* into message_row from public.member_messages m where m.id = message_row.id for update;
    if message_row.redacted_at is null and message_row.learning_removal_held_at is null then
      if private.member_message_under_legal_hold(message_row.conversation_id) then
        raise exception 'conversation is under a preservation order' using errcode = '42501';
      end if;
      held_at := pg_catalog.clock_timestamp();
      update public.member_messages m set learning_removal_held_at = held_at where m.id = message_row.id;
      held_entry := private.learning_journal_append('message_remove_own', 'public.member_messages', message_row.id::text, null,
        private.learning_fingerprint(pg_catalog.jsonb_build_object('held', true, 'redacted', false)), null,
        pg_catalog.jsonb_build_object('held', false, 'redacted', false));
      if held_entry is null then
        -- The period closed while this waited: an ordinary removal.
        update public.member_messages m set learning_removal_held_at = null where m.id = message_row.id;
      else
        -- The dispatched scheduled copy is a second copy of the same text: it
        -- is destroyed now, so the held body lives in its own row only. Undo
        -- shows the message again from that row and recreates no copy.
        update public.member_scheduled_messages s
          set body = '', send_operation_digest = null, redacted_at = pg_catalog.now()
          where s.sent_message_id = message_row.id and s.redacted_at is null;
        org := (select private.current_member_organization());
        if org is not null then
          insert into public.organization_audit_ledger (
            organization_id, domain, event_type, action, actor_user_id,
            entity_type, entity_id, idempotency_key, metadata
          ) values (
            org, 'privacy', 'message.removal_held', 'delete', caller,
            'message', message_row.id::text, extensions.gen_random_uuid(),
            pg_catalog.jsonb_build_object('reasonCode', reason, 'operation', 'hold', 'count', 1)
          );
        end if;
        return pg_catalog.jsonb_build_object('redacted', false, 'held', true, 'reasonCode', reason, 'learningEntryId', held_entry,
          'message', pg_catalog.jsonb_build_object('id', message_row.id, 'body', '', 'redacted_at', null,
            'learning_removal_held_at', held_at, 'redaction_reason', null));
      end if;
    elsif message_row.learning_removal_held_at is not null then
      return pg_catalog.jsonb_build_object('redacted', false, 'held', true, 'reasonCode', reason,
        'message', pg_catalog.jsonb_build_object('id', message_row.id, 'body', '', 'redacted_at', null,
          'learning_removal_held_at', message_row.learning_removal_held_at, 'redaction_reason', null));
    end if;
  end if;

  removed := private.redact_member_message_row(message_row.id, reason, caller);
  if not removed then
    return pg_catalog.jsonb_build_object('redacted', false, 'alreadyRedacted', true,
      'message', (select pg_catalog.jsonb_build_object('id', m.id, 'body', '', 'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason) from public.member_messages m where m.id = message_row.id));
  end if;

  org := (select private.current_member_organization());
  if org is not null then
    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org, 'privacy', 'message.redacted', 'delete', caller,
      'message', message_row.id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('reasonCode', reason, 'operation', 'redact', 'count', 1)
    );
  end if;
  -- A removal outside a learning period is listed as done; it stays done.
  perform private.learning_journal_append('message_remove', 'public.member_messages', message_row.id::text);

  return pg_catalog.jsonb_build_object('redacted', true, 'reasonCode', reason,
    'message', (select pg_catalog.jsonb_build_object('id', m.id, 'body', '', 'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason) from public.member_messages m where m.id = message_row.id));
end;
$function$;

revoke all on function public.redact_member_message(uuid) from public, anon, authenticated, service_role;
grant execute on function public.redact_member_message(uuid) to authenticated;

create or replace function public.schedule_member_message(p_conversation_id uuid, p_body text, p_scheduled_for timestamp with time zone, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  planned public.member_scheduled_messages%rowtype;
  sent jsonb;
  request_digest text;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  perform 1 from public.member_conversations as c where c.id = p_conversation_id for update;
  if not found or not (private.can_actor_send_private_message(caller, p_conversation_id, 'member')
      or (public.member_has_role(array['steward'])
        and private.can_actor_send_private_message(caller, p_conversation_id, 'steward'))) then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  request_digest := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_array(
          pg_catalog.btrim(p_body, ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11)),
          pg_catalog.to_char(p_scheduled_for at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        )::text,
        'utf8')),
    'hex');
  select s.* into planned
    from public.member_scheduled_messages as s
   where s.conversation_id = p_conversation_id and s.actor_id = caller and s.send_operation_id = p_operation_id;
  if found then
    if planned.redacted_at is null and planned.send_operation_digest is distinct from request_digest then
      raise exception 'message retry does not match the original send' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', planned.id, 'status', planned.status);
  end if;
  sent := public.schedule_member_message(p_conversation_id, p_body, p_scheduled_for);
  update public.member_scheduled_messages as s
     set send_operation_id = p_operation_id,
         send_operation_digest = request_digest
   where s.id = (sent ->> 'id')::uuid;
  return sent;
end;
end;
end;
$function$;

revoke all on function public.schedule_member_message(uuid, text, timestamp with time zone, uuid) from public, anon, authenticated, service_role;
grant execute on function public.schedule_member_message(uuid, text, timestamp with time zone, uuid) to authenticated;

-- Clear any digest left on a scheduled message redacted between 20261221067124
-- and this migration. Skips the UPDATE entirely when no such row exists.
do $cleanup$
begin
  if exists (
    select 1
    from public.member_scheduled_messages
    where redacted_at is not null
      and send_operation_digest is not null
  ) then
    update public.member_scheduled_messages
       set send_operation_digest = null
     where redacted_at is not null
       and send_operation_digest is not null;
  end if;
end;
$cleanup$;

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function'
  and surface.schema_name = 'private'
  and surface.table_name = ''
  and surface.object_name in (
    'redact_member_scheduled_message_row(p_scheduled_id uuid)',
    'redact_member_message_row(p_message_id uuid, p_reason text, p_actor uuid)'
  )
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;

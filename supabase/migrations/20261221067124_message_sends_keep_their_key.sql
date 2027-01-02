-- BUG-UNIONGROUND-MESSAGE-SENT-AGAIN-AFTER-A-LOST-ANSWER-IS-STORED-TWICE-20261224
-- (#15782): a message sent again after its answer was lost was stored, awarded
-- and shown a second time.
--
-- Each message writer gets a second form that takes a key the app makes once
-- per message. The same key and words answer with the first message: nothing is
-- stored, awarded or journalled again. The same key with other words, another
-- document or another time is refused. Access is checked before the key is
-- looked up, and the conversation row (for a first message, the start's own
-- lock) makes two sends at once wait for each other.
--
-- Apps already installed keep calling the forms without a key, which save the
-- same words once within 10 seconds (#15766). With a key the key decides, so
-- the keyed forms call the private *_once bodies: through the public form a new
-- message with the same words would get the earlier one's answer. A steward's
-- reply now also returns the message's id.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('private.send_steward_reply_once(uuid,text)'))
     is distinct from 'fa21cee79e81d7f2ac83a688fc0c2654' then
    raise exception 'unreviewed predecessor: private.send_steward_reply_once(uuid,text)' using errcode = '55000';
  end if;
end;
$guard$;

alter table public.member_messages add column send_operation_id uuid;
create unique index member_messages_send_operation_uidx
  on public.member_messages (conversation_id, sender_id, send_operation_id)
  where send_operation_id is not null;
comment on column public.member_messages.send_operation_id is
  '#15782: the key the sender''s app made for this message, so that sending it again returns this row. Null for older apps.';

alter table public.member_scheduled_messages add column send_operation_id uuid;
alter table public.member_scheduled_messages add column send_operation_digest text;
create unique index member_scheduled_messages_send_operation_uidx
  on public.member_scheduled_messages (conversation_id, actor_id, send_operation_id)
  where send_operation_id is not null;
comment on column public.member_scheduled_messages.send_operation_id is
  '#15782: the key the sender''s app made for this scheduled message, so that scheduling it again returns this row.';
comment on column public.member_scheduled_messages.send_operation_digest is
  '#15782: SHA-256 of the trimmed words and UTC schedule instant first sent under send_operation_id, so a retry still matches after the scheduled message is edited.';

-- The caller's message already sent with this key in this conversation, or
-- null. The caller holds the conversation and has passed the access check.
create function private.message_sent_with_key(p_conversation_id uuid, p_words text, p_operation_id uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $function$
declare
  sent public.member_messages%rowtype;
begin
  select m.* into sent
    from public.member_messages as m
   where m.conversation_id = p_conversation_id and m.sender_id = (select auth.uid())
     and m.send_operation_id = p_operation_id;
  -- Words edited or removed since then say nothing about the first send.
  if sent.id is not null and sent.edited_at is null and sent.redacted_at is null
     and sent.body is distinct from p_words then
    raise exception 'message retry does not match the original send' using errcode = '22023';
  end if;
  return sent.id;
end;
$function$;
revoke all on function private.message_sent_with_key(uuid, text, uuid) from public, anon, authenticated, service_role;

create function private.require_same_shared_resource(p_message_id uuid, p_document_id uuid)
returns void
language plpgsql
stable
set search_path = ''
as $function$
begin
  if not exists (select 1 from public.member_message_resources as r
      where r.message_id = p_message_id and r.document_id = p_document_id) then
    raise exception 'message retry does not match the original send' using errcode = '22023';
  end if;
end;
$function$;
revoke all on function private.require_same_shared_resource(uuid, uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.send_steward_reply_once(p_conversation_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  convo record;
  new_id uuid;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'reply must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'reply contains unsupported control characters' using errcode = '22023';
  end if;

  -- #14837: a conversation the steward cannot read gets the unknown answer.
  select id, user_id into convo
  from public.member_conversations
  where id = p_conversation_id
    and private.steward_reads_item(user_id, organization_id, created_at);

  if not found then
    raise exception 'conversation not found' using errcode = '22023';
  end if;
  -- #14920: the same answer, with a detail naming the steward-reading rule,
  -- for a steward who covers the member but may not read this thread. They
  -- hold the member's coverage already; the detail says only that the
  -- chapter's Admin could open reading, so the clients can say so.
  if not private.steward_actor_reads_conversation(caller, convo.id) then
    raise exception 'conversation not found' using errcode = '22023', detail = 'steward_reading_closed';
  end if;

  insert into public.member_messages (conversation_id, user_id, sender_kind, sender_name, body)
  values (convo.id, convo.user_id, 'steward', 'Chapter steward', clean_body)
  returning id into new_id;

  update public.member_conversations set updated_at = now() where id = convo.id;

  return pg_catalog.jsonb_build_object('conversationId', convo.id, 'messageId', new_id);
end;
end;
end;
$function$;

create function public.send_member_message(p_conversation_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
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
  sent jsonb;
  first_id uuid;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  perform 1 from public.member_conversations as c where c.id = p_conversation_id and c.user_id = caller for update;
  if not found then
    raise exception 'conversation not found' using errcode = '22023';
  end if;
  first_id := private.message_sent_with_key(p_conversation_id, pg_catalog.btrim(p_body, ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11)), p_operation_id);
  if first_id is not null then
    return pg_catalog.jsonb_build_object('messageId', first_id, 'awardedPoints', coalesce(
      (select e.points from public.member_point_events as e
        where e.user_id = caller and e.action_key = 'message-' || first_id::text), 0));
  end if;
  sent := private.send_member_message_once(p_conversation_id, p_body);
  update public.member_messages as m set send_operation_id = p_operation_id where m.id = (sent ->> 'messageId')::uuid;
  return sent;
end;
end;
end;
$function$;
revoke all on function public.send_member_message(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_member_message(uuid, text, uuid) to authenticated;
comment on function public.send_member_message(uuid, text, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

create function public.start_member_conversation(p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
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
  existing uuid;
  sent jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  -- The same lock as the unkeyed start, so two first messages at once wait.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text, 0));
  select m.conversation_id into existing
    from public.member_conversations as c
    join public.member_messages as m on m.conversation_id = c.id
   where c.user_id = caller and c.steward_user_id is null
     and m.sender_id = caller and m.send_operation_id = p_operation_id;
  if existing is not null then
    return public.send_member_message(existing, p_body, p_operation_id)
      || pg_catalog.jsonb_build_object('conversationId', existing);
  end if;
  sent := public.start_member_conversation(p_body);
  update public.member_messages as m set send_operation_id = p_operation_id where m.id = (sent ->> 'messageId')::uuid;
  return sent;
end;
end;
end;
$function$;
revoke all on function public.start_member_conversation(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.start_member_conversation(text, uuid) to authenticated;
comment on function public.start_member_conversation(text, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

create function public.start_member_steward_conversation(p_steward_user_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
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
  existing uuid;
  sent jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  if p_steward_user_id is null then
    raise exception 'a steward is required' using errcode = '22023';
  end if;
  -- The same lock as the unkeyed start, so two first messages at once wait.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(caller::text || ':' || p_steward_user_id::text, 0));
  select m.conversation_id into existing
    from public.member_conversations as c
    join public.member_messages as m on m.conversation_id = c.id
   where c.user_id = caller and c.steward_user_id = p_steward_user_id
     and m.sender_id = caller and m.send_operation_id = p_operation_id;
  if existing is not null then
    sent := public.send_member_message(existing, p_body, p_operation_id);
    return sent || pg_catalog.jsonb_build_object(
      'conversationId', existing,
      'stewardUserId', p_steward_user_id,
      -- The first answer said the conversation was new when this message opened it.
      'created', not exists (
        select 1 from public.member_messages as earlier
          join public.member_messages as first on first.id = (sent ->> 'messageId')::uuid
         where earlier.conversation_id = existing and earlier.id <> first.id
           and earlier.created_at <= first.created_at));
  end if;
  sent := private.start_member_steward_conversation_once(p_steward_user_id, p_body);
  update public.member_messages as m set send_operation_id = p_operation_id where m.id = (sent ->> 'messageId')::uuid;
  return sent;
end;
end;
end;
$function$;
revoke all on function public.start_member_steward_conversation(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.start_member_steward_conversation(uuid, text, uuid) to authenticated;
comment on function public.start_member_steward_conversation(uuid, text, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

create function public.send_member_resource(p_conversation_id uuid, p_document_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  words text := coalesce(nullif(pg_catalog.btrim(coalesce(p_body, '')), ''), 'Shared resource');
  first_id uuid;
  sent jsonb;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied()
     or not private.can_actor_send_private_message(caller, p_conversation_id, 'member') then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  perform 1 from public.member_conversations as c where c.id = p_conversation_id for update;
  first_id := private.message_sent_with_key(p_conversation_id, pg_catalog.btrim(words, ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11)), p_operation_id);
  if first_id is not null then
    perform private.require_same_shared_resource(first_id, p_document_id);
    return public.send_member_message(p_conversation_id, words, p_operation_id)
      || pg_catalog.jsonb_build_object('documentId', p_document_id);
  end if;
  sent := public.send_member_resource(p_conversation_id, p_document_id, p_body);
  update public.member_messages as m set send_operation_id = p_operation_id where m.id = (sent ->> 'messageId')::uuid;
  return sent;
end;
end;
end;
$function$;
revoke all on function public.send_member_resource(uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_member_resource(uuid, uuid, text, uuid) to authenticated;
comment on function public.send_member_resource(uuid, uuid, text, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

create function public.send_steward_reply(p_conversation_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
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
  convo record;
  first_id uuid;
  sent jsonb;
begin
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  -- #14837, #14920: the unkeyed reply's own reading rule, before the key.
  select c.id into convo
    from public.member_conversations as c
   where c.id = p_conversation_id and private.steward_reads_item(c.user_id, c.organization_id, c.created_at)
     for update;
  if not found then
    raise exception 'conversation not found' using errcode = '22023';
  end if;
  if not private.steward_actor_reads_conversation(caller, convo.id) then
    raise exception 'conversation not found' using errcode = '22023', detail = 'steward_reading_closed';
  end if;
  first_id := private.message_sent_with_key(convo.id, pg_catalog.btrim(p_body), p_operation_id);
  if first_id is not null then
    return pg_catalog.jsonb_build_object('conversationId', convo.id, 'messageId', first_id);
  end if;
  sent := private.send_steward_reply_once(p_conversation_id, p_body);
  update public.member_messages as m set send_operation_id = p_operation_id where m.id = (sent ->> 'messageId')::uuid;
  return sent;
end;
end;
end;
$function$;
revoke all on function public.send_steward_reply(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_steward_reply(uuid, text, uuid) to authenticated;
comment on function public.send_steward_reply(uuid, text, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

create function public.send_steward_resource(p_conversation_id uuid, p_document_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_operation_id is null then
    raise exception 'a message key is required' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  first_id uuid;
  sent jsonb;
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward'])
     or not private.can_actor_send_private_message(caller, p_conversation_id, 'steward') then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  perform 1 from public.member_conversations as c where c.id = p_conversation_id for update;
  first_id := private.message_sent_with_key(p_conversation_id,
    coalesce(nullif(pg_catalog.btrim(coalesce(p_body, '')), ''), 'Shared resource'), p_operation_id);
  if first_id is not null then
    perform private.require_same_shared_resource(first_id, p_document_id);
    return pg_catalog.jsonb_build_object('messageId', first_id, 'documentId', p_document_id);
  end if;
  sent := public.send_steward_resource(p_conversation_id, p_document_id, p_body);
  update public.member_messages as m set send_operation_id = p_operation_id where m.id = (sent ->> 'messageId')::uuid;
  return sent;
end;
end;
end;
$function$;
revoke all on function public.send_steward_resource(uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_steward_resource(uuid, uuid, text, uuid) to authenticated;
comment on function public.send_steward_resource(uuid, uuid, text, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

create function public.schedule_member_message(p_conversation_id uuid, p_body text, p_scheduled_for timestamp with time zone, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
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
    if planned.send_operation_digest is distinct from request_digest then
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
comment on function public.schedule_member_message(uuid, text, timestamp with time zone, uuid) is
  '#15782: the same key and content answers with the first one and stores nothing again; the same key with other content is refused (22023).';

notify pgrst, 'reload schema';

-- #16306, in the same file: a message from a case goes to the thread of the
-- case's own union. public.send_steward_message looked the thread up by the
-- two people only. The check below refuses to run unless that text is still
-- the one from 20261221067015 (e33ef22eb2f6cff2ad441495059aabd9).

do $check$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.send_steward_message(text,uuid,uuid,text,uuid)')))
      is distinct from 'e33ef22eb2f6cff2ad441495059aabd9' then
    raise exception 'unreviewed predecessor: public.send_steward_message(text,uuid,uuid,text,uuid)' using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.send_steward_message(
  p_purpose text, p_case_id uuid, p_recipient_user_id uuid, p_body text, p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_operation_id is null or p_recipient_user_id is null or p_purpose is null
     or p_purpose not in ('case_help', 'group_proposal', 'bargaining_note', 'member_share') then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  -- Both people and the case: a change of steward, coordinator, role,
  -- membership or block commits first (this send sees it) or waits for it.
  perform private.lock_case_graph(array[auth.uid(), p_recipient_user_id],
    case when p_case_id is null then array[]::uuid[] else array[p_case_id] end);
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  source record;
  conversation_id_value uuid;
  request_id_value uuid;
  scope_value text;
  created boolean := false;
  sent jsonb;
  ledger_key uuid;
  digest text;
  prior public.organization_audit_ledger%rowtype;
  message_id_value text;
begin
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  select * into source from private.steward_message_source(p_purpose, p_case_id);
  if not found then
    raise exception 'message unavailable' using errcode = '42501', detail = 'steward_message_unavailable';
  end if;
  -- One refusal for everyone the Steward may not write to about this.
  if not exists (
    select 1 from private.steward_message_recipient_ids(p_purpose, p_case_id) r
    where r.user_id = p_recipient_user_id
  ) then
    raise exception 'recipient unavailable' using errcode = '42501', detail = 'steward_message_recipient_unavailable';
  end if;

  if p_purpose = 'member_share' then
    perform private.lock_message_lifecycle();
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('steward-share:' || caller::text || ':' || p_operation_id::text, 0));
    ledger_key := private.scoped_operation_key('steward-share', source.organization_id::text || ':' || caller::text,
      p_operation_id, source.organization_id, caller);
    digest := private.cw_send_digest(p_operation_id, 'case', p_case_id::text, p_recipient_user_id, clean_body);
    select l.* into prior from public.organization_audit_ledger l
    where l.idempotency_key = ledger_key and l.organization_id = source.organization_id and l.actor_user_id = caller;
    if found then
      if prior.metadata ->> 'payloadDigest' is distinct from digest then
        raise exception 'message unavailable' using errcode = '22023';
      end if;
      return pg_catalog.jsonb_build_object('via', 'steward', 'messageId', prior.entity_id,
        'conversationId', (select m.conversation_id from public.member_messages m where m.id::text = prior.entity_id));
    end if;

    -- The pair lock and the conversation identity of the member's own writer.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(p_recipient_user_id::text || ':' || caller::text, 0));
    select c.id into conversation_id_value from public.member_conversations c
    where c.user_id = p_recipient_user_id and c.steward_user_id = caller
      -- #16306: the conversation of the case's own union.
      and private.item_union(c.user_id, c.organization_id, c.created_at) = source.organization_id
    order by c.created_at, c.id limit 1;
    if conversation_id_value is null then
      insert into public.member_conversations (user_id, title, initials, steward_user_id)
      values (p_recipient_user_id, 'Chapter steward', 'CS', caller)
      returning id into conversation_id_value;
    end if;
    perform public.send_steward_reply(conversation_id_value, clean_body);
    select m.id::text into message_id_value
    from public.member_messages m
    where m.conversation_id = conversation_id_value and m.sender_kind = 'steward'
      and m.sender_id = caller and m.body = clean_body
      and m.created_at = pg_catalog.transaction_timestamp()
    order by m.id desc limit 1;
    if message_id_value is null then
      raise exception 'message was not confirmed' using errcode = '22023';
    end if;
    -- Content-free: ids and a salted digest, never the words.
    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata
    ) values (
      source.organization_id, 'privacy', 'message.connected_send', 'send', caller, 'message', message_id_value, ledger_key,
      pg_catalog.jsonb_build_object('operation', 'connected_send', 'entityType', 'steward_reply',
        'userId', p_recipient_user_id::text, 'sourceKind', 'case', 'sourceId', p_case_id::text, 'payloadDigest', digest));
    return pg_catalog.jsonb_build_object('via', 'steward', 'conversationId', conversation_id_value, 'messageId', message_id_value);
  end if;

  -- A coordinator: the lock order of private.write_officer_first_message.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('peer-contact-caller:' || caller::text, 0));
  perform p.id from public.member_profiles p
  where p.id in (caller, p_recipient_user_id) order by p.id for share;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'peer-contact-pair:' || least(caller, p_recipient_user_id)::text || ':' || greatest(caller, p_recipient_user_id)::text, 0));

  -- Two people of the chapter write in its scope; a coordinator for the whole
  -- organization, or a Steward from another chapter, in the organization's.
  scope_value := case when private.member_peer_in_scope(caller, 'chapter', source.chapter_id)
      and private.member_peer_in_scope(p_recipient_user_id, 'chapter', source.chapter_id)
    then 'chapter' else 'organization' end;

  select c.id into conversation_id_value from public.member_peer_conversations c
  where c.user_low = least(caller, p_recipient_user_id) and c.user_high = greatest(caller, p_recipient_user_id);
  if conversation_id_value is null then
    -- The officer and contact-code routes count these new conversations toward
    -- their own three a day, as they count each other's.
    if (select pg_catalog.count(*) from public.member_peer_contact_requests r
        where r.requester_id = caller and not r.cross_chapter_contact
          and r.created_at >= pg_catalog.now() - interval '24 hours') >= 10 then
      raise exception 'contact limit' using errcode = '22023', detail = 'steward_message_contact_limit';
    end if;
    insert into public.member_peer_contact_requests (
      requester_id, recipient_id, chapter_id, status, responded_at, staff_authorized)
    values (caller, p_recipient_user_id, source.chapter_id, 'accepted', pg_catalog.now(), true)
    returning id into request_id_value;
    insert into public.member_peer_conversations (chapter_id, user_low, user_high, created_from_request, scope)
    values (source.chapter_id, least(caller, p_recipient_user_id), greatest(caller, p_recipient_user_id), request_id_value, scope_value)
    returning id into conversation_id_value;
    created := true;
  elsif private.member_peer_conversation_state(conversation_id_value, caller) = 'closed' then
    -- Closed by a chapter move, never by a block: a blocked pair was refused above.
    update public.member_peer_conversations c
    set chapter_id = source.chapter_id, scope = scope_value
    where c.id = conversation_id_value;
  end if;

  sent := private.write_peer_message(conversation_id_value, clean_body, p_operation_id, created);
  return pg_catalog.jsonb_build_object('via', 'peer', 'conversationId', conversation_id_value, 'messageId', sent -> 'message' ->> 'id');
end;
end;
$function$;
revoke all on function public.send_steward_message(text, uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_steward_message(text, uuid, uuid, text, uuid) to authenticated;

notify pgrst, 'reload schema';

commit;

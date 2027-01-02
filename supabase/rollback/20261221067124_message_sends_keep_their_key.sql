-- #15782 rollback: drop the keyed forms and their columns, and restore the reply.
-- Apps that send a key must be off first: without these functions their sends fail.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('private.send_steward_reply_once(uuid,text)'))
     is distinct from 'f98049cc65bf11aed19780130ac369a5' then
    raise exception 'unreviewed successor: private.send_steward_reply_once(uuid,text)' using errcode = '55000';
  end if;
end;
$guard$;

drop function public.schedule_member_message(uuid, text, timestamp with time zone, uuid);
drop function public.send_steward_resource(uuid, uuid, text, uuid);
drop function public.send_steward_reply(uuid, text, uuid);
drop function public.send_member_resource(uuid, uuid, text, uuid);
drop function public.start_member_steward_conversation(uuid, text, uuid);
drop function public.start_member_conversation(text, uuid);
drop function public.send_member_message(uuid, text, uuid);
drop function private.require_same_shared_resource(uuid, uuid);
drop function private.message_sent_with_key(uuid, text, uuid);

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
  values (convo.id, convo.user_id, 'steward', 'Chapter steward', clean_body);

  update public.member_conversations set updated_at = now() where id = convo.id;

  return pg_catalog.jsonb_build_object('conversationId', convo.id);
end;
end;
end;
$function$;


-- #16306: put public.send_steward_message back to the text of 20261221067015.
-- Refuses unless the text is the one this file installed.

do $check$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.send_steward_message(text,uuid,uuid,text,uuid)')))
      is distinct from '5725512e39ceb7206e458b0c2346dc22' then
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
    where c.user_id = p_recipient_user_id and c.steward_user_id = caller;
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

drop index public.member_scheduled_messages_send_operation_uidx;
alter table public.member_scheduled_messages drop column send_operation_digest;
alter table public.member_scheduled_messages drop column send_operation_id;
drop index public.member_messages_send_operation_uidx;
alter table public.member_messages drop column send_operation_id;

notify pgrst, 'reload schema';

commit;

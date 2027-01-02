-- #9537: keep one cross-chapter send per client attempt, even when the reply
-- is lost. Replay lives and expires with the corresponding peer messages.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid =
      'public.send_cross_chapter_peer_message(uuid[],text)'::regprocedure) is distinct from 'a99cb886e037458725e4064dea8a4dfe' then
    raise exception 'unreviewed cross-chapter message writer predecessor' using errcode = '55000';
  end if;
end;
$guard$;

alter table public.member_peer_messages
  add column cross_chapter_operation_id uuid,
  add column cross_chapter_operation_org uuid,
  add column cross_chapter_operation_size smallint,
  add column cross_chapter_operation_created smallint,
  add constraint member_peer_messages_cross_chapter_operation_check check (
    (cross_chapter_operation_id is null and cross_chapter_operation_org is null
      and cross_chapter_operation_size is null and cross_chapter_operation_created is null)
    or (cross_chapter_operation_id is not null and cross_chapter_operation_org is not null
      and cross_chapter_operation_size is not null and cross_chapter_operation_size between 1 and 20
      and cross_chapter_operation_created is not null
      and cross_chapter_operation_created between 0 and cross_chapter_operation_size)
  );

create unique index member_peer_messages_cross_chapter_operation_idx on public.member_peer_messages
  (sender_id, cross_chapter_operation_org, cross_chapter_operation_id, conversation_id)
  where cross_chapter_operation_id is not null;

create function private.write_cross_chapter_peer_message(p_recipient_ids uuid[], p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
begin
  -- At most 21 identity locks. A longer list is refused below.
  perform private.lock_case_graph(array[auth.uid()] || array(select id from pg_catalog.unnest(p_recipient_ids) id limit 20), array[]::uuid[]);
  if p_recipient_ids is null
     or pg_catalog.cardinality(p_recipient_ids) not between 1 and 20
     or (select pg_catalog.count(distinct id) from pg_catalog.unnest(p_recipient_ids) id where id is not null)
        <> pg_catalog.cardinality(p_recipient_ids) then
    raise exception 'choose between 1 and 20 people' using errcode = '22023', detail = 'cross_chapter_recipients';
  end if;
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  caller_organization uuid := private.current_member_organization();
  caller_chapter text;
  saved public.member_peer_messages%rowtype;
  message_ids uuid[] := array[]::uuid[];
  replay boolean := false;
  recipient uuid;
  conversation_id_value uuid;
  request_id_value uuid;
  created_count integer := 0;
  sent jsonb;
  peer_label jsonb;
  results jsonb := '[]'::jsonb;
begin
  if caller is null or not private.mfa_satisfied()
     or caller_organization is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  -- Same lock order as public.start_officer_conversation: caller, then the
  -- profiles in UUID order, then each pair.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('peer-contact-caller:' || caller::text, 0));

  perform p.id
  from public.member_profiles p
  where p.id = caller or p.id = any(p_recipient_ids)
  order by p.id
  for share;

  -- One refusal for every recipient the caller may not reach: another
  -- organization, a level that is not enabled or that the caller does not
  -- hold, the caller's own chapter, a muted person, a blocked pair or an
  -- account that cannot sign in. Nothing has been written yet.
  if exists (
    select 1 from pg_catalog.unnest(p_recipient_ids) wanted(id)
    where not exists (
      select 1 from private.cross_chapter_reachable_peers(caller) peer where peer.user_id = wanted.id)
  ) then
    raise exception 'peer unavailable' using errcode = '42501', detail = 'cross_chapter_peer_unavailable';
  end if;

  -- The sender lock serializes simultaneous first attempts and retries. Look
  -- for the key only after verifying that every recipient is still reachable.
  if p_operation_id is not null then
    select exists (
      select 1 from public.member_peer_messages m
      where m.sender_id = caller and m.cross_chapter_operation_id = p_operation_id
        and m.cross_chapter_operation_org = caller_organization
    ) into replay;
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;

  for recipient in select id from pg_catalog.unnest(p_recipient_ids) with ordinality as wanted(id, position) order by position loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'peer-contact-pair:' || least(caller, recipient)::text || ':' || greatest(caller, recipient)::text, 0));

    conversation_id_value := null;
    select c.id into conversation_id_value
    from public.member_peer_conversations c
    where c.user_low = least(caller, recipient)
      and c.user_high = greatest(caller, recipient);

    if replay then
      select m.* into saved
      from public.member_peer_messages m
      where m.sender_id = caller and m.cross_chapter_operation_id = p_operation_id
        and m.cross_chapter_operation_org = caller_organization
        and m.conversation_id = conversation_id_value;

      if not found or saved.cross_chapter_operation_size <> pg_catalog.cardinality(p_recipient_ids)
          or saved.body is distinct from clean_body then
        raise exception 'cross-chapter send does not match the saved attempt'
          using errcode = '22023', detail = 'cross_chapter_operation_mismatch';
      end if;
      if private.member_peer_conversation_state(conversation_id_value, caller) is distinct from 'open' then
        raise exception 'message unavailable' using errcode = '22023', detail = 'peer_conversation_closed';
      end if;

      created_count := saved.cross_chapter_operation_created;
      sent := pg_catalog.jsonb_build_object('message', pg_catalog.jsonb_build_object(
        'id', saved.id, 'sentByMe', true, 'body', saved.body, 'createdAt', saved.created_at));
    elsif conversation_id_value is null then
      insert into public.member_peer_contact_requests (
        requester_id, recipient_id, chapter_id, status, responded_at, cross_chapter_contact)
      values (caller, recipient, caller_chapter, 'accepted', pg_catalog.now(), true)
      returning id into request_id_value;

      insert into public.member_peer_conversations (chapter_id, user_low, user_high, created_from_request, scope)
      values (caller_chapter, least(caller, recipient), greatest(caller, recipient), request_id_value, 'organization')
      returning id into conversation_id_value;
      created_count := created_count + 1;
    else
      -- Both hold an enabled level in this organization now, so a reused
      -- conversation that is not open becomes an organization conversation
      -- (#9189). A blocked pair is not reachable, so never gets here.
      update public.member_peer_conversations c
      set chapter_id = caller_chapter, scope = 'organization'
      where c.id = conversation_id_value
        and private.member_peer_conversation_state(c.id, caller) is distinct from 'open';
    end if;

    -- The sole member-conversation writer: trimming, the per-sender limit
    -- and the conversation touch keep one definition. A refusal rolls the
    -- whole send back.
    if not replay then
      sent := public.send_reward_peer_message(conversation_id_value, clean_body);
      if p_operation_id is not null then
        message_ids := pg_catalog.array_append(message_ids, (sent -> 'message' ->> 'id')::uuid);
      end if;
    end if;
    peer_label := private.member_peer_profile_label(recipient);
    results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', conversation_id_value,
      'peerName', peer_label ->> 'name',
      'peerInitials', peer_label ->> 'initials',
      'updatedAt', sent -> 'message' -> 'createdAt',
      'message', sent -> 'message'));
  end loop;

  -- New cross-chapter conversations are bounded per day, existing ones are
  -- not; counted after the inserts so one send cannot pass the bound.
  if not replay and created_count > 0 and (select pg_catalog.count(*) from public.member_peer_contact_requests r
      where r.requester_id = caller and r.cross_chapter_contact
        and r.created_at >= pg_catalog.now() - interval '24 hours') > 60 then
    raise exception 'cross-chapter contact limit' using errcode = '22023', detail = 'cross_chapter_contact_limit';
  end if;

  if p_operation_id is not null and not replay then
    -- Mark the entire committed batch atomically, without a second copy of
    -- its body. Size protects against a partial batch after row deletion.
    update public.member_peer_messages
    set cross_chapter_operation_id = p_operation_id,
      cross_chapter_operation_org = caller_organization,
      cross_chapter_operation_size = pg_catalog.cardinality(p_recipient_ids),
      cross_chapter_operation_created = created_count
    where id = any(message_ids);
  end if;

  return pg_catalog.jsonb_build_object('created', created_count, 'conversations', results);
end;
end;
$function$;

revoke all on function private.write_cross_chapter_peer_message(uuid[], text, uuid)
  from public, anon, authenticated, service_role;

-- Keep the old signature for deployed clients. Keyed callers always use the
-- overload and never fall back to this unkeyed entry point.
create or replace function public.send_cross_chapter_peer_message(p_recipient_ids uuid[], p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()] || array(select id from pg_catalog.unnest(p_recipient_ids) id limit 20), array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return private.write_cross_chapter_peer_message(p_recipient_ids, p_body, null);
end;
$function$;

create function public.send_cross_chapter_peer_message(p_recipient_ids uuid[], p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()] || array(select id from pg_catalog.unnest(p_recipient_ids) id limit 20), array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'cross-chapter send requires an operation key'
      using errcode = '22023', detail = 'cross_chapter_operation_mismatch';
  end if;
  return private.write_cross_chapter_peer_message(p_recipient_ids, p_body, p_operation_id);
end;
$function$;

revoke all on function public.send_cross_chapter_peer_message(uuid[], text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.send_cross_chapter_peer_message(uuid[], text, uuid) to authenticated;
notify pgrst, 'reload schema';
commit;

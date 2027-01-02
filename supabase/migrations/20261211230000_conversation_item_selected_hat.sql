-- #13649 / ledger 1679: holding Steward never selects its sending identity.
-- Retired signatures remain callable through the new Member defaults, so old
-- clients cannot list another member's private thread or send an official reply.
begin;
drop function public.list_item_share_conversations(text);
drop function public.send_conversation_named_item(text,uuid,text,text,uuid,uuid);

create function public.list_item_share_conversations(p_after text default null,p_selected_hat text default 'member')
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
declare result jsonb; next_cursor text;
begin
  if auth.uid() is null or not private.mfa_satisfied() or private.current_member_organization() is null then raise exception 'conversation unavailable' using errcode='42501'; end if;
  if p_selected_hat is null or p_selected_hat not in ('member','steward','coordinator','advisor','admin','vp') then
    raise exception 'invalid selected hat' using errcode='22023'; end if;
  if p_selected_hat='steward' and not public.member_has_role(array['steward']) then
    raise exception 'selected hat unavailable' using errcode='42501'; end if;
  if p_after is not null and (char_length(p_after)>50 or p_after !~ '^(peer|private):[0-9a-f-]{36}$') then raise exception 'invalid conversation page' using errcode='22023'; end if;
  with candidates as (
    select 'private'::text as kind,c.id,case when c.user_id=auth.uid() then 'member' else 'steward' end as surface,
      case when c.user_id=auth.uid() then c.title else owner_profile.full_name end as title
    from public.member_conversations c join public.member_profiles owner_profile on owner_profile.id=c.user_id
    join public.chapters oc on oc.id=owner_profile.chapter_id
    where oc.organization_id=private.current_member_organization()
      and ((c.user_id=auth.uid() and (c.steward_user_id is not null or private.chapter_steward_reader_exists(auth.uid()))
      and private.can_actor_send_private_message(auth.uid(),c.id,'member'))
      or (p_selected_hat='steward' and public.member_has_role(array['steward']) and private.can_actor_send_private_message(auth.uid(),c.id,'steward')))
    union all
    select 'peer',c.id,'member',peer.full_name from public.member_peer_conversations c
    join public.member_profiles peer on peer.id=case when c.user_low=auth.uid() then c.user_high else c.user_low end
    where auth.uid() in (c.user_low,c.user_high) and private.member_peer_conversation_state(c.id,auth.uid())='open'
      and exists(select 1 from public.chapters pc where pc.id=c.chapter_id and pc.organization_id=private.current_member_organization())
  ), page as materialized (
    select *,kind||':'||id::text as cursor from candidates
    where p_after is null or kind||':'||id::text>p_after order by kind,id limit 21
  ) select coalesce((select jsonb_agg(jsonb_build_object('kind',kind,'id',id,'title',title,'surface',surface) order by cursor)
      from (select * from page order by cursor limit 20) shown),'[]'::jsonb),
    case when (select count(*) from page)>20 then (select page.cursor from page order by page.cursor offset 19 limit 1) end
    into result,next_cursor;
  return jsonb_build_object('items',result,'nextCursor',next_cursor);
end;
end;
$function$;

create function public.send_conversation_named_item(p_source_kind text,p_conversation_id uuid,p_body text,p_item_kind text,p_item_id uuid,p_operation_id uuid,p_selected_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  perform private.member_pin_require_full_session();
declare
  caller uuid:=auth.uid(); org uuid; payload jsonb; receipt jsonb; sent jsonb;
  message_id uuid; message jsonb; prior_message_ids uuid[]; writer_kind text;
  body text:=btrim(coalesce(p_body,''));
begin
  if caller is null or not private.mfa_satisfied() then raise exception 'message unavailable' using errcode='42501'; end if;
  org:=private.current_member_organization();
  if not exists(select 1 from public.organizations o join public.organization_memberships om on om.organization_id=o.id
    where o.id=org and o.status='active' and om.user_id=caller and om.status='active') then
    raise exception 'message unavailable' using errcode='42501'; end if;
  if org is null or p_operation_id is null or char_length(body) not between 1 and 4000
    or p_source_kind is null or p_source_kind not in ('private','peer')
    or (p_item_kind is null) <> (p_item_id is null)
    or p_item_kind is not null and p_item_kind not in ('task','form') then raise exception 'message unavailable' using errcode='22023'; end if;
  if p_selected_hat is null or p_selected_hat not in ('member','steward','coordinator','advisor','admin','vp') then
    raise exception 'invalid selected hat' using errcode='22023'; end if;
  if p_selected_hat='steward' and not public.member_has_role(array['steward']) then
    raise exception 'selected hat unavailable' using errcode='42501'; end if;
  writer_kind:=case when exists(select 1 from public.member_conversations c
    where c.id=p_conversation_id and c.user_id=caller) then 'member' else 'steward' end;
  if p_item_kind is not null and private.conversation_named_item_payload(p_item_kind,p_item_id,'en') is null then raise exception 'item unavailable' using errcode='42501'; end if;
  if p_source_kind='private' and not (
    private.can_actor_send_private_message(caller,p_conversation_id,writer_kind)
    and (writer_kind='member' or (p_selected_hat='steward' and public.member_has_role(array['steward']))))
    or p_source_kind='peer' and (private.member_peer_conversation_state(p_conversation_id,caller) is distinct from 'open'
      or not exists(select 1 from public.member_peer_conversations pc join public.chapters ch on ch.id=pc.chapter_id
        where pc.id=p_conversation_id and ch.organization_id=org)) then
    raise exception 'conversation unavailable' using errcode='42501'; end if;
  payload:=jsonb_build_object('sender',caller,'selectedHat',p_selected_hat,'kind',p_source_kind,'conversation',p_conversation_id,
    'bodyDigest',encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex'),'itemKind',p_item_kind,'itemId',p_item_id);
  receipt:=private.member_operations_replay(org,'conversation-item:'||caller::text,p_operation_id,payload);
  if receipt is null then
    if p_source_kind='peer' then
      sent:=public.send_reward_peer_message(p_conversation_id,body,p_operation_id);
      message_id:=(sent->'message'->>'id')::uuid;
    elsif writer_kind='member' then
      sent:=public.send_member_message(p_conversation_id,body);
      message_id:=(sent->>'messageId')::uuid;
    else
      -- The canonical steward writer returns the conversation only. Capture
      -- the row it just inserted without changing that writer's contract.
      select coalesce(array_agg(m.id),array[]::uuid[]) into prior_message_ids
      from public.member_messages m where m.conversation_id=p_conversation_id
        and m.sender_kind='steward' and m.sender_id=caller and m.created_at=transaction_timestamp();
      perform public.send_steward_reply(p_conversation_id,body);
      select m.id into strict message_id from public.member_messages m
      where m.conversation_id=p_conversation_id and m.sender_kind='steward' and m.sender_id=caller
        and m.created_at=transaction_timestamp() and not(m.id=any(prior_message_ids));
    end if;
    if message_id is null then raise exception 'message not confirmed' using errcode='55000'; end if;
    if p_item_kind is not null then
      insert into private.conversation_item_references(private_message_id,peer_message_id,item_kind,item_id)
      values(case when p_source_kind='private' then message_id end,case when p_source_kind='peer' then message_id end,p_item_kind,p_item_id);
    end if;
    receipt:=jsonb_build_object('messageId',message_id);
    perform private.member_operations_store_receipt(org,'conversation-item:'||caller::text,p_operation_id,payload,receipt);
  else message_id:=(receipt->>'messageId')::uuid;
  end if;
  if p_source_kind='peer' then
    select jsonb_build_object('id',m.id,'body',m.body,'createdAt',m.created_at,'sentByMe',true)
    into message from public.member_peer_messages m where m.id=message_id and m.sender_id=caller and m.conversation_id=p_conversation_id;
  else
    select to_jsonb(m) into message from public.member_messages m where m.id=message_id and m.conversation_id=p_conversation_id
      and m.redacted_at is null and m.learning_removal_held_at is null;
  end if;
  if message is null then raise exception 'message unavailable' using errcode='42501'; end if;
  return jsonb_build_object('message',message);
end;
end;
$function$;

revoke all on function public.list_item_share_conversations(text,text),
 public.send_conversation_named_item(text,uuid,text,text,uuid,uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.list_item_share_conversations(text,text),
 public.send_conversation_named_item(text,uuid,text,text,uuid,uuid,text) to authenticated;

commit;

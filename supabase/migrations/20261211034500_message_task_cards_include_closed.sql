-- #13649: a task created from a loaded private/steward message keeps its
-- reference after archive. Both website sender paths share tasks/forms through
-- a permission-filtered reference; sharing never grants access.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.list_member_message_task_cards(
  p_message_ids uuid[],
  p_after_id uuid default null,
  p_limit integer default 100
)
returns table (
  id uuid,
  message_id uuid,
  task_id uuid,
  title text,
  status text,
  due_date date,
  deleted_at timestamptz
)
language plpgsql volatile security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
begin
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_message_ids is null or pg_catalog.cardinality(p_message_ids) > 100
    or pg_catalog.array_ndims(p_message_ids) > 1
    or pg_catalog.array_position(p_message_ids, null) is not null
    or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid task card page' using errcode = '22023';
  end if;

  caller_chapter := private.current_member_chapter();
  -- Task-opening roles, the same selected chapter and current membership as
  -- get_connected_workflow_context/list_archived_chapter_tasks. A unit-scoped
  -- steward still collaborates chapter-wide on tasks, but message visibility
  -- below remains restricted to the members they may actually read.
  if caller_chapter is null or not private.member_has_chapter_staff_grant(
    caller_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    return;
  end if;

  return query
  select a.id, m.id, t.id, t.title, t.status, t.due_date, t.deleted_at
  from public.chapter_task_attachments a
  join public.chapter_tasks t on t.id = a.task_id and t.chapter_id = a.chapter_id
  join public.member_messages m on a.source_id = m.id::text
  join public.chapters ch on ch.id = t.chapter_id
  join public.organizations org on org.id = ch.organization_id and org.status = 'active'
  join public.organization_memberships om
    on om.organization_id = org.id and om.user_id = caller and om.status = 'active'
  join public.member_chapter_memberships cm
    on cm.chapter_id = ch.id and cm.user_id = caller and cm.status = 'active'
  where a.source_kind = 'message'
    -- An explicitly removed attachment stays removed even if the task lives.
    and a.archived_at is null
    and t.chapter_id = caller_chapter
    and org.id = private.current_member_organization()
    and m.id = any(p_message_ids)
    and m.redacted_at is null and m.learning_removal_held_at is null
    and private.can_read_message_source(caller, 'private', m.id, null, null)
    and (p_after_id is null or a.id > p_after_id)
  order by a.id
  limit p_limit + 1;
end;
end;
$function$;

revoke all on function public.list_member_message_task_cards(uuid[], uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_member_message_task_cards(uuid[], uuid, integer)
  to authenticated;
comment on function public.list_member_message_task_cards(uuid[], uuid, integer) is
  'Tasks made from the caller-readable loaded private messages, including archived tasks. Same current staff/chapter scope as task opening; no removed link or message. At most 100 message IDs; keyset page plus one probe row. Closed cards must omit Open task unless the client has an authorized archive destination.';

-- Owner 20261210-1741, question 8 BOTH A/B: one reference, no access grant.
create table private.conversation_item_references (
  id uuid primary key default extensions.gen_random_uuid(),
  private_message_id uuid unique references public.member_messages(id) on delete cascade,
  peer_message_id uuid unique references public.member_peer_messages(id) on delete cascade,
  item_kind text not null check (item_kind in ('task','form')),
  item_id uuid not null,
  check ((private_message_id is null) <> (peer_message_id is null))
);
alter table private.conversation_item_references enable row level security;
alter table private.conversation_item_references force row level security;
revoke all on private.conversation_item_references from public,anon,authenticated,service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.conversation_item_references
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.conversation_item_references
for each row execute function private.lock_case_graph_row_keys('', '');

create function private.conversation_named_item_payload(p_kind text,p_id uuid,p_locale text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  payload jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
    or not exists(select 1 from public.organizations o where o.id=org and o.status='active')
    or not exists(select 1 from public.organization_memberships om where om.user_id=caller and om.organization_id=org and om.status='active')
    or not exists(select 1 from public.member_chapter_memberships cm where cm.user_id=caller and cm.chapter_id=chapter and cm.status='active') then return null; end if;
  if p_kind='task' then
    if not private.member_has_chapter_staff_grant(chapter,array['steward','coordinator','advisor','admin','vp']) then return null; end if;
    select jsonb_build_object('kind','task','id',t.id,'title',t.title,'status',t.status,'dueOn',t.due_date,'closedAt',t.deleted_at,'chapterId',t.chapter_id,'timeZone',private.record_time_zone(org,t.chapter_id))
    into payload from public.chapter_tasks t join public.chapters ch on ch.id=t.chapter_id
    where t.id=p_id and t.chapter_id=chapter and ch.organization_id=org;
  elsif p_kind='form' then
    -- Exact permissive form read branches plus the existing restrictive case
    -- identity rule and archived-author rule. The title is the filed version,
    -- never answers, a signature or member content copied into the message.
    select jsonb_build_object('kind','form','id',f.id,
      'title',case when p_locale='es' then template.label_es else template.label_en end,
      'templateKey',f.template_key,'status',f.status,'dueOn',null,'closedAt',f.archived_at)
    into payload from public.member_forms f
    join public.member_profiles owner_profile on owner_profile.id=f.user_id
    join public.chapters owner_chapter on owner_chapter.id=owner_profile.chapter_id
    join lateral (select ft.label_en,ft.label_es from public.form_templates ft
      where ft.key=f.template_key and ft.version=f.template_version and (ft.is_platform_seed or ft.organization_id=org)
        and (pg_catalog.to_jsonb(f)->>'template_scope' is null
          or coalesce(pg_catalog.to_jsonb(ft)->>'template_scope',ft.organization_id::text,'platform')=pg_catalog.to_jsonb(f)->>'template_scope')
      order by (ft.organization_id is not null) desc limit 1) template on true
    where f.id=p_id and coalesce(f.organization_id,owner_chapter.organization_id)=org
      and (f.user_id=caller
        or f.template_key='alliance_grievance' and public.caller_is_accepted_cosigner(f.id)
        or f.status in ('submitted','in_review') and f.user_id in (select private.staff_visible_member_ids('steward'))
        or private.member_draft_shared_to_caller(f))
      and private.member_form_scope_and_identity_allowed(f)
      and (f.status<>'archived' or f.user_id=caller);
  end if;
  return payload;
end;
$function$;
revoke all on function private.conversation_named_item_payload(text,uuid,text) from public,anon,authenticated,service_role;

create function public.get_conversation_named_item(p_kind text,p_id uuid,p_locale text default 'en')
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then raise exception 'item unavailable' using errcode='42501'; end if;
  return coalesce(private.conversation_named_item_payload(p_kind,p_id,p_locale),'{}'::jsonb);
end;
$function$;

create function public.list_conversation_named_items(p_query text default '',p_kind text default null,p_after text default null,p_locale text default 'en')
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
declare
  result jsonb;
  probe text;
begin
  if auth.uid() is null or not private.mfa_satisfied() then raise exception 'item unavailable' using errcode='42501'; end if;
  if p_query is null or char_length(p_query)>100 or p_kind is not null and p_kind not in ('task','form')
    or p_after is not null and (char_length(p_after)>50 or p_after !~ '^(task|form):[0-9a-f-]{36}$') then
    raise exception 'invalid item page' using errcode='22023'; end if;
  with candidates as (
    select 'task'::text as kind,t.id from public.chapter_tasks t
    where t.chapter_id=private.current_member_chapter() and t.deleted_at is null and (p_kind is null or p_kind='task')
    union all
    select 'form',f.id from public.member_forms f
    join public.member_profiles fp on fp.id=f.user_id join public.chapters fc on fc.id=fp.chapter_id
    where coalesce(f.organization_id,fc.organization_id)=private.current_member_organization()
      and f.status<>'archived' and (p_kind is null or p_kind='form')
  ), visible as materialized (
    select c.kind||':'||c.id::text as cursor,private.conversation_named_item_payload(c.kind,c.id,p_locale) as item
    from candidates c where p_after is null or c.kind||':'||c.id::text>p_after
  ), page as materialized (
    select * from visible where item is not null
      and position(lower(btrim(p_query)) in lower(item->>'title'))>0
    order by cursor limit 21
  ) select coalesce((select jsonb_agg(item order by cursor) from (select * from page order by cursor limit 20) shown),'[]'::jsonb),
    case when (select count(*) from page)>20 then (select cursor from page order by cursor offset 19 limit 1) end into result,probe;
  return jsonb_build_object('items',result,'nextCursor',probe);
end;
end;
$function$;

create function public.list_item_share_conversations(p_after text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
declare result jsonb; next_cursor text;
begin
  if auth.uid() is null or not private.mfa_satisfied() or private.current_member_organization() is null then raise exception 'conversation unavailable' using errcode='42501'; end if;
  if p_after is not null and (char_length(p_after)>50 or p_after !~ '^(peer|private):[0-9a-f-]{36}$') then raise exception 'invalid conversation page' using errcode='22023'; end if;
  with candidates as (
    select 'private'::text as kind,c.id,case when c.user_id=auth.uid() then 'member' else 'steward' end as surface,
      case when c.user_id=auth.uid() then c.title else owner_profile.full_name end as title
    from public.member_conversations c join public.member_profiles owner_profile on owner_profile.id=c.user_id
    join public.chapters oc on oc.id=owner_profile.chapter_id
    where oc.organization_id=private.current_member_organization()
      and ((c.user_id=auth.uid() and (c.steward_user_id is not null or private.chapter_steward_reader_exists(auth.uid()))
      and private.can_actor_send_private_message(auth.uid(),c.id,'member'))
      or (public.member_has_role(array['steward']) and private.can_actor_send_private_message(auth.uid(),c.id,'steward')))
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

create function public.send_conversation_named_item(p_source_kind text,p_conversation_id uuid,p_body text,p_item_kind text,p_item_id uuid,p_operation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  perform private.member_pin_require_full_session();
declare
  caller uuid:=auth.uid(); org uuid; payload jsonb; receipt jsonb; sent jsonb;
  message_id uuid; message jsonb; prior_message_ids uuid[];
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
  if p_item_kind is not null and private.conversation_named_item_payload(p_item_kind,p_item_id,'en') is null then raise exception 'item unavailable' using errcode='42501'; end if;
  if p_source_kind='private' and not (
    private.can_actor_send_private_message(caller,p_conversation_id,'member')
    or (public.member_has_role(array['steward']) and private.can_actor_send_private_message(caller,p_conversation_id,'steward')))
    or p_source_kind='peer' and (private.member_peer_conversation_state(p_conversation_id,caller) is distinct from 'open'
      or not exists(select 1 from public.member_peer_conversations pc join public.chapters ch on ch.id=pc.chapter_id
        where pc.id=p_conversation_id and ch.organization_id=org)) then
    raise exception 'conversation unavailable' using errcode='42501'; end if;
  payload:=jsonb_build_object('sender',caller,'kind',p_source_kind,'conversation',p_conversation_id,
    'bodyDigest',encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex'),'itemKind',p_item_kind,'itemId',p_item_id);
  receipt:=private.member_operations_replay(org,'conversation-item:'||caller::text,p_operation_id,payload);
  if receipt is null then
    if p_source_kind='peer' then
      sent:=public.send_reward_peer_message(p_conversation_id,body,p_operation_id);
      message_id:=(sent->'message'->>'id')::uuid;
    elsif exists(select 1 from public.member_conversations c where c.id=p_conversation_id and c.user_id=caller) then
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

create function public.read_conversation_named_items(p_source_kind text,p_message_ids uuid[],p_locale text default 'en',p_after text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.member_pin_require_full_session();
  perform private.lock_case_graph_read();
declare result jsonb; next_cursor text;
begin
  if auth.uid() is null or not private.mfa_satisfied() then raise exception 'message unavailable' using errcode='42501'; end if;
  if p_source_kind is null or p_source_kind not in ('private','peer') or p_message_ids is null
    or cardinality(p_message_ids)>100 or array_ndims(p_message_ids)>1 or array_position(p_message_ids,null) is not null
    or p_after is not null and (char_length(p_after)>100 or p_after !~ '^[0-9a-f-]{36}:(task|form):[0-9a-f-]{36}$') then
    raise exception 'invalid message page' using errcode='22023'; end if;
  with sources as (
    select r.private_message_id as message_id,r.item_kind,r.item_id
    from private.conversation_item_references r join public.member_messages m on m.id=r.private_message_id
    where p_source_kind='private' and m.id=any(p_message_ids) and m.redacted_at is null and m.learning_removal_held_at is null
      and private.can_read_message_source(auth.uid(),'private',m.id,null,null)
    union
    -- The pre-existing task-made-from-message link is the same card read,
    -- including Closed after archive. An explicitly removed link stays gone.
    select m.id,'task',a.task_id from public.chapter_task_attachments a
    join public.member_messages m on a.source_id=m.id::text
    where p_source_kind='private' and a.source_kind='message' and a.archived_at is null
      and m.id=any(p_message_ids) and m.redacted_at is null and m.learning_removal_held_at is null
      and private.can_read_message_source(auth.uid(),'private',m.id,null,null)
    union
    select r.peer_message_id,r.item_kind,r.item_id from private.conversation_item_references r
    join public.member_peer_messages m on m.id=r.peer_message_id
    join public.member_peer_conversations c on c.id=m.conversation_id
    where p_source_kind='peer' and m.id=any(p_message_ids) and auth.uid() in (c.user_low,c.user_high)
      and private.member_peer_in_scope(auth.uid(),c.scope,c.chapter_id)
      and exists(select 1 from public.chapters pc where pc.id=c.chapter_id and pc.organization_id=private.current_member_organization())
  ), visible as materialized (
    select s.message_id,s.message_id::text||':'||s.item_kind||':'||s.item_id::text as row_key,
      private.conversation_named_item_payload(s.item_kind,s.item_id,p_locale) as item from sources s
    where p_after is null or s.message_id::text||':'||s.item_kind||':'||s.item_id::text>p_after
  ), page as materialized (
    select * from visible where item is not null order by row_key limit 101
  ) select coalesce((select jsonb_agg(jsonb_build_object('messageId',message_id,'item',item) order by row_key)
      from (select * from page order by row_key limit 100) shown),'[]'::jsonb),
    case when (select count(*) from page)>100 then (select row_key from page order by row_key offset 99 limit 1) end
    into result,next_cursor;
  return jsonb_build_object('cards',result,'nextCursor',next_cursor);
end;
end;
$function$;

revoke all on function public.get_conversation_named_item(text,uuid,text),
 public.list_conversation_named_items(text,text,text,text),public.list_item_share_conversations(text),
 public.send_conversation_named_item(text,uuid,text,text,uuid,uuid),public.read_conversation_named_items(text,uuid[],text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.get_conversation_named_item(text,uuid,text),
 public.list_conversation_named_items(text,text,text,text),public.list_item_share_conversations(text),
 public.send_conversation_named_item(text,uuid,text,text,uuid,uuid),public.read_conversation_named_items(text,uuid[],text,text) to authenticated;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where schema_name='private' and table_name='conversation_item_references'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

commit;

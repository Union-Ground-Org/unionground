-- Rollback for supabase/migrations/20261221067090_regional_rep_and_region_chapters_write.sql (#15899).
-- Restores the seven functions and drops the six new ones: a chapter's list names no
-- Regional rep again, and a rep writes only to the officers of their own chapter. A
-- conversation begun through a region stays readable for both and closes for new
-- messages. No row changes. Pages that ask for the new read show the own chapter only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.member_contactable_officer_ids()', 'fea317305e68f23adc2adc884d0784b8'),
    ('private.member_peer_conversation_state(uuid,uuid)', '8f5ec1a7029d225e46f6d9cfd329106c'),
    ('private.write_officer_first_message(uuid,text,uuid)', '79a73289d85a9ab0c12a2285ad29a085'),
    ('private.write_peer_message(uuid,text,uuid,boolean)', 'e1b9578595b50c5991d13b4f80f38b3f'),
    ('public.get_chapter_leadership()', '0feda90e4df15ea27e943707b734a7dd'),
    ('public.list_reward_peer_contact()', 'd98b468906ca3ca5ffa7a609cd00db35'),
    ('public.read_conversation_named_items(text,uuid[],text,text)', '613d2f7c45419de691fd57ee25e15b76')
  ) as stored(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
end;
$guard$;

create or replace function private.member_contactable_officer_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select leader.id
  from public.member_profiles caller_profile
  join public.chapters chapter
    on chapter.id = caller_profile.chapter_id
   and chapter.organization_id = (select private.current_member_organization())
  join public.member_chapter_memberships own
    on own.user_id = caller_profile.id
   and own.chapter_id = chapter.id
   and own.status = 'active'
  cross join lateral private.chapter_leadership_people(chapter.organization_id, chapter.id) leader
  join auth.users account on account.id = leader.id
  where caller_profile.id = (select auth.uid())
    and (select private.mfa_satisfied())
    and leader.id <> caller_profile.id
    and account.deleted_at is null
    and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now()
    -- A block either way leaves only that officer out (#9189).
    and not private.member_peer_pair_blocked(caller_profile.id, leader.id)
$function$;

create or replace function private.member_peer_conversation_state(p_conversation uuid, p_viewer uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when exists (select 1 from private.member_peer_blocks b
      where b.blocker_id = p_viewer and b.blocked_id = peer.id) then 'blocked_by_viewer'
    when exists (select 1 from private.member_peer_blocks b
      where b.blocker_id = peer.id and b.blocked_id = p_viewer)
      or not private.member_peer_in_scope(p_viewer, c.scope, c.chapter_id)
      or not private.member_peer_in_scope(peer.id, c.scope, c.chapter_id) then 'closed'
    else 'open'
  end
  from public.member_peer_conversations c
  cross join lateral (select case when c.user_low = p_viewer then c.user_high else c.user_low end as id) peer
  where c.id = p_conversation
    and p_viewer is not null
    and (c.user_low = p_viewer or c.user_high = p_viewer)
$function$;

create or replace function private.write_officer_first_message(
  p_officer_user_id uuid, p_body text, p_operation_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid(), p_officer_user_id], array[]::uuid[]);
  -- A restricted PIN session must step up first, as every other member
  -- messaging and profile writer requires.
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  caller_chapter text;
  conversation_id_value uuid;
  request_id_value uuid;
  created boolean := false;
  sent jsonb;
  officer_label jsonb;
begin
  if caller is null or not private.mfa_satisfied()
     or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  -- Same lock order as public.request_reward_peer_contact: caller, then both
  -- profiles in UUID order, then the pair.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('peer-contact-caller:' || caller::text, 0));

  perform p.id
  from public.member_profiles p
  where p.id in (caller, p_officer_user_id)
  order by p.id
  for share;

  -- One refusal for every officer the caller may not reach (not listed, not
  -- in the caller's chapter or organization, the caller themselves, an
  -- account that cannot sign in, or a blocked pair).
  if p_officer_user_id is null or not exists (
    select 1 from private.member_contactable_officer_ids() as reachable(id)
    where reachable.id = p_officer_user_id
  ) then
    raise exception 'officer unavailable' using errcode = '42501', detail = 'officer_unavailable';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'peer-contact-pair:' || least(caller, p_officer_user_id)::text || ':' || greatest(caller, p_officer_user_id)::text, 0));

  select c.id into conversation_id_value
  from public.member_peer_conversations c
  where c.user_low = least(caller, p_officer_user_id)
    and c.user_high = greatest(caller, p_officer_user_id);

  if conversation_id_value is null then
    if (select pg_catalog.count(*) from public.member_peer_contact_requests r
        where r.requester_id = caller and not r.cross_chapter_contact
          and r.created_at >= pg_catalog.now() - interval '24 hours') >= 3 then
      raise exception 'officer contact limit' using errcode = '22023', detail = 'officer_contact_limit';
    end if;

    insert into public.member_peer_contact_requests (
      requester_id, recipient_id, chapter_id, status, responded_at, officer_contact)
    values (caller, p_officer_user_id, caller_chapter, 'accepted', pg_catalog.now(), true)
    returning id into request_id_value;

    insert into public.member_peer_conversations (chapter_id, user_low, user_high, created_from_request)
    values (
      caller_chapter,
      least(caller, p_officer_user_id),
      greatest(caller, p_officer_user_id),
      request_id_value)
    returning id into conversation_id_value;
    created := true;
  end if;

  -- The sole member-conversation writer: trimming, the per-sender limit and
  -- the conversation touch keep one definition. A refusal rolls back the new
  -- conversation with it.
  sent := private.write_peer_message(conversation_id_value, clean_body, p_operation_id, created);
  officer_label := private.member_peer_profile_label(p_officer_user_id);

  return pg_catalog.jsonb_build_object(
    'created', coalesce((sent ->> 'officerStartCreated')::boolean, created),
    'message', sent -> 'message',
    'conversation', pg_catalog.jsonb_build_object(
      'id', conversation_id_value,
      'peerName', officer_label ->> 'name',
      'peerInitials', officer_label ->> 'initials',
      'updatedAt', sent -> 'message' -> 'createdAt'));
end;
end;
$function$;

create or replace function private.write_peer_message(
  p_conversation_id uuid, p_body text, p_operation_id uuid, p_officer_start_created boolean
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
begin
  -- Both participants: a concurrent membership or block change on either
  -- person commits first (this send sees it) or waits for this send.
  perform private.lock_case_graph(array[auth.uid(), (select case when c.user_low = auth.uid() then c.user_high else c.user_low end
    from public.member_peer_conversations c
    where c.id = p_conversation_id and (c.user_low = auth.uid() or c.user_high = auth.uid()))], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  conversation_row public.member_peer_conversations%rowtype;
  conversation_state text;
  saved public.member_peer_messages%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message unavailable' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('peer-message-sender:' || caller::text, 0));

  select c.* into conversation_row
  from public.member_peer_conversations c
  where c.id = p_conversation_id
    and (c.user_low = caller or c.user_high = caller)
  for update;

  if not found then
    raise exception 'message unavailable' using errcode = '22023';
  end if;

  -- Scope the canonical row to the authenticated sender and locked
  -- conversation. Serialize key collisions across senders before deciding
  -- whether a fresh officer send can rewrite a closed conversation.
  if p_operation_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('peer-message-operation:' || p_operation_id::text, 0));

    select m.* into saved
    from public.member_peer_messages m
    where m.client_operation_id = p_operation_id
      and m.sender_id = caller
      and m.conversation_id = conversation_row.id;

    if saved.id is null and exists (
      select 1 from public.member_peer_messages m where m.client_operation_id = p_operation_id
    ) then
      raise exception 'message unavailable' using errcode = '22023';
    end if;
  end if;

  conversation_state := private.member_peer_conversation_state(conversation_row.id, caller);
  if conversation_state is distinct from 'open' then
    if saved.id is null and p_officer_start_created is not null then
      -- The officer wrapper has verified current chapter reachability.
      -- Only a new send can re-scope a conversation closed by a chapter move.
      update public.member_peer_conversations c
      set chapter_id = (select p.chapter_id from public.member_profiles p where p.id = caller),
        scope = 'chapter'
      where c.id = conversation_row.id;
      conversation_state := private.member_peer_conversation_state(conversation_row.id, caller);
    end if;
    if conversation_state is distinct from 'open' then
      raise exception 'message unavailable' using errcode = '22023', detail = 'peer_conversation_closed';
    end if;
  end if;

  if saved.id is not null and (
    saved.body <> clean_body
    or (saved.officer_start_created is null) <> (p_officer_start_created is null)
  ) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;

  if saved.id is null then
    if (select pg_catalog.count(*) from public.member_peer_messages m
        where m.sender_id = caller and m.created_at >= now() - interval '5 minutes') >= 20 then
      raise exception 'message unavailable' using errcode = '22023';
    end if;

    insert into public.member_peer_messages (
      conversation_id, sender_id, body, client_operation_id, officer_start_created
    ) values (
      conversation_row.id, caller, clean_body, p_operation_id,
      case when p_operation_id is not null then p_officer_start_created end
    )
    on conflict (client_operation_id) where client_operation_id is not null do nothing
    returning * into saved;

    if saved.id is null then
      raise exception 'message unavailable' using errcode = '22023';
    end if;

    update public.member_peer_conversations
    set updated_at = saved.created_at
    where id = conversation_row.id;
  end if;

  return pg_catalog.jsonb_build_object(
    'message', pg_catalog.jsonb_build_object(
      'id', saved.id,
      'sentByMe', true,
      'body', saved.body,
      'createdAt', saved.created_at),
    'officerStartCreated', saved.officer_start_created);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_chapter_leadership()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  caller_chapter text;
  chapter_label text;
begin
  if caller is null or not private.mfa_satisfied() or caller_org is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  -- The caller's own active membership of a chapter of the selected
  -- organization; a profile pointer alone is not membership.
  select c.name into chapter_label
  from public.chapters c
  join public.member_chapter_memberships cm
    on cm.chapter_id = c.id
   and cm.user_id = caller
   and cm.status = 'active'
  where c.id = caller_chapter
    and c.organization_id = caller_org;
  if chapter_label is null then
    raise exception 'member chapter required' using errcode = '22023';
  end if;

  return pg_catalog.jsonb_build_object(
    'chapterId', caller_chapter,
    'chapterName', chapter_label,
    'people', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', ranked.id,
        'name', ranked.full_name,
        'title', ranked.display_title,
        'treasurer',exists(select 1 from public.member_role_chapters r where r.user_id=ranked.id and r.chapter_id=caller_chapter and r.role='treasurer' and ranked.chapter_member),
        'president', ranked.chapter_president,
        'administrator', ranked.chapter_admin,
        'organizationAdministrator', ranked.organization_admin,
        'canMessage', exists (
          select 1 from private.member_contactable_officer_ids() as reachable(id)
          where reachable.id = ranked.id
        ),
        -- Only what the officer chose to share with members, and only to the
        -- members of a chapter the officer belongs to (a steward card's
        -- audience).
        'contact', pg_catalog.jsonb_build_object(
          'email', case when ranked.chapter_member and coalesce(pref.share_email, false) then pref.contact_email end,
          'phone', case when ranked.chapter_member and coalesce(pref.share_phone, false) then pref.contact_phone end
        )
      ) order by ranked.rank, ranked.full_name, ranked.id)
      from (
        select leader.id, leader.full_name, leader.display_title,
          leader.chapter_president, leader.chapter_admin, leader.organization_admin,
          leader.chapter_member,
          case
            when leader.chapter_president then 0
            when leader.display_title is not null then 1
            when leader.chapter_admin then 2
            else 3
          end as rank
        from private.chapter_leadership_people(caller_org, caller_chapter) leader
        order by 8, leader.full_name, leader.id
        limit 100
      ) ranked
      left join public.steward_contact_preferences pref on pref.steward_user_id = ranked.id
    ), '[]'::jsonb)
  );
end;

end;
$function$;

create or replace function public.list_reward_peer_contact()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'available', true,
    'canRequest', private.member_reward_effect_enabled(caller, 'im-anyone')
      or private.member_peer_staff_eligible(caller, private.current_member_chapter()),
    'code', private.member_peer_contact_code(caller),
    'incoming', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', incoming.id,
        'requesterName', incoming.label ->> 'name',
        'requesterInitials', incoming.label ->> 'initials',
        'createdAt', incoming.created_at,
        'expiresAt', incoming.expires_at
      ) order by incoming.created_at desc)
      from (
        select r.id, r.created_at, r.expires_at,
          private.member_peer_profile_label(r.requester_id) as label
        from public.member_peer_contact_requests r
        where r.recipient_id = caller
          and r.status = 'pending'
          and r.expires_at > now()
          and r.chapter_id = private.current_member_chapter()
          and exists (
            select 1 from public.member_profiles p
            where p.id = r.requester_id and p.chapter_id = r.chapter_id
          )
          -- A requester who left, or a blocked pair, is left out alike (#9189).
          and private.member_peer_in_scope(r.requester_id, 'chapter', r.chapter_id)
          and not private.member_peer_pair_blocked(r.requester_id, caller)
        order by r.created_at desc
        limit 20
      ) incoming
    ), '[]'::jsonb),
    -- Pending/declined requests deliberately contain no recipient identity.
    'outgoing', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', outgoing.id,
        'status', outgoing.status,
        'createdAt', outgoing.created_at,
        'expiresAt', outgoing.expires_at
      ) order by outgoing.created_at desc)
      from (
        select r.id,
          case when r.status = 'pending' and r.expires_at <= now() then 'expired' else r.status end as status,
          r.created_at, r.expires_at
        from public.member_peer_contact_requests r
        where r.requester_id = caller
          and r.created_at >= now() - interval '90 days'
        order by r.created_at desc
        limit 20
      ) outgoing
    ), '[]'::jsonb),
    'conversations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', conversation.id,
        'peerName', conversation.label ->> 'name',
        'peerInitials', conversation.label ->> 'initials',
        'updatedAt', conversation.updated_at,
        'state', conversation.state,
        -- #13650: the viewer's own unread messages in the whole conversation.
        'unreadCount', conversation.unread_count,
        'messages', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', message.id,
            'sentByMe', message.sender_id = caller,
            'body', message.body,
            'createdAt', message.created_at,
            -- #13650: unread for the viewer only; the viewer's own messages
            -- never carry whether the other person read them.
            'unread', message.sender_id <> caller and message.read_at is null
          ) order by message.created_at, message.id)
          from (
            select m.id, m.sender_id, m.body, m.read_at, m.created_at
            from public.member_peer_messages m
            where m.conversation_id = conversation.id
            order by m.created_at desc, m.id desc
            limit 100
          ) message
        ), '[]'::jsonb)
      ) order by conversation.updated_at desc)
      from (
        select c.id, c.updated_at,
          -- Both participants keep reading the conversation and the minimal
          -- name/initials label whether it is open or closed; state says
          -- whether either may still write (#9189). Pending labels above fail
          -- closed as soon as either profile leaves the request chapter.
          private.member_peer_profile_label(
            case when c.user_low = caller then c.user_high else c.user_low end) as label,
          private.member_peer_conversation_state(c.id, caller) as state,
          private.peer_conversation_unread_count(c.id, caller) as unread_count
        from public.member_peer_conversations c
        where c.user_low = caller or c.user_high = caller
        order by c.updated_at desc
        limit 50
      ) conversation
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.read_conversation_named_items(p_source_kind text,p_message_ids uuid[],p_locale text default 'en',p_after text default null)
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

drop function public.get_region_chapter_officers(text);
drop function private.peer_conversation_closed_reason(uuid, uuid);
drop function private.officer_contact_chapter(uuid);
drop function private.region_contactable_officer_ids(text);
drop function private.regional_rep_in_peer_scope(uuid, text, text);
drop function private.chapter_regional_reps(uuid, text);

-- Keep the account-lifecycle review current for the replaced functions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any (array['private.member_contactable_officer_ids()', 'private.member_peer_conversation_state(uuid,uuid)', 'private.write_officer_first_message(uuid,text,uuid)', 'private.write_peer_message(uuid,text,uuid,boolean)', 'public.get_chapter_leadership()', 'public.list_reward_peer_contact()', 'public.read_conversation_named_items(text,uuid[],text,text)']::pg_catalog.regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;

-- #13650 REQ-UNIONGROUND-PRIVATE-CHATS-READ-STATE-20261209: keep read state
-- for private two-person chats (public.member_peer_*), so they count as
-- unread, join Catch up and can be marked unread.
--
-- public.member_peer_messages.read_at has existed since 20260812233000, but
-- nothing ever wrote it, so a private chat showed no unread count on the
-- phone or the website. A two-person chat has exactly one reader for each
-- message, the person who did not send it, so read_at is that reader's read
-- state; no new table is needed. The rule is the steward conversation's
-- (src/features/messaging/unread.js): a message from the other person with no
-- read_at is unread; a person's own message is never unread to them.
--
--  * public.mark_peer_conversation_read(conversation): stamps read_at on every
--    unread message from the other person. Opening a chat calls it, so it is
--    read on every device.
--  * public.mark_peer_conversation_unread(conversation): clears read_at on the
--    newest message from the other person (nothing when there is none), the
--    way record #13572 marks a steward conversation unread.
--  * public.list_reward_peer_contact(): each conversation also carries
--    unreadCount (the whole conversation, not only the 100 messages shown),
--    and each message an unread mark that is true only for the viewer's own
--    unread messages. Every other byte is its latest definition
--    (20261119060000).
--
-- Read state stays private to the reader (the maintainers ruling on Q1, Thu Dec 10,
-- 2026): nothing returns whether or when the other person read a message;
-- read receipts would be a new request. Only the chat's two people can mark
-- it, open, closed or blocked alike, since both keep reading it (#9189); a
-- chat the caller is not in is refused exactly like one that does not exist
-- ('message unavailable', as public.set_peer_conversation_block refuses).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
begin
  if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.list_reward_peer_contact()')))
      is distinct from '2fb89594e6de6ed9a29c769c6b62ee9f' then
    raise exception 'unreviewed predecessor: public.list_reward_peer_contact()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_data_export()'::regprocedure))
      is distinct from '3039ba4169499eb64572ab83c2070d76' then
    raise exception 'unreviewed predecessor: public.get_member_data_export()' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Lock order: the case-graph gate before the message table lock, the order
-- public.send_reward_peer_message uses.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

create index member_peer_messages_unread_idx
  on public.member_peer_messages (conversation_id, sender_id)
  where read_at is null;

-- The viewer's unread messages in one conversation: the other person's
-- messages with no read_at. The list and both mark calls answer with it.
create function private.peer_conversation_unread_count(p_conversation_id uuid, p_viewer uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer
  from public.member_peer_messages m
  where m.conversation_id = p_conversation_id
    and m.sender_id <> p_viewer
    and m.read_at is null;
$function$;
revoke all on function private.peer_conversation_unread_count(uuid, uuid) from public, anon, authenticated, service_role;

create function public.mark_peer_conversation_read(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid(), (select case when c.user_low = auth.uid() then c.user_high else c.user_low end
    from public.member_peer_conversations c
    where c.id = p_conversation_id and (c.user_low = auth.uid() or c.user_high = auth.uid()))], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.member_peer_conversations c
      where c.id = p_conversation_id and (c.user_low = caller or c.user_high = caller)) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  update public.member_peer_messages m
  set read_at = now()
  where m.conversation_id = p_conversation_id
    and m.sender_id <> caller
    and m.read_at is null;
  return pg_catalog.jsonb_build_object('unreadCount', private.peer_conversation_unread_count(p_conversation_id, caller));
end;
end;
$function$;

create function public.mark_peer_conversation_unread(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid(), (select case when c.user_low = auth.uid() then c.user_high else c.user_low end
    from public.member_peer_conversations c
    where c.id = p_conversation_id and (c.user_low = auth.uid() or c.user_high = auth.uid()))], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.member_peer_conversations c
      where c.id = p_conversation_id and (c.user_low = caller or c.user_high = caller)) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  update public.member_peer_messages m
  set read_at = null
  where m.id = (
    select newest.id from public.member_peer_messages newest
    where newest.conversation_id = p_conversation_id
      and newest.sender_id <> caller
    order by newest.created_at desc, newest.id desc
    limit 1
  );
  return pg_catalog.jsonb_build_object('unreadCount', private.peer_conversation_unread_count(p_conversation_id, caller));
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

revoke all on function public.mark_peer_conversation_read(uuid) from public, anon, authenticated, service_role;
revoke all on function public.mark_peer_conversation_unread(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_peer_conversation_read(uuid) to authenticated;
grant execute on function public.mark_peer_conversation_unread(uuid) to authenticated;

-- #13983 r2s1: read state is private in every reader, the account export
-- included. Preserve the complete reviewed exporter and audit; only inbound
-- messages carry the caller's own read timestamp. Sent messages omit readAt.
CREATE OR REPLACE FUNCTION public.get_member_data_export()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  exported jsonb;
  peer_contact jsonb;
  additional jsonb;
  safe_workload jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- D5-3: the personal data export needs a password or passkey sign-in.
  perform private.member_pin_require_full_session();

  -- This private implementation performs the single lifecycle audit write.
  exported := private.member_data_export_without_peer_contact();

  select pg_catalog.jsonb_build_object(
    -- Only choices made by this caller, never another person's block of them.
    'blocks', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'createdAt', block.created_at
      ) order by block.created_at, block.blocker_id, block.blocked_id)
      from private.member_peer_blocks block where block.blocker_id = caller
    ), '[]'::jsonb),
    'crossChapterMutes', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'mutedAt', mute.muted_at
      ) order by mute.muted_at, mute.user_id)
      from private.cross_chapter_peer_mutes mute where mute.user_id = caller
    ), '[]'::jsonb),
    'requests', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', request.id,
        'direction', case when request.requester_id = caller then 'sent' else 'received' end,
        'chapterId', request.chapter_id,
        'status', request.status,
        'createdAt', request.created_at,
        'respondedAt', request.responded_at,
        'expiresAt', request.expires_at
      ) order by request.created_at, request.id)
      from (
        select r.id, r.requester_id, r.chapter_id, r.status,
          r.created_at, r.responded_at, r.expires_at
        from public.member_peer_contact_requests r
        where r.requester_id = caller or r.recipient_id = caller
        order by r.created_at desc, r.id desc
        limit 100
      ) request
    ), '[]'::jsonb),
    'conversations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', conversation.id,
        'chapterId', conversation.chapter_id,
        'createdAt', conversation.created_at,
        'updatedAt', conversation.updated_at,
        'messages', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', message.id,
            'sentByMe', message.sender_id = caller,
            'body', message.body,
            'createdAt', message.created_at
          ) || case when message.sender_id <> caller
            then pg_catalog.jsonb_build_object('readAt', message.read_at)
            else '{}'::jsonb end order by message.created_at, message.id)
          from (
            select m.id, m.sender_id, m.body, m.read_at, m.created_at
            from public.member_peer_messages m
            where m.conversation_id = conversation.id
            order by m.created_at desc, m.id desc
            limit 100
          ) message
        ), '[]'::jsonb)
      ) order by conversation.created_at, conversation.id)
      from (
        select c.id, c.chapter_id, c.created_at, c.updated_at
        from public.member_peer_conversations c
        where c.user_low = caller or c.user_high = caller
        order by c.updated_at desc, c.id desc
        limit 20
      ) conversation
    ), '[]'::jsonb)
  ) into peer_contact;

  additional := private.account_lifecycle_export_additional_domains(caller);
  additional := additional || pg_catalog.jsonb_build_object(
    'member_case_files', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', file.id,
        'caseId', file.case_id,
        'filename', file.filename,
        'mimeType', file.mime_type,
        'sizeBytes', file.size_bytes,
        'createdAt', file.created_at
      ) order by file.created_at, file.id)
      from public.member_case_files file
      where file.user_id = caller
    ), '[]'::jsonb),
    'member_form_files', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', file.id,
        'formId', file.form_id,
        'filename', file.filename,
        'mimeType', file.mime_type,
        'sizeBytes', file.size_bytes,
        'confirmedAt', file.confirmed_at,
        'createdAt', file.created_at,
        'deletionRequestedAt', file.deletion_requested_at
      ) order by file.created_at, file.id)
      from public.member_form_files file
      where file.uploaded_by = caller
        and exists (
          select 1 from public.member_forms form
          where form.id = file.form_id and form.user_id = caller
        )
    ), '[]'::jsonb),
    'chapter_task_files', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', file.id,
        'taskId', file.task_id,
        'chapterId', file.chapter_id,
        'filename', file.filename,
        'mimeType', file.mime_type,
        'sizeBytes', file.size_bytes,
        'createdAt', file.created_at
      ) order by file.created_at, file.id)
      from public.chapter_task_files file
      where file.uploaded_by = caller
    ), '[]'::jsonb),
    'member_qa_questions', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', question.id,
        'organizationId', question.organization_id,
        'chapterId', question.chapter_id,
        'title', question.title,
        'body', question.body,
        'status', question.status,
        'acceptedReplyId', question.accepted_reply_id,
        'upvoteCount', question.upvote_count,
        'createdAt', question.created_at,
        'updatedAt', question.updated_at,
        'deletedAt', question.deleted_at
      ) order by question.created_at, question.id)
      from public.member_qa_questions question
      where question.author_user_id = caller
    ), '[]'::jsonb),
    'member_qa_replies', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', reply.id,
        'organizationId', reply.organization_id,
        'questionId', reply.question_id,
        'kind', reply.kind,
        'body', reply.body,
        'accepted', reply.accepted,
        'upvoteCount', reply.upvote_count,
        'createdAt', reply.created_at,
        'updatedAt', reply.updated_at,
        'deletedAt', reply.deleted_at
      ) order by reply.created_at, reply.id)
      from public.member_qa_replies reply
      where reply.author_user_id = caller
    ), '[]'::jsonb),
    'member_scheduled_messages', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', message.id,
        'conversationId', message.conversation_id,
        'senderKind', message.sender_kind,
        'body', message.body,
        'scheduledFor', message.scheduled_for,
        'status', message.status,
        'sentMessageId', message.sent_message_id,
        'createdAt', message.created_at,
        'dispatchedAt', message.dispatched_at
      ) order by message.created_at, message.id)
      from public.member_scheduled_messages message
      where message.actor_id = caller
    ), '[]'::jsonb),
    'meeting_attendance', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', attendance.record_id,
        'chapterId', attendance.chapter_id,
        'attendanceStatus', attendance.attendance_status,
        'recordedAt', attendance.recorded_at
      ) order by attendance.recorded_at, attendance.record_id)
      from public.meeting_attendance attendance
      where attendance.user_id = caller
    ), '[]'::jsonb),
    'meeting_minutes_dispatches', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', dispatch.id,
        'recordId', dispatch.record_id,
        'chapterId', dispatch.chapter_id,
        'version', dispatch.version,
        'channel', dispatch.channel,
        'status', dispatch.status,
        'deliveredAt', dispatch.delivered_at,
        'createdAt', dispatch.created_at
      ) order by dispatch.created_at, dispatch.id)
      from public.meeting_minutes_dispatches dispatch
      where dispatch.recipient_id = caller
    ), '[]'::jsonb)
  );

  -- The original v1 exporter used `to_jsonb(w) - 'user_id'` for workload
  -- rows. Replace that whole-row shape before anything leaves this wrapper so
  -- the canonical v1 domain is an explicit reviewed projection too.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', workload.id,
    'priority', workload.priority,
    'pending', workload.pending,
    'unreadDocs', workload.unread_docs,
    'todos', workload.todos,
    'referrals', workload.referrals,
    'ceActivities', workload.ce_activities,
    'assistanceRequests', workload.assistance_requests,
    'agedCases', workload.aged_cases,
    'weeklyAssigned', workload.weekly_assigned,
    'employment', workload.employment,
    'partTimeHours', workload.pt_hours,
    'onPlan', workload.on_plan,
    'overtimeWorked', workload.ot_worked,
    'overtimeHours', workload.ot_hours,
    'leaveType', workload.leave_type,
    'leaveTiming', workload.leave_timing,
    'noIntake', workload.no_intake,
    'halfDay', workload.half_day,
    'note', workload.note,
    'subDetails', workload.sub_details,
    'receiptCode', workload.receipt_code,
    'loggedOn', workload.logged_on,
    'createdAt', workload.created_at
  ) order by workload.created_at, workload.id), '[]'::jsonb)
    into safe_workload
    from public.member_workload_logs workload
   where workload.user_id = caller;

  -- Contact choices carry timestamps only. No peer account id, profile
  -- label, email/address, share code, digest, or inbound block is added.
  -- Message direction remains relative to the authenticated caller.
  exported := pg_catalog.jsonb_set(exported, '{activity,workload}', safe_workload, true);
  exported := pg_catalog.jsonb_set(exported, '{peerContact}', peer_contact, true);
  return exported || pg_catalog.jsonb_build_object('additionalDomains', additional,
    'civic', private.civic_member_export(caller));
end;
$function$;

-- Refresh only the reviewed hashes of the functions changed or added here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
    ('list_reward_peer_contact','mark_peer_conversation_read','mark_peer_conversation_unread','get_member_data_export'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) = 'peer_conversation_unread_count'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
notify pgrst, 'reload schema';
commit;

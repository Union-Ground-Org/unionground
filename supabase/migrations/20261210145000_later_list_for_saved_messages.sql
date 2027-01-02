-- #13582 REQ-UNIONGROUND-MESSAGES-LATER-LIST-FOR-SAVED-MESSAGES-20261209:
-- saved messages get a home, Later, with three parts: In progress, Archived
-- and Completed. The database part; the phone apps and the website follow.
--
-- Project decision, Wed Dec 9, 2026:
-- "Later: saved messages in one list, with In progress, Archived and
-- Completed". Saving a message puts it in In progress; from the list a person
-- marks it completed, archives it, or removes it from Later. A message that
-- has been removed leaves Later, and its body is not kept (Message body
-- lifecycle contract).
--
-- What changes:
--  * public.member_saved_messages gains status ('in_progress', 'archived' or
--    'completed'; every saved row today is In progress) and
--    status_changed_at. A saved row still holds no message text, only which
--    message it names.
--  * private.member_later_visible decides which saved rows a person's Later
--    shows: the message is one they can still read
--    (private.can_read_message_source), a direct message has not been
--    removed (its tombstone, redacted_at, is left out, as is a message held
--    in the learning period), and a direct message with a steward is left
--    out of a restricted PIN session, as the PIN rules of 20261003040000
--    hide messages with stewards from such a session. The list, its counts
--    and the two writes all use it, so a count never names a row the list
--    would not show (W1).
--  * public.list_member_later(status, before, before_id, limit): one part of
--    the caller's Later, most recently saved first, keyset paged (at most 100
--    rows a call), with the counts of all three parts. Each row names who
--    wrote the message, where (the conversation's, channel thread's or
--    task's title), when, and its first line (at most 140 characters; the
--    Spanish line too for a channel post that has one), and the conversation,
--    thread or task it opens in.
--  * public.count_member_later(): the three counts alone, for the Messages
--    tile.
--  * public.set_member_later_status(id, status): moves one of the caller's
--    saved rows to a part. Setting the part it is already in changes nothing.
--    In the learning period a move is journalled (new kind
--    message_later_move) and undone by putting the row back in its part.
--  * public.remove_member_later_item(id): takes one of the caller's saved rows
--    out of Later by its own id, so a row can be removed from the list
--    whichever part it is in. It is the same unsave as the message menu's, and
--    the learning period journals it the same way, so it can be undone there.
--  * public.toggle_member_saved_message journals the part a message was in
--    when it is unsaved, and private.learning_undo_message_mark puts an undone
--    unsave back in that part (a journal entry written before this migration
--    has no part and comes back In progress) and undoes a move. Every other
--    byte of both is their latest definition (20261104111500 and
--    20261106220000), apart from what chained undo needs below.
--  * Chained undo: the undo engine checks each older entry against the state
--    the newer entries project. private.learning_message_mark_state is kept
--    as it is (it holds no part), so entries written before this migration
--    still undo. The before state an unsave or a move hands the engine is its
--    image without the two part keys, which is exactly that state, and a
--    move's image carries the whole saved row for that reason. A move is
--    checked against the projected state, so it undoes under a newer unsave.
--  * private.account_lifecycle_export_member_saved_messages also exports
--    status and status_changed_at; every other byte is its latest definition
--    (20261120043250).
-- Saving from the message menu is unchanged: a message not in Later is saved
-- In progress, and one already in Later, in any part, is removed. Nothing here
-- changes who can read a message.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.toggle_member_saved_message(text,uuid)', 'f3315c082165809436909fefed6b9e59'),
    ('private.learning_undo_message_mark(text,jsonb)', 'ed092e00b074230daeec7b5cb73524af'),
    ('private.account_lifecycle_export_member_saved_messages(uuid)', 'b893e3ec689958699b48e22910750577')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$predecessors$;

-- Lock order: the case-graph gate before the saved-message table lock, the
-- order every saved-message writer uses.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

alter table public.member_saved_messages
  add column status text not null default 'in_progress',
  add column status_changed_at timestamptz,
  add constraint member_saved_messages_status check (status in ('in_progress', 'archived', 'completed'));

create index member_saved_messages_later_order
  on public.member_saved_messages(owner_id, status, saved_at desc, id desc);

-- The learning period journals both Later writes. An unsave's before-image
-- also keeps the part the row was in, and moving a row between parts is its
-- own reversible kind, undone by the same handler as saves and reactions.
update private.learning_action_kinds
set before_image_columns = before_image_columns || array['status', 'status_changed_at']::text[]
where action_kind = 'message_unsave';
insert into private.learning_action_kinds (action_kind, domain, disposition, target_table, creates, handler, before_image_columns, note) values
  ('message_later_move', 'messages', 'reverse', 'public.member_saved_messages', false, 'private.learning_undo_message_mark',
    array['live', 'owner_id', 'source_kind', 'private_message_id', 'channel_post_id', 'task_message_id', 'saved_at',
      'status', 'status_changed_at']::text[],
    'Moving a saved message between In progress, Archived and Completed; undo puts it back in the part it was in.');

create function private.member_later_visible(
  p_caller uuid,
  p_source_kind text,
  p_private_message uuid,
  p_channel_post uuid,
  p_task_message uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    private.can_read_message_source(p_caller, p_source_kind, p_private_message, p_channel_post, p_task_message)
    and (p_source_kind <> 'private' or (
      not private.member_pin_session_restricted()
      and exists (select 1 from public.member_messages m
        where m.id = p_private_message and m.redacted_at is null))),
    false)
$function$;
revoke all on function private.member_later_visible(uuid, text, uuid, uuid, uuid) from public, anon, authenticated, service_role;

create function public.list_member_later(
  p_status text,
  p_before_saved_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  page_size integer := coalesce(p_limit, 50);
  page_items jsonb;
  last_row jsonb;
  more boolean;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('in_progress', 'archived', 'completed')
     or page_size not between 1 and 100
     or (p_before_saved_at is null) <> (p_before_id is null) then
    raise exception 'invalid later page' using errcode = '22023';
  end if;
  with visible as (
    select s.id, s.status, s.saved_at, s.status_changed_at, s.source_kind,
      s.private_message_id, s.channel_post_id, s.task_message_id
    from public.member_saved_messages s
    where s.owner_id = caller and s.status = p_status
      and (p_before_saved_at is null or (s.saved_at, s.id) < (p_before_saved_at, p_before_id))
      and private.member_later_visible(caller, s.source_kind, s.private_message_id, s.channel_post_id, s.task_message_id)
    order by s.saved_at desc, s.id desc
    limit page_size + 1
  ), shaped as (
    select v.id, v.saved_at, pg_catalog.row_number() over (order by v.saved_at desc, v.id desc) as rank_in_page,
      pg_catalog.jsonb_build_object(
        'id', v.id,
        'status', v.status,
        'savedAt', v.saved_at,
        'statusChangedAt', v.status_changed_at,
        'sourceKind', v.source_kind,
        'messageId', coalesce(v.private_message_id, v.channel_post_id, v.task_message_id),
        'targetId', coalesce(m.conversation_id, post.thread_id, task_message.task_id),
        'author', coalesce(m.sender_name, post.author_name, profile.full_name, ''),
        'authorInitials', coalesce(post.author_initials, profile.initials, ''),
        'place', coalesce(conversation.title, thread.title, task.title, ''),
        'sentAt', coalesce(m.created_at, post.created_at, task_message.created_at),
        'firstLine', pg_catalog."left"(pg_catalog.split_part(
          pg_catalog.btrim(coalesce(m.body, post.body, task_message.body, '')), pg_catalog.chr(10), 1), 140),
        'firstLineEs', case when post.body_es is not null then pg_catalog."left"(pg_catalog.split_part(
          pg_catalog.btrim(post.body_es), pg_catalog.chr(10), 1), 140) end) as item
    from visible v
    left join public.member_messages m on v.source_kind = 'private' and m.id = v.private_message_id
    left join public.member_conversations conversation on conversation.id = m.conversation_id
    left join public.chapter_thread_posts post on v.source_kind = 'channel' and post.id = v.channel_post_id
    left join public.chapter_threads thread on thread.id = post.thread_id
    left join public.chapter_task_messages task_message on v.source_kind = 'task' and task_message.id = v.task_message_id
    left join public.chapter_tasks task on task.id = task_message.task_id
    left join public.member_profiles profile on v.source_kind = 'task' and profile.id = task_message.sender_id
  )
  select coalesce(pg_catalog.jsonb_agg(shaped.item order by shaped.rank_in_page) filter (where shaped.rank_in_page <= page_size), '[]'::jsonb),
    (pg_catalog.array_agg(pg_catalog.jsonb_build_object('savedAt', shaped.saved_at, 'id', shaped.id) order by shaped.rank_in_page)
      filter (where shaped.rank_in_page <= page_size))[page_size],
    pg_catalog.count(*) > page_size
  into page_items, last_row, more
  from shaped;
  return pg_catalog.jsonb_build_object(
    'items', page_items,
    'next', case when more then last_row end,
    'counts', public.count_member_later());
end;
end;
$function$;

create function public.count_member_later()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select pg_catalog.jsonb_build_object(
    'inProgress', pg_catalog.count(*) filter (where s.status = 'in_progress'),
    'archived', pg_catalog.count(*) filter (where s.status = 'archived'),
    'completed', pg_catalog.count(*) filter (where s.status = 'completed'))
  into result
  from public.member_saved_messages s
  where s.owner_id = caller
    and private.member_later_visible(caller, s.source_kind, s.private_message_id, s.channel_post_id, s.task_message_id);
  return result;
end;
end;
$function$;

create function public.set_member_later_status(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  saved public.member_saved_messages%rowtype;
  previous jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('in_progress', 'archived', 'completed') then
    raise exception 'invalid later status' using errcode = '22023';
  end if;
  select * into saved from public.member_saved_messages s
  where s.id = p_id and s.owner_id = caller
  for update;
  if not found or not private.member_later_visible(caller, saved.source_kind,
      saved.private_message_id, saved.channel_post_id, saved.task_message_id) then
    raise exception 'saved message unavailable' using errcode = '22023';
  end if;
  if saved.status is distinct from p_status then
    -- The whole saved row as the undo engine sees it, plus the part it was in.
    previous := private.learning_message_mark_state('public.member_saved_messages', p_id)
      || pg_catalog.jsonb_build_object('status', saved.status, 'status_changed_at', saved.status_changed_at);
    update public.member_saved_messages s
    set status = p_status, status_changed_at = pg_catalog.now()
    where s.id = p_id and s.owner_id = caller
    returning * into saved;
    perform private.learning_journal_append('message_later_move', 'public.member_saved_messages', p_id::text, null,
      private.learning_fingerprint(private.learning_message_mark_state('public.member_saved_messages', p_id)), null, previous);
  end if;
  return pg_catalog.jsonb_build_object('id', saved.id, 'status', saved.status);
end;
end;
$function$;

create function public.remove_member_later_item(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  named uuid;
  gone public.member_saved_messages%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select coalesce(s.private_message_id, s.channel_post_id, s.task_message_id) into named
  from public.member_saved_messages s
  where s.id = p_id and s.owner_id = caller;
  if named is null then
    return pg_catalog.jsonb_build_object('removed', false);
  end if;
  -- The same per-message lock the message menu's save and unsave take, so the
  -- two never race on one saved row.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('saved-message:' || caller::text || ':' || named::text, 509));
  delete from public.member_saved_messages s
  where s.id = p_id and s.owner_id = caller
  returning * into gone;
  if gone.id is null then
    return pg_catalog.jsonb_build_object('removed', false);
  end if;
  perform private.learning_journal_append('message_unsave', 'public.member_saved_messages', gone.id::text, null,
    private.learning_fingerprint('{"live": false}'::jsonb), null,
    pg_catalog.jsonb_build_object('live', true, 'owner_id', gone.owner_id, 'source_kind', gone.source_kind,
      'private_message_id', gone.private_message_id, 'channel_post_id', gone.channel_post_id,
      'task_message_id', gone.task_message_id, 'saved_at', gone.saved_at,
      'status', gone.status, 'status_changed_at', gone.status_changed_at));
  return pg_catalog.jsonb_build_object('removed', true);
end;
end;
$function$;

-- Re-emitted from 20261104111500; only the unsave journal line gains the part.
create or replace function public.toggle_member_saved_message(p_source_kind text, p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  removed integer := 0;
  new_id uuid;
  gone public.member_saved_messages%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_source_kind not in ('private','channel','task')
     or not private.can_read_message_source(
       caller, p_source_kind,
       case when p_source_kind = 'private' then p_message_id end,
       case when p_source_kind = 'channel' then p_message_id end,
       case when p_source_kind = 'task' then p_message_id end) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('saved-message:' || caller::text || ':' || p_message_id::text, 509));
  for gone in
    delete from public.member_saved_messages saved
    where saved.owner_id = caller and saved.source_kind = p_source_kind
      and coalesce(saved.private_message_id, saved.channel_post_id, saved.task_message_id) = p_message_id
    returning saved.*
  loop
    removed := removed + 1;
    perform private.learning_journal_append('message_unsave', 'public.member_saved_messages', gone.id::text, null,
      private.learning_fingerprint('{"live": false}'::jsonb), null,
      pg_catalog.jsonb_build_object('live', true, 'owner_id', gone.owner_id, 'source_kind', gone.source_kind,
        'private_message_id', gone.private_message_id, 'channel_post_id', gone.channel_post_id,
        'task_message_id', gone.task_message_id, 'saved_at', gone.saved_at,
        'status', gone.status, 'status_changed_at', gone.status_changed_at));
  end loop;
  if removed > 0 then
    return pg_catalog.jsonb_build_object('saved', false);
  end if;
  insert into public.member_saved_messages(
    owner_id, source_kind, private_message_id, channel_post_id, task_message_id)
  values (
    caller, p_source_kind,
    case when p_source_kind = 'private' then p_message_id end,
    case when p_source_kind = 'channel' then p_message_id end,
    case when p_source_kind = 'task' then p_message_id end)
  returning id into new_id;
  perform private.learning_journal_append('message_save', 'public.member_saved_messages', new_id::text, null,
    private.learning_fingerprint(private.learning_message_mark_state('public.member_saved_messages', new_id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object('saved', true, 'id', new_id);
end;
end;
$function$;


-- Re-emitted from 20261106220000; only the saved-message insert gains the part.
create or replace function private.learning_undo_message_mark(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_table text := p_entry ->> 'target_table';
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  creation boolean := p_entry ->> 'action_kind' in ('message_react', 'message_save');
  owner uuid;
begin
  if target_table not in ('public.member_message_reactions', 'public.member_saved_messages') then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if p_mode = 'lock' then
    if target_table = 'public.member_message_reactions' then
      perform 1 from public.member_message_reactions r where r.id = target for update;
    else
      perform 1 from public.member_saved_messages s where s.id = target for update;
    end if;
    return null;
  elsif p_mode = 'state' then
    return private.learning_message_mark_state(target_table, target);
  elsif p_mode = 'before' then
    if creation then return '{"live": false}'::jsonb; end if;
    -- The same shape learning_message_mark_state gives, so a chain of entries
    -- checks: the part is not in it, before or after this migration.
    return image - 'status' - 'status_changed_at';
  elsif p_mode = 'check' and p_entry ->> 'action_kind' = 'message_later_move' then
    -- A move is undone only while the saved row is still the caller's, as the
    -- newer entries in its chain leave it (an unsave above it puts it back first).
    if coalesce((p_entry -> 'projected_state' ->> 'live')::boolean, false) is not true
       or (p_entry -> 'projected_state' ->> 'owner_id')::uuid is distinct from caller then
      raise exception 'this saved message is no longer in Later' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode = 'check' then
    -- Only your own mark, and putting one back needs the message to be one
    -- you can still read, with no equal mark already there.
    if creation then
      owner := (p_entry -> 'projected_state' ->> case when target_table = 'public.member_message_reactions' then 'actor_id' else 'owner_id' end)::uuid;
      if owner is distinct from caller then
        raise exception 'this is no longer yours to change' using errcode = '42501';
      end if;
      return null;
    end if;
    owner := (image ->> case when target_table = 'public.member_message_reactions' then 'actor_id' else 'owner_id' end)::uuid;
    if owner is distinct from caller
       or not private.can_read_message_source(caller, image ->> 'source_kind',
         (image ->> 'private_message_id')::uuid, (image ->> 'channel_post_id')::uuid, (image ->> 'task_message_id')::uuid) then
      raise exception 'this message is no longer available' using errcode = '42501';
    end if;
    if (target_table = 'public.member_message_reactions' and exists (
          select 1 from public.member_message_reactions r
          where r.actor_id = caller and r.source_kind = image ->> 'source_kind' and r.reaction = image ->> 'reaction'
            and coalesce(r.private_message_id, r.channel_post_id, r.task_message_id)
              = coalesce((image ->> 'private_message_id')::uuid, (image ->> 'channel_post_id')::uuid, (image ->> 'task_message_id')::uuid)))
       or (target_table = 'public.member_saved_messages' and exists (
          select 1 from public.member_saved_messages s
          where s.owner_id = caller and s.source_kind = image ->> 'source_kind'
            and coalesce(s.private_message_id, s.channel_post_id, s.task_message_id)
              = coalesce((image ->> 'private_message_id')::uuid, (image ->> 'channel_post_id')::uuid, (image ->> 'task_message_id')::uuid))) then
      raise exception 'this is already back' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if p_entry ->> 'action_kind' = 'message_later_move' then
    update public.member_saved_messages s
    set status = coalesce(image ->> 'status', 'in_progress'), status_changed_at = (image ->> 'status_changed_at')::timestamptz
    where s.id = target and s.owner_id = caller;
  elsif creation then
    if target_table = 'public.member_message_reactions' then
      delete from public.member_message_reactions r where r.id = target and r.actor_id = caller;
    else
      delete from public.member_saved_messages s where s.id = target and s.owner_id = caller;
    end if;
  elsif target_table = 'public.member_message_reactions' then
    insert into public.member_message_reactions (id, actor_id, source_kind, private_message_id, channel_post_id, task_message_id, reaction)
    values (target, caller, image ->> 'source_kind', (image ->> 'private_message_id')::uuid,
      (image ->> 'channel_post_id')::uuid, (image ->> 'task_message_id')::uuid, image ->> 'reaction');
  else
    insert into public.member_saved_messages (id, owner_id, source_kind, private_message_id, channel_post_id, task_message_id, saved_at,
      status, status_changed_at)
    values (target, caller, image ->> 'source_kind', (image ->> 'private_message_id')::uuid,
      (image ->> 'channel_post_id')::uuid, (image ->> 'task_message_id')::uuid, (image ->> 'saved_at')::timestamptz,
      coalesce(image ->> 'status', 'in_progress'), (image ->> 'status_changed_at')::timestamptz);
  end if;
  return null;
end;
end;
$function$;


-- Re-emitted from 20261120043250; only the two new columns are added.
CREATE OR REPLACE FUNCTION private.account_lifecycle_export_member_saved_messages(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', t.id, 'owner_id', t.owner_id, 'source_kind', t.source_kind, 'private_message_id', t.private_message_id, 'channel_post_id', t.channel_post_id, 'task_message_id', t.task_message_id, 'saved_at', t.saved_at, 'status', t.status, 'status_changed_at', t.status_changed_at) order by t.id), '[]'::jsonb) from public.member_saved_messages t where t.owner_id = p_caller; $function$;

revoke all on function public.list_member_later(text, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.count_member_later() from public, anon, authenticated, service_role;
revoke all on function public.set_member_later_status(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.remove_member_later_item(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_member_later(text, timestamptz, uuid, integer) to authenticated;
grant execute on function public.count_member_later() to authenticated;
grant execute on function public.set_member_later_status(uuid, text) to authenticated;
grant execute on function public.remove_member_later_item(uuid) to authenticated;

-- Refresh only the reviewed hashes of the functions changed or added here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in
    ('toggle_member_saved_message','list_member_later','count_member_later','set_member_later_status','remove_member_later_item'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) in
    ('learning_undo_message_mark','account_lifecycle_export_member_saved_messages','member_later_visible')))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
notify pgrst, 'reload schema';
commit;

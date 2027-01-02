-- REQ-UNIONGROUND-PHONE-MESSAGES-DRAFTS-SCHEDULED-AND-SENT-20261209 (#13573),
-- server part. The project decision of Wed Dec 10, 2026, about 6:03 PM ET
--: Q1 C, drafts are kept on the
-- person's account so they follow them to the website and their other phone;
-- Q2 A, press and hold Send to schedule.
--
-- What this migration adds:
--   1. Unsent drafts on the account: private.member_message_drafts, one row per
--      person and place (a steward conversation, a two-person chat or a channel),
--      read and written only through guarded functions. A draft is the person's
--      own text: no one else, staff and administrators included, can read it.
--      It is in the person's data export and is deleted with the account. It
--      expires 30 days after its last change; the every-minute messaging task
--      deletes expired drafts. It is not a message of the conversation, so a
--      preservation order on that conversation does not keep it.
--   2. Changing a scheduled message's time or text:
--      public.update_scheduled_member_message, under the same limits as
--      scheduling (1 to 4000 characters, a time in the future and at most a
--      year ahead) and only while the message is still pending. The row is
--      locked first, so a change cannot cross the dispatcher's send.
--   3. The Sent list: public.list_member_sent_messages, what the caller sent,
--      newest first, across steward conversations (scheduled sends included),
--      two-person chats, channels and task conversations. Each source keeps
--      the read rule its own screen uses: a removed, held or redacted message
--      and a place the caller can no longer open are left out.
--      public.get_my_sent_peer_message opens one of the caller's own sent
--      two-person chat messages by its ids, for a Sent row past the chat
--      list's window; every miss answers the same.
-- No message text goes into a log, journal entry or notification.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- 1. Drafts ------------------------------------------------------------------

create table private.member_message_drafts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  place_kind text not null check (place_kind in ('steward', 'peer', 'channel')),
  place_id uuid not null,
  organization_id uuid not null references public.organizations(id) on update cascade on delete cascade,
  body text not null check (pg_catalog.char_length(body) between 1 and 4000),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  revision uuid not null default pg_catalog.gen_random_uuid(),
  primary key (owner_id, organization_id, place_kind, place_id)
);
create index member_message_drafts_updated_idx on private.member_message_drafts(updated_at);
create index member_message_drafts_organization_idx on private.member_message_drafts(organization_id);
alter table private.member_message_drafts enable row level security;
alter table private.member_message_drafts force row level security;
revoke all on private.member_message_drafts from public, anon, authenticated, service_role;

-- No staff or administrator override, even under an accidental future grant.
create policy member_message_draft_owner on private.member_message_drafts
for all to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));
create policy mfa_assurance on private.member_message_drafts as restrictive
for all to authenticated
using (private.mfa_satisfied()) with check (private.mfa_satisfied());
comment on policy member_message_draft_owner on private.member_message_drafts is 'Only the person who wrote the draft; no staff or administrator reads another person''s unsent text. Table grants remain revoked.';
comment on policy mfa_assurance on private.member_message_drafts is 'Restrictive session assurance in addition to the RPC full-session checks.';
create trigger a00_case_graph_lock before insert or update or delete on private.member_message_drafts
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_message_drafts
for each row execute function private.lock_case_graph_row_keys('{owner_id}', '');

-- The organization of a place the caller may write in, or null. The same
-- rules the send paths use: a steward conversation the caller can send in (as
-- its member, or as a steward who covers it), an open two-person chat the
-- caller is in, an open channel thread in a space the caller reads, or a
-- channel with no thread yet where the caller may start one.
create function private.member_message_draft_place(p_kind text, p_place_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
begin
  if caller is null or p_place_id is null then return null; end if;
  if p_kind = 'steward' then
    -- A conversation from before organizations were recorded has none (null
    -- never matches); the caller's own draft there binds to the organization
    -- they are working in.
    select coalesce(c.organization_id, private.current_member_organization()) into org from public.member_conversations c
    where c.id = p_place_id
      and (private.can_actor_send_private_message(caller, c.id, 'member')
        or (public.member_has_role(array['steward'])
          and private.can_actor_send_private_message(caller, c.id, 'steward')));
  elsif p_kind = 'peer' then
    -- The peer writer sends only in an open conversation (not blocked, both
    -- people still in its scope).
    select ch.organization_id into org from public.member_peer_conversations c
    join public.chapters ch on ch.id = c.chapter_id
    where c.id = p_place_id and caller in (c.user_low, c.user_high)
      and private.member_peer_conversation_state(c.id, caller) = 'open';
  elsif p_kind = 'channel' then
    select ch.organization_id into org from public.chapter_threads t
    join public.chapter_spaces s on s.id = t.space_id
    join public.chapters ch on ch.id = t.chapter_id
    -- chapter_thread_posts_create: an open thread in a space the caller reads.
    where t.id = p_place_id and t.status = 'open' and private.can_read_chapter_space(s);
    if org is null then
      -- A channel with no thread yet: the first send creates one, so the
      -- caller must be allowed to (chapter_threads_create: staff, or the
      -- create-thread reward).
      select ch.organization_id into org from public.chapter_spaces s
      join public.chapters ch on ch.id = s.chapter_id
      where s.id = p_place_id and private.can_read_chapter_space(s)
        and (public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
          or private.member_reward_effect_enabled(caller, 'create-thread'));
    end if;
  end if;
  return org;
end;
$function$;
revoke all on function private.member_message_draft_place(text, uuid) from public, anon, authenticated, service_role;

-- Scratch proposal, not a migration allocation. A start is not a draft.
-- Keep only an outstanding, unspent generation, never a deletion history.
create table private.member_message_draft_starts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  place_kind text not null check (place_kind in ('steward', 'peer', 'channel')),
  place_id uuid not null,
  organization_id uuid not null references public.organizations(id) on update cascade on delete cascade,
  revision uuid not null default pg_catalog.gen_random_uuid(),
  issued_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (owner_id, organization_id, place_kind, place_id)
);
create index member_message_draft_starts_age_idx on private.member_message_draft_starts(issued_at);
create index member_message_draft_starts_org_idx on private.member_message_draft_starts(organization_id);
alter table private.member_message_draft_starts enable row level security;
alter table private.member_message_draft_starts force row level security;
revoke all on private.member_message_draft_starts from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.member_message_draft_starts
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_message_draft_starts
for each row execute function private.lock_case_graph_row_keys('{owner_id}', '');

-- Establish the empty generation BEFORE an edit, never to rebase a pending
-- payload. An observation on a second device shares the same generation.
create function public.begin_member_message_draft(p_place_kind text, p_place_id uuid, p_expected_org uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  instant constant timestamptz := pg_catalog.clock_timestamp();
  caller uuid := (select auth.uid());
  org uuid;
  token uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.member_message_draft_place(p_place_kind, p_place_id);
  if org is null or org is distinct from private.current_member_organization() then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  if p_expected_org is distinct from org then
    return pg_catalog.jsonb_build_object('conflict', true);
  end if;
  if exists (select from private.member_message_drafts d
      where d.owner_id = caller and d.organization_id = org and d.place_kind = p_place_kind and d.place_id = p_place_id
        and d.updated_at > instant - interval '720 hours') then
    return pg_catalog.jsonb_build_object('conflict', true);
  end if;
  select s.revision into token from private.member_message_draft_starts s
    where s.owner_id = caller and s.organization_id = org and s.place_kind = p_place_kind and s.place_id = p_place_id
      and s.issued_at > instant - interval '30 days';
  if found then return pg_catalog.jsonb_build_object('empty_revision', token); end if;
  -- Owner picks 12A-15A: at the writer's 500 outstanding
  -- reservations, reuse space. Expired reservations go first; otherwise only
  -- the writer's oldest unused reservation is retired, ties broken by its key.
  -- Never a draft. A same-key row (expired) is replaced in place and needs no
  -- space. The retired token is gone: its save or clear conflicts, and a later
  -- begin on its key issues a new token, never the old one.
  begin
    if not exists (select from private.member_message_draft_starts s
        where s.owner_id = caller and s.organization_id = org and s.place_kind = p_place_kind and s.place_id = p_place_id)
      and (select pg_catalog.count(*) from private.member_message_draft_starts s where s.owner_id = caller) >= 500 then
      delete from private.member_message_draft_starts victim
        where victim.ctid = (select x.ctid from private.member_message_draft_starts x
          where x.owner_id = caller
          order by (x.issued_at > instant - interval '30 days'), x.issued_at,
            x.organization_id, x.place_kind, x.place_id
          limit 1 for update);
      if not found then raise exception 'draft start limit reached' using errcode = '54000', detail = 'draft_start_limit'; end if;
    end if;
    insert into private.member_message_draft_starts (owner_id, place_kind, place_id, organization_id, issued_at)
      values (caller, p_place_kind, p_place_id, org, instant)
      on conflict (owner_id, organization_id, place_kind, place_id) do update
        set revision = excluded.revision, issued_at = excluded.issued_at, organization_id = excluded.organization_id
      returning revision into token;
    if not found then raise exception using errcode = 'D1357'; end if;
  exception when sqlstate 'D1357' then
    return pg_catalog.jsonb_build_object('conflict', true);
  end;
  return pg_catalog.jsonb_build_object('empty_revision', token);
end;
end;
$function$;
revoke all on function public.begin_member_message_draft(text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.begin_member_message_draft(text, uuid, uuid) to authenticated;

-- Explicit null is no longer a create. A live revision replaces; only
-- consumption of the exact outstanding empty revision permits insertion.
create function public.save_member_message_draft(p_place_kind text, p_place_id uuid, p_body text, p_expected_revision uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  instant constant timestamptz := pg_catalog.clock_timestamp();
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  org uuid;
  saved_at timestamptz;
  saved_revision uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_place_kind is null or p_place_kind not in ('steward', 'peer', 'channel') or p_place_id is null then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  -- Emptying the field clears the draft; that needs no check of the place.
  org := private.current_member_organization();
  if clean_body = '' then
    delete from private.member_message_drafts d
    where d.owner_id = caller and d.organization_id = org and d.place_kind = p_place_kind and d.place_id = p_place_id
      and d.revision = p_expected_revision and d.updated_at > instant - interval '720 hours';
    if found then
      delete from private.member_message_draft_starts s
      where s.owner_id=caller and s.organization_id=org and s.place_kind=p_place_kind and s.place_id=p_place_id;
    else
      delete from private.member_message_draft_starts s
      where s.owner_id = caller and s.organization_id = org and s.place_kind = p_place_kind and s.place_id = p_place_id
        and s.revision = p_expected_revision
        and s.issued_at > instant - interval '30 days';
      if not found then return pg_catalog.jsonb_build_object('conflict', true); end if;
    end if;
    return pg_catalog.jsonb_build_object('saved', false);
  end if;
  if pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  org := private.member_message_draft_place(p_place_kind, p_place_id);
  if org is null or org is distinct from private.current_member_organization() then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  if p_expected_revision is null then return pg_catalog.jsonb_build_object('conflict', true); end if;
  begin
  -- Consume and insert under the existing lifecycle lock in ONE transaction.
  -- On error both changes roll back; after commit this token cannot be reused.
  delete from private.member_message_draft_starts s
  where s.owner_id = caller and s.organization_id = org and s.place_kind = p_place_kind and s.place_id = p_place_id
    and s.revision = p_expected_revision
    and s.issued_at > instant - interval '30 days';
  if found then
    -- An expired row awaiting the minute purge already occupies a slot.
    if not exists (select 1 from private.member_message_drafts d
        where d.owner_id = caller and d.organization_id = org and d.place_kind = p_place_kind and d.place_id = p_place_id)
      and (select pg_catalog.count(*) from private.member_message_drafts d where d.owner_id = caller) >= 500 then
      delete from private.member_message_drafts victim
      where victim.ctid = (select x.ctid from private.member_message_drafts x
        where x.owner_id=caller and x.updated_at <= instant - interval '720 hours'
        order by x.updated_at limit 1 for update);
    if not found then raise exception 'draft limit reached' using errcode = '54000', detail = 'draft_limit'; end if;
    end if;
    insert into private.member_message_drafts as d (owner_id, place_kind, place_id, organization_id, body, created_at, updated_at)
    values (caller, p_place_kind, p_place_id, org, clean_body, instant, instant)
    on conflict (owner_id, organization_id, place_kind, place_id) do update
      set body = excluded.body, organization_id = excluded.organization_id,
          created_at = excluded.created_at, updated_at = excluded.updated_at, revision = excluded.revision
      where d.updated_at <= instant - interval '720 hours'
    returning d.updated_at, d.revision into saved_at, saved_revision;
    if not found then raise exception using errcode='D1357'; end if;
  else
    -- A delayed replacement must not recreate a cleared or expired row.
    update private.member_message_drafts d
    set body = clean_body, updated_at = instant, revision = pg_catalog.gen_random_uuid()
    where d.owner_id = caller and d.organization_id = org and d.place_kind = p_place_kind and d.place_id = p_place_id
      and d.revision = p_expected_revision
      and d.updated_at > instant - interval '720 hours'
    returning d.updated_at, d.revision into saved_at, saved_revision;
    if not found then return pg_catalog.jsonb_build_object('conflict', true); end if;
    delete from private.member_message_draft_starts s
    where s.owner_id=caller and s.organization_id=org and s.place_kind=p_place_kind and s.place_id=p_place_id;
  end if;
  return pg_catalog.jsonb_build_object('saved', true, 'updated_at', saved_at, 'revision', saved_revision);
  exception when sqlstate 'D1357' then
    return pg_catalog.jsonb_build_object('conflict', true);
  end;
end;
end;
$function$;

create function public.delete_member_message_draft(p_place_kind text, p_place_id uuid, p_expected_revision uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  instant constant timestamptz := pg_catalog.clock_timestamp();
  caller uuid := (select auth.uid());
  org uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  delete from private.member_message_drafts d
  where d.owner_id = caller and d.organization_id = org and d.place_kind = p_place_kind and d.place_id = p_place_id
    and d.revision = p_expected_revision and d.updated_at > instant - interval '720 hours';
  if found then
    delete from private.member_message_draft_starts s
    where s.owner_id=caller and s.organization_id=org and s.place_kind=p_place_kind and s.place_id=p_place_id;
  else
    delete from private.member_message_draft_starts s
    where s.owner_id = caller and s.organization_id = org and s.place_kind = p_place_kind and s.place_id = p_place_id
      and s.revision = p_expected_revision
      and s.issued_at > instant - interval '30 days';
    if not found then return pg_catalog.jsonb_build_object('conflict', true); end if;
  end if;
  return pg_catalog.jsonb_build_object('deleted', true);
end;
end;
$function$;

-- The caller's drafts in their current organization, newest change first,
-- for places they can still write in. Expired drafts are never returned.
create function public.list_member_message_drafts()
returns table (place_kind text, place_id uuid, body text, updated_at timestamptz, revision uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  instant timestamptz;
begin
  perform private.lock_case_graph_read();
  instant := pg_catalog.clock_timestamp();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  return query
  select d.place_kind, d.place_id, d.body, d.updated_at, d.revision
  from private.member_message_drafts d
  where d.owner_id = caller
    and d.organization_id = org
    and d.updated_at > instant - interval '720 hours'
    and private.member_message_draft_place(d.place_kind, d.place_id) = org
  order by d.updated_at desc, d.place_kind, d.place_id
  limit 500;
end;
$function$;

-- Drafts expire 30 days after their last change. Called by the every-minute
-- messaging task; bounded so one run stays short.
create function private.purge_expired_member_message_drafts(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  instant constant timestamptz := pg_catalog.clock_timestamp();
  removed integer;
  starts_removed integer;
begin
  -- The keys are picked once (a MATERIALIZED WITH query), so one call deletes
  -- at most the limit whatever plan the delete gets (#8605).
  with candidates as materialized (
    select x.owner_id, x.organization_id, x.place_kind, x.place_id from private.member_message_drafts x
    where x.updated_at <= instant - interval '720 hours'
    order by x.updated_at
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    for update skip locked)
  delete from private.member_message_drafts d
  using candidates c
  where d.owner_id = c.owner_id and d.organization_id = c.organization_id and d.place_kind = c.place_kind and d.place_id = c.place_id;
  get diagnostics removed = row_count;
  -- Draft bodies first. Both tables together observe the original batch cap.
  with expired as materialized (
    select x.owner_id, x.organization_id, x.place_kind, x.place_id from private.member_message_draft_starts x
    where x.issued_at <= instant - interval '30 days'
    order by x.issued_at
    limit (least(greatest(coalesce(p_limit, 200), 1), 1000) - removed)
    for update skip locked)
  delete from private.member_message_draft_starts s using expired e
  where s.owner_id = e.owner_id and s.organization_id = e.organization_id and s.place_kind = e.place_kind and s.place_id = e.place_id;
  get diagnostics starts_removed = row_count;
  return removed + starts_removed;
end;
end;
$function$;
revoke all on function private.purge_expired_member_message_drafts(integer) from public, anon, authenticated, service_role;

revoke all on function public.save_member_message_draft(text, uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.delete_member_message_draft(text, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_member_message_drafts() from public, anon, authenticated, service_role;
grant execute on function public.save_member_message_draft(text, uuid, text, uuid) to authenticated;
grant execute on function public.delete_member_message_draft(text, uuid, uuid) to authenticated;
grant execute on function public.list_member_message_drafts() to authenticated;

-- 2. Changing a scheduled message ------------------------------------------

-- Practice history: the change is kept (the earlier text is not stored
-- anywhere, as with editing a sent message). Metadata only, never the body.
insert into private.learning_action_kinds (action_kind, domain, disposition, target_table, creates, handler, before_image_columns, note) values
  ('scheduled_message_update', 'messages', 'permanent', 'public.member_scheduled_messages', false, null, array[]::text[],
    'Changing the time or text of a message you scheduled. The earlier text is not kept, so the change stays.');

create function public.update_scheduled_member_message(p_scheduled_message_id uuid, p_body text, p_scheduled_for timestamp with time zone)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  scheduled public.member_scheduled_messages%rowtype;
  conversation public.member_conversations%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if p_scheduled_for is null or p_scheduled_for <= now() or p_scheduled_for > now() + interval '1 year' then
    raise exception 'invalid schedule time' using errcode = '22023';
  end if;
  -- Lock the row before reading its status: a dispatch that already holds it
  -- finishes first, and the pending check then sees what it did.
  select * into scheduled from public.member_scheduled_messages s
  where s.id = p_scheduled_message_id and s.actor_id = caller
  for update;
  if not found or scheduled.status <> 'pending' or scheduled.redacted_at is not null then
    raise exception 'scheduled message unavailable' using errcode = '22023';
  end if;
  -- The caller must still be able to send in the conversation, as when it was
  -- scheduled.
  select * into conversation from public.member_conversations c where c.id = scheduled.conversation_id;
  if not found then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  if scheduled.sender_kind = 'member' then
    if not private.can_actor_send_private_message(caller, conversation.id, 'member') then
      raise exception 'conversation unavailable' using errcode = '22023';
    end if;
    if conversation.steward_user_id is null and not private.chapter_steward_reader_exists(caller) then
      raise exception 'no steward assigned' using errcode = '22023', detail = 'no_steward_assigned';
    end if;
  elsif not (public.member_has_role(array['steward'])
      and private.can_actor_send_private_message(caller, conversation.id, 'steward')) then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  update public.member_scheduled_messages
  set body = clean_body, scheduled_for = p_scheduled_for
  where id = scheduled.id;
  perform private.learning_journal_append('scheduled_message_update', 'public.member_scheduled_messages', scheduled.id::text);
  return pg_catalog.jsonb_build_object('id', scheduled.id, 'status', 'pending', 'scheduled_for', p_scheduled_for);
end;
end;
end;
$function$;
revoke all on function public.update_scheduled_member_message(uuid, text, timestamp with time zone) from public, anon, authenticated, service_role;
grant execute on function public.update_scheduled_member_message(uuid, text, timestamp with time zone) to authenticated, service_role;

-- 3. The Sent list -------------------------------------------------------------

-- The Sent list reads chapter_task_messages by sender; the existing index
-- leads with task_id.
create index chapter_task_messages_sender_recent_idx
  on public.chapter_task_messages(sender_id, created_at desc);

-- What the caller sent, newest first, keyset-paged on (sent_at, message_id).
-- Each source keeps the read rule its own screen uses, so the list never shows
-- a message or place the caller cannot open today:
--   steward conversations: member_messages' select policy (the member's own
--     conversation, or a member the steward covers), held removals and
--     redacted messages left out;
--   two-person chats: a participant, as public.list_reward_peer_contact;
--   channels: a thread in a space private.can_read_chapter_space allows,
--     removed posts left out;
--   task conversations: chapter_task_messages' select policy (the caller's
--     chapter), and only tasks that are not deleted.
-- Scheduled sends carry no sender_id; they are found through the caller's own
-- scheduled rows. Each row names where it opens. Like every message action, a
-- PIN-limited session is refused (private.member_pin_require_full_session).
create function public.list_member_sent_messages(
  p_before_at timestamp with time zone default null,
  p_before_id uuid default null,
  p_limit integer default 50
) returns table (
  source_kind text,
  place_id uuid,
  place_title text,
  message_id uuid,
  preview text,
  sent_at timestamp with time zone
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  home_chapter text;
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  select p.chapter_id into home_chapter from public.member_profiles p where p.id = caller;
  return query
  select page.source_kind, page.place_id, page.place_title, page.message_id,
    pg_catalog.left(pg_catalog.split_part(page.body, pg_catalog.chr(10), 1), 200), page.sent_at
  from (
    (select 'steward'::text as source_kind, m.conversation_id as place_id, c.title as place_title,
        m.id as message_id, m.body, m.created_at as sent_at
      from public.member_messages m
      join public.member_conversations c on c.id = m.conversation_id
      where m.sender_id = caller
        and m.redacted_at is null and m.learning_removal_held_at is null
        and ((m.user_id = caller and c.user_id = caller)
          or m.user_id in (select private.staff_visible_member_ids('steward')))
        and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
      order by m.created_at desc, m.id desc limit page_limit)
    union all
    (select 'steward'::text, m.conversation_id, c.title, m.id, m.body, m.created_at
      from public.member_scheduled_messages s
      join public.member_messages m on m.id = s.sent_message_id
      join public.member_conversations c on c.id = m.conversation_id
      where s.actor_id = caller and m.sender_id is null
        and m.redacted_at is null and m.learning_removal_held_at is null
        and ((m.user_id = caller and c.user_id = caller)
          or m.user_id in (select private.staff_visible_member_ids('steward')))
        and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
      order by m.created_at desc, m.id desc limit page_limit)
    union all
    (select 'peer'::text, pm.conversation_id,
        private.member_peer_profile_label(case when c.user_low = caller then c.user_high else c.user_low end) ->> 'name',
        pm.id, pm.body, pm.created_at
      from public.member_peer_messages pm
      join public.member_peer_conversations c on c.id = pm.conversation_id
      where pm.sender_id = caller and caller in (c.user_low, c.user_high)
        and (p_before_at is null or (pm.created_at, pm.id) < (p_before_at, p_before_id))
      order by pm.created_at desc, pm.id desc limit page_limit)
    union all
    (select 'channel'::text, p.thread_id, t.title, p.id, p.body, p.created_at
      from public.chapter_thread_posts p
      join public.chapter_threads t on t.id = p.thread_id
      join public.chapter_spaces sp on sp.id = t.space_id
      where p.author_id = caller and p.deleted_at is null and private.can_read_chapter_space(sp)
        and (p_before_at is null or (p.created_at, p.id) < (p_before_at, p_before_id))
      order by p.created_at desc, p.id desc limit page_limit)
    union all
    (select 'task'::text, tm.task_id, k.title, tm.id, tm.body, tm.created_at
      from public.chapter_task_messages tm
      join public.chapter_tasks k on k.id = tm.task_id and k.deleted_at is null
      where tm.sender_id = caller and tm.chapter_id = home_chapter
        -- The restrictive task read (chapter_tasks_read_active_membership,
        -- 20261211110500): a task title can name an event, so it is shown only
        -- while the caller's chapter and organization memberships and the
        -- organization are active. Authorship of the message is not enough.
        and private.member_reads_chapter_tasks(k.chapter_id)
        and (p_before_at is null or (tm.created_at, tm.id) < (p_before_at, p_before_id))
      order by tm.created_at desc, tm.id desc limit page_limit)
  ) page
  order by page.sent_at desc, page.message_id desc
  limit page_limit;
end;
$function$;
revoke all on function public.list_member_sent_messages(timestamp with time zone, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_member_sent_messages(timestamp with time zone, uuid, integer) to authenticated;

-- The exact peer destination of a Sent row. It answers
-- for exactly the rows the Sent list's peer branch lists (the caller sent it
-- and is a participant; no state, scope or organization filter, so closed and
-- blocked chats keep their history, as the chat list does), with the Sent
-- list's assurance. It returns the matched message only (no neighbouring
-- message, no other person's id or text, no read state) and writes nothing:
-- no read mark, unread change or receipt. Every miss answers the same
-- {"available": false}; there is no newest-message fallback.
create function public.get_my_sent_peer_message(p_conversation_id uuid, p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  found_row record;
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  select c.id as conversation_id, pm.id as message_id, pm.body, pm.created_at,
         case when c.user_low = caller then c.user_high else c.user_low end as other_id
    into found_row
    from public.member_peer_messages pm
    join public.member_peer_conversations c on c.id = pm.conversation_id
   where pm.id = p_message_id and c.id = p_conversation_id
     and pm.sender_id = caller and caller in (c.user_low, c.user_high);
  if not found then
    return pg_catalog.jsonb_build_object('available', false);
  end if;
  return pg_catalog.jsonb_build_object(
    'available', true,
    'id', found_row.conversation_id,
    'peerName', private.member_peer_profile_label(found_row.other_id) ->> 'name',
    'peerInitials', private.member_peer_profile_label(found_row.other_id) ->> 'initials',
    'state', private.member_peer_conversation_state(found_row.conversation_id, caller),
    'message', pg_catalog.jsonb_build_object(
      'id', found_row.message_id, 'body', found_row.body,
      'createdAt', found_row.created_at, 'sentByMe', true));
end;
$function$;
revoke all on function public.get_my_sent_peer_message(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_my_sent_peer_message(uuid, uuid) to authenticated;

-- 4. Export, deletion and the expiry sweep ------------------------------------

-- Account export includes the caller's own drafts with their text; account
-- deletion cascades. Only a draft changed within 30 days (720 hours, so the
-- session time zone cannot move it) of the export's transaction time, its
-- generatedAt, is exported: an expired draft the purge has not reached yet
-- is left out, as Messages leaves it out.
-- No revision, start or other save key is exported. Ordered by organization,
-- kind and place, the key, so the array order is total (#9263).
-- Re-emit the export aggregator behind its exact
-- predecessor (G8's 20261211151500 coordinator people domains, built on
-- #13235's 20261211110000) and add only this domain.
do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_export_additional_domains(uuid)'::regprocedure))
    <> 'dcc0f2877834425f773d2b57b2f6dfc0' then
    raise exception 'unreviewed message draft export predecessor' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.run_minute_cron_task(text)'::pg_catalog.regprocedure)
    is distinct from 'e9d97f11e3e87972ea15c7d186422f8e' then
    raise exception 'unreviewed predecessor: private.run_minute_cron_task(text)' using errcode = '55000';
  end if;
end;
$preflight$;

insert into private.account_lifecycle_manifest
 (schema_name,table_name,user_column,delete_disposition,export_disposition,export_projection,export_inventory_basis,export_projection_version,export_domain,export_columns,note,reviewed_at)
values ('private','member_message_drafts','owner_id','cascade','included','additional_domains','auth_user_fk',1,'additionalDomains.member_message_drafts',
 array['place_kind','place_id','organization_id','body','created_at','updated_at']::text[],
 'The caller''s own unsent message drafts with their text. Account deletion cascades; drafts expire 30 days after their last change.',date '2026-12-11');

-- The reservation that lets a first save create a draft (a private save key, no message text).
-- Removed with the account; never exported.
insert into private.account_lifecycle_manifest
 (schema_name,table_name,user_column,delete_disposition,export_disposition,export_inventory_basis,exclusion_reason,note,reviewed_at)
values ('private','member_message_draft_starts','owner_id','cascade','excluded_with_reason','auth_user_fk',
 'Single-use draft reservation, a private save key; it must never be copied into a portable export.',
 'Holds no message text. Removed with the account. No retention change.',date '2026-12-12');

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
    'pulse_saved_charts', private.account_lifecycle_export_pulse_saved_charts(p_caller), 'chapter_bid_entries', private.account_lifecycle_export_chapter_bid_entries(p_caller), 'chapter_seniority_entries', private.account_lifecycle_export_chapter_seniority_entries(p_caller), 'chapter_channel_poll_votes', private.account_lifecycle_export_chapter_channel_poll_votes(p_caller), 'chapter_space_notification_settings', private.account_lifecycle_export_chapter_space_notification_settings(p_caller), 'chapter_task_watchers', private.account_lifecycle_export_chapter_task_watchers(p_caller), 'chapter_thread_posts', private.account_lifecycle_export_chapter_thread_posts(p_caller), 'chapter_threads', private.account_lifecycle_export_chapter_threads(p_caller), 'compass_message_briefings', private.account_lifecycle_export_compass_message_briefings(p_caller), 'compass_workspace_preferences', private.account_lifecycle_export_compass_workspace_preferences(p_caller), 'member_ballot_votes', private.account_lifecycle_export_member_ballot_votes(p_caller), 'member_broadcast_receipts', private.account_lifecycle_export_member_broadcast_receipts(p_caller), 'member_chapter_memberships', private.account_lifecycle_export_member_chapter_memberships(p_caller), 'member_emergency_checklists', private.account_lifecycle_export_member_emergency_checklists(p_caller), 'member_event_contact_links', private.account_lifecycle_export_member_event_contact_links(p_caller), 'member_event_contact_opt_ins', private.account_lifecycle_export_member_event_contact_opt_ins(p_caller), 'member_message_reactions', private.account_lifecycle_export_member_message_reactions(p_caller), 'member_message_reminders', private.account_lifecycle_export_member_message_reminders(p_caller), 'member_message_resources', private.account_lifecycle_export_member_message_resources(p_caller), 'member_profile_details', private.account_lifecycle_export_member_profile_details(p_caller), 'member_qa_votes', private.account_lifecycle_export_member_qa_votes(p_caller), 'member_report_preferences', private.account_lifecycle_export_member_report_preferences(p_caller), 'member_reward_tier_attainment', private.account_lifecycle_export_member_reward_tier_attainment(p_caller), 'member_saved_messages', private.account_lifecycle_export_member_saved_messages(p_caller), 'member_weekly_question_promotions', private.account_lifecycle_export_member_weekly_question_promotions(p_caller), 'member_weekly_question_supports', private.account_lifecycle_export_member_weekly_question_supports(p_caller), 'member_weekly_questions', private.account_lifecycle_export_member_weekly_questions(p_caller), 'organization_engagement_events', private.account_lifecycle_export_organization_engagement_events(p_caller), 'organization_live_poll_votes', private.account_lifecycle_export_organization_live_poll_votes(p_caller), 'organization_memberships', private.account_lifecycle_export_organization_memberships(p_caller), 'organization_pulse_events', private.account_lifecycle_export_organization_pulse_events(p_caller), 'steward_contact_preferences', private.account_lifecycle_export_steward_contact_preferences(p_caller), 'steward_private_reminders', private.account_lifecycle_export_steward_private_reminders(p_caller), 'compass_training_member_consents', private.account_lifecycle_export_compass_training_member_consents(p_caller), 'compass_training_samples', private.account_lifecycle_export_compass_training_samples(p_caller)
  ) || pg_catalog.jsonb_build_object(
    'chapter_unit_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'unit_id',m.unit_id) order by m.chapter_id,m.unit_id) from private.chapter_unit_members m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_committee_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'committee_id',m.committee_id) order by m.chapter_id,m.committee_id) from private.chapter_committee_members m where m.user_id=p_caller),'[]'::jsonb),
    'organization_steward_unit_assignments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('organization_id',m.organization_id,'user_id',m.user_id,'role',m.role,'chapter_id',m.chapter_id,'unit_id',m.unit_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id) from private.organization_steward_unit_assignments m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_role_scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'role',m.role,'unit_id',m.unit_id,'committee_id',m.committee_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id,m.role) from private.chapter_role_scopes m where m.user_id=p_caller),'[]'::jsonb)
  ) || jsonb_build_object('chapter_financial_requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'chapter_id',r.chapter_id,'subject_id',r.subject_id,'kind',r.kind,'title',r.title,'description',r.description,'amount',r.amount,'currency',r.currency,'status',r.status,'decision_note',r.decision_note,'revision',r.revision,'created_at',r.created_at,'decided_at',r.decided_at) order by r.created_at,r.id) from private.chapter_financial_requests r where r.subject_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('member_referral_payouts_waiting', private.account_lifecycle_export_member_referral_payouts_waiting(p_caller))
  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('app_feedback', private.account_lifecycle_export_app_feedback(p_caller))
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('coordinator_people_current',private.account_lifecycle_export_coordinator_people_current(p_caller),'coordinator_people_history',private.account_lifecycle_export_coordinator_people_history(p_caller))
  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;

-- The every-minute messaging task also deletes expired drafts (re-emitted
-- from 20261206093600 with only the purge added to its first branch).
CREATE OR REPLACE FUNCTION private.run_minute_cron_task(p_job_name text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  started_at timestamptz := pg_catalog.clock_timestamp();
  run_id text := 'minute:' || extensions.gen_random_uuid()::text;
  outcome text := 'completed';
  failure text;
begin
  if p_job_name not in (
    'member-messaging-dispatch', 'casework-alert-escalation-tick',
    'casework-reminder-delivery-tick', 'live-poll-schedule-tick',
    'casework-deadline-reminder-tick', 'mi1-job-health-sync'
  ) or p_job_name is null then
    raise exception 'unknown minute task' using errcode = '22023';
  end if;
  begin
    case p_job_name
      when 'member-messaging-dispatch' then
        perform private.dispatch_due_member_messaging();
        perform private.dispatch_due_workflow_reminders(200);
        perform private.run_welcome_automation(50);
        perform private.dispatch_due_here_reminders(200);
        -- #13573: drafts expire 30 days after their last change. A failed or
        -- timed-out purge never undoes the sends above (OTHERS does not cover
        -- query_canceled, so it is named); it is tried again next minute.
        begin
          perform private.purge_expired_member_message_drafts(200);
        exception when query_canceled or others then
          raise warning 'Expired draft purge failed [%]', sqlstate;
        end;
      when 'casework-alert-escalation-tick' then
        perform private.casework_escalate_due_alerts(200);
      when 'casework-reminder-delivery-tick' then
        perform private.casework_fire_due_reminders(200);
      when 'live-poll-schedule-tick' then
        perform private.run_due_live_poll_transitions(200);
      when 'casework-deadline-reminder-tick' then
        perform private.casework_sweep_deadline_reminders(200);
      when 'mi1-job-health-sync' then
        perform private.sync_organization_job_runs_from_cron_history();
    end case;
  exception
    -- A lock the task needs is held past its 3 s lock_timeout, most often by
    -- a planned migration apply or rehearsal (ledger 1141). The task did no
    -- work and is due again next minute: a deferral, not a failure, so it
    -- raises no failure alert. A block that outlasts the job's stale
    -- threshold still raises the overdue alert, because the monitor does not
    -- count a skipped run as the job having run.
    when lock_not_available then
      outcome := 'skipped'; failure := 'lock_busy';
    when query_canceled then
      outcome := 'failed'; failure := 'cron_timeout';
    when others then
      outcome := 'failed'; failure := 'cron_failed';
  end;
  -- Log after the task so reads still precede the lifecycle gate. Raw errors,
  -- payloads and return messages must never enter the member-visible mirror.
  begin
    perform private.record_minute_cron_task(p_job_name, run_id, started_at, outcome, failure);
  exception when query_canceled or others then
    -- A broken health writer must not prevent later tasks from being tried.
    -- No success is invented: the missing task run becomes stale as before.
    raise warning 'Minute task health write failed for % [%]', p_job_name, sqlstate;
  end;
end;
$function$;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name in ('member_message_drafts', 'member_message_draft_starts'))
 or (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name in ('account_lifecycle_export_additional_domains(p_caller uuid)', 'member_message_draft_place(p_kind text, p_place_id uuid)',
     'purge_expired_member_message_drafts(p_limit integer)', 'run_minute_cron_task(p_job_name text)'))
 or (s.kind = 'function' and s.schema_name = 'public'
   and s.object_name in ('begin_member_message_draft(p_place_kind text, p_place_id uuid, p_expected_org uuid)', 'save_member_message_draft(p_place_kind text, p_place_id uuid, p_body text, p_expected_revision uuid)', 'delete_member_message_draft(p_place_kind text, p_place_id uuid, p_expected_revision uuid)',
     'list_member_message_drafts()', 'update_scheduled_member_message(p_scheduled_message_id uuid, p_body text, p_scheduled_for timestamp with time zone)',
     'list_member_sent_messages(p_before_at timestamp with time zone, p_before_id uuid, p_limit integer)',
     'get_my_sent_peer_message(p_conversation_id uuid, p_message_id uuid)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;

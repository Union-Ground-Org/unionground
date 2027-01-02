-- BUG-UNIONGROUND-NOBODY-IS-TOLD-OF-A-MESSAGE-BETWEEN-A-MEMBER-AND-A-STEWARD-20261224 (#16000).
-- A message between a member and a Steward told nobody. This file is section 4
-- of the draft at 808937af8b4, split so it can land before the Steward's first
-- message from a held request (#16003, which stays 20261221067980).
--
-- An insert on member_messages writes one notice of kind 'messages', fenced so
-- that a failed notice never stops a message. The words are fixed: no name, no
-- subject, none of the message. The switch for messages, the caps and quiet
-- hours apply as they do for every such notice.
--   To the member, for a Steward's message: one, until they open the
--   conversation. To the Steward side, for a member's message, only one of
--   these, and only people who may open this very conversation now:
--     a. the Steward it is addressed to;
--     b. else the Stewards of the member's open cases in its union;
--     c. else the Stewards of the member's unit or committee, at most 10;
--        else any Steward of the union who may read it, at most 10.
--   Somebody who covers for a Steward marked away hears of it too. When nobody
--   is left, the organization's audit record says so.
--   A Steward gets one unread notice for a conversation. A new message of the
--   member brings the next one once that notice is read, once the Steward has
--   written there, or four hours after it.
--
-- Calls only functions that are on Main. The newest of those is
-- public.claim_notification_deliveries as 20261216120300 left it. It does not
-- replace the Steward reply or the case message.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The claim's source as 20261216120300 left it (prosrc md5).
do $predecessor$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'claim_notification_deliveries'
      and pg_catalog.md5(p.prosrc) = '967c364e054a140d978d6007a74571c6'
  ) then
    raise exception 'unreviewed predecessor: public.claim_notification_deliveries' using errcode = '55000';
  end if;
end;
$predecessor$;

-- ---------------------------------------------------------------------------
-- #16000. Which conversation a notice is about, so the apps can open it.
alter table public.member_notifications
  add column member_conversation_id uuid references public.member_conversations(id) on delete cascade,
  add constraint member_notifications_member_conversation_kind
    check (member_conversation_id is null or (kind = 'messages' and peer_conversation_id is null));
create index member_notifications_member_conversation_idx
  on public.member_notifications (member_conversation_id, user_id, created_at desc)
  where member_conversation_id is not null;
comment on column public.member_notifications.member_conversation_id is
  'The member''s conversation with a Steward (public.member_conversations) this notice announces; null for every other notice. Deleted with the conversation (#16000).';
grant select (member_conversation_id) on public.member_notifications to authenticated;

insert into private.notification_copy (key, lang, title, body) values
  ('steward.message', 'en', 'New message from your Steward', 'Open Messages to read it.'),
  ('steward.message', 'es', 'Nuevo mensaje de tu Delegado/a', 'Abre Mensajes para leerlo.'),
  ('member.message', 'en', 'New message from a member', 'Open Messages to read it.'),
  ('member.message', 'es', 'Nuevo mensaje de un miembro', 'Abre Mensajes para leerlo.');

create function private.steward_actor_opens_conversation(p_actor uuid, p_conversation uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.member_conversations c
    where c.id = p_conversation
      and p_actor is not null and p_actor <> c.user_id
      and private.steward_actor_reads_item(p_actor, c.user_id, c.organization_id, c.created_at)
      and private.steward_actor_reads_conversation(p_actor, c.id)
      and private.steward_reader_second_factor(p_actor, private.item_union(c.user_id, c.organization_id, c.created_at))
      and not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = p_actor)
      and exists (select 1 from auth.users account where account.id = p_actor and account.deleted_at is null
        and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now())
  )
$function$;
revoke all on function private.steward_actor_opens_conversation(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.steward_actor_opens_conversation(uuid, uuid) is
  '#16000: this person, as a Steward, could open this conversation now: the read rule of member_conversations for one actor, a live account and the second factor where the union asks for it.';

create function private.member_message_steward_recipients(p_conversation uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  most constant integer := 10;
  thread record;
  candidate uuid;
  cover uuid;
  picked uuid[];
begin
  select c.id, c.user_id, c.steward_user_id, belongs.union_id,
      private.member_chapter_in_union(c.user_id, belongs.union_id) as chapter_id
    into thread
  from public.member_conversations c
  cross join lateral private.item_union(c.user_id, c.organization_id, c.created_at) as belongs(union_id)
  where c.id = p_conversation;
  if thread.user_id is null or thread.union_id is null then return; end if;

  if private.steward_actor_opens_conversation(thread.steward_user_id, thread.id) then
    picked := array[thread.steward_user_id];
  end if;

  if picked is null then
    for candidate in
      select distinct held.steward_user_id from public.member_cases held
      where held.user_id = thread.user_id and held.steward_user_id is not null
        and held.status = 'active' and held.learning_undone_at is null
        and (held.organization_id is null or held.organization_id = thread.union_id)
      order by held.steward_user_id
    loop
      if private.steward_actor_opens_conversation(candidate, thread.id) then picked := picked || candidate; end if;
      exit when pg_catalog.cardinality(picked) >= most;
    end loop;
  end if;

  if picked is null then
    for candidate in
      select distinct r.user_id from public.member_role_chapters r
      cross join lateral private.steward_assignment_scopes(r.user_id, r.chapter_id) scope
      where r.role = 'steward' and r.chapter_id = thread.chapter_id and scope.role = 'steward'
        and (private.chapter_unit_has_member(scope.unit_id, r.chapter_id, thread.user_id)
          or exists (select 1 from private.chapter_committee_members m
            where m.committee_id = scope.committee_id and m.chapter_id = r.chapter_id and m.user_id = thread.user_id))
      order by r.user_id
    loop
      if private.steward_actor_opens_conversation(candidate, thread.id) then picked := picked || candidate; end if;
      exit when pg_catalog.cardinality(picked) >= most;
    end loop;
  end if;

  if picked is null then
    for candidate in
      select steward.id from (
        select r.user_id as id, r.chapter_id = thread.chapter_id as near from public.member_role_chapters r
        join public.chapters ch on ch.id = r.chapter_id and ch.organization_id = thread.union_id
        where r.role = 'steward'
        union all
        select g.user_id, false from public.organization_role_grants g
        where g.organization_id = thread.union_id and g.role = 'steward') steward
      group by steward.id order by pg_catalog.bool_or(steward.near) desc, steward.id
    loop
      if private.steward_actor_opens_conversation(candidate, thread.id) then picked := picked || candidate; end if;
      exit when pg_catalog.cardinality(picked) >= most;
    end loop;
  end if;

  foreach candidate in array coalesce(picked, array[]::uuid[]) loop
    return next candidate;
    cover := private.steward_away_recipient(thread.chapter_id, candidate, thread.user_id);
    if cover is not null and cover <> all(picked) and private.steward_actor_opens_conversation(cover, thread.id) then
      return next cover;
    end if;
  end loop;
end;
$function$;
revoke all on function private.member_message_steward_recipients(uuid) from public, anon, authenticated, service_role;
comment on function private.member_message_steward_recipients(uuid) is
  '#16000: who on the Steward side hears of a member''s message: the Steward the conversation is addressed to, else the Stewards of the member''s open cases, else those of the member''s unit or committee, else any who may read it (at most 10), each with their cover while away. Only people who may open the conversation now.';

create function private.member_message_notify_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  thread record;
  reader uuid;
  wanted text;
  told boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  begin
    select c.id, c.user_id, private.item_union(c.user_id, c.organization_id, c.created_at) as union_id into thread
    from public.member_conversations c where c.id = new.conversation_id;
    told := false;
    wanted := case new.sender_kind when 'steward' then 'steward.message' else 'member.message' end;
    for reader in
      select thread.user_id where new.sender_kind = 'steward'
      union all
      select heard.id from private.member_message_steward_recipients(new.conversation_id) heard(id) where new.sender_kind = 'member'
    loop
      continue when reader is null or reader is not distinct from new.sender_id;
      told := true;
      -- One unread notice for a conversation until its reader has opened it.
      continue when exists (
        select 1 from public.member_notifications earlier
        where earlier.member_conversation_id = new.conversation_id and earlier.user_id = reader
          and earlier.read_at is null
          and case new.sender_kind
            when 'steward' then exists (
              select 1 from public.member_messages unread
              where unread.conversation_id = new.conversation_id and unread.id <> new.id
                and unread.sender_kind = 'steward' and unread.read_at is null
                and unread.created_at >= earlier.created_at)
            else earlier.created_at > pg_catalog.now() - interval '4 hours' and not exists (
              select 1 from public.member_messages answer
              where answer.conversation_id = new.conversation_id and answer.sender_id = reader
                and answer.created_at > earlier.created_at)
          end);
      insert into public.member_notifications (user_id, title, body, kind, copy_key, member_conversation_id, organization_id)
      select reader, words.title, words.body, 'messages', wanted, new.conversation_id, thread.union_id
      from private.notification_copy words
      where words.key = wanted and words.lang = coalesce(
        (select p.language from public.member_profiles p
          where p.id = reader and exists (select 1 from private.notification_copy own where own.key = wanted and own.lang = p.language)), 'en');
    end loop;
    -- Written by a person, now or as a scheduled message; not by a service or a fixture.
    if not told and thread.union_id is not null and new.sender_kind = 'member'
       and ((select auth.uid()) is not null or new.scheduled_message_id is not null) then
      insert into public.organization_audit_ledger (organization_id, domain, event_type, action, entity_type, entity_id, idempotency_key, metadata)
      values (thread.union_id, 'messages', 'message.no_steward_reader', 'send', 'message', new.id::text, new.id,
        pg_catalog.jsonb_build_object('operation', 'message_notice', 'outcome', 'no_reader'))
      on conflict (idempotency_key) do nothing;
    end if;
  exception
    when query_canceled then
      raise warning 'message notice cancelled for message %', new.id;
    when others then
      raise warning 'message notice failed for message %: % (%)', new.id, sqlerrm, sqlstate;
  end;
  return new;
end;
$function$;
revoke all on function private.member_message_notify_after_insert() from public, anon, authenticated, service_role;

create trigger member_messages_notify_reader
after insert on public.member_messages
for each row execute function private.member_message_notify_after_insert();

-- The installed text of 20261216120300 with one change: a notice of a message
-- between a member and a Steward goes out with the general words the dispatcher
-- already has for private messages, by email and push.
CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_channel text, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_channel is null or p_channel not in ('email', 'push', 'sms') then
    raise exception 'unknown channel' using errcode = '22023';
  end if;
  -- Preserve the installed case-graph wrapper before any defaults or row locks.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  cap integer := greatest(1, least(coalesce(p_limit, 200), 500));
  max_subscriptions constant integer := 10;
  max_native_installations constant integer := 10;
  outbound_on boolean;
  claimed jsonb;
begin
  select c.outbound_enabled into outbound_on from private.notification_controls c where c.id;
  if not coalesce(outbound_on, false) then return '[]'::jsonb; end if;

  with candidates as (
    select d.id from public.member_notification_deliveries d
    join public.member_notifications n on n.id = d.notification_id
    left join public.member_profiles recipient on recipient.id = d.user_id
    cross join lateral (
      select case when n.kind = 'general' then private.general_notice_outbound_topic(n.copy_key) else n.kind end as kind
    ) transport
    where transport.kind is not null
      and (n.kind <> 'general' or n.copy_key is distinct from 'member_support.steward_changed' or p_channel = 'push')
      and (n.kind <> 'general' or (recipient.notification_prefs -> transport.kind) is distinct from 'false'::jsonb)
      and (n.kind <> 'general' or n.copy_key is distinct from 'member_qa.official_reply'
        or (p_channel = 'push' and n.user_id = d.user_id and exists (
          select 1 from public.organization_memberships om
          join public.organizations o on o.id = om.organization_id and o.status = 'active'
          join public.member_chapter_memberships cm on cm.user_id = om.user_id
          where om.user_id = d.user_id and om.organization_id = n.organization_id
            and cm.chapter_id = n.source_chapter_id and om.status = 'active' and cm.status = 'active')))
      and (n.kind <> 'general' or n.copy_key is distinct from 'digital_action.published'
        or (p_channel='push' and n.user_id=d.user_id
          and private.collective_action_push_allowed(n.id,d.user_id,n.organization_id,n.source_chapter_id)))
      and d.channel = p_channel and (d.attempts < 6 or (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours'))
      and d.created_at >= pg_catalog.now() - interval '48 hours'
      and ((d.status = 'pending' and d.next_attempt_at <= pg_catalog.now())
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
      and ((n.kind = 'workload' and n.workload_event = 'receipt')
        or not private.member_focus_blocks(d.user_id, case when n.kind = 'general' and n.copy_key = 'member_support.steward_changed' then 'general' else transport.kind end))
    order by d.next_attempt_at limit cap for update of d skip locked
  ), flipped as (
    update public.member_notification_deliveries d set
      status = 'sending', attempts = d.attempts + 1,
      delivery_lease_epoch = d.delivery_lease_epoch + 1,
      updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.attempts, d.delivery_lease_epoch
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'deliveryId', f.id,
    'kind', n.kind,
    'lang', coalesce(pr.language, 'en'),
    -- Keys select fixed code-owned templates; never project source data or
    -- the rendered notification. A key for another kind grants nothing.
    'copyKey', case
      when n.kind = 'general' and private.general_notice_outbound_topic(n.copy_key) is not null then n.copy_key
      when p_channel = 'email' and n.kind = 'votes' and n.copy_key in
        ('vote.opened', 'vote.closing', 'vote.results', 'poll.results') then n.copy_key
      when p_channel = 'email' and n.kind = 'messages' and n.peer_conversation_id is null and n.member_conversation_id is null and n.copy_key in
        ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword', 'reminder.here') then n.copy_key
    end,
    'attempt', f.attempts,
    'leaseEpoch', f.delivery_lease_epoch,
    'event', n.workload_event,
    'receiptCode', n.workload_receipt_code,
    'source', case when n.peer_conversation_id is not null or n.member_conversation_id is not null then 'peer' end,
    -- #9507: the producing organization's own office address for the email
    -- footer; null when the notice has no organization or none is on file.
    'postalAddress', case when p_channel = 'email' then (
      select lp.office_address from private.organization_local_profiles lp
      where lp.organization_id = n.organization_id) end,
    'email', case when p_channel = 'email' then u.email end,
    'subscriptions', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_key,
        'targetKey', s.target_key))
      from (select s2.endpoint, s2.p256dh, s2.auth_key,
          'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex') as target_key
        from public.member_push_subscriptions s2 where s2.user_id = f.user_id
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex')
          )
        order by s2.last_seen_at desc limit max_subscriptions) s
    ) end,
    'nativeInstallations', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'installationId', i.installation_id,
        'provider', i.provider,
        'environment', i.environment,
        'token', i.device_token,
        'tokenHash', i.token_hash,
        'sessionHandle', i.session_handle,
        'targetKey', i.target_key))
      from (select i2.installation_id, i2.provider, i2.environment, i2.device_token, i2.token_hash, i2.session_handle,
          'native:' || i2.installation_id::text as target_key
        from public.member_native_push_installations i2 where i2.user_id = f.user_id
          and private.native_push_session_eligible(i2.user_id, i2.session_handle)
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'native:' || i2.installation_id::text
          )
        order by i2.last_seen_at desc limit max_native_installations) i
    ) end)), '[]'::jsonb)
  into claimed from flipped f
  join public.member_notifications n on n.id = f.notification_id
  left join public.member_profiles pr on pr.id = f.user_id
  left join auth.users u on u.id = f.user_id;
  return claimed;
end;
end;
$function$;

-- Refresh the lifecycle receipts of the replaced functions, and record the new
-- ones and the trigger wherever the lifecycle surface lists them.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.claim_notification_deliveries(text,integer)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where (surface.kind = 'function' and surface.schema_name in ('private', 'public')
      and pg_catalog.split_part(surface.object_name, '(', 1) in (
        'steward_actor_opens_conversation', 'member_message_steward_recipients', 'member_message_notify_after_insert',
        -- Read by the trigger, so they join its reviewed surface.
        'item_union', 'member_chapter_in_union', 'steward_actor_reads_conversation', 'steward_actor_reads_item',
        'staff_actor_can_see_user', 'steward_covers_member_away',
        -- 20261221067050's steward_covers_member_away calls it, and that file recorded the caller only.
        'case_note_mention_role_covers_member'))
    or (surface.kind = 'trigger' and surface.schema_name = 'public' and surface.table_name = 'member_messages'
     and surface.object_name = 'member_messages_notify_reader')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or exists (select 1 from private.account_lifecycle_unmanaged_restrictive_fks())
     or exists (select 1 from private.account_lifecycle_unmanaged_export_fks()) then
    raise exception 'account lifecycle review is incomplete after the message notices' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;

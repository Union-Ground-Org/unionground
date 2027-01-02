-- REQ-UNIONGROUND-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206 (#12620),
-- database slice 2 of 2.
--
-- 1. Only members remove direct messages, and only their own (owner, Sun Dec 6,
--    2026, about 12:22 PM ET: "no other user groups are able to delete ...
--    their messages as they must be kept as part of the record"). The staff
--    branch of public.redact_member_message is removed; everything else in it
--    (the learning-period hold, preservation orders, the audit row) is
--    unchanged. Retention expiry and account closure keep their own paths
--    through private.redact_member_message_row. Production applies this only
--    after the legal release that publishes the privacy and retention text
--    (the maintainers, 2:32 PM ET Dec 6).
-- 2. Follow-up of the gate on #12640 (slice 1, 20261210140100):
--    - the window size resolves the organization through
--      private.current_mobile_staff_organization(), so an organization
--      administrator who has no chapter gets 25 and no archive button;
--    - both archive functions refuse a PIN-restricted session, like every
--      other message action (private.member_pin_require_full_session());
--    - the read bound counts every id of a multi-dimensional array
--      (cardinality), not only the first dimension.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.redact_member_message(uuid)'::regprocedure)) is distinct from '4c0435a22a91209e93c9c7313899710a' then
    raise exception 'unreviewed predecessor: public.redact_member_message(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.message_archive_window_size(uuid)'::regprocedure)) is distinct from '8428430976d1f72ad3dc9c9dc2055889' then
    raise exception 'unreviewed predecessor: private.message_archive_window_size(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_message_archive_states(uuid[])'::regprocedure)) is distinct from 'd534d63a1e0825e491bafefa9eb1253d' then
    raise exception 'unreviewed predecessor: public.get_member_message_archive_states(uuid[])' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_member_message_archived(uuid,boolean)'::regprocedure)) is distinct from '06241019f5e4054ddc34a1a0adcdbb9f' then
    raise exception 'unreviewed predecessor: public.set_member_message_archived(uuid, boolean)' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.redact_member_message(p_message_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  message_row public.member_messages%rowtype;
  org uuid;
  reason text;
  removed boolean;
  held_at timestamptz;
  held_entry uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select m.* into message_row
  from public.member_messages m
  where m.id = p_message_id;
  if message_row.id is null then
    -- Flat denial: an unauthorized caller must not learn that an id exists.
    raise exception 'not permitted' using errcode = '42501';
  end if;

  if message_row.user_id = caller and message_row.sender_kind = 'member' then
    -- #12620: only a member removes a message, and only one they wrote as a
    -- member in their own conversation. A message written as staff (a
    -- steward's reply here included) is kept as part of the union's record:
    -- no one removes it, its author included, and staff no longer remove a
    -- member's message. The capacity a message was written in decides, so a
    -- member who is also a steward still removes what they wrote as a member.
    reason := 'sender_removed';
  else
    raise exception 'not permitted' using errcode = '42501';
  end if;

  -- Your own message, while your organization's learning period runs: hold.
  if (reason = 'sender_removed' or message_row.sender_id = caller)
     and private.learning_period_running(private.current_mobile_staff_organization()) is not null then
    perform private.lock_member_message_conversation(message_row.conversation_id);
    select m.* into message_row from public.member_messages m where m.id = message_row.id for update;
    if message_row.redacted_at is null and message_row.learning_removal_held_at is null then
      if private.member_message_under_legal_hold(message_row.conversation_id) then
        raise exception 'conversation is under a preservation order' using errcode = '42501';
      end if;
      held_at := pg_catalog.clock_timestamp();
      update public.member_messages m set learning_removal_held_at = held_at where m.id = message_row.id;
      held_entry := private.learning_journal_append('message_remove_own', 'public.member_messages', message_row.id::text, null,
        private.learning_fingerprint(pg_catalog.jsonb_build_object('held', true, 'redacted', false)), null,
        pg_catalog.jsonb_build_object('held', false, 'redacted', false));
      if held_entry is null then
        -- The period closed while this waited: an ordinary removal.
        update public.member_messages m set learning_removal_held_at = null where m.id = message_row.id;
      else
        -- The dispatched scheduled copy is a second copy of the same text: it
        -- is destroyed now, so the held body lives in its own row only. Undo
        -- shows the message again from that row and recreates no copy.
        update public.member_scheduled_messages s
          set body = '', redacted_at = pg_catalog.now()
          where s.sent_message_id = message_row.id and s.redacted_at is null;
        org := (select private.current_member_organization());
        if org is not null then
          insert into public.organization_audit_ledger (
            organization_id, domain, event_type, action, actor_user_id,
            entity_type, entity_id, idempotency_key, metadata
          ) values (
            org, 'privacy', 'message.removal_held', 'delete', caller,
            'message', message_row.id::text, extensions.gen_random_uuid(),
            pg_catalog.jsonb_build_object('reasonCode', reason, 'operation', 'hold', 'count', 1)
          );
        end if;
        return pg_catalog.jsonb_build_object('redacted', false, 'held', true, 'reasonCode', reason, 'learningEntryId', held_entry,
          'message', pg_catalog.jsonb_build_object('id', message_row.id, 'body', '', 'redacted_at', null,
            'learning_removal_held_at', held_at, 'redaction_reason', null));
      end if;
    elsif message_row.learning_removal_held_at is not null then
      return pg_catalog.jsonb_build_object('redacted', false, 'held', true, 'reasonCode', reason,
        'message', pg_catalog.jsonb_build_object('id', message_row.id, 'body', '', 'redacted_at', null,
          'learning_removal_held_at', message_row.learning_removal_held_at, 'redaction_reason', null));
    end if;
  end if;

  removed := private.redact_member_message_row(message_row.id, reason, caller);
  if not removed then
    return pg_catalog.jsonb_build_object('redacted', false, 'alreadyRedacted', true,
      'message', (select pg_catalog.jsonb_build_object('id', m.id, 'body', '', 'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason) from public.member_messages m where m.id = message_row.id));
  end if;

  org := (select private.current_member_organization());
  if org is not null then
    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org, 'privacy', 'message.redacted', 'delete', caller,
      'message', message_row.id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('reasonCode', reason, 'operation', 'redact', 'count', 1)
    );
  end if;
  -- A removal outside a learning period is listed as done; it stays done.
  perform private.learning_journal_append('message_remove', 'public.member_messages', message_row.id::text);

  return pg_catalog.jsonb_build_object('redacted', true, 'reasonCode', reason,
    'message', (select pg_catalog.jsonb_build_object('id', m.id, 'body', '', 'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason) from public.member_messages m where m.id = message_row.id));
end;
$function$;


-- 25 for anyone holding any role in their organization, else 10. The
-- organization is the selected chapter's, or for a person with no chapter
-- their one active organization (the same rule as native staff scope).
create or replace function private.message_archive_window_size(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  with selected as (select private.current_mobile_staff_organization() as organization_id)
  select case when exists (
      select 1 from public.organization_role_grants g, selected
      where g.user_id = p_user
        and g.organization_id = selected.organization_id)
    or exists (
      select 1 from public.member_role_chapters r
      join public.chapters c on c.id = r.chapter_id, selected
      where r.user_id = p_user
        and c.organization_id = selected.organization_id)
    or ((select organization_id from selected) is null
      and exists (select 1 from public.member_roles legacy where legacy.user_id = p_user))
  then 25 else 10 end;
$function$;

create or replace function public.get_member_message_archive_states(p_message_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_message_ids is null or pg_catalog.cardinality(p_message_ids) > 1000 then
    raise exception 'between 0 and 1000 message ids' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object(
    'windowSize', private.message_archive_window_size(caller),
    'canArchive', private.message_archive_window_size(caller) = 10,
    'states', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'messageId', s.message_id, 'state', s.state, 'changedAt', s.changed_at) order by s.message_id)
      from private.member_message_archive_states s
      where s.viewer_id = caller and s.message_id = any(p_message_ids)), '[]'::jsonb));
end;
$function$;

create or replace function public.set_member_message_archived(p_message_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  next_state text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_message_id is null or p_archived is null
     or not private.can_read_message_source(caller, 'private', p_message_id, null, null) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  if p_archived and private.message_archive_window_size(caller) <> 10 then
    raise exception 'archive is for members' using errcode = '42501';
  end if;
  next_state := case when p_archived then 'archived' else 'restored' end;
  insert into private.member_message_archive_states (viewer_id, message_id, state)
  values (caller, p_message_id, next_state)
  on conflict (viewer_id, message_id)
  do update set state = excluded.state, changed_at = pg_catalog.now();
  return pg_catalog.jsonb_build_object('messageId', p_message_id, 'state', next_state);
end;
end;
$function$;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name = 'message_archive_window_size(p_user uuid)')
 or (s.kind = 'function' and s.schema_name = 'public'
   and s.object_name in ('redact_member_message(p_message_id uuid)',
     'get_member_message_archive_states(p_message_ids uuid[])',
     'set_member_message_archived(p_message_id uuid, p_archived boolean)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;

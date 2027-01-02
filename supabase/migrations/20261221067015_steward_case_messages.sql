-- REQ-UNIONGROUND-MEMBER-ADVOCACY-AUDIT-20261211 (#14158; project decision 1bA, 2bA,
-- 2cA, 3aA and 3bA of December 16, 2026).
--
-- WIDER READ: 1. get_steward_case_outcome tells the Steward who holds a case how
--    it ended. Until now only the member and a Grievance coordinator could read
--    a recorded outcome. It returns the outcome and its date and nothing else:
--    never the summary a coordinator wrote. It answers only the Steward the
--    case is assigned to now, never on their own case. No policy on
--    public.member_case_outcomes changes, since a policy opens whole rows. No
--    screen calls it until the notice that names it is in both phone stores
--.
-- 2. list_steward_message_recipients says who can receive one of four messages,
--    or that nobody can, so no screen offers a message that reaches nobody:
--      case_help        the case's named Grievance coordinator, else one other
--                       coordinator who covers the member and can open the case
--      group_proposal   the live coordinators of the Steward's chapter; no case
--      bargaining_note  the same, only from a case that ended in a denial; it
--                       tells nobody more than get_steward_case_outcome does
--      member_share     the member of the case
--    Chapter officers are never recipients.
-- 3. send_steward_message sends one message to one of exactly those people,
--    decided again as it writes. A coordinator gets it in the two-person
--    conversation private.write_peer_message writes; the member gets it in
--    their conversation with this Steward, through send_steward_reply. Neither
--    the case's text nor its member is added by the server.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Grievance coordinators who can receive a message about a chapter's work: a
-- live grant in the chapter or for the organization, an active organization
-- membership, an account that can sign in, and staff two-step where required.
create function private.live_chapter_coordinators(p_org uuid, p_chapter text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  with candidate as materialized (
    select distinct holder.user_id
    from (
      -- Acting coordinators too, for the days they stand in (20261220234000).
      select rc.user_id from private.effective_chapter_roles rc
      join public.member_chapter_memberships cm
        on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
      where rc.role = 'coordinator' and rc.chapter_id = p_chapter
        and not private.chapter_role_scope_expired(rc.user_id, rc.chapter_id, rc.role)
      union all
      select g.user_id from public.organization_role_grants g
      where g.role = 'coordinator' and g.organization_id = p_org
    ) holder
    join public.organizations organization on organization.id = p_org and organization.status = 'active'
    join public.organization_memberships om
      on om.user_id = holder.user_id and om.organization_id = p_org and om.status = 'active'
    join auth.users account on account.id = holder.user_id
    where account.deleted_at is null
      and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now()
  )
  select candidate.user_id
  from candidate
  where not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = candidate.user_id)
    and (not (select private.staff_mfa_required(p_org)) or private.has_second_factor(candidate.user_id)
      -- As in private.cross_chapter_peer_holders: another person may count only
      -- their own live verified-key session.
      or (candidate.user_id is distinct from (select auth.uid())
        and exists (select 1 from private.verified_key_sessions key_session
          where key_session.user_id = candidate.user_id
            and private.verified_key_session(candidate.user_id, key_session.session_id))))
$function$;
revoke all on function private.live_chapter_coordinators(uuid, text) from public, anon, authenticated, service_role;

-- What a message is about, for the caller: one row when they may send it, none
-- otherwise. A case message needs the Steward who holds the case.
create function private.steward_message_source(p_purpose text, p_case_id uuid)
returns table(organization_id uuid, chapter_id text, member_id uuid, coordinator_id uuid, restricted boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select chapter.organization_id, chapter.id, c.user_id, c.coordinator_user_id, coalesce(c.is_restricted, false)
  from public.member_cases c
  join public.member_profiles member on member.id = c.user_id
  join public.chapters chapter on chapter.id = coalesce(c.chapter_id, member.chapter_id)
  where p_purpose in ('case_help', 'bargaining_note', 'member_share')
    and c.id = p_case_id
    and c.steward_user_id = (select auth.uid())
    and c.user_id <> (select auth.uid())
    and c.learning_undone_at is null
    and chapter.organization_id = (select private.current_member_organization())
    and public.staff_can_see_user(c.user_id, 'steward')
    -- A restricted case, or one whose member's identity is hidden, as staff read it.
    and private.casework_staff_can_access(c.id)
    and (p_purpose <> 'bargaining_note' or (c.status = 'resolved' and exists (
      select 1 from public.member_case_outcomes o where o.case_id = c.id and o.outcome = 'denied')))
  union all
  select chapter.organization_id, chapter.id, null::uuid, null::uuid, false
  from public.chapters chapter
  where p_purpose = 'group_proposal' and p_case_id is null
    and chapter.id = (select private.current_member_chapter())
    and chapter.organization_id = (select private.current_member_organization())
    -- Also a Steward of one unit: no member's data is involved (20261109060229).
    and private.member_has_chapter_staff_grant(chapter.id, array['steward'])
$function$;
revoke all on function private.steward_message_source(text, uuid) from public, anon, authenticated, service_role;

create function public.get_steward_case_outcome(p_case_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- One answer for every case the caller does not hold, the unknown one too.
  if not exists (select 1 from private.steward_message_source('member_share', p_case_id)) then
    raise exception 'case unavailable' using errcode = '42501', detail = 'steward_case_unavailable';
  end if;
  -- A reopened case keeps its earlier row and has not ended. The date is the one
  -- the member and the coordinator see.
  return (
    select pg_catalog.jsonb_build_object('outcome', o.outcome, 'recordedAt', o.updated_at)
    from public.member_case_outcomes o
    join public.member_cases c on c.id = o.case_id and c.user_id = o.user_id
    where o.case_id = p_case_id and c.status = 'resolved'
  );
end;
$function$;
revoke all on function public.get_steward_case_outcome(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_steward_case_outcome(uuid) to authenticated;

create function private.steward_message_recipient_ids(p_purpose text, p_case_id uuid)
returns table(user_id uuid, named boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  with source as materialized (
    select * from private.steward_message_source(p_purpose, p_case_id)
  ), coordinator as materialized (
    select live.id, live.id is not distinct from source.coordinator_id as named, source.restricted
    from source
    cross join lateral private.live_chapter_coordinators(source.organization_id, source.chapter_id) live(id)
    where p_purpose <> 'member_share'
      and live.id <> (select auth.uid())
      and live.id is distinct from source.member_id
      and not private.member_peer_pair_blocked((select auth.uid()), live.id)
  )
  select picked.id, picked.named
  from (
    select coordinator.id, coordinator.named,
      pg_catalog.row_number() over (order by coordinator.named desc, profile.full_name, coordinator.id) as place
    from coordinator
    join public.member_profiles profile on profile.id = coordinator.id
    -- Help goes to someone who can open the case: the named coordinator, or a
    -- stand-in who covers the member. Nobody stands in on a restricted case, or
    -- on one whose member's identity is hidden.
    where p_purpose <> 'case_help' or exists (
      select 1 from public.member_cases c
      where c.id = p_case_id
        and private.actor_case_scope_and_identity_allowed(coordinator.id, c)
        and (coordinator.named or (not coordinator.restricted
          and private.actor_role_covers_member(coordinator.id, c.chapter_id, 'coordinator', c.user_id, true))))
  ) picked
  where picked.place <= case when p_purpose = 'case_help' then 1 else 50 end
  union all
  select source.member_id, true
  from source
  join auth.users account on account.id = source.member_id
  where p_purpose = 'member_share'
    -- send_steward_reply asks for the role in the chapter selected now; without
    -- it the list is empty, so nothing is offered that the send would refuse.
    and public.member_has_role(array['steward'])
    and account.deleted_at is null
    and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now()
$function$;
revoke all on function private.steward_message_recipient_ids(text, uuid) from public, anon, authenticated, service_role;

create function public.list_steward_message_recipients(p_purpose text, p_case_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not exists (select 1 from private.steward_message_source(p_purpose, p_case_id)) then
    raise exception 'message unavailable' using errcode = '42501', detail = 'steward_message_unavailable';
  end if;
  return pg_catalog.jsonb_build_object('recipients', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', listed.user_id, 'name', listed.label ->> 'name', 'initials', listed.label ->> 'initials', 'named', listed.named)
      order by listed.named desc, listed.label ->> 'name', listed.user_id)
    from (select r.user_id, r.named, private.member_peer_profile_label(r.user_id) as label
      from private.steward_message_recipient_ids(p_purpose, p_case_id) r) listed
  ), '[]'::jsonb));
end;
$function$;
revoke all on function public.list_steward_message_recipients(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_steward_message_recipients(text, uuid) to authenticated;

create function public.send_steward_message(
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

comment on function public.get_steward_case_outcome(uuid) is
  '#14158: the outcome recorded on a resolved case and its date, for the Steward the case is assigned to now and nobody else; null when none is recorded. Never the summary, and never on the caller''s own case.';
comment on function public.list_steward_message_recipients(text, uuid) is
  '#14158: who the calling Steward may send one of four messages to (case_help, group_proposal, bargaining_note, member_share), or an empty list when nobody can receive it. Chapter officers are never listed.';
comment on function public.send_steward_message(text, uuid, uuid, text, uuid) is
  '#14158: sends one message to a person list_steward_message_recipients names, decided again as it writes; replays by operation id. The server adds no case text and no member name.';

notify pgrst, 'reload schema';
commit;

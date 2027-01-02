-- #9276: private create/operation keys do not reveal another tenant's rows.
-- One migration: source authorization, scoped receipts and supplied IDs,
-- chapter/actor handshake keys, ciphertext-preserving accommodation IDs,
-- with scoped operation identities kept separate from raw legacy IDs.
-- Public event/chapter slugs and verified SSO domains are intentionally global
-- namespaces and excluded under the maintainers ruling 7.
-- Newest effective Main definitions; writer and lifecycle gates retained.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Fail before any function or schema write if Main changed under this migration.
-- Source hashes were independently recomputed on the owned disposable DB;
-- full-definition hashes also preserve reviewed language/security settings.
do $c306_preflight$
declare predecessor record; new_signature text;
begin
  for predecessor in select * from (values
      ('public.send_connected_workflow_message(text,text,uuid[],text,uuid,text,uuid)','dfda5e8afcf46b4d215f9c342d60555f','556ab5c780a5066b1446beebe360e23e'),
      ('public.create_my_organization(text,uuid)','f9a0516941de0240a76fc6851128edf9','9536649e8a0650a3b2dd8ed4d9abe98f'),
      ('public.clear_organization_catalog_placement(text,uuid,uuid)','c51da482b382489b4dd040e922bcfc97','905b5e18061b41b6ad2853b807538465'),
      ('public.set_organization_catalog_placement(text,uuid,text,text,text,boolean,uuid)','fa08d2ba5934275962850765ca89b16a','b30adf4747b9cbd3159717c458f3315f'),
      ('public.create_organization_coordination_record(text,text,text,text,uuid,uuid,text,jsonb,uuid)','2d3c11b4e39ff1f724463e97b23439e6','c1c9248b207bf118e635922da2fe707c'),
      ('public.transition_organization_coordination_record(uuid,text,jsonb,integer,uuid)','d7af9f8af16f5017f7869aa99b8bf20d','b1838cb24ff17e47eac051db341dce6a'),
      ('public.respond_chapter_handshake(uuid,text,uuid)','ac2c954800120428c4de6ae1d38f778c','bbf91de700d139a9b9c62baffe740777'),
      ('public.countersign_chapter_handshake(uuid,uuid)','7412e22ffb5545b0a7a5eac6c616c421','6e4ae4866a9ae22b93793dd0080821db'),
      ('public.close_chapter_handshake(uuid,uuid)','a4a045ad8f8a24952f92a635b211f034','2d29dd04b1d420318df7e28feea60dc0'),
      ('public.share_chapter_handshake_document(uuid,uuid,uuid)','03582a585fbafaef73ee296d101878b1','315aa1667ddc449cbef9ab19c843227f'),
      ('public.request_chapter_handshake(text,text,text,text,uuid)','9556f1f1640e3e113a78500917809cdc','091dac17c5a62aab4c98ce2e8cf45909'),
      ('public.create_chapter_handshake_offer(text,text,text,text,text,text,uuid)','d52ce58ac5758c537d351831f24c536f','42165c81564bd635c7a9a3a98084d524'),
      ('public.request_partner_founder_invitation(text,text,text,uuid,text,text,text,uuid)','340b2d6060fa00e140f799e7ac5a79ac','35f4c30cd5b9e10b8425a6b42ed41bf2'),
      ('public.vouch_for_organization_claims(text,uuid,uuid[],uuid)','054517910f9cf438d0cab9b407a5dd74','ef411f50bd12c38a9b69b9762185c899'),
      ('public.alert_member_emergency_steward(text,integer[],text,uuid)','9c767075247871830c10022113aaa3d4','d7ade7661a52af817e503085da2eb723'),
      ('public.create_member_mentorship_pair(uuid,uuid,date,uuid)','541cc730d269ed5789fade66e8ea8200','872c7226ec33ffceb14a512bc691cdb9'),
      ('public.record_member_hr_contact(uuid,text,text,text,text,timestamp with time zone,date,uuid)','caf172a0415cb2b15826d1c265160ece','205380d5f13f17eee989fdf0f7a4187f'),
      ('public.save_member_mentorship_goal(uuid,uuid,text,boolean,uuid)','fefd5a80fef104355b18c780c2c5be19','f392db60300d8dd0361a3ceafcae8562'),
      ('public.save_organization_onboarding_step(uuid,text,text,integer,boolean,uuid)','6ca164e279598be6ebf816994b75aa73','4aef63b892f3a875b838ea9ecc4d6e63'),
      ('public.save_organization_analytics_layout(uuid,text,text,text,jsonb,uuid)','aa1f9ef681c661cdd318c58ee5d911f2','e90385b32bf3c154de12c19a0c7499d0'),
      ('public.create_member_accommodation_request(text,text,uuid)','9299c36567714eac5f5faa7ab99308a7','6f1771c685e940a1c8c21fcc6cbd489b'),
      ('public.vote_organization_coalition_decision(uuid,text,text,uuid)','3ec8db86b05e0852567609fe9dc34adf','18e6e3823c5521d3b5f1aa3a795ee5d3')
    ) expected(signature,source_md5,definition_md5)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid=pg_catalog.to_regprocedure(predecessor.signature)
        and pg_catalog.md5(p.prosrc)=predecessor.source_md5
        and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))=predecessor.definition_md5
    ) then
      raise exception 'unreviewed predecessor: %',predecessor.signature using errcode='55000';
    end if;
  end loop;
  foreach new_signature in array array['private.scoped_operation_key(text,text,uuid,uuid,uuid)'] loop
    if pg_catalog.to_regprocedure(new_signature) is not null then
      raise exception 'new helper already exists: %',new_signature using errcode='55000';
    end if;
  end loop;
  if pg_catalog.to_regclass('private.scoped_operation_keys') is not null then
    raise exception 'scoped operation key table already exists' using errcode='55000';
  end if;
end;
$c306_preflight$;

-- Raw operation UUIDs are never row IDs in the new namespace. The mapping
-- key is the complete authorized scope; an opaque random storage UUID is minted
-- once and committed atomically with its write. A legacy raw UUID cannot be
-- chosen to equal a predictable derived UUID. Existing product PKs/FKs stay put.
create table private.scoped_operation_keys (
  namespace text not null,
  scope_key text not null,
  request_key uuid not null,
  storage_key uuid not null default extensions.gen_random_uuid() unique,
  organization_id uuid references public.organizations(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete cascade,
  primary key (namespace, scope_key, request_key),
  check (organization_id is not null or actor_user_id is not null)
);
create index scoped_operation_keys_organization_idx on private.scoped_operation_keys(organization_id);
create index scoped_operation_keys_actor_idx on private.scoped_operation_keys(actor_user_id);
alter table private.scoped_operation_keys enable row level security;
alter table private.scoped_operation_keys force row level security;
create trigger a00_case_graph_lock before insert or update or delete on private.scoped_operation_keys
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.scoped_operation_keys
for each row execute function private.lock_case_graph_row_keys('{actor_user_id}', '');
revoke all on table private.scoped_operation_keys from public,anon,authenticated,service_role;

insert into private.account_lifecycle_manifest
  (schema_name,table_name,user_column,delete_disposition,export_disposition,export_inventory_basis,exclusion_reason,note)
values ('private','scoped_operation_keys','actor_user_id','cascade','excluded_with_reason','auth_user_fk',
  'Internal operation-key mapping; holds no member-authored content.','Removed with the account.');

create function private.scoped_operation_key(p_namespace text, p_scope text, p_key uuid, p_organization_id uuid, p_actor_user_id uuid)
returns uuid language plpgsql set search_path='' as $scope_key$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare result uuid;
begin
  if p_namespace is null or p_scope is null or p_key is null
     or (p_organization_id is null and p_actor_user_id is null) then
    raise exception 'operation scope and key required' using errcode='22023';
  end if;
  insert into private.scoped_operation_keys(namespace,scope_key,request_key,organization_id,actor_user_id)
  values(p_namespace,p_scope,p_key,p_organization_id,p_actor_user_id)
  on conflict (namespace,scope_key,request_key) do nothing;
  -- A separate command sees a concurrent committed insert after ON CONFLICT
  -- waits. Replays do not UPDATE or lock another scope's mapping or product row.
  select k.storage_key into strict result from private.scoped_operation_keys k
  where k.namespace=p_namespace and k.scope_key=p_scope and k.request_key=p_key;
  return result;
end;
end;
$scope_key$;
revoke all on function private.scoped_operation_key(text,text,uuid,uuid,uuid) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.send_connected_workflow_message(p_kind text, p_id text, p_recipient_ids uuid[], p_body text, p_request_id uuid, p_chapter_id text DEFAULT NULL::text, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''),
    ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  recipients uuid[];
  rcpt uuid;
  norm_id text;
  src jsonb;
  candidate record;
  ev public.member_events%rowtype;
  caller_org uuid;
  ledger_key uuid;
  ledger_row public.organization_audit_ledger%rowtype;
  digest text;
  sent_result jsonb;
  message_id text;
  results jsonb := '[]'::jsonb;
  prior jsonb := '{}'::jsonb;
  pending integer := 0;
  fresh integer := 0;
begin
  if caller is null or not private.mfa_satisfied() then
    perform private.cw_fail('not_authorized', '42501', 'authentication required');
  end if;
  if p_kind is null or p_kind not in ('task', 'event') then
    perform private.cw_fail('capability_unavailable', '22023', 'messaging is not offered for this source', 'not_offered');
  end if;
  if p_request_id is null then
    perform private.cw_fail('invalid_input', '22023', 'request id is required', 'request_id');
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000
     or pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    perform private.cw_fail('invalid_input', '22023', 'message must be between 1 and 4000 characters', 'body');
  end if;
  select coalesce(pg_catalog.array_agg(distinct x order by x), '{}') into recipients
  from pg_catalog.unnest(coalesce(p_recipient_ids, '{}')) x where x is not null;
  if pg_catalog.cardinality(recipients) not between 1 and 12
     or pg_catalog.cardinality(recipients) <> coalesce(pg_catalog.cardinality(p_recipient_ids), 0) then
    perform private.cw_fail('invalid_input', '22023', 'choose between 1 and 12 distinct recipients', 'recipients');
  end if;
  caller_org := private.current_member_organization();
  if caller_org is null then
    perform private.cw_fail('not_authorized', '42501', 'authentication required');
  end if;
  begin
    norm_id := case when p_kind = 'task' then (pg_catalog.btrim(p_id))::uuid::text else pg_catalog.btrim(p_id) end;
  exception when others then
    perform private.cw_fail('invalid_input', '22023', 'invalid reference', 'id');
  end;
  if norm_id is null or norm_id = '' or pg_catalog.char_length(norm_id) > 200 then
    perform private.cw_fail('invalid_input', '22023', 'invalid reference', 'id');
  end if;

  -- The source must still belong to this caller before any receipt is observed.
  src := private.cw_resolve_source(caller, p_kind, norm_id);
  if not coalesce((src ->> 'ok')::boolean, false) then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable');
  end if;
  if not private.cw_scope_matches(src, p_chapter_id, p_organization_id) then
    perform private.cw_fail('scope_changed', '22023', 'source scope changed');
  end if;

  -- Concurrent identical requests converge: one writer at a time per request.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('cw-send:' || caller::text || ':' || p_request_id::text, 509));

  -- Replay pass. A recorded (request, recipient) is answered from the ledger
  -- without any new write, but only when it was recorded for the SAME actor,
  -- source, recipient and payload digest; anything else is a reused request id.
  foreach rcpt in array recipients loop
    ledger_key := private.scoped_operation_key('cw-send', caller_org::text || ':' || caller::text || ':' || rcpt::text, p_request_id, caller_org, caller);
    digest := private.cw_send_digest(p_request_id, p_kind, norm_id, rcpt, clean_body);
    select l.* into ledger_row from public.organization_audit_ledger l where l.idempotency_key = ledger_key and l.organization_id = caller_org and l.actor_user_id = caller;
    if not found then
      -- Preserve receipts written before scoped keys, but never inspect a
      -- legacy row belonging to another organization or actor.
      select l.* into ledger_row from public.organization_audit_ledger l
      where l.idempotency_key = pg_catalog.md5(p_request_id::text || ':' || rcpt::text)::uuid
        and l.organization_id = caller_org and l.actor_user_id = caller;
    end if;
    if found then
      if ledger_row.actor_user_id is distinct from caller
         or ledger_row.metadata ->> 'sourceKind' is distinct from p_kind
         or ledger_row.metadata ->> 'sourceId' is distinct from norm_id
         or ledger_row.metadata ->> 'userId' is distinct from rcpt::text
         or ledger_row.metadata ->> 'payloadDigest' is distinct from digest then
        perform private.cw_fail('idempotency_conflict', '23505', 'request id was already used for a different message', 'request_reused');
      end if;
      prior := prior || pg_catalog.jsonb_build_object(rcpt::text, pg_catalog.jsonb_build_object(
        'recipientId', rcpt, 'via', ledger_row.metadata ->> 'entityType',
        'messageId', ledger_row.entity_id, 'replayed', true));
    else
      pending := pending + 1;
    end if;
  end loop;

  if pending > 0 then
    -- Cancellation and write-budget gates apply only to
    -- recipients that would actually receive a new message.
    if p_kind = 'event' then
      if src ->> 'state' = 'cancelled' then
        perform private.cw_fail('event_cancelled', '22023', 'this event was cancelled', 'event_cancelled');
      end if;
      select e.* into ev from public.member_events e where e.id = src ->> 'id';
    end if;
    perform private.message_action_admit();
  end if;

  foreach rcpt in array recipients loop
    if prior ->> rcpt::text is not null then
      results := results || pg_catalog.jsonb_build_array(prior -> rcpt::text);
      continue;
    end if;
    -- Every new recipient must be in the CURRENT eligible set, or nothing is sent.
    select r.* into candidate from private.cw_recipients(caller, src) r where r.rid = rcpt;
    if not found then
      perform private.cw_fail('recipient_unavailable', '22023', 'a selected recipient is not available', 'recipient_unavailable');
    end if;
    ledger_key := private.scoped_operation_key('cw-send', caller_org::text || ':' || caller::text || ':' || rcpt::text, p_request_id, caller_org, caller);
    digest := private.cw_send_digest(p_request_id, p_kind, norm_id, rcpt, clean_body);

    message_id := null;
    if candidate.rvia = 'task_thread' then
      if pg_catalog.char_length(clean_body) > 2000 then
        perform private.cw_fail('invalid_input', '22023', 'task messages are limited to 2000 characters', 'body');
      end if;
      sent_result := public.send_chapter_task_message(candidate.rtarget, clean_body);
      message_id := sent_result ->> 'id';
    elsif candidate.rvia = 'peer' then
      sent_result := public.send_reward_peer_message(candidate.rtarget, clean_body);
      message_id := sent_result -> 'message' ->> 'id';
    elsif candidate.rvia = 'steward_reply' then
      perform public.send_steward_reply(candidate.rtarget, clean_body);
      select m.id::text into message_id
      from public.member_messages m
      where m.conversation_id = candidate.rtarget and m.sender_kind = 'steward'
        and m.sender_id = caller and m.body = clean_body
        and m.created_at = pg_catalog.transaction_timestamp()
      order by m.id desc limit 1;
    elsif candidate.rvia = 'steward_start' then
      sent_result := public.start_member_steward_conversation(rcpt, clean_body);
      message_id := sent_result ->> 'messageId';
    elsif candidate.rvia = 'event_organizer' then
      if candidate.rtarget is null then
        -- The event's explicit consent authorizes first contact. Reuse the
        -- member->steward writer's pair lock and unique conversation identity.
        -- The case-graph gate above orders this with opt-out, RSVP, membership,
        -- organizer and account changes; no conversation is created on reads.
        perform pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended(rcpt::text || ':' || caller::text, 0));
        select c.id into candidate.rtarget from public.member_conversations c
        where c.user_id = rcpt and c.steward_user_id = caller;
        if candidate.rtarget is null then
          insert into public.member_conversations (user_id, title, initials, steward_user_id)
          values (rcpt, 'Chapter steward', 'CS', caller)
          returning id into candidate.rtarget;
        end if;
      end if;
      -- Delivered by the existing steward writer into the participant's own
      -- private conversation; the event only gets a metadata link to that row.
      perform public.send_steward_reply(candidate.rtarget, clean_body);
      select m.id::text into message_id
      from public.member_messages m
      where m.conversation_id = candidate.rtarget and m.sender_kind = 'steward'
        and m.sender_id = caller and m.body = clean_body
        and m.created_at = pg_catalog.transaction_timestamp()
      order by m.id desc limit 1;
      if message_id is not null then
        insert into private.member_event_contact_links (message_id, event_id, organizer_id, participant_id, sender_role)
        values (message_id::uuid, ev.id, caller, rcpt, 'organizer');
      end if;
    elsif candidate.rvia = 'event_participant_start' then
      -- The ordinary member -> roster steward writer creates or reuses the
      -- steward-bound conversation and delivers the words into member_messages.
      sent_result := public.start_member_steward_conversation(rcpt, clean_body);
      message_id := sent_result ->> 'messageId';
      if message_id is not null then
        insert into private.member_event_contact_links (message_id, event_id, organizer_id, participant_id, sender_role)
        values (message_id::uuid, ev.id, ev.organizer_id, caller, 'participant');
      end if;
    elsif candidate.rvia = 'event_participant' then
      sent_result := public.send_member_message(candidate.rtarget, clean_body);
      message_id := sent_result ->> 'messageId';
      if message_id is not null then
        insert into private.member_event_contact_links (message_id, event_id, organizer_id, participant_id, sender_role)
        values (message_id::uuid, ev.id, ev.organizer_id, caller, 'participant');
      end if;
    end if;
    if message_id is null then
      perform private.cw_fail('recipient_unavailable', '22023', 'message was not confirmed', 'recipient_unavailable');
    end if;

    -- Content-free record: ids and a salted digest only, never the body.
    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      caller_org, 'privacy', 'message.connected_send', 'send', caller,
      'message', message_id, ledger_key,
      pg_catalog.jsonb_build_object(
        'operation', 'connected_send', 'entityType', candidate.rvia, 'userId', rcpt::text,
        'sourceKind', p_kind, 'sourceId', norm_id, 'payloadDigest', digest));
    fresh := fresh + 1;
    results := results || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'recipientId', rcpt, 'via', candidate.rvia, 'messageId', message_id, 'replayed', false));
  end loop;

  return pg_catalog.jsonb_build_object(
    'sent', fresh, 'replayed', fresh = 0, 'results', results);
end;
end;
$function$;



-- Remaining #9276 signatures. Public event/chapter slugs and verified SSO domains
-- are unchanged global namespaces under the maintainers ruling 7.

-- Ciphertext AAD binds the supplied record id AND organization. Retain that
-- identity while allowing the same private create key in a different tenant.
-- No foreign key references this primary key; existing ciphertext is unchanged.
alter table public.member_accommodation_requests drop constraint member_accommodation_requests_pkey;
alter table public.member_accommodation_requests add constraint member_accommodation_requests_pkey primary key (organization_id, id);


-- Organization and catalog operation keys

CREATE OR REPLACE FUNCTION public.create_my_organization(p_name text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid;
  clean_name text;
  new_slug text;
  new_chapter text;
  org_id uuid;
  user_scope text;
  replay record;
  -- Raising either cap or changing cohort requires a new owner review and reviewed migration.
  daily_cap constant integer := 5;
  cohort_cap constant integer := 25;
  current_cohort constant text := 'public-launch-2026-10';
begin
  caller := (select auth.uid());
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from auth.users u
    where u.id = caller
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and not coalesce(u.is_anonymous, false)
      and (u.banned_until is null or u.banned_until <= pg_catalog.now())
  ) then
    raise exception 'email confirmation required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.member_profiles p where p.id = caller) then
    raise exception 'account not ready' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_audit_ledger used
    where used.idempotency_key = p_idempotency_key and used.actor_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('organization-self-create', caller::text, p_idempotency_key, null, caller);
  end if;

  -- A replay runs before the membership check: the first call made the
  -- caller a member of the new organization.
  select l.event_type, l.actor_user_id, l.organization_id, l.metadata ->> 'chapterId' as chapter_id
    into replay
    from public.organization_audit_ledger l
   where l.idempotency_key = p_idempotency_key and l.actor_user_id = caller;
  if found then
    if replay.event_type = 'organization_self_created' and replay.actor_user_id = caller then
      return pg_catalog.jsonb_build_object(
        'status', 'created',
        'organizationId', replay.organization_id,
        'chapterId', replay.chapter_id,
        'slug', (select o.slug from public.organizations o where o.id = replay.organization_id),
        'idempotent', true);
    end if;
    raise exception 'idempotency key reused' using errcode = '22023';
  end if;

  -- Nothing is created until the owner opens the signup period. Not a
  -- counted outcome: it charges no limit.
  if not private.open_signup_is_open() then
    return pg_catalog.jsonb_build_object('status', 'closed');
  end if;

  if exists (
    select 1 from public.organization_memberships om
    where om.user_id = caller and om.status = 'active'
  ) then
    raise exception 'organization membership exists' using errcode = '22023';
  end if;

  -- The organization name is the only free text at signup; the default
  -- chapter takes the same name and is renamed later in the setup review.
  -- Other organizations can see it, so it follows the rules the Phase 4a
  -- placement applies to an unlisted parent name. Collapse every whitespace
  -- run to one space first, then trim, so a tab or newline at either end
  -- never survives into the stored name.
  clean_name := pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(coalesce(p_name, ''), 'NFKC'), '[[:space:]]+', ' ', 'g'));
  if pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or clean_name !~ '[[:alnum:]]'
     -- Invisible and format characters (zero-width, bidirectional controls,
     -- variation selectors, fillers) never appear in a name.
     or clean_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]'
     or pg_catalog.strpos(clean_name, '@') > 0
     or pg_catalog.strpos(clean_name, '://') > 0
     or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_name,
         '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2})|(1[3-9]|2[0-9]|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
         '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
         '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}' then
    raise exception 'invalid organization' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organizations o
    where o.created_by = caller and o.self_serve_created_at is not null
  ) then
    return pg_catalog.jsonb_build_object('status', 'limit_reached');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('open-signup:platform', 509));
  -- A confirmed founder owns a place already. Exclude only that caller's
  -- unconsumed reservation; unreserved direct RPC callers cannot steal it.
  if (select pg_catalog.count(*) from private.open_signup_cohort_admissions a
      where a.admitted_at > pg_catalog.clock_timestamp() - interval '24 hours')
     + (select pg_catalog.count(*) from private.open_signup_intake_reservations r
        where r.consumed_at is null and r.user_id <> caller
          and r.reserved_at > pg_catalog.clock_timestamp() - interval '24 hours') >= daily_cap
     or (select pg_catalog.count(*) from private.open_signup_cohort_admissions a
      where a.cohort = current_cohort)
     + (select pg_catalog.count(*) from private.open_signup_intake_reservations r
        where r.consumed_at is null and r.user_id <> caller and r.cohort = current_cohort) >= cohort_cap then
    return pg_catalog.jsonb_build_object('status', 'unavailable');
  end if;

  -- Capacity refusals charge no user attempt: an older reserved founder
  -- can retry when daily room opens. Other counted outcomes commit a charge.
  user_scope := pg_catalog.encode(
    extensions.digest('open-signup-user:' || caller::text, 'sha256'), 'hex');
  if not private.consume_open_signup_limit_internal(user_scope, 'user-create-day') then
    return pg_catalog.jsonb_build_object('status', 'limit_reached');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-name:' || pg_catalog.lower(clean_name), 509));
  if exists (
    select 1 from public.organizations o
    where pg_catalog.lower(o.name) = pg_catalog.lower(clean_name)
  ) then
    return pg_catalog.jsonb_build_object('status', 'name_unavailable');
  end if;

  new_slug := 'u-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  new_chapter := 'c-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  if exists (select 1 from public.organizations o where o.slug = new_slug)
     or exists (select 1 from public.chapters c where c.id = new_chapter or c.slug = new_chapter) then
    new_slug := 'u-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
    new_chapter := 'c-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  end if;

  begin
    insert into public.organizations (slug, name, status, created_by, self_serve_created_at)
    values (new_slug, clean_name, 'active', caller, pg_catalog.now())
    returning id into org_id;

    insert into private.open_signup_cohort_admissions (organization_id, cohort)
    values (org_id, current_cohort);
    update private.open_signup_intake_reservations
      set consumed_at = pg_catalog.clock_timestamp()
      where user_id = caller and consumed_at is null and cohort = current_cohort;

    insert into public.org_security_policy (id, organization_id, require_staff_mfa, updated_by)
    values (true, org_id, true, caller);

    insert into public.chapters (id, name, region, is_default, order_index, organization_id, slug)
    values (new_chapter, clean_name, null, true, 1, org_id, new_chapter);

    insert into public.organization_memberships (organization_id, user_id, status)
    values (org_id, caller, 'active');

    insert into public.organization_role_grants (organization_id, user_id, role, granted_by)
    values (org_id, caller, 'admin', caller);

    insert into public.member_chapter_memberships (user_id, chapter_id, status, last_selected_at)
    values (caller, new_chapter, 'active', pg_catalog.now())
    on conflict (user_id, chapter_id) do update
      set status = 'active', revoked_at = null, last_selected_at = pg_catalog.now();

    update public.member_profiles
    set chapter_id = new_chapter
    where id = caller;

    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org_id, 'administration', 'organization_self_created', 'create', caller,
      'organization', org_id::text, p_idempotency_key,
      pg_catalog.jsonb_build_object(
        'organizationId', org_id::text,
        'chapterId', new_chapter,
        'userId', caller::text,
        'status', 'unverified')
    );
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('status', 'name_unavailable');
  end;

  return pg_catalog.jsonb_build_object(
    'status', 'created',
    'organizationId', org_id,
    'chapterId', new_chapter,
    'slug', new_slug,
    'idempotent', false);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.clear_organization_catalog_placement(p_selected_hat text, p_expected_organization_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  prior_status text;
  prior_claim_id uuid;
  prior_verifier_kind text;
  replay record;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_selected_hat is distinct from 'admin'
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_audit_ledger used
    where used.idempotency_key = p_idempotency_key and used.organization_id = org) then
    p_idempotency_key := private.scoped_operation_key('catalog-placement', org::text, p_idempotency_key, org, null);
  end if;

  -- A replay is the same key, organization and operation: a key first spent
  -- on a set is not a replay of a clear.
  select l.organization_id, l.event_type, l.metadata ->> 'reasonCode' as reason_code into replay
    from public.organization_audit_ledger as l
   where l.idempotency_key = p_idempotency_key and l.organization_id = org;
  if found then
    if replay.organization_id is distinct from org
       or replay.event_type is distinct from 'organization_catalog_placement_changed'
       or replay.reason_code is distinct from 'cleared' then
      raise exception 'idempotency key reused' using errcode = '22023';
    end if;
    return private.organization_catalog_placement_state(org);
  end if;

  select p.verification_status, p.verified_claim_id, c.verifier_kind
    into prior_status, prior_claim_id, prior_verifier_kind
    from private.organization_catalog_placements as p
    left join private.organization_claims as c on c.id = p.verified_claim_id
   where p.organization_id = org;
  if not found then
    return pg_catalog.jsonb_build_object('placement', null);
  end if;
  -- Only the verifier undoes a domain or platform verification; clearing the
  -- placement of an organization verified by a parent or sister vouch
  -- withdraws that verification (reason parent_changed).
  if prior_status = 'verified'
     and coalesce(prior_verifier_kind, '') not in ('parent_organization', 'sibling_organization') then
    raise exception 'placement verified' using errcode = '22023';
  end if;

  if (select pg_catalog.count(*)
        from public.organization_audit_ledger as l
       where l.organization_id = org
         and l.event_type = 'organization_catalog_placement_changed'
         and l.occurred_at > pg_catalog.now() - interval '24 hours') >= 10 then
    raise exception 'placement change limit' using errcode = '22023';
  end if;

  if prior_status = 'verified' then
    perform private.organization_claim_withdraw(
      prior_claim_id, 'parent_changed', 'organization_admin', (select auth.uid()),
      extensions.gen_random_uuid(), null);
  end if;

  delete from private.organization_catalog_placements as p
   where p.organization_id = org;

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    org, 'administration', 'organization_catalog_placement_changed', 'update',
    (select auth.uid()), 'organization', org::text, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'fromStatus', prior_status,
      'toStatus', 'cleared',
      'reasonCode', 'cleared'
    )
  );

  return pg_catalog.jsonb_build_object('placement', null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_organization_catalog_placement(p_selected_hat text, p_expected_organization_id uuid, p_parent_catalog_key text, p_unlisted_parent_name text, p_unlisted_parent_state text, p_identity_unlisted boolean, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  parent_key text;
  parent_name text;
  parent_state text;
  identity_only boolean;
  parent jsonb;
  prior_status text;
  prior_identity_unlisted boolean;
  prior_identity_key text;
  prior_parent_key text;
  prior_claim_id uuid;
  prior_verifier_kind text;
  withdraw boolean;
  replay record;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_selected_hat is distinct from 'admin'
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_audit_ledger used
    where used.idempotency_key = p_idempotency_key and used.organization_id = org) then
    p_idempotency_key := private.scoped_operation_key('catalog-placement', org::text, p_idempotency_key, org, null);
  end if;

  -- A replay is the same key, organization and operation: a key first spent
  -- on a clear is not a replay of a set.
  select l.organization_id, l.event_type, l.metadata ->> 'reasonCode' as reason_code into replay
    from public.organization_audit_ledger as l
   where l.idempotency_key = p_idempotency_key and l.organization_id = org;
  if found then
    if replay.organization_id is distinct from org
       or replay.event_type is distinct from 'organization_catalog_placement_changed'
       or replay.reason_code is not distinct from 'cleared' then
      raise exception 'idempotency key reused' using errcode = '22023';
    end if;
    return private.organization_catalog_placement_state(org);
  end if;

  parent_key := nullif(pg_catalog.btrim(p_parent_catalog_key), '');
  parent_name := nullif(pg_catalog.btrim(p_unlisted_parent_name), '');
  parent_state := nullif(pg_catalog.btrim(p_unlisted_parent_state), '');
  identity_only := coalesce(p_identity_unlisted, false);

  if parent_key is not null and parent_name is not null then
    raise exception 'placement parent ambiguous' using errcode = '22023';
  end if;
  if parent_state is not null and parent_name is null then
    raise exception 'placement state needs name' using errcode = '22023';
  end if;
  select p.verification_status, p.identity_unlisted, p.identity_catalog_key
    into prior_status, prior_identity_unlisted, prior_identity_key
    from private.organization_catalog_placements as p
   where p.organization_id = org;
  -- A parent-union or sister vouch pins the parent: changing the parent key
  -- withdraws that verification (reason parent_changed). Domain and platform
  -- verifications do not rest on the parent and are kept.
  select p.parent_catalog_key, p.verified_claim_id, c.verifier_kind
    into prior_parent_key, prior_claim_id, prior_verifier_kind
    from private.organization_catalog_placements as p
    left join private.organization_claims as c on c.id = p.verified_claim_id
   where p.organization_id = org;
  withdraw := coalesce(prior_status = 'verified'
    and prior_verifier_kind in ('parent_organization', 'sibling_organization')
    and parent_key is distinct from prior_parent_key, false);
  if parent_key is null and parent_name is null and not identity_only
     and (prior_identity_key is null or withdraw) then
    raise exception 'placement empty' using errcode = '22023';
  end if;
  if parent_name is not null and (
       pg_catalog.char_length(parent_name) not between 3 and 200
       or parent_name ~ '[[:cntrl:]]'
       or parent_name !~ '[[:alnum:]]'
       or pg_catalog.strpos(parent_name, '@') > 0
       or pg_catalog.strpos(parent_name, '://') > 0
       or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(parent_name,
           '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2})|(1[3-9]|2[0-9]|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
           '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
           '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}') then
    raise exception 'placement name invalid' using errcode = '22023';
  end if;
  if parent_state is not null and parent_state !~ '^[A-Z]{2}$' then
    raise exception 'placement state invalid' using errcode = '22023';
  end if;
  if parent_key is not null then
    if parent_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
      raise exception 'placement target unavailable' using errcode = '22023';
    end if;
    parent := private.organization_catalog_parent(parent_key);
    if not coalesce((parent ->> 'active')::boolean, false) then
      raise exception 'placement target unavailable' using errcode = '22023';
    end if;
  end if;

  if (select pg_catalog.count(*)
        from public.organization_audit_ledger as l
       where l.organization_id = org
         and l.event_type = 'organization_catalog_placement_changed'
         and l.occurred_at > pg_catalog.now() - interval '24 hours') >= 10 then
    raise exception 'placement change limit' using errcode = '22023';
  end if;

  if withdraw then
    perform private.organization_claim_withdraw(
      prior_claim_id, 'parent_changed', 'organization_admin', (select auth.uid()),
      extensions.gen_random_uuid(), null);
    select p.verification_status, p.identity_unlisted, p.identity_catalog_key
      into prior_status, prior_identity_unlisted, prior_identity_key
      from private.organization_catalog_placements as p
     where p.organization_id = org;
  end if;

  if prior_status = 'verified' and identity_only is distinct from prior_identity_unlisted then
    raise exception 'placement verified' using errcode = '22023';
  end if;

  -- An existing row is updated in place: an INSERT's proposed row is checked
  -- against the CHECKs before ON CONFLICT, so a verified identity-only row
  -- dropping its parent would fail organization_catalog_placements_something_placed.
  if prior_status is not null then
    update private.organization_catalog_placements
       set parent_catalog_key = parent_key,
           unlisted_parent_name = parent_name,
           unlisted_parent_state = parent_state,
           identity_unlisted = identity_only,
           updated_at = pg_catalog.now()
     where organization_id = org;
  else
    insert into private.organization_catalog_placements as p (
      organization_id, parent_catalog_key, unlisted_parent_name, unlisted_parent_state,
      identity_unlisted, verification_status, placed_at, updated_at
    ) values (
      org, parent_key, parent_name, parent_state, identity_only, 'self_reported',
      pg_catalog.now(), pg_catalog.now()
    )
    on conflict (organization_id) do update
      set parent_catalog_key = excluded.parent_catalog_key,
          unlisted_parent_name = excluded.unlisted_parent_name,
          unlisted_parent_state = excluded.unlisted_parent_state,
          identity_unlisted = excluded.identity_unlisted,
          updated_at = pg_catalog.now();
  end if;

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    org, 'administration', 'organization_catalog_placement_changed', 'update',
    (select auth.uid()), 'organization', org::text, p_idempotency_key,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'entityType', case when parent_key is not null then 'catalog_organization' else 'unlisted' end,
      'entityId', parent_key,
      'fromStatus', coalesce(prior_status, 'unset'),
      'toStatus', coalesce(prior_status, 'self_reported'),
      'reasonCode', case when parent_key is not null or parent_name is not null then 'parent_set'
                         when identity_only then 'identity_unlisted'
                         else 'parent_cleared' end
    ))
  );

  return private.organization_catalog_placement_state(org);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_organization_coordination_record(p_kind text, p_title text, p_summary text DEFAULT ''::text, p_visibility text DEFAULT 'staff'::text, p_partner_organization_id uuid DEFAULT NULL::uuid, p_parent_id uuid DEFAULT NULL::uuid, p_chapter_id text DEFAULT NULL::text, p_config jsonb DEFAULT '{}'::jsonb, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_member_organization();
  created public.organization_coordination_records%rowtype;
  parent_item public.organization_coordination_records%rowtype;
  resolved_partner uuid := p_partner_organization_id;
  handshake_id uuid;
  initial_status text := 'draft';
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
     or not private.organization_coordination_is_staff(organization) then
    raise exception 'organization staff role required' using errcode = '42501';
  end if;
  if p_kind not in (
    'mission', 'mission_objective', 'network_link', 'network_conversation',
    'network_request', 'network_export_schedule', 'handshake_workspace_item',
    'coalition', 'coalition_campaign', 'coalition_work_item', 'merger_plan',
    'microsite_page', 'coverage_schedule', 'coverage_override', 'committee',
    'mobilization_campaign', 'mobilization_cohort'
  ) then
    raise exception 'unsupported coordination record kind' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(coalesce(p_config, '{}'::jsonb)) <> 'object'
     or pg_catalog.octet_length(coalesce(p_config, '{}'::jsonb)::text) > 12000 then
    raise exception 'coordination config unavailable' using errcode = '22023';
  end if;
  if p_parent_id is not null then
    select * into parent_item
    from public.organization_coordination_records r
    where r.id = p_parent_id;
    if not found or not private.organization_coordination_can_read(parent_item.id) then
      raise exception 'coordination parent unavailable' using errcode = '22023';
    end if;
    if resolved_partner is null then
      resolved_partner := case
        when parent_item.organization_id = organization then parent_item.partner_organization_id
        else parent_item.organization_id
      end;
    end if;
  end if;
  -- An unverified organization cannot take a partner (its boundary trigger
  -- refuses the insert too); this refuses before the partner is looked at, so
  -- the answer is the same for every partner id.
  if resolved_partner is not null and not private.organization_clears_signup_boundary(organization) then
    raise exception 'organization verification required' using errcode = '42501';
  end if;
  if resolved_partner is not null and (
    resolved_partner = organization
    or not exists (
      select 1 from public.organizations o
      where o.id = resolved_partner and o.status = 'active'
    )
    or not coalesce(
      private.organization_network_can_discover(resolved_partner)
      -- The owner or partner of a coordination record the caller may read (a
      -- parent, or a coalition it joined as an accepted participant) is
      -- already known to it, whether named or taken from a parent.
      or exists (
        select 1 from public.organization_coordination_records readable
        where (readable.organization_id = resolved_partner or readable.partner_organization_id = resolved_partner)
          and private.organization_coordination_can_read(readable.id)
      )
      or exists (
        select 1 from public.organization_coordination_records known
        where (known.organization_id = organization and known.partner_organization_id = resolved_partner)
           or (known.organization_id = resolved_partner and known.partner_organization_id = organization)
      )
      -- #8775: an organization that accepted a coordination record this
      -- organization owns (an active participant row, such as a coalition it
      -- joined) is known to the owner, as the owner is known to it. Invited,
      -- declined and revoked rows do not count.
      or exists (
        select 1
        from public.organization_coordination_records owned
        join public.organization_coordination_organization_participants accepted
          on accepted.record_id = owned.id
        where owned.organization_id = organization
          and accepted.organization_id = resolved_partner
          and accepted.status = 'active'
      ),
      false
    )
  ) then
    raise exception 'partner organization unavailable' using errcode = '22023';
  end if;
  if p_chapter_id is not null and not exists (
    select 1 from public.chapters c
    where c.id = p_chapter_id and c.organization_id = organization
  ) then
    raise exception 'chapter unavailable' using errcode = '22023';
  end if;
  if p_kind in ('network_link', 'merger_plan') and resolved_partner is null then
    raise exception 'partner organization required' using errcode = '22023';
  end if;
  if p_kind = 'microsite_page' and p_chapter_id is null then
    raise exception 'chapter required for microsite page' using errcode = '22023';
  end if;
  if p_kind = 'handshake_workspace_item' then
    begin
      handshake_id := nullif(p_config ->> 'handshakeId', '')::uuid;
    exception when invalid_text_representation then
      handshake_id := null;
    end;
    if handshake_id is null or not exists (
      select 1
      from public.chapter_handshakes h
      join public.chapters c on c.id in (h.chapter_id, h.receiving_chapter_id)
      where h.id = handshake_id and h.status = 'active'
        and c.organization_id = organization
    ) then
      raise exception 'active chapter handshake required' using errcode = '22023';
    end if;
  end if;
  if p_kind in ('mission', 'coalition', 'committee', 'mobilization_campaign') then
    initial_status := 'active';
  elsif p_kind in ('network_link', 'merger_plan') then
    initial_status := 'requested';
  elsif p_kind = 'microsite_page' then
    initial_status := 'draft';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_coordination_records used
    where used.idempotency_key = p_idempotency_key and used.organization_id = organization) then
    p_idempotency_key := private.scoped_operation_key('coordination-record', organization::text, p_idempotency_key, organization, null);
  end if;

  insert into public.organization_coordination_records (
    organization_id, partner_organization_id, chapter_id, parent_id, kind,
    title, summary, status, visibility, config, created_by, idempotency_key
  ) values (
    organization, resolved_partner, p_chapter_id, p_parent_id, p_kind,
    pg_catalog.btrim(p_title), coalesce(p_summary, ''), initial_status,
    p_visibility, coalesce(p_config, '{}'::jsonb), caller, p_idempotency_key
  )
  on conflict (idempotency_key) do update set idempotency_key = excluded.idempotency_key
  where public.organization_coordination_records.organization_id = organization
  returning * into created;

  if created.organization_id <> organization then
    raise exception 'idempotency key unavailable' using errcode = '42501';
  end if;

  insert into public.organization_coordination_organization_participants (
    record_id, organization_id, role, status, invited_by, responded_by
  ) values (created.id, organization, 'owner', 'active', caller, caller)
  on conflict (record_id, organization_id) do nothing;

  if created.partner_organization_id is not null then
    insert into public.organization_coordination_organization_participants (
      record_id, organization_id, role, status, invited_by
    ) values (created.id, created.partner_organization_id, 'partner', 'invited', caller)
    on conflict (record_id, organization_id) do nothing;
  end if;

  if p_parent_id is not null then
    insert into public.organization_coordination_organization_participants (
      record_id, organization_id, role, status, invited_by, responded_by
    )
    select created.id, participant.organization_id,
      case when participant.organization_id = organization then 'owner' else 'member' end,
      participant.status, caller,
      case when participant.status = 'active' then caller else null end
    from public.organization_coordination_organization_participants participant
    where participant.record_id = p_parent_id
      and participant.status in ('active', 'invited')
    on conflict (record_id, organization_id) do nothing;
  end if;

  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type, to_status,
    metadata, idempotency_key
  ) values (
    created.id, organization, caller, 'record_created', created.status,
    pg_catalog.jsonb_build_object('kind', created.kind),
    extensions.gen_random_uuid()
  );

  return pg_catalog.jsonb_build_object(
    'id', created.id, 'kind', created.kind, 'status', created.status,
    'organizationId', created.organization_id
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.transition_organization_coordination_record(p_record_id uuid, p_transition text, p_config jsonb DEFAULT '{}'::jsonb, p_points integer DEFAULT 0, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_member_organization();
  item public.organization_coordination_records%rowtype;
  prior_event public.organization_coordination_events%rowtype;
  next_status text;
  awarded_points integer := 0;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  select * into item
  from public.organization_coordination_records record
  where record.id = p_record_id
  for update;
  if not found or not private.organization_coordination_can_read(item.id) then
    raise exception 'coordination record unavailable' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_coordination_events used
    where used.idempotency_key = p_idempotency_key and used.organization_id = organization and used.actor_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('coordination-transition', organization::text || ':' || caller::text, p_idempotency_key, organization, caller);
  end if;

  select * into prior_event
  from public.organization_coordination_events event
  where event.idempotency_key = p_idempotency_key
    and event.organization_id = organization and event.actor_user_id = caller;
  if found then
    if prior_event.record_id <> item.id or prior_event.actor_user_id is distinct from caller then
      raise exception 'idempotency key unavailable' using errcode = '42501';
    end if;
    return pg_catalog.jsonb_build_object(
      'transitioned', false, 'replayed', true,
      'recordId', item.id, 'status', prior_event.to_status
    );
  end if;

  if p_transition = 'complete_objective' then
    if item.kind <> 'mission_objective' or item.status <> 'active'
      or item.parent_id is null then
      raise exception 'active mission objective required' using errcode = '22023';
    end if;
    if exists (
      select 1
      from public.organization_coordination_events event
      where event.record_id = item.id
        and event.actor_user_id = caller
        and event.event_type = 'complete_objective'
    ) then
      return pg_catalog.jsonb_build_object(
        'transitioned', false, 'alreadyCompleted', true,
        'recordId', item.id, 'status', item.status, 'pointsAwarded', 0
      );
    end if;
    begin
      awarded_points := (item.config ->> 'points')::integer;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'mission objective points unavailable' using errcode = '23514';
    end;
    if awarded_points not between 1 and 1000 then
      raise exception 'mission objective points unavailable' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from public.organization_coordination_user_participants participant
      where participant.record_id = item.parent_id
        and participant.organization_id = organization
        and participant.user_id = caller
        and participant.status in ('active', 'completed')
    ) then
      raise exception 'mission participation required' using errcode = '42501';
    end if;
    insert into public.organization_coordination_events (
      record_id, organization_id, actor_user_id, event_type, from_status,
      to_status, points_delta, metadata, idempotency_key
    ) values (
      item.id, organization, caller, 'complete_objective', item.status,
      item.status, awarded_points, coalesce(p_config, '{}'::jsonb),
      p_idempotency_key
    );
    update public.organization_coordination_user_participants
    set points = least(points + awarded_points, 1000000),
        updated_at = pg_catalog.clock_timestamp()
    where record_id = item.parent_id
      and organization_id = organization and user_id = caller
      and status in ('active', 'completed');
    return pg_catalog.jsonb_build_object(
      'transitioned', true, 'recordId', item.id, 'status', item.status,
      'pointsAwarded', awarded_points
    );
  end if;

  if not private.organization_coordination_is_staff(organization) then
    raise exception 'organization staff role required' using errcode = '42501';
  end if;
  if item.organization_id <> organization then
    raise exception 'coordination record owner role required' using errcode = '42501';
  end if;
  if item.kind = 'coalition_work_item' then
    raise exception 'coalition decision approval required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(coalesce(p_config, '{}'::jsonb)) <> 'object'
    or pg_catalog.octet_length(coalesce(p_config, '{}'::jsonb)::text) > 12000 then
    raise exception 'coordination config unavailable' using errcode = '22023';
  end if;

  next_status := case p_transition
    when 'activate' then 'active'
    when 'pause' then 'paused'
    when 'complete' then 'completed'
    when 'decline' then 'declined'
    when 'close' then 'closed'
    when 'request_operator' then 'pending_operator'
    when 'publish' then 'active'
    else null
  end;
  if next_status is null
    or (p_transition = 'activate' and item.status not in ('draft', 'paused'))
    or (p_transition = 'pause' and item.status <> 'active')
    or (p_transition = 'complete' and item.status not in ('active', 'paused'))
    or (p_transition = 'decline' and item.status not in ('requested', 'invited'))
    or (p_transition = 'close' and item.status not in ('active', 'paused', 'completed', 'declined', 'failed'))
    or (p_transition = 'request_operator' and (item.kind <> 'merger_plan' or item.status not in ('active', 'paused')))
    or (p_transition = 'publish' and (item.kind <> 'microsite_page' or item.status not in ('draft', 'paused'))) then
    raise exception 'coordination transition unavailable' using errcode = '22023';
  end if;

  update public.organization_coordination_records
  set status = next_status,
      config = config || coalesce(p_config, '{}'::jsonb),
      updated_at = pg_catalog.clock_timestamp()
  where id = item.id;
  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type, from_status,
    to_status, points_delta, metadata, idempotency_key
  ) values (
    item.id, organization, caller, p_transition, item.status, next_status,
    0, coalesce(p_config, '{}'::jsonb), p_idempotency_key
  );
  return pg_catalog.jsonb_build_object(
    'transitioned', true, 'recordId', item.id, 'status', next_status
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.vouch_for_organization_claims(p_selected_hat text, p_expected_organization_id uuid, p_claim_ids uuid[], p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  voucher_key text;
  replay record;
  claim private.organization_claims%rowtype;
  relationship text;
  claim_id uuid;
  approved jsonb;
  first_event boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_selected_hat is distinct from 'admin'
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- A banned or deleted account, or an organization that is no longer
  -- active, never acts as a verifier.
  if exists (
       select 1 from auth.users as u
        where u.id = (select auth.uid())
          and (u.deleted_at is not null or u.banned_until > pg_catalog.now()))
     or not exists (
       select 1 from public.organizations as o
        where o.id = org and o.status = 'active') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- Vouching changes another tenant's trust, so it needs aal2 even where the
  -- organization has switched staff MFA off, and an enrolled verified factor
  -- where its policy requires staff MFA.
  if coalesce((select auth.jwt() ->> 'aal'), '') <> 'aal2'
     or (private.staff_mfa_required(org) and not private.has_second_factor((select auth.uid()))) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from private.catalog_review_events used
    where used.idempotency_key = p_idempotency_key and used.actor_user_id = (select auth.uid()) and exists (
      select 1 from private.organization_claims own_claim
      where own_claim.id = used.claim_id and own_claim.vouching_organization_id = org)) then
    p_idempotency_key := private.scoped_operation_key('catalog-vouch', org::text || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  select e.actor_user_id, e.event_type, e.claim_id into replay
    from private.catalog_review_events as e
   where e.idempotency_key = p_idempotency_key and e.actor_user_id = (select auth.uid())
     and exists (select 1 from private.organization_claims own_claim
       where own_claim.id = e.claim_id and own_claim.vouching_organization_id = org);
  if found then
    -- The key is stored on the lowest claim id of the first call, and a
    -- replay must name the same claims, all vouched by this organization.
    if replay.actor_user_id is distinct from (select auth.uid()) or replay.event_type <> 'claim_vouched'
       or replay.claim_id is distinct from (
            select x from pg_catalog.unnest(p_claim_ids) as x order by x limit 1)
       or exists (
            select 1 from pg_catalog.unnest(p_claim_ids) as x
             where not exists (
               select 1 from private.organization_claims as c
                where c.id = x and c.vouching_organization_id = org)) then
      raise exception 'idempotency key reused' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('approved', coalesce((
      select pg_catalog.jsonb_agg(c.id order by c.id)
        from private.organization_claims as c
       where c.id = any (p_claim_ids) and c.vouching_organization_id = org and c.status = 'approved'
    ), '[]'::jsonb), 'idempotent', true);
  end if;

  if p_claim_ids is null
     or pg_catalog.cardinality(p_claim_ids) not between 1 and 50
     or array_position(p_claim_ids, null) is not null
     or (select pg_catalog.count(distinct x) from pg_catalog.unnest(p_claim_ids) as x) <> pg_catalog.cardinality(p_claim_ids) then
    raise exception 'claims invalid' using errcode = '22023';
  end if;

  -- Only an organization verified other than by a sister's handshake may
  -- vouch, so a handshake never chains into further handshakes.
  select p.identity_catalog_key into voucher_key
    from private.organization_catalog_placements as p
    join private.organization_claims as verified_by on verified_by.id = p.verified_claim_id
    join private.catalog_organizations as own_listing on own_listing.catalog_key = p.identity_catalog_key
   where p.organization_id = org
     and p.verified_at is not null
     and verified_by.verifier_kind is distinct from 'sibling_organization'
     and own_listing.retired_release_id is null
     and own_listing.duplicate_of is null;
  if voucher_key is null then
    raise exception 'verified catalog identity required' using errcode = '42501';
  end if;

  approved := '[]'::jsonb;
  first_event := true;
  foreach claim_id in array (select pg_catalog.array_agg(x order by x) from pg_catalog.unnest(p_claim_ids) as x) loop
    select * into claim from private.organization_claims as c where c.id = claim_id;
    if not found then
      raise exception 'claim not vouchable' using errcode = '22023';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('union-catalog-claim-target:' || coalesce(claim.catalog_key, 'unlisted'), 509));
    if claim.organization_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('union-catalog-claim-org:' || claim.organization_id::text, 509));
    end if;
    select * into claim from private.organization_claims as c where c.id = claim_id for update;

    -- Not the voucher's own organization, not a claim the vouching admin
    -- filed or belongs to (a handshake needs two parties), and still an
    -- active, unverified organization.
    if claim.status <> 'under_review'
       or claim.organization_id is null
       or claim.organization_id = org
       or claim.claimant_user_id is not distinct from (select auth.uid())
       or exists (
         select 1 from public.organization_memberships as m
          where m.organization_id = claim.organization_id
            and m.user_id = (select auth.uid())
            and m.status = 'active')
       or not exists (
         select 1 from public.organizations as o
          where o.id = claim.organization_id and o.status = 'active')
       or exists (
         select 1 from private.organization_catalog_placements as p
          where p.organization_id = claim.organization_id
            and p.verified_at is not null) then
      raise exception 'claim not vouchable' using errcode = '22023';
    end if;
    -- The listing must still be active and outside an election window, as
    -- for the other rungs.
    if claim.catalog_key is not null and (
         not exists (
           select 1 from private.catalog_organizations as o
            where o.catalog_key = claim.catalog_key
              and o.retired_release_id is null
              and o.duplicate_of is null)
         or coalesce((private.catalog_claim_domain_signals(claim.id) ->> 'electionWindow')::boolean, false)) then
      raise exception 'claim not vouchable' using errcode = '22023';
    end if;
    if claim.catalog_key is not null and (
         exists (
           select 1 from private.organization_catalog_placements as p
            where p.identity_catalog_key = claim.catalog_key)
         or exists (
           select 1 from private.organization_claims as other
            where other.catalog_key = claim.catalog_key
              and other.id <> claim.id
              and (other.status in ('under_review', 'held')
                   or (other.status = 'approved' and other.organization_id is not null)))) then
      raise exception 'claim not vouchable' using errcode = '22023';
    end if;
    relationship := private.organization_claim_vouch_relationship(claim.id, voucher_key);
    if relationship is null then
      raise exception 'claim not vouchable' using errcode = '22023';
    end if;

    update private.organization_claims
       set status = 'approved',
           hold_reason = null,
           verification_method = case when relationship = 'parent' then 'parent_body_confirmation' else 'sibling_handshake' end,
           verifier_kind = case when relationship = 'parent' then 'parent_organization' else 'sibling_organization' end,
           vouching_organization_id = org,
           reviewed_by = (select auth.uid()),
           reviewed_at = pg_catalog.now(),
           closed_at = pg_catalog.now(),
           updated_at = pg_catalog.now()
     where id = claim.id;
    insert into private.catalog_review_events (
      event_type, actor_kind, actor_user_id, subject_kind, claim_id, organization_id, metadata, idempotency_key
    ) values (
      'claim_vouched', 'organization_admin', (select auth.uid()), 'claim', claim.id, claim.organization_id,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'catalogKey', claim.catalog_key, 'fromStatus', 'under_review', 'toStatus', 'approved',
        'method', case when relationship = 'parent' then 'parent_body_confirmation' else 'sibling_handshake' end,
        'verifierKind', case when relationship = 'parent' then 'parent_organization' else 'sibling_organization' end,
        'relationship', relationship, 'autoApproved', false)),
      case when first_event then p_idempotency_key else extensions.gen_random_uuid() end
    );
    first_event := false;

    perform private.organization_claim_verify_placement(claim.id, 'organization_admin', (select auth.uid()));

    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org, 'administration', 'organization_catalog_claim_vouched', 'update',
      (select auth.uid()), 'organization', org::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'organizationId', org,
        'entityType', 'catalog_organization',
        'entityId', coalesce(claim.catalog_key, 'unlisted'),
        'fromStatus', 'under_review',
        'toStatus', 'approved',
        'reasonCode', relationship
      )
    );
    approved := approved || pg_catalog.to_jsonb(claim.id);
  end loop;

  return pg_catalog.jsonb_build_object('approved', approved, 'idempotent', false);
end;
$function$;


-- Chapter-scoped operation keys

CREATE OR REPLACE FUNCTION public.respond_chapter_handshake(p_handshake_id uuid, p_decision text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  item public.chapter_handshakes%rowtype;
  prior_event public.chapter_handshake_events%rowtype;
  next_status text;
begin
  if caller is null or chapter is null
     or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_decision not in ('accept','decline') or p_idempotency_key is null then
    raise exception 'invalid response' using errcode = '22023';
  end if;
  select * into item from public.chapter_handshakes where id = p_handshake_id for update;
  if not found or item.receiving_chapter_id <> chapter then
    raise exception 'request unavailable' using errcode = '42501';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events
  where idempotency_key = p_idempotency_key and actor = caller and actor_chapter_id = chapter;
  if found then
    if prior_event.handshake_id <> item.id or prior_event.actor <> caller
       or prior_event.transition <> (case when p_decision = 'accept' then 'accepted' else 'declined' end) then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.to_jsonb(item);
  end if;
  if item.status <> 'requested' then raise exception 'request already resolved' using errcode = '22023'; end if;
  next_status := case when p_decision = 'accept' then 'accepted' else 'declined' end;
  update public.chapter_handshakes
  set status = next_status,
      receiver_signed_by = case when p_decision = 'accept' then caller else null end,
      receiver_signed_at = case when p_decision = 'accept' then pg_catalog.clock_timestamp() else null end,
      countersigned_by = case when p_decision = 'accept' then caller else null end,
      countersigned_at = case when p_decision = 'accept' then pg_catalog.clock_timestamp() else null end
  where id = item.id returning * into item;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status)
  values (item.id, p_idempotency_key, caller, chapter,
    case when p_decision = 'accept' then 'accepted' else 'declined' end,
    'requested', next_status);
  perform private.notify_handshake_staff(item.chapter_id,
    case when p_decision = 'accept' then 'Partnership request accepted' else 'Partnership request declined' end,
    case when p_decision = 'accept'
      then 'The receiving chapter accepted. An authorized requester must countersign before activation.'
      else 'The receiving chapter declined the request.' end);
  return pg_catalog.to_jsonb(item);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.countersign_chapter_handshake(p_handshake_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  item public.chapter_handshakes%rowtype;
  prior_event public.chapter_handshake_events%rowtype;
begin
  if caller is null or chapter is null
     or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  select * into item from public.chapter_handshakes where id = p_handshake_id for update;
  if not found or item.chapter_id <> chapter then raise exception 'request unavailable' using errcode = '42501'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events
  where idempotency_key = p_idempotency_key and actor = caller and actor_chapter_id = chapter;
  if found then
    if prior_event.handshake_id <> item.id or prior_event.actor <> caller
       or prior_event.transition <> 'activated' then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.to_jsonb(item);
  end if;
  if item.status <> 'accepted' or item.receiver_signed_by is null then
    raise exception 'receiving signature required' using errcode = '22023';
  end if;
  update public.chapter_handshakes
  set requester_signed_by = caller, requester_signed_at = pg_catalog.clock_timestamp(), status = 'active'
  where id = item.id returning * into item;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status)
  values (item.id, p_idempotency_key, caller, chapter, 'activated', 'accepted', 'active');
  perform private.notify_handshake_staff(item.receiving_chapter_id, 'Partnership request activated',
    'Both chapters countersigned. Only the approved data scope is now available.');
  return pg_catalog.to_jsonb(item);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.close_chapter_handshake(p_handshake_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  item public.chapter_handshakes%rowtype;
  previous_status text;
  prior_event public.chapter_handshake_events%rowtype;
begin
  if p_idempotency_key is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  select * into item from public.chapter_handshakes where id = p_handshake_id for update;
  if caller is null or not found
     or (chapter is distinct from item.chapter_id and chapter is distinct from item.receiving_chapter_id)
     or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp']) then
    raise exception 'request unavailable' using errcode = '42501';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events
  where idempotency_key = p_idempotency_key and actor = caller and actor_chapter_id = chapter;
  if found then
    if prior_event.handshake_id <> item.id or prior_event.actor <> caller
       or prior_event.transition <> 'closed' then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.to_jsonb(item);
  end if;
  if item.status not in ('requested','accepted','active') then
    raise exception 'request cannot be closed' using errcode = '22023';
  end if;
  previous_status := item.status;
  update public.chapter_handshakes set status = 'closed' where id = item.id returning * into item;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status)
  values (item.id, p_idempotency_key, caller, chapter, 'closed', previous_status, 'closed');
  perform private.notify_handshake_staff(
    case when chapter = item.chapter_id then item.receiving_chapter_id else item.chapter_id end,
    'Partnership request closed', 'The other participating chapter closed this request.');
  return pg_catalog.to_jsonb(item);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.share_chapter_handshake_document(p_handshake_id uuid, p_document_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  item public.chapter_handshakes%rowtype;
  prior_event public.chapter_handshake_events%rowtype;
begin
  if p_idempotency_key is null then raise exception 'idempotency key required' using errcode = '22023'; end if;
  select * into item from public.chapter_handshakes where id = p_handshake_id for update;
  if caller is null or not found or item.status <> 'active' or item.data_scope <> 'docs_only'
     or (chapter is distinct from item.chapter_id and chapter is distinct from item.receiving_chapter_id)
     or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp'])
     or not exists (
       select 1 from public.chapter_documents d
       where d.id = p_document_id and d.chapter_id = chapter and d.status = 'published'
         and private.chapter_document_container_allows(d.chapter_id, d.access_unit_id, d.access_committee_id)
         and private.unit_staff_capability_allows(d.chapter_id, d.access_unit_id, 'documents')
     ) then
    raise exception 'document exchange unavailable' using errcode = '42501';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events
  where idempotency_key = p_idempotency_key and actor = caller and actor_chapter_id = chapter;
  if found then
    if prior_event.handshake_id <> item.id or prior_event.actor <> caller
       or prior_event.transition <> 'document_shared'
       or prior_event.detail ->> 'documentId' is distinct from p_document_id::text then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('shared', true, 'handshakeId', item.id, 'documentId', p_document_id);
  end if;
  insert into public.chapter_handshake_documents (handshake_id, document_id, shared_by)
  values (item.id, p_document_id, caller) on conflict do nothing;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status,
     detail)
  values (item.id, p_idempotency_key, caller, chapter, 'document_shared', 'active', 'active',
    pg_catalog.jsonb_build_object('documentId', p_document_id));
  return pg_catalog.jsonb_build_object('shared', true, 'handshakeId', item.id, 'documentId', p_document_id);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_chapter_handshake(p_partner_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  chapter text := private.current_member_chapter();
  receiving text;
  created public.chapter_handshakes%rowtype;
  prior_event public.chapter_handshake_events%rowtype;
  caller_organization uuid;
begin
  if caller is null or chapter is null
     or not private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title,''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose,''))) not between 1 and 4000
     or p_data_scope not in ('docs_only','no_member_data','aggregate_only') then
    raise exception 'invalid request' using errcode = '22023';
  end if;
  -- An unverified self-created organization cannot hand-shake, so it gets
  -- the not-onboarded answer before any registry binding is read: the answer
  -- never depends on whether the partner has a verified binding. A legacy
  -- chapter with no organization keeps its previous behaviour.
  caller_organization := private.current_member_organization();
  if caller_organization is not null
     and not private.organization_clears_signup_boundary(caller_organization) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  select b.chapter_id into receiving
  from public.chapter_union_org_bindings b
  where b.union_org_id = p_partner_org_id and b.status = 'verified'
    and private.catalog_registry_identity_visible(p_partner_org_id)
    and exists (select 1 from public.chapters c where c.id = b.chapter_id
      and (c.organization_id = caller_organization
        or private.organization_visible_in_directory(c.organization_id)
        or (c.organization_id is null and not exists (select 1 from private.bot_production_marks m
          where m.kind = 'chapter' and m.record_id = c.id))));
  if receiving is null or receiving = chapter then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.chapter_handshake_events used
    where used.idempotency_key = p_idempotency_key and used.actor = caller and used.actor_chapter_id = chapter) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake', chapter || ':' || caller::text, p_idempotency_key, (select c.organization_id from public.chapters c where c.id=chapter), caller);
  end if;

  select * into prior_event from public.chapter_handshake_events e
  where e.idempotency_key = p_idempotency_key and e.actor = caller and e.actor_chapter_id = chapter;
  if found then
    select h.* into created from public.chapter_handshakes h
    where h.id = prior_event.handshake_id;
    if prior_event.transition <> 'requested' or prior_event.actor <> caller
       or created.chapter_id <> chapter or created.receiving_chapter_id <> receiving
       or created.partner_org_id <> p_partner_org_id
       or created.title <> pg_catalog.btrim(p_title)
       or created.purpose <> pg_catalog.btrim(p_purpose)
       or created.data_scope <> p_data_scope then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.to_jsonb(created);
  end if;
  insert into public.chapter_handshakes
    (chapter_id, receiving_chapter_id, partner_org_id, title, purpose, data_scope,
     status, requested_by, requested_at)
  values (chapter, receiving, p_partner_org_id, pg_catalog.btrim(p_title),
    pg_catalog.btrim(p_purpose), p_data_scope, 'requested', caller, pg_catalog.clock_timestamp())
  returning * into created;
  insert into public.chapter_handshake_events
    (handshake_id, idempotency_key, actor, actor_chapter_id, transition, from_status, to_status)
  values (created.id, p_idempotency_key, caller, chapter, 'requested', 'draft', 'requested');
  perform private.notify_handshake_staff(receiving, 'Partnership request received',
    'An authorized chapter sent a two-sided partnership request for review.');
  return pg_catalog.to_jsonb(created);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_chapter_handshake_offer(p_selected_hat text, p_chapter_id text, p_union_org_id text, p_title text, p_purpose text, p_data_scope text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope jsonb;
  org uuid;
  chapter text;
  office text;
  created private.chapter_handshake_offers%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  office := nullif(pg_catalog.btrim(coalesce(p_union_org_id, '')), '');
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  scope := private.partner_offer_chapter(p_selected_hat, p_chapter_id, array['advisor','admin','vp'], true);
  org := (scope ->> 'organization')::uuid;
  chapter := scope ->> 'chapter';
  if p_idempotency_key is null or office is null
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 4000
     or p_data_scope is null or p_data_scope not in ('docs_only', 'no_member_data', 'aggregate_only') then
    raise exception 'invalid offer' using errcode = '22023';
  end if;
  -- The same onboarding rule as a two-sided handshake request.
  if not private.organization_clears_signup_boundary(org) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from private.chapter_handshake_offers used
    where used.idempotency_key = p_idempotency_key and used.organization_id = org and used.chapter_id = chapter and used.created_by = (select auth.uid())) then
    p_idempotency_key := private.scoped_operation_key('chapter-handshake-offer', org::text || ':' || chapter || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-handshake-offer:' || chapter, 509672));
  select * into created from private.chapter_handshake_offers o where o.idempotency_key = p_idempotency_key and o.organization_id = org
    and o.chapter_id = chapter and o.created_by = (select auth.uid());
  if found then
    if created.chapter_id <> chapter or created.union_org_id <> office or created.created_by is distinct from (select auth.uid())
       or created.title <> pg_catalog.btrim(p_title) or created.purpose <> pg_catalog.btrim(p_purpose)
       or created.data_scope <> p_data_scope then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', created.id, 'status', created.status, 'expiresAt', created.expires_at, 'idempotent', true);
  end if;
  if not private.partner_office_offerable(office) then
    raise exception 'office unavailable or already on the platform' using errcode = '22023';
  end if;
  -- An expired open offer no longer holds its slot.
  update private.chapter_handshake_offers set status = 'withdrawn', withdrawn_at = pg_catalog.now()
  where chapter_id = chapter and status = 'open' and expires_at <= pg_catalog.now();
  if exists (select 1 from private.chapter_handshake_offers o where o.chapter_id = chapter and o.union_org_id = office and o.status = 'open') then
    raise exception 'an open offer to this office already exists' using errcode = '23505';
  end if;
  if (select pg_catalog.count(*) from private.chapter_handshake_offers o where o.chapter_id = chapter and o.status = 'open') >= 10 then
    raise exception 'open offer limit reached' using errcode = '22023';
  end if;
  insert into private.chapter_handshake_offers
    (organization_id, chapter_id, union_org_id, title, purpose, data_scope, expires_at, idempotency_key, created_by)
  values (org, chapter, office, pg_catalog.btrim(p_title), pg_catalog.btrim(p_purpose), p_data_scope,
    pg_catalog.now() + interval '90 days', p_idempotency_key, (select auth.uid()))
  returning * into created;
  perform private.chapter_connection_audit(org, chapter, 'chapter_handshake_offer_created',
    pg_catalog.jsonb_build_object('entityType', 'chapter_handshake_offer', 'entityId', created.id, 'sourceKind', 'union_org', 'sourceId', office));
  return pg_catalog.jsonb_build_object('id', created.id, 'status', created.status, 'expiresAt', created.expires_at, 'idempotent', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_partner_founder_invitation(p_selected_hat text, p_chapter_id text, p_union_org_id text, p_offer_id uuid, p_contact_name text, p_contact_email text, p_locale text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope jsonb;
  org uuid;
  chapter text;
  office text;
  clean_name text;
  clean_email text;
  created private.chapter_partner_invitation_requests%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  office := nullif(pg_catalog.btrim(coalesce(p_union_org_id, '')), '');
  clean_name := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_contact_name, ''), '[[:space:]]+', ' ', 'g'));
  clean_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p_contact_email, '')));
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  scope := private.partner_offer_chapter(p_selected_hat, p_chapter_id, array['advisor','admin','vp'], true);
  org := (scope ->> 'organization')::uuid;
  chapter := scope ->> 'chapter';
  if p_idempotency_key is null or office is null or p_locale is null or p_locale not in ('en', 'es')
     or pg_catalog.char_length(clean_name) not between 2 and 120 or clean_name ~ '[[:cntrl:]<>]'
     or pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;
  if not private.organization_clears_signup_boundary(org) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from private.chapter_partner_invitation_requests used
    where used.idempotency_key = p_idempotency_key and used.organization_id = org and used.chapter_id = chapter and used.created_by = (select auth.uid())) then
    p_idempotency_key := private.scoped_operation_key('chapter-partner-invitation', org::text || ':' || chapter || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-partner-invitation:' || chapter, 509672));
  select * into created from private.chapter_partner_invitation_requests r where r.idempotency_key = p_idempotency_key and r.organization_id = org
    and r.chapter_id = chapter and r.created_by = (select auth.uid());
  if found then
    if created.chapter_id <> chapter or created.union_org_id <> office or created.created_by is distinct from (select auth.uid()) then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', created.id, 'status', created.status, 'idempotent', true);
  end if;
  if not private.partner_office_offerable(office) then
    raise exception 'office unavailable or already on the platform' using errcode = '22023';
  end if;
  if p_offer_id is not null and not exists (select 1 from private.chapter_handshake_offers o
      where o.id = p_offer_id and o.chapter_id = chapter and o.union_org_id = office and o.status = 'open') then
    raise exception 'offer unavailable' using errcode = '22023';
  end if;
  if exists (select 1 from private.chapter_partner_invitation_requests r
      where r.chapter_id = chapter and r.union_org_id = office and r.status = 'pending') then
    raise exception 'an invitation to this office is already waiting' using errcode = '23505';
  end if;
  if (select pg_catalog.count(*) from private.chapter_partner_invitation_requests r where r.chapter_id = chapter and r.status = 'pending') >= 5 then
    raise exception 'pending invitation limit reached' using errcode = '22023';
  end if;
  insert into private.chapter_partner_invitation_requests
    (organization_id, chapter_id, union_org_id, offer_id, contact_name, contact_email, locale, idempotency_key, created_by)
  values (org, chapter, office, p_offer_id, clean_name, clean_email, p_locale, p_idempotency_key, (select auth.uid()))
  returning * into created;
  perform private.chapter_connection_audit(org, chapter, 'chapter_partner_invitation_requested',
    pg_catalog.jsonb_build_object('entityType', 'chapter_partner_invitation_request', 'entityId', created.id, 'sourceKind', 'union_org', 'sourceId', office));
  return pg_catalog.jsonb_build_object('id', created.id, 'status', created.status, 'idempotent', false);
end;
$function$;


-- Member support keys and caller-supplied object identifiers

CREATE OR REPLACE FUNCTION public.create_member_mentorship_pair(p_mentor_user_id uuid, p_mentee_user_id uuid, p_started_on date, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); row_out record;
begin
  if not private.member_support_is_staff(org) then raise exception 'staff role and MFA required' using errcode = '42501'; end if;
  if p_mentor_user_id is null or p_mentee_user_id is null or p_mentor_user_id = p_mentee_user_id then raise exception 'mentor and mentee must be different members' using errcode = '22023'; end if;
  if (select pg_catalog.count(*) from public.organization_memberships m where m.organization_id = org and m.user_id in (p_mentor_user_id, p_mentee_user_id) and m.status = 'active') <> 2 then raise exception 'both participants require active organization membership' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_mentorship_pairs used
    where used.id = p_idempotency_key and used.organization_id = org) then
    p_idempotency_key := private.scoped_operation_key('mentorship-pair', org::text, p_idempotency_key, org, null);
  end if;

  insert into public.member_mentorship_pairs (
    id, organization_id, mentor_user_id, mentee_user_id, started_on, created_by
  ) values (p_idempotency_key, org, p_mentor_user_id, p_mentee_user_id, coalesce(p_started_on, (select private.local_day(private.record_time_zone(org, null, null)))), (select auth.uid()))
  on conflict (id) do nothing;
  select id, status, started_on into row_out from public.member_mentorship_pairs
  where id = p_idempotency_key and organization_id = org;
  if row_out.id is null then raise exception 'pair already exists or idempotency key is invalid' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, p_mentee_user_id, 'mentorship_pair', row_out.id, 'created');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'startedOn', row_out.started_on);
exception when unique_violation then
  raise exception 'an active mentorship pair already exists' using errcode = '22023';
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_member_mentorship_goal(p_pair_id uuid, p_goal_id uuid, p_title text, p_completed boolean, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); goal_id uuid := coalesce(p_goal_id, p_idempotency_key); mentee uuid; row_out record;
begin
  if not private.member_support_pair_allowed(p_pair_id, org) then raise exception 'mentorship access denied' using errcode = '42501'; end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 200 then raise exception 'invalid mentorship goal' using errcode = '22023'; end if;
  select mentee_user_id into mentee from public.member_mentorship_pairs where id = p_pair_id and organization_id = org;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_mentorship_goals used
    where used.id = goal_id and used.organization_id = org and used.pair_id = p_pair_id) then
    goal_id := private.scoped_operation_key('mentorship-goal', org::text || ':' || p_pair_id::text, goal_id, org, null);
  end if;

  insert into public.member_mentorship_goals (
    id, organization_id, pair_id, title, completed, completed_at, created_by
  ) values (
    goal_id, org, p_pair_id, pg_catalog.btrim(p_title), coalesce(p_completed, false),
    case when coalesce(p_completed, false) then pg_catalog.now() else null end,
    (select auth.uid())
  ) on conflict (id) do update set
    title = excluded.title, completed = excluded.completed,
    completed_at = case when excluded.completed then coalesce(public.member_mentorship_goals.completed_at, pg_catalog.now()) else null end,
    updated_at = pg_catalog.now()
  where public.member_mentorship_goals.organization_id = org
    and public.member_mentorship_goals.pair_id = p_pair_id
  returning id, completed, completed_at into row_out;
  if row_out.id is null then raise exception 'goal not found in mentorship pair' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.actor_user_id = (select auth.uid())) then
    p_idempotency_key := private.scoped_operation_key('mentorship-goal-event', org::text || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  perform private.member_support_record_event(p_idempotency_key, org, mentee, 'mentorship_goal', row_out.id, 'goal_saved');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'completed', row_out.completed, 'completedAt', row_out.completed_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_member_hr_contact(p_member_user_id uuid, p_channel text, p_purpose text, p_disposition text, p_note text, p_occurred_at timestamp with time zone, p_follow_up_on date, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); target uuid := coalesce(p_member_user_id, caller); row_out record;
begin
  if target <> caller and not private.member_support_is_staff(org) then raise exception 'staff role and MFA required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_memberships m where m.organization_id = org and m.user_id = target and m.status = 'active') then raise exception 'member not found' using errcode = '22023'; end if;
  if p_channel not in ('email', 'phone', 'meeting', 'letter', 'portal', 'other')
    or p_disposition not in ('planned', 'attempted', 'reached', 'follow_up_due', 'resolved')
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 240
    or pg_catalog.char_length(coalesce(p_note, '')) > 4000
    or (p_disposition = 'follow_up_due' and p_follow_up_on is null) then
    raise exception 'invalid HR contact' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_hr_contacts used
    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = target) then
    p_idempotency_key := private.scoped_operation_key('hr-contact', org::text || ':' || target::text, p_idempotency_key, org, null);
  end if;

  insert into public.member_hr_contacts (
    id, organization_id, member_user_id, actor_user_id, channel, purpose,
    disposition, note, occurred_at, follow_up_on
  ) values (
    p_idempotency_key, org, target, caller, p_channel, pg_catalog.btrim(p_purpose),
    p_disposition, coalesce(p_note, ''), coalesce(p_occurred_at, pg_catalog.now()), p_follow_up_on
  ) on conflict (id) do nothing
  returning id, disposition, occurred_at into row_out;
  if row_out.id is null then
    select id, disposition, occurred_at into row_out from public.member_hr_contacts
    where id = p_idempotency_key and organization_id = org and member_user_id = target;
  end if;
  if row_out.id is null then raise exception 'idempotency key belongs to another contact' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, target, 'hr_contact', row_out.id, 'created');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'disposition', row_out.disposition, 'occurredAt', row_out.occurred_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_organization_onboarding_step(p_step_id uuid, p_title text, p_description text, p_position integer, p_active boolean, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); step_id uuid := coalesce(p_step_id, p_idempotency_key); row_out record;
begin
  if not private.member_support_is_staff(org) then raise exception 'staff role and MFA required' using errcode = '42501'; end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 160
    or pg_catalog.char_length(coalesce(p_description, '')) > 2000
    or p_position not between 0 and 1000 then raise exception 'invalid onboarding step' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.organization_onboarding_steps used
    where used.id = step_id and used.organization_id = org) then
    step_id := private.scoped_operation_key('onboarding-step', org::text, step_id, org, null);
  end if;

  begin
    insert into public.organization_onboarding_steps (
      id, organization_id, title, description, position, active, created_by
    ) values (
      step_id, org, pg_catalog.btrim(p_title), coalesce(p_description, ''), p_position, coalesce(p_active, true), (select auth.uid())
    ) on conflict (id) do update set
      title = excluded.title, description = excluded.description, position = excluded.position,
      active = excluded.active, updated_at = pg_catalog.now()
    where public.organization_onboarding_steps.organization_id = org
    returning id, position, active, updated_at into row_out;
  exception when unique_violation then
    raise exception 'onboarding position already in use' using errcode = '22023';
  end;
  if row_out.id is null then raise exception 'step not found in selected organization' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.actor_user_id = (select auth.uid())) then
    p_idempotency_key := private.scoped_operation_key('onboarding-step-event', org::text || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  perform private.member_support_record_event(p_idempotency_key, org, null, 'onboarding_step', row_out.id, 'configured');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'position', row_out.position, 'active', row_out.active, 'updatedAt', row_out.updated_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_organization_analytics_layout(p_layout_id uuid, p_name text, p_scope text, p_chapter_id text, p_spec jsonb, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.mi1_require_selected_organization();
  target_id uuid := coalesce(p_layout_id, extensions.gen_random_uuid());
  request_hash text;
  prior private.organization_analytics_idempotency_receipts%rowtype;
  existing public.organization_analytics_layouts%rowtype;
  result jsonb;
  action_name text := 'created';
  owner_layout_limit constant integer := 50;
  organization_layout_limit constant integer := 500;
begin
  if caller is null or org is null or p_idempotency_key is null then
    raise exception 'authentication, organization, and idempotency key required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_scope not in ('personal', 'chapter', 'organization')
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_name, ''))) not between 1 and 80
    or coalesce(p_name, '') ~ '[[:cntrl:]]'
    or not private.analytics_layout_spec_valid(p_spec)
    or (p_scope = 'chapter') is distinct from (p_chapter_id is not null)
  then
    raise exception 'invalid analytics layout' using errcode = '22023';
  end if;
  if p_scope = 'chapter' and not exists (
    select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = org
  ) then
    raise exception 'chapter is outside selected organization' using errcode = '42501';
  end if;
  if p_scope = 'organization'
    and not private.has_organization_role(org, array['coordinator', 'admin', 'vp'])
  then
    raise exception 'organization sharing requires leadership role' using errcode = '42501';
  end if;
  if (p_spec ->> 'datasetId') = 'organization:chapter-health' then
    null;
  elsif (p_spec ->> 'datasetId') ~ '^chapter:[A-Za-z0-9_-]{1,40}:health-trend$' then
    if not exists (
      select 1
      from public.chapters c
      where c.id = pg_catalog.split_part(p_spec ->> 'datasetId', ':', 2)
        and c.organization_id = org
        and (
          select pg_catalog.count(*)
          from public.member_chapter_memberships m
          join public.organization_memberships om
            on om.organization_id = org
           and om.user_id = m.user_id
           and om.status = 'active'
          where m.chapter_id = c.id and m.status = 'active'
        ) >= 25
    ) then
      raise exception 'analytics dataset is unavailable' using errcode = '22023';
    end if;
  else
    raise exception 'analytics dataset is unavailable' using errcode = '22023';
  end if;
  if p_scope = 'chapter'
    and (p_spec ->> 'datasetId') like 'chapter:%'
    and pg_catalog.split_part(p_spec ->> 'datasetId', ':', 2) is distinct from p_chapter_id
  then
    raise exception 'chapter layout dataset does not match chapter' using errcode = '22023';
  end if;

  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
    'layoutId', p_layout_id, 'name', pg_catalog.btrim(p_name), 'scope', p_scope,
    'chapterId', p_chapter_id, 'spec', p_spec
  )::text, 'sha256'), 'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text || p_idempotency_key::text, 0));
  delete from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller
    and r.created_at < pg_catalog.now() - interval '30 days';
  select * into prior from private.organization_analytics_idempotency_receipts r
  where r.user_id = caller and r.idempotency_key = p_idempotency_key;
  if found then
    if prior.operation is distinct from 'save_layout' or prior.request_hash is distinct from request_hash then
      raise exception 'idempotency key reused with different request' using errcode = '22023';
    end if;
    return prior.response;
  end if;

  if p_layout_id is not null and not exists (
    select 1 from public.organization_analytics_layouts l where l.id = p_layout_id and l.organization_id = org
  ) then
    target_id := private.scoped_operation_key('analytics-layout', org::text, p_layout_id, org, null);
  end if;

  if p_layout_id is not null then
    select * into existing from public.organization_analytics_layouts l where l.id = target_id and l.organization_id = org for update;
    if found then
      if existing.organization_id is distinct from org
        or (existing.owner_user_id is distinct from caller
          and not private.has_organization_role(org, array['admin']))
      then
        raise exception 'not authorized' using errcode = '42501';
      end if;
      action_name := 'updated';
    end if;
  end if;

  if action_name = 'updated' then
    update public.organization_analytics_layouts l set
      scope = p_scope,
      chapter_id = p_chapter_id,
      name = pg_catalog.btrim(p_name),
      spec = p_spec,
      updated_at = pg_catalog.now()
    where l.id = target_id
      and l.organization_id = org;
  else
    -- Creation bounds: serialize creates per organization so concurrent saves
    -- cannot overshoot, then refuse once either documented limit is met. The
    -- idempotent replay above returns first, so a retried save of a layout
    -- that was already created is never refused.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('organization_analytics_layouts:' || org::text, 0)
    );
    if (
      select pg_catalog.count(*) from public.organization_analytics_layouts l
      where l.organization_id = org and l.owner_user_id = caller
    ) >= owner_layout_limit then
      raise exception 'analytics layout limit reached: 50 per person per organization' using errcode = '54000';
    end if;
    if (
      select pg_catalog.count(*) from public.organization_analytics_layouts l
      where l.organization_id = org
    ) >= organization_layout_limit then
      raise exception 'analytics layout limit reached: 500 per organization' using errcode = '54000';
    end if;
    insert into public.organization_analytics_layouts (
      id, organization_id, owner_user_id, scope, chapter_id, name, spec
    ) values (
      target_id, org, caller, p_scope, p_chapter_id, pg_catalog.btrim(p_name), p_spec
    );
  end if;

  insert into public.organization_analytics_layout_events (
    organization_id, layout_id, actor_user_id, action, scope, chapter_id
  ) values (org, target_id, caller, action_name, p_scope, p_chapter_id);

  result := pg_catalog.jsonb_build_object(
    'id', target_id,
    'organizationId', org,
    'name', pg_catalog.btrim(p_name),
    'scope', p_scope,
    'chapterId', p_chapter_id,
    'spec', p_spec,
    'canEdit', true
  );
  insert into private.organization_analytics_idempotency_receipts (
    user_id, idempotency_key, operation, request_hash, response
  ) values (caller, p_idempotency_key, 'save_layout', request_hash, result);
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.alert_member_emergency_steward(p_scenario text, p_completed_steps integer[], p_notes text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  row_out record;
  request_key uuid := p_idempotency_key;
  steward_request_id uuid;
  prior_status text;
  recent_alerts integer;
  -- Five first-alert notifications per rolling hour per member per
  -- organization. Three documented scenarios can each open once, plus a
  -- small allowance for a genuine re-alert after resolution, while a burst
  -- of new urgent pings is refused. Coalesced repeats of an unresolved
  -- (organization, member, scenario) alert do not consume this budget.
  emergency_alert_hour_limit constant integer := 5;
begin
  if p_scenario not in ('disciplinary_meeting', 'pre_discipline_response', 'unsafe_work')
    or coalesce(pg_catalog.cardinality(p_completed_steps), 0) > 16
    or exists (select 1 from pg_catalog.unnest(coalesce(p_completed_steps, '{}')) step where step not between 0 and 3)
    or pg_catalog.char_length(coalesce(p_notes, '')) > 4000 then
    raise exception 'invalid emergency alert' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('emergency-steward-alert', org::text || ':' || caller::text, p_idempotency_key, org, caller);
  end if;

  if exists (select 1 from public.member_support_events used
    where used.id=request_key and used.organization_id=org and used.member_user_id=caller) then
    -- Authorized legacy receipts used the request ID for both identities.
    steward_request_id := request_key;
  else
    steward_request_id := private.scoped_operation_key('emergency-steward-request', org::text || ':' || caller::text, request_key, org, caller);
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'emergency-steward-alert:' || org::text || ':' || caller::text || ':' || p_scenario,
      509
    )
  );

  select checklist.status
    into prior_status
  from public.member_emergency_checklists checklist
  where checklist.organization_id = org
    and checklist.member_user_id = caller
    and checklist.scenario = p_scenario
  for update;

  insert into public.member_emergency_checklists (
    organization_id, member_user_id, scenario, status, completed_steps, notes, alerted_at
  ) values (org, caller, p_scenario, 'alerted', coalesce(p_completed_steps, '{}')::smallint[], coalesce(p_notes, ''), pg_catalog.now())
  on conflict (organization_id, member_user_id, scenario) do update set
    status = 'alerted', completed_steps = excluded.completed_steps, notes = excluded.notes,
    alerted_at = coalesce(public.member_emergency_checklists.alerted_at, pg_catalog.now()),
    resolved_at = null, updated_at = pg_catalog.now()
  returning id, alerted_at into row_out;

  if prior_status is distinct from 'alerted' then
    select count(*)::integer
      into recent_alerts
    from public.member_support_events events
    where events.organization_id = org
      and events.member_user_id = caller
      and events.entity_type = 'emergency_checklist'
      and events.event_type = 'alerted'
      and events.occurred_at > pg_catalog.now() - interval '1 hour';
    if recent_alerts >= emergency_alert_hour_limit then
      raise exception 'emergency steward alert rate limited' using errcode = '22023';
    end if;

    if exists (
      select 1
      from public.member_support_events used
      where used.id = p_idempotency_key
        and (used.organization_id, used.member_user_id, used.entity_type, used.entity_id, used.event_type)
          is distinct from (org, caller, 'emergency_checklist', row_out.id, 'alerted')
    ) then
      raise exception 'emergency steward alert key already used' using errcode = '22023';
    end if;

    insert into public.member_steward_requests (id, user_id, lesson_id)
    values (steward_request_id, caller, null)
    on conflict (id) do nothing;
    perform private.member_support_record_event(p_idempotency_key, org, caller, 'emergency_checklist', row_out.id, 'alerted');
  end if;

  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', 'alerted', 'alertedAt', row_out.alerted_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_member_accommodation_request(p_request_type text, p_description text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid()); org uuid := private.member_support_selected_organization(); row_out record;
begin
  if p_request_type not in ('schedule', 'equipment', 'workspace', 'leave', 'communication', 'remote_work', 'other')
    or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_description, ''))) not between 1 and 4000 then
    raise exception 'invalid accommodation request' using errcode = '22023';
  end if;
  insert into public.member_accommodation_requests (
    id, organization_id, member_user_id, request_type, description
  ) values (p_idempotency_key, org, caller, p_request_type, pg_catalog.btrim(p_description))
  on conflict (organization_id, id) do nothing;
  select id, status, submitted_at into row_out
  from public.member_accommodation_requests
  where id = p_idempotency_key and organization_id = org and member_user_id = caller;
  if row_out.id is null then raise exception 'idempotency key belongs to another request' using errcode = '22023'; end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('accommodation-event', org::text || ':' || caller::text, p_idempotency_key, org, caller);
  end if;

  perform private.member_support_record_event(p_idempotency_key, org, caller, 'accommodation_request', row_out.id, 'created');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'submittedAt', row_out.submitted_at);
end;
end;
$function$;



CREATE OR REPLACE FUNCTION public.vote_organization_coalition_decision(p_decision_id uuid, p_vote text, p_comment text DEFAULT ''::text, p_idempotency_key uuid DEFAULT extensions.gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_member_organization();
  decision public.organization_coalition_decisions%rowtype;
  campaign public.organization_coordination_records%rowtype;
  eligible_count integer;
  approval_count integer;
  rejection_count integer;
  next_status text := 'open';
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.organization_coordination_is_staff(organization) then
    raise exception 'coalition vote role required' using errcode = '42501';
  end if;
  if p_vote not in ('approve', 'reject', 'abstain')
    or pg_catalog.char_length(coalesce(p_comment, '')) > 1000 then
    raise exception 'coalition vote unavailable' using errcode = '22023';
  end if;
  select item.* into decision
  from public.organization_coalition_decisions item
  where item.id = p_decision_id and item.status = 'open'
    and private.organization_coordination_can_read(item.campaign_id)
    and exists (
      select 1 from public.organization_coordination_organization_participants participant
      where participant.record_id = item.campaign_id
        and participant.organization_id = organization
        and participant.status = 'active'
    )
  for update of item;
  if not found then
    raise exception 'open coalition decision unavailable' using errcode = '22023';
  end if;
  select * into campaign
  from public.organization_coordination_records record
  where record.id = decision.campaign_id;

  -- Unknown and foreign keys use the same organization-scoped operation mapping.
  -- Keep a legacy raw key only when this organization already owns its vote.
  if not exists (select 1 from public.organization_coalition_decision_votes used
    where used.idempotency_key = p_idempotency_key and used.organization_id = organization) then
    p_idempotency_key := private.scoped_operation_key('coalition-vote', organization::text, p_idempotency_key, organization, null);
  end if;

  insert into public.organization_coalition_decision_votes (
    decision_id, organization_id, voter_user_id, vote, comment,
    idempotency_key
  ) values (
    decision.id, organization, caller, p_vote, coalesce(p_comment, ''),
    p_idempotency_key
  ) on conflict (decision_id, organization_id) do update
    set voter_user_id = caller,
        vote = excluded.vote,
        comment = excluded.comment,
        idempotency_key = excluded.idempotency_key,
        updated_at = pg_catalog.clock_timestamp();

  select
    pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter (where vote.vote = 'approve')::integer,
    pg_catalog.count(*) filter (where vote.vote = 'reject')::integer
  into eligible_count, approval_count, rejection_count
  from public.organization_coordination_organization_participants participant
  left join public.organization_coalition_decision_votes vote
    on vote.decision_id = decision.id
      and vote.organization_id = participant.organization_id
  where participant.record_id = campaign.id and participant.status = 'active';

  if approval_count >= decision.required_approvals then
    next_status := 'approved';
  elsif eligible_count - rejection_count < decision.required_approvals then
    next_status := 'rejected';
  end if;

  if next_status <> 'open' then
    update public.organization_coalition_decisions
    set status = next_status,
        resolved_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    where id = decision.id;
  else
    update public.organization_coalition_decisions
    set updated_at = pg_catalog.clock_timestamp()
    where id = decision.id;
  end if;

  if next_status = 'approved' then
    update public.organization_coordination_records
    set status = case decision.action
          when 'authorize_work' then 'active'
          when 'pause_work' then 'paused'
          when 'complete_work' then 'completed'
        end,
        updated_at = pg_catalog.clock_timestamp()
    where id = decision.subject_record_id;
  end if;

  insert into public.organization_coordination_events (
    record_id, organization_id, actor_user_id, event_type, to_status,
    metadata, idempotency_key
  ) values (
    campaign.id, organization, caller, 'coalition_decision_voted', next_status,
    pg_catalog.jsonb_build_object(
      'decisionId', decision.id, 'vote', p_vote,
      'approvals', approval_count, 'rejections', rejection_count,
      'requiredApprovals', decision.required_approvals
    ), extensions.gen_random_uuid()
  );
  return pg_catalog.jsonb_build_object(
    'decisionId', decision.id, 'status', next_status,
    'approvals', approval_count, 'rejections', rejection_count,
    'requiredApprovals', decision.required_approvals,
    'eligibleOrganizations', eligible_count
  );
end;
end;
$function$;


-- Only the accommodation writer remains trigger-reachable after the template split.
insert into private.account_lifecycle_trigger_review
  (kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash
from private.account_lifecycle_trigger_surface()
where (kind='function' and schema_name='public'
  and object_name='create_member_accommodation_request(p_request_type text, p_description text, p_idempotency_key uuid)')
  or (kind='trigger' and schema_name='private' and table_name='scoped_operation_keys')
  or (kind='function' and schema_name='private' and object_name='scoped_operation_key(p_namespace text, p_scope text, p_key uuid, p_organization_id uuid, p_actor_user_id uuid)')
on conflict (kind,schema_name,table_name,object_name)
do update set definition_hash=excluded.definition_hash;
do $assert_scoped_operation_keys_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after scoped operation keys: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
  if exists (select 1 from private.account_lifecycle_unmanaged_restrictive_fks()) then
    raise exception 'unmanaged restrictive auth.users reference after scoped operation keys';
  end if;
  if exists (select 1 from private.account_lifecycle_unmanaged_export_fks()) then
    raise exception 'account lifecycle export ownership inventory is incomplete after scoped operation keys';
  end if;
end;
$assert_scoped_operation_keys_lifecycle$;
notify pgrst,'reload schema';
commit;

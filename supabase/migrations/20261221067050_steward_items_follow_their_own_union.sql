-- Steward items follow their own union.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.name, ', ') into changed
  from (values
    ('private.can_actor_send_private_message', '350be56df3f0280c4fbdb8bb3bc137a2'),
    ('private.steward_conversation_ids', 'e3bc7db6ffc99584420edd0b718b6cda'),
    ('public.send_steward_reply', '60ba056e29d0b8abaedc568f5a8f8e5e'),
    ('public.triage_steward_request', '5d3a2345f7df3a131e33cf9331c975b5'),
    ('public.get_steward_badge_counts', '01838421834e6b0072834f1f6db8e0ab'),
    ('public.steward_start_review', '0f991f638970d675d02e40f7ec70a2c2'),
    ('public.return_form', '077789cf0521bb5ff0371779caa36053'),
    ('public.approve_form', '1476d4618712cbaf5eefbf28ebc5ebc5'),
    ('public.open_form_as_case', 'ca62baec54fb6697f5fb7525811c01df'),
    ('public.can_access_form_filing', '232364fdbb27282cafc0e91b35a5c8ab'),
    ('public.get_form_filing_status', '572d03ae431a057fa7276f742b52f074'),
    ('private.can_read_member_form_object', '6e9a0d32203822fc33d4a4489479d873'),
    ('public.form_owner_in_steward_scope', 'ba9f3a14e5711b4e59f6cbec1a5b7d04'),
    ('private.learning_undo_case', 'd9dc7186ad5471c0adb23eb28c57366a'),
    ('private.member_form_scope_and_identity_allowed', 'f4730607b5b9c5bdb450b25db543e263'),
    ('private.member_form_actor_scope_and_identity_allowed', '1ecca685bfd2610be5cd030f69857ec8'),
    ('public.get_form_filing_payload', 'd2c12a67c52f9842c4efe14932c24916'),
    ('private.conversation_named_item_payload', 'cd662d20deb58a7cdd315ef45091a57a'),
    ('private.engagement_can_read_message_target', '5ccb803d3e8f7424e25e80ff52ae1d1f'),
    ('public.create_chapter_task_from_source', '474b62f99655ed323d535505e64f1c4a'),
    ('public.create_member_contact_note', '721fc87406e74a9e5fe94b4202a5e716'),
    ('public.list_member_sent_messages', '40e00134e8eef8d5523b8c3dafc47178'),
    ('public.get_member_conversation_legal_holds', 'bd3733345ea32f0a3f582fa24f2d8296'),
    ('public.list_legal_hold_conversations', '9200d113fa6e2fd06b3c2353688c80e3'),
    ('public.place_member_message_legal_hold', '2cf027fcebcf7b5217f237181fbb5756'),
    ('public.list_steward_conversations', 'fb08dd904274821fe35f94090dee3122'),
    ('public.list_steward_requests', 'dea058b6a8a70111a2c98b0a1efe3912'),
    ('public.list_steward_forms', 'c5c27ae9212cc6f2d5e9a0572fe4684d'),
    ('public.start_member_conversation', '6b89b76f2a37e3841337e3659ef3f287'),
    ('public.start_member_steward_conversation', 'e5a57544ead4dfb053082a70fd339b07'),
    ('public.send_connected_workflow_message', '41806a44077623bb819d2f43db38c9c5'),
    ('public.send_member_message', '74c30bfa1c9704eb907d9adec77984db'),
    ('public.reply_to_member_message', '1cb186d6467250b5ca7be44389d92ed7'),
    ('public.schedule_member_message', 'e7286721558cb6eaaa4e49b1df4bcf2a'),
    ('public.update_scheduled_member_message', '5203798c80d8e4848c55b81f95d4953f'),
    ('public.list_item_share_conversations', 'b25a04c3f1aa3345b1d3033ff6c7f470'),
    ('private.dispatch_due_member_messaging', '8e6af0cf9134e5d639ca6d6eac8feb38'),
    ('private.cw_resolve_source', '300ae821bcc0cf32696c0da7e16007b3'),
    ('public.submit_form', '428d8bf998533fdd6eaf1659aeefd9d3'),
    ('public.discard_form_draft', '48a9dc665d212724a46e3555b52b0529'),
    ('private.steward_conversation_member_ids', 'c0354b0961397e100a5e21e4bbc37f21'),
    ('private.steward_actor_reads_conversation', '33c1ebb78f02c42e48699880532693e7'),
    ('public.list_conversation_named_items', '2fc007cb71ebacb780967787fa46fe7b')
  ) expected(name, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname = expected.name and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'Steward item predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create function private.item_union(p_member uuid, p_organization uuid, p_at timestamptz)
returns uuid language plpgsql stable security definer set search_path = ''
as $function$
declare
  possible uuid[];
begin
  if p_member is null then return p_organization; end if;
  -- The member's memberships decide, because every member has them. Each union
  -- the item can belong to:
  select pg_catalog.array_agg(m.organization_id) into possible
  from public.organization_memberships m where m.user_id = p_member;
  if possible is null then
    select array[c.organization_id] into possible
    from public.member_profiles p join public.chapters c on c.id = p.chapter_id where p.id = p_member;
  elsif pg_catalog.cardinality(possible) > 1 then
    select pg_catalog.array_agg(m.organization_id) into possible
    from public.organization_memberships m
    where m.user_id = p_member and m.created_at <= p_at and (m.revoked_at is null or m.revoked_at > p_at);
    if possible is null then
      -- Older than every recorded membership: the first one.
      select pg_catalog.array_agg(m.organization_id) into possible
      from public.organization_memberships m
      where m.user_id = p_member and m.created_at > p_at
        and m.created_at = (select pg_catalog.min(earliest.created_at) from public.organization_memberships earliest where earliest.user_id = p_member);
    end if;
  end if;
  -- The union recorded on the item only narrows that: it picks one of several,
  -- and one the member did not belong to counts for nothing.
  if p_organization is not null then
    return case when p_organization = any(possible) then p_organization end;
  end if;
  if pg_catalog.cardinality(possible) = 1 then return possible[1]; end if;
  -- Several unions on that date and none recorded: it cannot be shown which.
  -- The union the member joined later gets nothing, and the first one keeps the
  -- access it has had: while the member has it open.
  return (select open_chapter.organization_id
    from public.member_profiles p join public.chapters open_chapter on open_chapter.id = p.chapter_id
    where p.id = p_member and open_chapter.organization_id = any(possible)
      and not exists (select 1 from public.organization_memberships earlier
        join public.organization_memberships own on own.user_id = earlier.user_id and own.organization_id = open_chapter.organization_id
        where earlier.user_id = p_member and earlier.organization_id = any(possible)
          and earlier.organization_id <> own.organization_id and earlier.created_at <= own.created_at));
end;
$function$;
revoke all on function private.item_union(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
comment on function private.item_union(uuid, uuid, timestamptz) is
  'The union an item of this member belongs to: the one they were a member of on its date. The union recorded on the item, where there is one, picks among several and never adds one. When several remain, the first the member joined, and only while they have it open. Null otherwise (#15944).';

create function private.member_chapter_in_union(p_member uuid, p_organization uuid)
returns text language sql stable security definer set search_path = ''
as $function$
  select case
    when open_chapter.organization_id is not distinct from p_organization then profile.chapter_id
    when open_chapter.organization_id is null then null
    else (select member.chapter_id
      from public.member_chapter_memberships member
      join public.chapters home on home.id = member.chapter_id and home.organization_id = p_organization
      join public.organization_memberships om on om.user_id = member.user_id
        and om.organization_id = p_organization and om.status = 'active'
      where member.user_id = p_member and member.status = 'active'
      order by member.last_selected_at desc nulls last, member.joined_at, member.chapter_id
      limit 1) end
  from public.member_profiles profile
  join public.chapters open_chapter on open_chapter.id = profile.chapter_id
  where profile.id = p_member;
$function$;
revoke all on function private.member_chapter_in_union(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.member_chapter_in_union(uuid, uuid) is
  'The chapter that stands for a member in one union: the one they have open there or, while another union is open, the active one they last had open there (#15944).';

create function private.steward_covers_member_away(p_actor uuid, p_member uuid, p_organization uuid, p_by_membership boolean, p_carried_over boolean)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select p_actor is not null and p_organization is not null
    and exists (select 1 from public.member_profiles profile
      join public.chapters open_chapter on open_chapter.id = profile.chapter_id
      where profile.id = p_member and open_chapter.organization_id <> p_organization)
    and exists (select 1 from public.member_profiles profile
      join public.chapters open_chapter on open_chapter.id = profile.chapter_id
      where profile.id = p_actor and open_chapter.organization_id = p_organization)
    -- A role for the whole chapter counts in the chapter that stands for the
    -- member. A unit, a committee and a group also count by membership in
    -- another chapter where the rule for the open union does so
    -- (p_by_membership), and not where it does not. Whole-chapter coverage
    -- carried over from before units (p_carried_over) reads by membership and
    -- answers only in the chapter that stands for the member, as there.
    and exists (select 1 from public.member_chapter_memberships member
      join public.chapters home on home.id = member.chapter_id and home.organization_id = p_organization
      where member.user_id = p_member and member.status = 'active'
        and (member.chapter_id = private.member_chapter_in_union(p_member, p_organization)
          or (p_by_membership and (
            exists (select 1 from private.steward_assignment_scopes(p_actor, member.chapter_id) scope
              where scope.role = 'steward' and (p_carried_over or not scope.legacy_chapter_coverage))
            or private.group_anchor_covers(p_actor, 'steward', member.chapter_id, p_member))))
        -- The same reach either way. Asked whether some other Steward can read
        -- (p_carried_over), that person's live security key session counts, as
        -- in private.steward_reader_covers_member.
        and case when p_carried_over and p_actor is distinct from (select auth.uid())
          then private.case_note_mention_role_covers_member(p_actor, member.chapter_id, 'steward', p_member, false)
          else private.actor_role_covers_member(p_actor, member.chapter_id, 'steward', p_member, false) end);
$function$;
revoke all on function private.steward_covers_member_away(uuid, uuid, uuid, boolean, boolean) from public, anon, authenticated, service_role;
comment on function private.steward_covers_member_away(uuid, uuid, uuid, boolean, boolean) is
  'True when this Steward, with the union open, covers a member of it who has another union open at the moment (#15944).';

create function private.steward_actor_reads_item(p_actor uuid, p_member uuid, p_organization uuid, p_at timestamptz)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
declare
  item uuid := private.item_union(p_member, p_organization, p_at);
begin
  if item is null and (p_organization is not null or exists (select 1 from public.organization_memberships m where m.user_id = p_member)) then
    return false;
  end if;
  if item is not distinct from (select c.organization_id from public.member_profiles p
      join public.chapters c on c.id = p.chapter_id where p.id = p_member) then
    return private.staff_actor_can_see_user(p_actor, p_member);
  end if;
  return private.steward_covers_member_away(p_actor, p_member, item, false, false);
end;
$function$;
revoke all on function private.steward_actor_reads_item(uuid, uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
comment on function private.steward_actor_reads_item(uuid, uuid, uuid, timestamptz) is
  'private.staff_actor_can_see_user for an item: the Steward covers its member in the union the item belongs to. For work done with or without a signed-in caller (#15944).';

create function private.steward_reads_item(p_member uuid, p_organization uuid, p_at timestamptz)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
declare
  item uuid := private.item_union(p_member, p_organization, p_at);
begin
  if item is distinct from private.current_member_organization()
     or (item is null and (p_organization is not null or exists (select 1 from public.organization_memberships m where m.user_id = p_member))) then
    return false;
  end if;
  return public.staff_can_see_user(p_member, 'steward')
    or (private.mfa_satisfied() and not private.member_pin_session_restricted()
      and private.steward_covers_member_away((select auth.uid()), p_member, item, true, false));
end;
$function$;
revoke all on function private.steward_reads_item(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
comment on function private.steward_reads_item(uuid, uuid, timestamptz) is
  'True when the caller is a Steward for an item of this member: the item belongs to the union the caller has open, and the caller covers the member there (#15944).';

create function private.steward_reads_form(p_form_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select coalesce((select private.steward_reads_item(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))
    from public.member_forms f where f.id = p_form_id), false);
$function$;
revoke all on function private.steward_reads_form(uuid) from public, anon, authenticated, service_role;
grant execute on function private.steward_reads_form(uuid) to authenticated;
comment on function private.steward_reads_form(uuid) is
  'private.steward_reads_item for a form known by its id. It does not judge the form''s status, template or case; its callers do (#15944).';

create function private.item_in_open_union(p_member uuid, p_organization uuid, p_at timestamptz)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
declare
  item uuid := private.item_union(p_member, p_organization, p_at);
begin
  return item is not distinct from private.current_member_organization()
    and (item is not null or (p_organization is null
      and not exists (select 1 from public.organization_memberships m where m.user_id = p_member)));
end;
$function$;
revoke all on function private.item_in_open_union(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.item_in_open_union(uuid, uuid, timestamptz) to authenticated;
comment on function private.item_in_open_union(uuid, uuid, timestamptz) is
  'For the read rules: the item belongs to the union the caller has open (#15944).';

create function private.members_of_open_union_only()
returns setof uuid language plpgsql stable security definer set search_path = ''
as $function$
declare
  org uuid := private.current_member_organization();
begin
  if org is null then return; end if;
  return query
  select m.user_id from public.organization_memberships m
  where m.organization_id = org and not exists (select 1 from public.organization_memberships other
    where other.user_id = m.user_id and other.organization_id <> org);
end;
$function$;
revoke all on function private.members_of_open_union_only() from public, anon, authenticated, service_role;
grant execute on function private.members_of_open_union_only() to authenticated;
comment on function private.members_of_open_union_only() is
  'For the read rules: the people whose only membership ever is the union the caller has open. All their items are of that union, so nothing is asked per row (#15944).';

create function private.steward_item_members_away()
returns table(member_id uuid, full_name text, initials text)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or org is null or not private.mfa_satisfied() or private.member_pin_session_restricted()
     or not public.member_has_role(array['steward']) then
    return;
  end if;
  return query
  -- Few people have another union open: find them first, then ask about them.
  with away as materialized (
    select profile.id, profile.full_name, profile.initials, private.member_chapter_in_union(profile.id, org) as chapter_id
    from public.organization_memberships om
    join public.member_profiles profile on profile.id = om.user_id
    join public.chapters open_chapter on open_chapter.id = profile.chapter_id
    where om.organization_id = org and om.status = 'active' and open_chapter.organization_id <> org
  ), whole as materialized (
    select standing.chapter_id from (select distinct away.chapter_id from away) standing
    where private.actor_role_covers_member(caller, standing.chapter_id, 'steward', null, false)
  )
  select away.id, away.full_name, away.initials from away
  where away.chapter_id in (select whole.chapter_id from whole)
    or private.steward_covers_member_away(caller, away.id, org, true, true);
end;
$function$;
revoke all on function private.steward_item_members_away() from public, anon, authenticated, service_role;
grant execute on function private.steward_item_members_away() to authenticated;
comment on function private.steward_item_members_away() is
  'The members the calling Steward covers in the open union who have another union open at the moment, with the name that stands beside their items (#15944).';

create function private.steward_item_member_ids()
returns setof uuid language plpgsql stable security definer set search_path = ''
as $function$
begin
  return query
  select visible.id from private.staff_visible_member_ids('steward') visible(id)
  union
  select away.member_id from private.steward_item_members_away() away;
end;
$function$;
revoke all on function private.steward_item_member_ids() from public, anon, authenticated, service_role;
grant execute on function private.steward_item_member_ids() to authenticated;
comment on function private.steward_item_member_ids() is
  'The set form of the member part of private.steward_reads_item. A read rule asks the item''s union beside it (#15944).';

create function private.member_steward_reader_exists(p_member uuid, p_organization uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
begin
  if p_member is null then return false; end if;
  if p_organization is not distinct from (select c.organization_id from public.member_profiles p
      join public.chapters c on c.id = p.chapter_id where p.id = p_member) then
    return private.chapter_steward_reader_exists(p_member);
  end if;
  return exists (
    select 1 from (
      select g.user_id as id from public.organization_role_grants g where g.organization_id = p_organization and g.role = 'steward'
      union
      select r.user_id from public.member_role_chapters r
      join public.chapters c on c.id = r.chapter_id and c.organization_id = p_organization
      where r.role = 'steward') candidate
    where candidate.id <> p_member
      -- As private.chapter_steward_reader_exists: an account that can open a session.
      and not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = candidate.id)
      and exists (select 1 from auth.users account where account.id = candidate.id and account.deleted_at is null
        and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now())
      and private.steward_covers_member_away(candidate.id, p_member, p_organization, true, true));
end;
$function$;
revoke all on function private.member_steward_reader_exists(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.member_steward_reader_exists(uuid, uuid) is
  'private.chapter_steward_reader_exists for one union: true when some other person covers the member there and can sign in, whichever union the member has open (#15944).';

create function private.member_sworn_form_reader_exists(p_member uuid, p_organization uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $function$
declare
  place text := private.member_chapter_in_union(p_member, p_organization);
begin
  return exists (
    select 1 from (
      select g.user_id as id from public.organization_role_grants g where g.organization_id = p_organization and g.role = 'steward'
      union
      select r.user_id from private.effective_chapter_roles r where r.chapter_id = place and r.role = 'steward') candidate
    where candidate.id <> p_member
      -- As private.member_steward_reader_exists: an account that can open a session, with this union open.
      and not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = candidate.id)
      and exists (select 1 from auth.users account where account.id = candidate.id and account.deleted_at is null
        and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now())
      and exists (select 1 from public.member_profiles reader join public.chapters open_chapter on open_chapter.id = reader.chapter_id
        where reader.id = candidate.id and open_chapter.organization_id = p_organization)
      -- As private.member_form_scope_and_identity_allowed, for somebody else's session.
      and private.case_note_mention_role_covers_member(candidate.id, place, 'steward', p_member, true));
end;
$function$;
revoke all on function private.member_sworn_form_reader_exists(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.member_sworn_form_reader_exists(uuid, uuid) is
  'private.member_steward_reader_exists for a grievance form without a case: only a Steward for grievances in the chapter that stands for the member there reads one (#15944).';

create function private.form_union_now(p_form_id uuid, out union_id uuid, out shut boolean)
returns record language plpgsql stable security definer set search_path = ''
as $function$
declare
  owner uuid;
  open_union uuid := private.current_member_organization();
begin
  -- A form belongs to the union it is first submitted in. One a Steward
  -- returned, a sealed one and one on a union's own template already have theirs.
  -- (A returned form from a time in several unions with none recorded cannot be
  -- shown to have one; it belongs to the union it is sent in now.)
  select f.user_id, coalesce(f.organization_id,
      case when f.submitted_at is not null then private.item_union(f.user_id, null, f.submitted_at) end,
      template.organization_id),
    f.case_id is not null or private.form_template_is_sealed(f.template_key) or template.organization_id is not null
    into owner, union_id, shut
  from public.member_forms f
  left join public.form_templates template on template.key = f.template_key
    and template.version = f.template_version and not template.is_platform_seed
  where f.id = p_form_id;
  union_id := coalesce(union_id, open_union, private.item_union(owner, null, pg_catalog.now()));
  -- Its member no longer belongs to that union: an ordinary form goes to the
  -- union the member has open. One that cannot leave its union, or a member
  -- without a union, has nowhere to go.
  if not exists (select 1 from public.organization_memberships m where m.user_id = owner)
     or exists (select 1 from public.organization_memberships m
       where m.user_id = owner and m.organization_id = union_id and m.status = 'active') then
    shut := false;
  elsif open_union is null then
    shut := true;
  elsif not shut then
    union_id := open_union;
  end if;
end;
$function$;
revoke all on function private.form_union_now(uuid) from public, anon, authenticated, service_role;
comment on function private.form_union_now(uuid) is
  'The union one form of the calling member goes to if it is sent now, and shut: true when nobody there could read it, because the member no longer belongs to it (#15944). Internal.';

create function private.conversation_steward_reader_exists(p_conversation uuid)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select coalesce((select private.member_steward_reader_exists(c.user_id, private.item_union(c.user_id, c.organization_id, c.created_at))
    from public.member_conversations c where c.id = p_conversation), false);
$function$;
revoke all on function private.conversation_steward_reader_exists(uuid) from public, anon, authenticated, service_role;
comment on function private.conversation_steward_reader_exists(uuid) is
  'private.chapter_steward_reader_exists for one general conversation: some Steward of the union it belongs to could read it (#15944).';

CREATE OR REPLACE FUNCTION private.can_actor_send_private_message(p_actor uuid, p_conversation uuid, p_sender_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select case p_sender_kind
      when 'member' then c.user_id = p_actor
        and exists (select 1 from public.member_profiles p where p.id = p_actor)
      -- #14837: a steward writes only where member_conversations_select lets them read.
      -- #15944: and only in the union the conversation belongs to.
      when 'steward' then private.steward_actor_reads_item(p_actor, c.user_id, c.organization_id, c.created_at)
        and private.steward_actor_reads_conversation(p_actor, c.id)
      else false
    end
    from public.member_conversations c
    join public.member_profiles recipient on recipient.id = c.user_id
    where c.id = p_conversation
  ), false)
$function$;

CREATE OR REPLACE FUNCTION private.steward_conversation_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- #15944: the people first, then their conversations: only somebody with a
  -- membership in several unions is asked which union a conversation belongs to.
  with member as materialized (
    select membership.user_id, not exists (select 1 from public.organization_memberships other
        where other.user_id = membership.user_id and other.organization_id <> membership.organization_id) as only_here
      from public.organization_memberships membership
     where membership.organization_id = private.current_member_organization()
       and membership.status = 'active')
  select conversation.id
    from member
    join public.member_conversations conversation on conversation.user_id = member.user_id
   where (conversation.organization_id is null or conversation.organization_id = private.current_member_organization())
     and (conversation.steward_user_id is null
       or conversation.steward_user_id = (select auth.uid())
       or conversation.user_id in (select private.steward_conversation_member_ids()))
     and case when member.only_here then true
       else private.item_in_open_union(conversation.user_id, conversation.organization_id, conversation.created_at) end;
$function$;

CREATE OR REPLACE FUNCTION public.send_steward_reply(p_conversation_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  convo record;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'reply must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'reply contains unsupported control characters' using errcode = '22023';
  end if;

  -- #14837: a conversation the steward cannot read gets the unknown answer.
  select id, user_id into convo
  from public.member_conversations
  where id = p_conversation_id
    and private.steward_reads_item(user_id, organization_id, created_at);

  if not found then
    raise exception 'conversation not found' using errcode = '22023';
  end if;
  -- #14920: the same answer, with a detail naming the steward-reading rule,
  -- for a steward who covers the member but may not read this thread. They
  -- hold the member's coverage already; the detail says only that the
  -- chapter's Admin could open reading, so the clients can say so.
  if not private.steward_actor_reads_conversation(caller, convo.id) then
    raise exception 'conversation not found' using errcode = '22023', detail = 'steward_reading_closed';
  end if;

  insert into public.member_messages (conversation_id, user_id, sender_kind, sender_name, body)
  values (convo.id, convo.user_id, 'steward', 'Chapter steward', clean_body);

  update public.member_conversations set updated_at = now() where id = convo.id;

  return pg_catalog.jsonb_build_object('conversationId', convo.id);
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.triage_steward_request(p_request_id uuid, p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  updated integer;
  row_out record;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  if p_action = 'acknowledge' then
    update public.member_steward_requests
    set status = 'acknowledged', acknowledged_at = now(), handled_by = caller
    where id = p_request_id and status = 'requested'
      and private.steward_reads_item(user_id, organization_id, created_at);
  elsif p_action = 'close' then
    update public.member_steward_requests
    set status = 'closed', closed_at = now(), handled_by = caller
    where id = p_request_id and status in ('requested', 'acknowledged')
      and private.steward_reads_item(user_id, organization_id, created_at);
  else
    raise exception 'unknown triage action' using errcode = '22023';
  end if;

  get diagnostics updated = row_count;
  if updated = 0 then
    raise exception 'request not found or already past this step' using errcode = '22023';
  end if;

  select id, status, acknowledged_at, closed_at, user_id into row_out
  from public.member_steward_requests where id = p_request_id;

  if p_action = 'acknowledge' and row_out.user_id is not null and row_out.user_id <> caller then
    begin
      perform private.notify_member(row_out.user_id, 'steward.request.acknowledged', '{}'::jsonb, 'cases');
    exception
      when others then
        raise warning 'steward.request.acknowledged notify failed for %: % (%)',
          p_request_id, sqlerrm, sqlstate;
    end;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', row_out.id,
    'status', row_out.status,
    'acknowledgedAt', row_out.acknowledged_at,
    'closedAt', row_out.closed_at
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_steward_badge_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  open_requests integer;
  forms_inbox integer;
  open_union uuid := private.current_member_organization();
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  -- #15944: the read rules of both tables, asked once per member instead of once per row.
  select count(*)::integer into open_requests
  from public.member_steward_requests sr
  join public.member_profiles p on p.id = sr.user_id
  where sr.status <> 'closed'
    and sr.user_id in (select private.steward_item_member_ids())
    and (sr.organization_id is null or sr.organization_id = open_union)
    and (sr.user_id in (select private.members_of_open_union_only())
      or private.item_in_open_union(sr.user_id, sr.organization_id, sr.created_at));

  select count(*)::integer into forms_inbox
  from public.member_forms f
  join public.member_profiles p on p.id = f.user_id
  where f.status in ('submitted', 'in_review')
    and f.user_id in (select private.steward_item_member_ids())
    and (f.organization_id is null or f.organization_id = open_union)
    and (f.user_id in (select private.members_of_open_union_only())
      or private.item_in_open_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at)))
    and private.member_form_scope_and_identity_allowed(f);

  return pg_catalog.jsonb_build_object(
    'openRequests', coalesce(open_requests, 0),
    'formsInbox', coalesce(forms_inbox, 0),
    'generatedAt', now()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.steward_start_review(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  updated integer;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  update public.member_forms
    set status = 'in_review', reviewed_by = caller, updated_at = now()
    where id = p_form_id and private.member_form_case_readable(p_form_id) and status = 'submitted' and user_id <> caller
      and private.steward_reads_form(id);
  get diagnostics updated = row_count;
  if updated = 0 then
    raise exception 'form not found, not awaiting review, or your own' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object('formId', p_form_id, 'status', 'in_review');
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_form(p_form_id uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_note text := pg_catalog.btrim(coalesce(p_note, ''));
  rec record;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if clean_note = '' or pg_catalog.char_length(clean_note) > 4000 then
    raise exception 'return note must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_note, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'note contains unsupported control characters' using errcode = '22023';
  end if;

  select f.id, f.user_id, f.status, f.template_key, f.template_version, coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
    left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  if not found or rec.status not in ('submitted', 'in_review') or rec.user_id = caller
     or not private.steward_reads_form(rec.id) then
    raise exception 'form not found, not reviewable, or your own' using errcode = '22023';
  end if;

  -- the one-active-per-template partial index covers draft+returned: if the
  -- member started a NEW draft of this template after submitting this row,
  -- flipping it to returned would collide. Surface a clean error instead of a
  -- unique_violation 500 — the steward can approve, or the member finishes
  -- the newer draft first.
  begin
    update public.member_forms
      set status = 'returned', review_note = clean_note, reviewed_by = caller, reviewed_at = now(), updated_at = now()
      where id = p_form_id and private.member_form_case_readable(p_form_id);
  exception when unique_violation then
    raise exception 'member already has an active draft of this template; approve instead or ask them to finish it' using errcode = '23505';
  end;

  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Formulario devuelto',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — devuelto por tu delegado para cambios. Abre Formularios para leer su nota.', 'forms');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Form returned',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — returned by your steward for changes. Open Forms to read the note.', 'forms');
  end if;

  return pg_catalog.jsonb_build_object('formId', p_form_id, 'status', 'returned');
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.approve_form(p_form_id uuid, p_note text DEFAULT NULL::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  rec record;
  signature record;
  current_digest text;
  approved_time timestamptz := now();
  frozen_digest text;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if clean_note is not null and (pg_catalog.char_length(clean_note) > 4000
      or pg_catalog.regexp_replace(clean_note,
        '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]') then
    raise exception 'note is invalid' using errcode = '22023';
  end if;
  perform private.lock_member_form(p_form_id);
  select f.id, f.user_id, f.status, f.template_key, f.template_version,
         f.answers, f.encrypted_content,
         coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  if not found or rec.status not in ('submitted', 'in_review') or rec.user_id = caller
     or not private.steward_reads_form(rec.id) then
    raise exception 'form not found, not reviewable, or your own' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and deletion_requested_at is not null) then
    raise exception 'form has a pending attachment deletion' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and confirmed_at is null) then
    raise exception 'form has an unfinished attachment' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files ff
             where ff.form_id = p_form_id and ff.deletion_requested_at is null and ff.archived_at is null
               and not private.private_upload_is_current(ff.bucket_id, ff.object_name)) then
    raise exception 'form has an attachment without a current inspection' using errcode = '22023';
  end if;
  -- What the steward reviewed (#8707): the answers (ordinary) or the stored
  -- version (sealed), the confirmed attachments and the accepted co-signers
  -- the review showed, compared under the form lock before anything is
  -- approved, so a return and resubmission or a co-signer change after the
  -- steward's read is never approved unseen.
  if p_expected is not null then
    if pg_catalog.jsonb_typeof(p_expected) <> 'object'
       or (private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'dataVersion'))
       or (not private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'answers'))
       or pg_catalog.jsonb_typeof(p_expected->'attachmentIds') is distinct from 'array'
       or pg_catalog.jsonb_typeof(p_expected->'cosignerIds') is distinct from 'array' then
      raise exception 'expected review must name the reviewed answers, attachments and co-signers' using errcode = '22023';
    end if;
    if (private.form_template_is_sealed(rec.template_key)
          and (p_expected->>'dataVersion') is distinct from (rec.encrypted_content #>> '{answers,dataVersion}'))
       or (not private.form_template_is_sealed(rec.template_key)
          and (p_expected->'answers') is distinct from rec.answers)
       or ((
          select coalesce(pg_catalog.array_agg(distinct ff.id::text order by ff.id::text), '{}'::text[])
            from public.member_form_files ff
            where ff.form_id = p_form_id and ff.confirmed_at is not null and ff.archived_at is null
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'attachmentIds') seen(id)
        ))
       or ((
          select coalesce(pg_catalog.array_agg(distinct c.id::text order by c.id::text), '{}'::text[])
            from public.member_form_cosigners c
            where c.form_id = p_form_id and c.status = 'accepted'
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'cosignerIds') seen(id)
        )) then
      raise exception 'form changed since review' using errcode = 'PT409',
        detail = 'form_changed_since_review';
    end if;
  end if;
  current_digest := private.form_content_digest(p_form_id);
  select content_digest, signature_digest, strokes into signature
    from private.member_form_signatures
    where form_id = p_form_id and signer_kind = 'filer' and signer_user_id = rec.user_id;
  if signature.signature_digest is null
     or signature.content_digest <> current_digest
     or signature.signature_digest <> private.form_signature_digest(
       current_digest, rec.user_id, signature.strokes) then
    -- Only a signed-statement template needs it; any other is approved as
    -- unsigned, so no stale signature enters the approved artifact.
    if private.form_template_requires_signature(rec.template_key) then
      raise exception 'form does not have a current filer signature' using errcode = '22023';
    end if;
    signature.signature_digest := null;
  end if;
  if exists (
    select 1 from public.member_form_cosigners c
    where c.form_id = p_form_id and c.status = 'accepted'
      and (c.signature_digest is null or not exists (
        select 1 from private.member_form_signatures s
        where s.cosigner_id = c.id and s.signer_kind = 'cosigner'
          and s.content_digest = current_digest
          and s.signature_digest = c.signature_digest
          and s.signature_digest = private.form_signature_digest(
            current_digest, c.id, s.strokes)
      ))
  ) then
    raise exception 'form has an invalid co-signature' using errcode = '22023';
  end if;
  frozen_digest := private.form_artifact_digest(
    p_form_id, current_digest, signature.signature_digest,
    clean_note, caller, approved_time);
  update public.member_forms set
    status = 'approved', review_note = clean_note, reviewed_by = caller,
    reviewed_at = approved_time, content_digest = current_digest,
    artifact_digest = frozen_digest, artifact_approved_at = approved_time,
    artifact_approved_by = caller, updated_at = approved_time
  where id = p_form_id and private.member_form_case_readable(p_form_id);
  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Formulario aprobado',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang)
        || ' — revisado y aprobado por tu delegado. Ya puedes descargar tu copia oficial de Union Ground.'
        || case when clean_note is not null then ' Abre Formularios para leer la nota de tu delegado.' else '' end, 'forms');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Form approved',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang)
        || ' — reviewed and approved by your steward. Your Union Ground official filing copy is ready to download.'
        || case when clean_note is not null then ' Open Forms to read your steward''s note.' else '' end, 'forms');
  end if;
  return pg_catalog.jsonb_build_object(
    'formId', p_form_id, 'status', 'approved',
    'artifactDigest', frozen_digest, 'approvedAt', approved_time);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.open_form_as_case(p_form_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  rec record;
  new_case uuid;
  ref text;
  attempts integer;
  violated text;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  select f.id, f.user_id, f.status, f.template_key, f.template_version, f.answers, f.case_id, coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
    left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  -- Not-found, the caller's own form, member-private states (draft/returned
  -- are never steward-visible), and out-of-chapter-scope targets all collapse
  -- to one generic error so a steward holding a guessed form UUID cannot use
  -- the status-specific raises below as an existence oracle for another
  -- member's in-progress filing.
  if not found or rec.user_id = caller or rec.status in ('draft', 'returned')
     or not private.steward_reads_form(rec.id)
     -- #15944: a new case lands in the chapter the member has open, so it is
     -- opened only while that chapter is one this Steward covers, as before.
     or not public.staff_can_see_user(rec.user_id, 'steward') then
    raise exception 'form not found or your own' using errcode = '22023';
  end if;
  if rec.status <> 'approved' then
    raise exception 'only approved forms can be opened as cases' using errcode = '22023';
  end if;
  if rec.template_key not in ('grievance', 'alliance_grievance') then
    raise exception 'only grievance forms can be opened as cases' using errcode = '22023';
  end if;
  if rec.case_id is not null then
    raise exception 'this form already has a case' using errcode = '22023';
  end if;

  -- server-generated reference (pre-mortem #3): the form id is member-visible,
  -- so a reference derived from it could be pre-inserted to block this call.
  -- The reference is the same GR-YYYY-NNNNN every other case writer makes:
  -- private.member_case_suffix() draws five CSPRNG digits on the server, so
  -- the member can neither predict nor choose it (members have no insert on
  -- member_cases). Only a collision with one of the member's own references
  -- (the (user_id, reference) unique constraint) is retried, with a fresh
  -- case id and a fresh suffix on every try; any other unique violation is
  -- re-raised unchanged. The case_id-null guard keeps this single-shot, and
  -- exhausting the bounded retry surfaces as the same clean error rather than
  -- a duplicate case. No action-log write here: steward actions never mint
  -- member points.
  attempts := 0;
  loop
    attempts := attempts + 1;
    new_case := extensions.gen_random_uuid();
    ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (id, user_id, reference, title, case_type, articles, step)
      values (
        new_case,
        rec.user_id,
        ref,
        coalesce(nullif(pg_catalog.btrim(pg_catalog.left(coalesce(rec.answers->>'summary', ''), 200)), ''), 'Grievance from submitted form'),
        'Grievance',
        pg_catalog.btrim(pg_catalog.left(coalesce(rec.answers->>'articles', ''), 200)),
        'Intake')
      returning id into new_case;
      exit;
    exception when unique_violation then
      get stacked diagnostics violated = constraint_name;
      if violated is distinct from 'member_cases_user_id_reference_key' then
        raise;
      end if;
      if attempts >= 5 then
        raise exception 'a case with this reference already exists for the member' using errcode = '23505';
      end if;
    end;
  end loop;

  update public.member_forms set case_id = new_case, updated_at = now() where id = p_form_id and private.member_form_case_readable(p_form_id);

  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Caso de queja abierto',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — tu delegado abrió el caso ' || ref || ' a partir de tu formulario aprobado. Síguelo en Casos.', 'cases');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Grievance case opened',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang) || ' — your steward opened case ' || ref || ' from your approved form. Track it under Cases.', 'cases');
  end if;

  perform private.learning_case_journal('case_create', new_case, null);
  return new_case;
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.can_access_form_filing(p_form_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and exists (
      select 1 from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
      where f.id = p_form_id and f.status = 'approved'
        and (f.user_id = (select auth.uid())
          or (public.member_has_role(array['steward'])
            and private.steward_reads_form(f.id)))
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_form_filing_status(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  rec record;
  current_digest text;
  filer_signature record;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into rec from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f where f.id = p_form_id;
  if not found or not (public.form_is_owned_by_caller(p_form_id)
    or (rec.status in ('submitted', 'in_review', 'approved')
      and public.member_has_role(array['steward'])
      and private.steward_reads_form(rec.id))) then
    raise exception 'form unavailable' using errcode = '22023';
  end if;
  current_digest := private.form_content_digest(p_form_id);
  select s.signature_kind, s.typed_name into filer_signature
    from private.member_form_signatures s
    where s.form_id = rec.id and s.signer_kind = 'filer'
      and s.signer_user_id = rec.user_id and s.content_digest = current_digest;
  return pg_catalog.jsonb_build_object(
    'formId', rec.id, 'status', rec.status,
    'filerSigned', exists (select 1 from private.member_form_signatures s
      where s.form_id = rec.id and s.signer_kind = 'filer'
        and s.signer_user_id = rec.user_id and s.content_digest = current_digest),
    'filerSignedAt', rec.filer_signed_at,
    'signatureRequired', private.form_template_requires_signature(rec.template_key),
    'filerSignatureKind', filer_signature.signature_kind,
    'filerTypedName', filer_signature.typed_name,
    'cosignatures', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'cosignerId', c.id, 'kind', cs.signature_kind, 'typedName', cs.typed_name)
      order by c.invited_at, c.id)
      from public.member_form_cosigners c
      join private.member_form_signatures cs on cs.cosigner_id = c.id
        and cs.signer_kind = 'cosigner'
        and cs.signature_digest = c.signature_digest
        and cs.content_digest = current_digest
      where c.form_id = rec.id and c.status = 'accepted'), '[]'::jsonb),
    'contentDigest', rec.content_digest,
    'artifactDigest', rec.artifact_digest,
    'artifactApprovedAt', rec.artifact_approved_at,
    'uploadTimeZone', private.record_time_zone(rec.organization_id,
      (select chapter_id from public.member_profiles where id = caller)),
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', ff.id, 'bucketId', ff.bucket_id, 'objectName', ff.object_name,
      'filename', ff.filename, 'mimeType', ff.mime_type,
      'sizeBytes', ff.size_bytes, 'confirmedAt', ff.confirmed_at,
      'uploadExpiresAt', case when ff.confirmed_at is null then ff.upload_expires_at end,
      'scanCurrent', private.private_upload_is_current(ff.bucket_id, ff.object_name))
      order by ff.created_at, ff.id) from public.member_form_files ff
      where ff.form_id = rec.id and ff.archived_at is null), '[]'::jsonb));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.can_read_member_form_object(p_bucket text, p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not private.member_pin_session_restricted() and exists (
    select 1 from public.member_form_files ff join public.member_forms f on f.id=ff.form_id
    where ff.bucket_id=p_bucket and ff.object_name=p_name and ff.confirmed_at is not null and ff.archived_at is null
      and private.member_form_scope_and_identity_allowed(f)
      and (f.user_id=(select auth.uid())
        or (f.status in ('submitted','in_review','approved') and public.member_has_role(array['steward']) and private.steward_reads_form(f.id))
        or private.member_draft_shared_to_caller(f)));
$function$;

CREATE OR REPLACE FUNCTION public.form_owner_in_steward_scope(p_form_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select private.steward_reads_form(f.id)
     from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f
     where f.id = p_form_id),
    false);
$function$;

CREATE OR REPLACE FUNCTION private.learning_undo_case(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  case_row public.member_cases%rowtype;
  earlier jsonb;
  blocking_file text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'case_create' then return null; end if;
    return private.learning_case_state_from(
      (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  end if;
  select c.* into case_row from public.member_cases c where c.id = target;
  if p_mode = 'check' then
    -- Today's rule for changing the case: its owner, or staff who can work on it.
    if case_row.id is null or not private.mfa_satisfied() or not (
        (case_row.user_id = caller and private.chapter_case_readable(case_row))
        or private.casework_staff_can_access(case_row.id)
        -- Whoever opened the case at intake may undo that, under the same
        -- intake rule open_member_case applies, assigned or not.
        or (p_entry ->> 'action_kind' = 'case_create' and (
          private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')))) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Undoing a member's own edit is still the member changing status,
    -- deadline and step: refused once a steward, a coordinator or an
    -- organization procedure holds the case, as update_my_member_case refuses
    -- the edit itself (#7980). Staff who can work on the case keep their undo,
    -- and so does an undo whose chain also undoes the caller's own creation of
    -- this case: the case goes as a whole, under the case_create checks below.
    if p_entry ->> 'action_kind' = 'case_edit' and not private.casework_staff_can_access(case_row.id)
       and not exists (
         select 1 from private.learning_action_journal created
         where created.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and created.action_kind = 'case_create'
           and created.target_table = 'public.member_cases'
           and created.target_id = target::text
           and created.actor_user_id = caller)
       and private.member_case_managed(case_row) then
      raise exception 'case is managed by its representative' using errcode = '42501';
    end if;
    -- A step this edit moved cannot go back by hand once a procedure governs
    -- the case: the procedure's own transition is the only way to move it.
    -- The step is the one the newer undos in this chain leave (projected).
    if p_entry ->> 'action_kind' = 'case_edit'
       and coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) is distinct from (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)
       and private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null
       -- A step the caller's own transition moved goes back by the reverse
       -- transition (20261104123000); any other step change still does not.
       and not exists (select 1 from public.casework_step_transitions st
         where st.case_id = target and st.to_step = coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) and st.transitioned_by = caller
           and st.from_step = (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)) then
      raise exception 'this case now follows a procedure; move its step there' using errcode = '55000';
    end if;
    -- #13080: another person's archived upload blocks undoing the case's
    -- creation (20261206104190), because the case would go and the file
    -- with it, where no restore reaches. The refusal keeps its message and
    -- names the file in its detail.
    if p_entry ->> 'action_kind' = 'case_create' then
      select f.filename into blocking_file from public.member_case_files f
        where f.case_id = target and f.removal_requested_at is null
          and f.archived_at is not null and f.uploaded_by is distinct from caller
        order by f.archived_at, f.id limit 1;
      if blocking_file is not null then
        raise exception 'someone else has changed this since' using errcode = 'PT409',
          detail = pg_catalog.format('archived file: %s', blocking_file);
      end if;
    end if;
    -- Opening a case is undone only while nobody else has worked on it:
    -- no one else's note, contact, file, outcome, audited action or change
    -- in its history.
    if p_entry ->> 'action_kind' = 'case_create' and (
        exists (select 1 from public.member_case_updates u
          where u.case_id = target and u.learning_undone_at is null and u.author_user_id is distinct from caller)
        or exists (select 1 from public.member_case_files f
          where f.case_id = target and f.removal_requested_at is null and f.uploaded_by is distinct from caller)
        or exists (select 1 from public.member_case_outcomes o where o.case_id = target and o.recorded_by is distinct from caller)
        or exists (select 1 from public.member_case_contacts k where k.case_id = target and k.coordinator_id is distinct from caller)
        or exists (select 1 from public.coordinator_case_audit a where a.case_id = target and a.actor_id is distinct from caller)
        -- A President's review and a steward's identity-privacy decision
        -- leave no case history row, so they are checked here (#7000 r2s2, r2g1).
        or exists (select 1 from public.member_vp_case_reviews r where r.case_id = target and r.reviewed_by is distinct from caller)
        -- An administrator's Action Lab action on the case (#7000 r3s3).
        or exists (select 1 from public.organization_object_action_runs a
          where a.target_kind = 'member_case' and a.target_id = target and a.actor_user_id is distinct from caller)
        or exists (select 1 from public.member_admin_audit a
          where a.action = 'grievance_identity_visibility_updated' and a.detail ->> 'caseId' = target::text
            and a.actor is distinct from caller)
        or exists (select 1 from private.casework_record_versions v
          where v.case_id = target and v.actor is not null and v.actor is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id
             -- #12830: and convert's unit scope.
             and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id))) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    if p_entry ->> 'action_kind' = 'case_create' then
      -- Ordinary staff intake uses open_member_case's current predicate.
      -- Conversion, import and approved forms have their own gates instead;
      -- none acquires an unrelated intake requirement from this handler.
      if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is null
         and not exists (select 1 from public.member_forms f where f.case_id = target)
         and not exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and case_row.user_id is distinct from caller
         and not (private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')) then
        raise exception 'case intake authority required' using errcode = '42501';
      end if;
      -- Freeing an approved form is open_form_as_case's steward-only action,
      -- even when an admin or coordinator could otherwise open a case.
      -- Evaluate the unlinked form the forward writer saw, without changing
      -- its stored row: linked-case readability is not form-opening authority.
      if exists (select 1 from public.member_forms f where f.case_id = target)
         and (not public.member_has_role(array['steward']) or exists (
           select 1 from public.member_forms f where f.case_id = target
             and (f.user_id = caller or not private.member_form_scope_and_identity_allowed(
                 pg_catalog.jsonb_populate_record(f, '{"case_id": null}'::jsonb))
               or not private.steward_reads_form(f.id)
               or not public.staff_can_see_user(f.user_id, 'steward')))) then
        raise exception 'steward role and form scope required' using errcode = '42501';
      end if;
      -- Import children retain the parent's provenance. A broad case role
      -- must not stand in for the import writer's current organization admin.
      if exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and private.require_member_operations_admin() is distinct from case_row.organization_id then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  -- #12684: an undo erases practice data, so no frozen Casework week of the
  -- organization keeps counting it; each reader's next read recomputes the
  -- weeks under the live guard. The exclusive graph lock is already held.
  delete from private.pulse_casework_frozen_weeks w where w.organization_id = case_row.organization_id;

  if p_entry ->> 'action_kind' = 'case_create' then
    update public.member_cases c set learning_undone_at = pg_catalog.clock_timestamp()
    where c.id = target and c.learning_undone_at is null;
    -- A form the case was opened from can be opened as a case again.
    update public.member_forms f set case_id = null, updated_at = pg_catalog.now() where f.case_id = target;
    -- An intake report converted into the case goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;
  earlier := private.learning_case_state_from(
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  if earlier is null then
    raise exception 'this practice action can no longer be undone' using errcode = '55000';
  end if;
  perform private.restore_case_deadline_zone('member_cases', target,
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  update public.member_cases c
  set title = earlier ->> 'title', deadline = (earlier ->> 'deadline')::date, case_type = earlier ->> 'case_type',
      articles = earlier ->> 'articles', status = earlier ->> 'status', description = earlier ->> 'description',
      filing_status = earlier ->> 'filing_status', incident_date = (earlier ->> 'incident_date')::date,
      remedy_sought = earlier ->> 'remedy_sought'
  where c.id = target;
  -- An unused restore never outlives its statement.
  perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
  -- The step guard fires only on a real change; a step the edit did not
  -- move is left alone.
  if case_row.step is distinct from earlier ->> 'step' then
    if private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null then
      perform private.learning_reverse_transition(target, case_row.step, earlier ->> 'step');
    end if;
    update public.member_cases c set step = earlier ->> 'step' where c.id = target;
  end if;
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.member_form_scope_and_identity_allowed(p_form public.member_forms)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Ordinary case-less forms already pass this restrictive predicate. Avoid
  -- consulting draft-sharing or role scopes for that unconditional branch.
  select case when p_form.case_id is null and p_form.template_key not in ('grievance','alliance_grievance')
    then true else (p_form.user_id=(select auth.uid())
    or (p_form.template_key='alliance_grievance' and public.caller_is_accepted_cosigner(p_form.id))
    or private.member_draft_shared_to_caller(p_form)
    or (p_form.case_id is null and (p_form.template_key not in ('grievance','alliance_grievance')
      -- #15944: the member's chapter in the form's own union, and that union open for the Steward.
      or (private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at)) is not distinct from private.current_member_organization()
        and private.actor_role_covers_member((select auth.uid()),private.member_chapter_in_union(p_form.user_id,
          private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at))),'steward',p_form.user_id,true))))
    or exists(select 1 from public.member_cases c where c.id=p_form.case_id and private.chapter_case_readable(c))) end;
$function$;

CREATE OR REPLACE FUNCTION private.member_form_actor_scope_and_identity_allowed(p_actor uuid, p_form public.member_forms)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_actor is not null and (p_form.user_id=p_actor or (
    -- #15944: the member's chapter in the form's own union.
    private.actor_role_covers_member(p_actor,private.member_chapter_in_union(p_form.user_id,
      private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at))),'steward',p_form.user_id,p_form.template_key in ('grievance','alliance_grievance'))
    and (p_form.case_id is null or exists(select 1 from public.member_cases c
      where c.id=p_form.case_id and private.actor_case_scope_and_identity_allowed(p_actor,c)
        and private.actor_role_covers_member(p_actor,c.chapter_id,'steward',c.user_id,true)))));
$function$;

CREATE OR REPLACE FUNCTION public.get_form_filing_payload(p_form_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  payload jsonb;
  rec record;
  current_digest text;
  filer_digest text;
  revalidated_digest text;
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select f.*, p.chapter_id as owner_chapter into rec
  from (select scope_form.* from public.member_forms scope_form where private.member_form_actor_scope_and_identity_allowed(p_user_id,scope_form)) f
  left join public.member_profiles p on p.id = f.user_id
  where p_user_id is not null
    and f.id = p_form_id
    and f.status = 'approved'
    and f.artifact_digest is not null
    and (f.user_id = p_user_id or exists (
      select 1 from public.member_roles r
      where r.user_id = p_user_id
        and r.role = 'steward'
        and (r.chapter_id is null or r.chapter_id = private.member_chapter_in_union(f.user_id,
          private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))))
    ));
  if not found then raise exception 'filing unavailable' using errcode = '22023'; end if;

  current_digest := private.form_content_digest(p_form_id);
  select s.signature_digest into filer_digest
  from private.member_form_signatures s
  where s.form_id = p_form_id
    and s.signer_kind = 'filer'
    and s.signer_user_id = rec.user_id
    and s.content_digest = current_digest
    and s.signature_digest = rec.filer_signature_digest
    and s.signature_digest = private.form_signature_digest(
      current_digest, rec.user_id, s.strokes);
  -- A template that is not a signed statement may have been approved
  -- unsigned; the artifact digest below still binds whichever it was.
  if current_digest is null
     or rec.content_digest is distinct from current_digest
     or (filer_digest is null and private.form_template_requires_signature(rec.template_key)) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.member_form_cosigners c
    where c.form_id = p_form_id and c.status = 'accepted'
      and (c.signature_digest is null or not exists (
        select 1 from private.member_form_signatures s
        where s.cosigner_id = c.id
          and s.signer_kind = 'cosigner'
          and s.signature_digest = c.signature_digest
          and s.content_digest = current_digest
          and s.signature_digest = private.form_signature_digest(
            current_digest, c.id, s.strokes)
      ))
  ) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.member_form_files ff
    where ff.form_id = p_form_id and ff.confirmed_at is not null
      and ff.deletion_requested_at is null and ff.archived_at is null
      and not private.private_upload_is_current(ff.bucket_id, ff.object_name)
  ) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  revalidated_digest := private.form_artifact_digest(
    p_form_id, current_digest, filer_digest, rec.review_note,
    rec.artifact_approved_by, rec.artifact_approved_at);
  if rec.artifact_digest is distinct from revalidated_digest then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;

  select pg_catalog.jsonb_build_object(
    'form', pg_catalog.to_jsonb(f),
    'template', pg_catalog.to_jsonb(t),
    'filer', pg_catalog.jsonb_build_object('id', p.id, 'name', p.full_name),
    'filerSignature', (select pg_catalog.jsonb_build_object(
      'strokes', s.strokes, 'signedAt', s.consented_at,
      'signatureDigest', s.signature_digest)
      from private.member_form_signatures s
      where s.form_id = f.id and s.signer_kind = 'filer'
        and s.signature_digest = f.filer_signature_digest
        and s.content_digest = f.content_digest),
    'cosigners', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id, 'email', c.invited_email, 'status', c.status,
      'signedAt', c.signed_at, 'signatureDigest', c.signature_digest,
      'strokes', cs.strokes)
      order by c.invited_at, c.id)
      from public.member_form_cosigners c
      left join private.member_form_signatures cs on cs.cosigner_id = c.id
        and cs.signature_digest = c.signature_digest
        and cs.content_digest = f.content_digest
      where c.form_id = f.id), '[]'::jsonb),
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ff)
      order by ff.created_at, ff.id) from public.member_form_files ff
      where ff.form_id = f.id and ff.confirmed_at is not null and ff.archived_at is null
        and private.private_upload_is_current(ff.bucket_id, ff.object_name)), '[]'::jsonb),
    'approval', pg_catalog.jsonb_build_object(
      'approvedBy', f.artifact_approved_by, 'approvedAt', f.artifact_approved_at,
      'reviewerName', rp.full_name, 'note', f.review_note,
      'artifactDigest', f.artifact_digest)
  ) into payload
  from (select scope_form.* from public.member_forms scope_form where private.member_form_actor_scope_and_identity_allowed(p_user_id,scope_form)) f
  join public.form_templates t on t.key = f.template_key and t.version = f.template_version
  left join public.member_profiles p on p.id = f.user_id
  left join public.member_profiles rp on rp.id = f.artifact_approved_by
  where p_user_id is not null
    and f.id = p_form_id
    and f.status = 'approved'
    and f.artifact_digest is not null
    and (f.user_id = p_user_id or exists (
      select 1 from public.member_roles r
      where r.user_id = p_user_id
        and r.role = 'steward'
         and (r.chapter_id is null or r.chapter_id = private.member_chapter_in_union(f.user_id,
          private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))))
     ));
  if payload is null then raise exception 'filing unavailable' using errcode = '22023'; end if;
  return payload;
end
$function$;

CREATE OR REPLACE FUNCTION private.conversation_named_item_payload(p_kind text, p_id uuid, p_locale text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'title',private.record_translation_text('public.form_templates',pg_catalog.jsonb_build_array(template.key,template.version)::text,'label',p_locale,template.label_en),
      'templateKey',f.template_key,'status',f.status,'dueOn',null,'closedAt',f.archived_at)
    into payload from public.member_forms f
    join public.member_profiles owner_profile on owner_profile.id=f.user_id
    join public.chapters owner_chapter on owner_chapter.id=owner_profile.chapter_id
    join lateral (select ft.key,ft.version,ft.label_en from public.form_templates ft
      where ft.key=f.template_key and ft.version=f.template_version and (ft.is_platform_seed or ft.organization_id=org)
        and (pg_catalog.to_jsonb(f)->>'template_scope' is null
          or coalesce(pg_catalog.to_jsonb(ft)->>'template_scope',ft.organization_id::text,'platform')=pg_catalog.to_jsonb(f)->>'template_scope')
      order by (ft.organization_id is not null) desc limit 1) template on true
    where f.id=p_id and (f.user_id=caller and f.organization_id is null
        or private.item_union(f.user_id,f.organization_id,coalesce(f.submitted_at,f.created_at))=org
        -- #15944: a shared or co-signed draft has no union yet; it stands in the chapter its member has open.
        or f.organization_id is null and f.status in ('draft','returned') and owner_chapter.organization_id=org)
      and (f.user_id=caller
        or f.template_key='alliance_grievance' and public.caller_is_accepted_cosigner(f.id)
        or f.status in ('submitted','in_review') and f.user_id in (select private.steward_item_member_ids())
        or private.member_draft_shared_to_caller(f))
      and private.member_form_scope_and_identity_allowed(f)
      and (f.status<>'archived' or f.user_id=caller);
  end if;
  return payload;
end;
$function$;

CREATE OR REPLACE FUNCTION private.engagement_can_read_message_target(p_source_kind text, p_target_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_source_kind
    when 'private' then exists (
      select 1 from public.member_conversations conversation
      where conversation.id = p_target_id
        and (
          conversation.user_id = (select auth.uid())
          or private.steward_reads_item(conversation.user_id, conversation.organization_id, conversation.created_at)
        )
    )
    when 'channel' then exists (
      select 1
      from public.chapter_threads thread
      join public.chapter_spaces space on space.id = thread.space_id
      where thread.id = p_target_id and private.can_read_chapter_space(space)
    )
    when 'task' then exists (
      select 1 from public.chapter_task_messages message
      where message.task_id = p_target_id
        and ((select auth.uid()) = message.sender_id or (select auth.uid()) = message.recipient_id)
        and message.chapter_id = private.current_member_chapter()
    )
    else false
  end
$function$;

CREATE OR REPLACE FUNCTION public.create_chapter_task_from_source(p_source_kind text, p_source_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  learning_parent uuid;
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid;
  clean_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_source_kind, '')));
  clean_source_id text := pg_catalog.btrim(coalesce(p_source_id, ''));
  source_uuid uuid;
  source_found boolean := false;
  source_is_current boolean := true;
  task_title text;
  attachment_label text;
  record_url text;
  task_workstream text;
  message_owner uuid;
  message_conversation uuid;
  case_row public.member_cases%rowtype;
  task_row public.chapter_tasks%rowtype;
  attachment_row public.chapter_task_attachments%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if clean_kind not in ('message', 'broadcast', 'notification', 'survey', 'case')
     or clean_source_id = ''
     or pg_catalog.char_length(clean_source_id) > 200 then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  if clean_kind in ('message', 'notification', 'case') then
    begin
      source_uuid := clean_source_id::uuid;
      clean_source_id := source_uuid::text;
    exception when invalid_text_representation then
      raise exception 'source unavailable' using errcode = '22023';
    end;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));

  select p.chapter_id, c.organization_id into caller_chapter, caller_org
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id
  where p.id = caller;
  if caller_chapter is null then
    raise exception 'source unavailable' using errcode = '22023';
  end if;
  if not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  case clean_kind
    when 'message' then
      select m.user_id, m.conversation_id into message_owner, message_conversation
      from public.member_messages m
      where m.id = source_uuid
        and m.learning_removal_held_at is null
        and m.sender_kind = 'member'
        and (
          m.user_id = caller
          or exists (select 1 from public.member_conversations source where source.id = m.conversation_id
            and private.steward_reads_item(m.user_id, source.organization_id, source.created_at))
        );
      source_found := found;
      task_title := 'Follow up on member message';
      attachment_label := 'Authorized member message';
      record_url := case when message_owner = caller
        then '/m/messages?conversation=' || message_conversation::text
        else '/m/steward?thread=' || message_conversation::text
      end;
    when 'broadcast' then
      select b.retracted_at is null into source_is_current
      from public.member_broadcasts b
      where b.id = clean_source_id
        and b.organization_id is not null
        and caller_org is not null
        and b.organization_id = caller_org
        and private.can_read_member_broadcast(b.id);
      source_found := found;
      task_title := 'Review chapter broadcast';
      attachment_label := 'Authorized chapter broadcast';
      record_url := '/m/messages?broadcast=' || clean_source_id;
    when 'notification' then
      select true into source_found
      from public.member_notifications n
      where n.id = source_uuid
        and n.user_id = caller;
      source_found := found;
      task_title := 'Review notification';
      attachment_label := 'Authorized notification';
      record_url := '/m/messages?notification=' || clean_source_id;
    when 'survey' then
      select s.active into source_is_current
      from public.member_surveys s
      where s.id = clean_source_id
        and s.chapter_id is not null
        and s.chapter_id = caller_chapter;
      source_found := found;
      task_title := 'Follow up on survey';
      attachment_label := 'Authorized survey';
      record_url := '/m/voting?survey=' || clean_source_id;
    when 'case' then
      select c.* into case_row
      from public.member_cases c
      where c.id = source_uuid and private.casework_can_read(c.id)
        and (
          c.user_id = caller
          or (
            c.steward_user_id = caller
            and (private.member_has_chapter_role(caller_chapter, array['steward']) or private.chapter_staff_member_allowed(caller_chapter, c.user_id, array['steward']))
          )
          or private.coordinator_covers_case(c)
        );
      source_found := found;
      source_is_current := case_row.status = 'active';
      task_title := 'Follow up on grievance';
      attachment_label := 'Authorized grievance';
      record_url := case
        when case_row.user_id = caller then '/m/cases?case=' || clean_source_id
        when case_row.steward_user_id = caller
          and (private.member_has_chapter_role(caller_chapter, array['steward']) or private.chapter_staff_member_allowed(caller_chapter, case_row.user_id, array['steward']))
          then '/m/steward?case=' || clean_source_id
        else '/m/coordinator?case=' || clean_source_id
      end;
  end case;

  if not source_found then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      caller_chapter || pg_catalog.chr(31) || clean_kind || pg_catalog.chr(31) || clean_source_id,
      0
    )
  );

  select a.* into attachment_row
  from public.chapter_task_attachments a
  where a.chapter_id = caller_chapter
    and a.source_kind = clean_kind
    and a.source_id = clean_source_id;
  if found then
    select t.* into task_row
    from public.chapter_tasks t
    where t.id = attachment_row.task_id and t.deleted_at is null;
    if not found then
      raise exception 'linked task was archived' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'task', pg_catalog.to_jsonb(task_row),
      'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
      'created', false
    );
  end if;

  if not source_is_current then
    raise exception 'source unavailable' using errcode = '22023';
  end if;

  select w.name into task_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
  order by
    (pg_catalog.lower(pg_catalog.btrim(w.name)) = 'general') desc,
    pg_catalog.lower(pg_catalog.btrim(w.name)),
    w.name,
    w.id
  limit 1
  for key share of w;
  if task_workstream is null then
    raise exception 'chapter has no available task workstream' using errcode = '22023';
  end if;

  insert into public.chapter_tasks (
    title, description, status, priority, task_type, workstream,
    assignee_id, start_date, due_date, progress, blocked, milestone, order_index
  ) values (
    task_title, '', 'to_do', 'medium', 'general', task_workstream,
    null, null, null, 0, false, false, 0
  ) returning * into task_row;

  insert into public.chapter_task_attachments (
    task_id, chapter_id, label, record_url, created_by, source_kind, source_id
  ) values (
    task_row.id, caller_chapter, attachment_label, record_url, caller,
    clean_kind, clean_source_id
  ) returning * into attachment_row;

  insert into public.chapter_task_activity (
    task_id, chapter_id, actor_id, action, to_value
  ) values (
    task_row.id, caller_chapter, caller, 'attachment_added', attachment_row.id::text
  );

  learning_parent := private.learning_task_journal('task_create', task_row.id, null);
  perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_row.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_row.id::text)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'task', pg_catalog.to_jsonb(task_row),
    'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
    'created', true
  );
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.create_member_contact_note(p_conversation_id uuid, p_note text, p_source_message_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  conversation public.member_conversations%rowtype;
  member_chapter text;
  new_id uuid;
begin
  if caller is null or not public.member_has_role(array['steward'])
     or not private.can_actor_send_private_message(caller, p_conversation_id, 'steward') then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_note, ''))) not between 1 and 2000 then
    raise exception 'note must be between 1 and 2000 characters' using errcode = '22023';
  end if;
  select c.* into conversation from public.member_conversations c where c.id = p_conversation_id;
  -- #15944: the note belongs to the member's chapter in the conversation's union.
  member_chapter := private.member_chapter_in_union(conversation.user_id,
    private.item_union(conversation.user_id, conversation.organization_id, conversation.created_at));
  if member_chapter is null then raise exception 'conversation unavailable' using errcode = '22023'; end if;
  if p_source_message_id is not null and not exists (
    select 1 from public.member_messages m
    where m.id = p_source_message_id and m.conversation_id = conversation.id and m.learning_removal_held_at is null
  ) then raise exception 'message unavailable' using errcode = '22023'; end if;
  insert into public.member_contact_notes(
    conversation_id, member_user_id, chapter_id, author_id, source_message_id, note)
  values (
    conversation.id, conversation.user_id, member_chapter, caller,
    p_source_message_id, pg_catalog.btrim(p_note))
  returning id into new_id;
  return pg_catalog.jsonb_build_object('id', new_id, 'created', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_sent_messages(p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(source_kind text, place_id uuid, place_title text, message_id uuid, preview text, sent_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          or (m.user_id in (select private.steward_item_member_ids())
            and private.item_union(c.user_id, c.organization_id, c.created_at) is not distinct from private.current_member_organization()))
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
          or (m.user_id in (select private.steward_item_member_ids())
            and private.item_union(c.user_id, c.organization_id, c.created_at) is not distinct from private.current_member_organization()))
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

CREATE OR REPLACE FUNCTION public.get_member_conversation_legal_holds(p_conversation_ids uuid[])
 RETURNS TABLE(conversation_id uuid, held boolean, reason_code text, placed_at timestamp with time zone, can_manage boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  is_admin boolean;
begin
  caller := (select auth.uid());
  if caller is null or not public.member_has_role(array['steward', 'coordinator', 'admin']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_conversation_ids is null or pg_catalog.cardinality(p_conversation_ids) > 100 then
    raise exception 'at most 100 conversations per call' using errcode = '22023';
  end if;
  is_admin := public.member_has_role(array['admin']);

  return query
  select v.id,
         (h.conversation_id is not null),
         case when is_admin then h.reason_code end,
         case when is_admin then h.placed_at end,
         is_admin
  from public.member_conversations v
  left join public.member_message_legal_holds h
    on h.conversation_id = v.id and h.released_at is null
  where v.id = any(p_conversation_ids)
    and (
      (is_admin and coalesce(
        -- #15944: the conversation's own union.
        private.item_union(v.user_id, v.organization_id, v.created_at),
        h.organization_id
      ) = private.current_member_organization())
      or private.steward_reads_item(v.user_id, v.organization_id, v.created_at)
    )
  order by v.id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_legal_hold_conversations(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0)
 RETURNS TABLE(conversation_id uuid, conversation_title text, member_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  org uuid;
begin
  caller := (select auth.uid());
  org := (select private.current_member_organization());
  if caller is null or org is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_offset > 100000
     or pg_catalog.length(coalesce(p_search, '')) > 200 then
    raise exception 'invalid page' using errcode = '22023';
  end if;

  return query
  select v.id, v.title, p.full_name
  from public.member_conversations v
  join public.member_profiles p on p.id = v.user_id
  -- #15944: the conversation's own union, asked only of this union's people.
  where v.user_id in (select m.user_id from public.organization_memberships m where m.organization_id = org)
    and (v.organization_id is null or v.organization_id = org)
    and private.item_union(v.user_id, v.organization_id, v.created_at) = org
    and (coalesce(p_search, '') = ''
         or p.full_name ilike '%' || p_search || '%'
         or v.title ilike '%' || p_search || '%')
  order by v.updated_at desc, v.id
  limit 26 offset p_offset;
end;
$function$;

CREATE OR REPLACE FUNCTION public.place_member_message_legal_hold(p_conversation_id uuid, p_reason_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid;
  org uuid;
  conversation_org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  org := (select private.current_member_organization());
  if caller is null or org is null or not private.mfa_satisfied()
     or not public.member_has_role(array['admin']) then
    raise exception 'authorization required' using errcode = '42501';
  end if;
  if p_reason_code is null or p_reason_code not in (
    'litigation', 'arbitration', 'agency_charge', 'internal_investigation'
  ) then
    raise exception 'unsupported legal hold reason' using errcode = '22023';
  end if;

  perform private.lock_member_message_conversation(p_conversation_id);

  -- The conversation must belong to the administrator's own tenant. Resolving
  -- through member_profiles keeps the check on the same path the rest of the
  -- organization scope uses instead of trusting a client-supplied tenant.
  -- #15944: the union is the conversation's own.
  select coalesce(private.item_union(v.user_id, v.organization_id, v.created_at), h.organization_id) into conversation_org
  from public.member_conversations v
  left join public.member_message_legal_holds h on h.conversation_id = v.id
  where v.id = p_conversation_id;
  if conversation_org is null or conversation_org is distinct from org then
    raise exception 'authorization required' using errcode = '42501';
  end if;

  insert into public.member_message_legal_holds (
    conversation_id, organization_id, reason_code, placed_by
  ) values (p_conversation_id, org, p_reason_code, caller)
  on conflict (conversation_id) do update
    set organization_id = excluded.organization_id,
        reason_code = excluded.reason_code,
        placed_by = excluded.placed_by,
        placed_at = pg_catalog.now(),
        released_by = null,
        released_at = null
    where public.member_message_legal_holds.released_at is not null;

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    org, 'privacy', 'message.legal_hold_placed', 'settings_change', caller,
    'message_legal_hold', p_conversation_id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('reasonCode', p_reason_code, 'operation', 'hold')
  );

  return pg_catalog.jsonb_build_object('held', true, 'reasonCode', p_reason_code);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_conversations(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_after_updated timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, title text, updated_at timestamp with time zone, member_name text, member_initials text, last_body text, last_sender_kind text, last_created_at timestamp with time zone, message_count bigint, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := nullif(trim(coalesce(p_search, '')), '');
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_filter not in ('all', 'awaiting') then
    raise exception 'unknown thread filter' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_updated is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- "Awaiting reply" is a property of the latest message, so the count has to
  -- evaluate the same latest-message subquery the page does — counting rows
  -- the page would not serve is exactly the KPI drift this wave removes.
  select count(*) into total
  from public.member_conversations c
  where (pattern is null
      or c.title ilike pattern
      or exists (
        select 1 from public.member_profiles pr
        where pr.id = c.user_id and pr.full_name ilike pattern)
      or c.user_id in (select away.member_id from private.steward_item_members_away() away where away.full_name ilike pattern))
    and (p_filter = 'all' or (
      select m.sender_kind from public.member_messages m
      where m.conversation_id = c.id and m.learning_removal_held_at is null
      order by m.created_at desc, m.id desc
      limit 1) = 'member');

  return query
  select c.id, c.user_id, c.title, c.updated_at,
         coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials),
         last.body, last.sender_kind, last.created_at,
         (select count(*) from public.member_messages mc where mc.conversation_id = c.id and mc.learning_removal_held_at is null),
         total
  from public.member_conversations c
  left join public.member_profiles pr on pr.id = c.user_id
  -- #15944: the name beside an item of this union while the member has another union open.
  left join private.steward_item_members_away() away on away.member_id = c.user_id
  left join lateral (
    select m.body, m.sender_kind, m.created_at
    from public.member_messages m
    where m.conversation_id = c.id and m.learning_removal_held_at is null
    order by m.created_at desc, m.id desc
    limit 1
  ) last on true
  where (pattern is null
      or c.title ilike pattern
      or exists (
        select 1 from public.member_profiles p2
        where p2.id = c.user_id and p2.full_name ilike pattern)
      or c.user_id in (select found.member_id from private.steward_item_members_away() found where found.full_name ilike pattern))
    and (p_filter = 'all' or last.sender_kind = 'member')
    and (p_after_id is null or (c.updated_at, c.id) < (p_after_updated, p_after_id))
  order by c.updated_at desc, c.id desc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_requests(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_after_created timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, user_id uuid, lesson_id text, status text, created_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  needle text := nullif(trim(coalesce(p_search, '')), '');
  pattern text;
  total bigint;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'open', 'requested', 'acknowledged', 'closed') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('newest', 'oldest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_created is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select count(*) into total
  from public.member_steward_requests r
  where (p_status = 'all'
      or (p_status = 'open' and r.status <> 'closed')
      or r.status = p_status)
    and (pattern is null or exists (
      select 1 from public.member_profiles pr
      where pr.id = r.user_id and pr.full_name ilike pattern)
      or r.user_id in (select away.member_id from private.steward_item_members_away() away where away.full_name ilike pattern));

  if p_sort = 'newest' then
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and p2.full_name ilike pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where found.full_name ilike pattern))
      and (p_after_id is null or (r.created_at, r.id) < (p_after_created, p_after_id))
    order by r.created_at desc, r.id desc
    limit page_limit;
  else
    return query
    select r.id, r.user_id, r.lesson_id, r.status, r.created_at,
           coalesce(pr.full_name, away.full_name), coalesce(pr.initials, away.initials), total
    from public.member_steward_requests r
    left join public.member_profiles pr on pr.id = r.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id = r.user_id
    where (p_status = 'all'
        or (p_status = 'open' and r.status <> 'closed')
        or r.status = p_status)
      and (pattern is null or exists (
        select 1 from public.member_profiles p2
        where p2.id = r.user_id and p2.full_name ilike pattern)
        or r.user_id in (select found.member_id from private.steward_item_members_away() found where found.full_name ilike pattern))
      and (p_after_id is null or (r.created_at, r.id) > (p_after_created, p_after_id))
    order by r.created_at asc, r.id asc
    limit page_limit;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_forms(p_status text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'oldest'::text, p_after_submitted timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS TABLE(id uuid, user_id uuid, template_key text, template_version integer, status text, answers jsonb, step integer, submitted_at timestamp with time zone, member_name text, member_initials text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  needle text := nullif(trim(coalesce(p_search, '')), '');
  pattern text;
begin
  if (select auth.uid()) is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_status not in ('all', 'submitted', 'in_review') then
    raise exception 'unknown status filter' using errcode = '22023';
  end if;
  if p_sort not in ('oldest', 'newest') then
    raise exception 'unknown sort' using errcode = '22023';
  end if;
  pattern := case when needle is null then null
    else '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- Materialize the RLS-authorized rows once for both count and page. No
  -- definer shortcut: the caller's existing form/profile policies still apply.
  return query
  with visible_forms as materialized (
    select f.*
    from public.member_forms f
    where f.status in ('submitted','in_review')
      and (p_status='all' or f.status=p_status)
      and (pattern is null or exists(select 1 from public.member_profiles search_profile
        where search_profile.id=f.user_id and search_profile.full_name ilike pattern)
        or f.user_id in (select found.member_id from private.steward_item_members_away() found where found.full_name ilike pattern))
  ), totals as (select count(*) as count from visible_forms),
  page as (
    select f.* from visible_forms f
    where p_after_id is null
      or (p_after_submitted is not null and (
        (p_sort='oldest' and f.submitted_at>p_after_submitted)
        or (p_sort is distinct from 'oldest' and f.submitted_at<p_after_submitted)
        or (f.submitted_at=p_after_submitted and (
          (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
        or f.submitted_at is null))
      or (p_after_submitted is null and f.submitted_at is null and (
        (p_sort='oldest' and f.id>p_after_id) or (p_sort is distinct from 'oldest' and f.id<p_after_id)))
    order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
      case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
      case when p_sort='oldest' then f.id end asc,
      case when p_sort is distinct from 'oldest' then f.id end desc
    limit page_limit
  )
  select f.id,f.user_id,f.template_key,f.template_version,f.status,f.answers,
    f.step::integer,f.submitted_at,coalesce(pr.full_name,away.full_name),coalesce(pr.initials,away.initials),totals.count
  from page f cross join totals left join public.member_profiles pr on pr.id=f.user_id
    -- #15944: the name beside an item of this union while the member has another union open.
    left join private.steward_item_members_away() away on away.member_id=f.user_id
  order by case when p_sort='oldest' then f.submitted_at end asc nulls last,
    case when p_sort is distinct from 'oldest' then f.submitted_at end desc nulls last,
    case when p_sort='oldest' then f.id end asc,
    case when p_sort is distinct from 'oldest' then f.id end desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_member_conversation(p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  conversation_id uuid;
  sent jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(caller::text, 0));
  if exists (
    select 1 from public.member_conversations c
    where c.user_id = caller and c.steward_user_id is null
      -- #15944: one general conversation in each union.
      and private.item_union(caller, c.organization_id, c.created_at) is not distinct from private.item_union(caller, private.current_member_organization(), pg_catalog.now())
  ) then
    raise exception 'a direct conversation already exists' using errcode = '23505';
  end if;

  insert into public.member_conversations (user_id, title, initials)
  values (caller, 'Chapter steward', 'CS')
  returning id into conversation_id;

  -- Reuse the current sole message writer so trimming, sender derivation,
  -- points minting, and the conversation touch retain one definition.
  sent := public.send_member_message(conversation_id, clean_body);
  return sent || pg_catalog.jsonb_build_object('conversationId', conversation_id);
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_member_steward_conversation(p_steward_user_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  caller_chapter text;
  conversation_id uuid;
  steward_name text;
  created boolean := false;
  sent jsonb;
begin
  if caller is null or not private.mfa_satisfied()
     or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_steward_user_id is null then
    raise exception 'a steward is required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '22023';
  end if;

  -- The member may only bind a conversation to a steward the roster would have
  -- shown them. Same organization-scoped helper the roster reads, so the write
  -- can never reach one steward further than the read.
  if not exists (
    select 1 from private.member_roster_stewards_for_chapter(caller_chapter) e
    where e.steward_id = p_steward_user_id
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(caller::text || ':' || p_steward_user_id::text, 0));

  select c.id into conversation_id
  from public.member_conversations c
  where c.user_id = caller and c.steward_user_id = p_steward_user_id
    -- #15944: one conversation with this Steward in each union.
    and private.item_union(caller, c.organization_id, c.created_at) is not distinct from private.current_member_organization()
  limit 1;

  if conversation_id is null then
    select p.full_name into steward_name
    from public.member_profiles p where p.id = p_steward_user_id;
    steward_name := coalesce(nullif(pg_catalog.btrim(coalesce(steward_name, '')), ''), 'Chapter steward');
    -- Two-argument pg_catalog.substring(string, pattern): the SQL `substring(x
    -- from y)` spelling cannot be schema-qualified, and search_path is ''.
    insert into public.member_conversations (user_id, title, initials, steward_user_id)
    values (
      caller,
      steward_name,
      pg_catalog.upper(
        pg_catalog.left(steward_name, 1)
        || coalesce(pg_catalog.substring(steward_name, ' (.)'), 'S')),
      p_steward_user_id
    )
    returning id into conversation_id;
    created := true;
  end if;

  -- Reuse the sole message writer so trimming, sender derivation, points
  -- minting and the conversation touch keep one definition.
  sent := public.send_member_message(conversation_id, clean_body);
  return sent || pg_catalog.jsonb_build_object(
    'conversationId', conversation_id,
    'stewardUserId', p_steward_user_id,
    'created', created);
end;
end;
end;
$function$;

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
        where c.user_id = rcpt and c.steward_user_id = caller
          -- #15944: the conversation of the union the event is in.
          and private.item_union(c.user_id, c.organization_id, c.created_at) = caller_org
        order by c.created_at, c.id limit 1;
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

CREATE OR REPLACE FUNCTION public.send_member_message(p_conversation_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();
declare
  caller     uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11));
  conv       record;
  sender     text;
  new_id     uuid;
  akey       text;
  awarded    integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  select c.id, c.user_id, c.steward_user_id into conv
  from public.member_conversations c
  where c.id = p_conversation_id
  for update;

  if not found or conv.user_id is distinct from caller then
    raise exception 'conversation not found' using errcode = '22023';
  end if;

  -- A "Chapter steward" conversation (no bound steward) is readable only by a
  -- steward of the member's chapter or an organization-wide steward. When no
  -- such person exists the message would reach nobody, so it is refused and
  -- nothing is stored (a first message also rolls back its new conversation).
  if conv.steward_user_id is null and not private.conversation_steward_reader_exists(conv.id) then
    raise exception 'no steward assigned' using errcode = '22023', detail = 'no_steward_assigned';
  end if;

  select p.full_name into sender from public.member_profiles p where p.id = caller;

  insert into public.member_messages (conversation_id, user_id, sender_kind, sender_name, body)
  values (
    p_conversation_id,
    caller,
    'member',
    coalesce(nullif(pg_catalog.btrim(coalesce(sender, '')), ''), 'Member'),
    clean_body)
  returning id into new_id;

  update public.member_conversations set updated_at = now() where id = p_conversation_id;

  akey := 'message-' || new_id::text;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'message')
  on conflict (user_id, action_key) do nothing;

  select e.points into awarded
  from public.member_point_events e
  where e.user_id = caller and e.action_key = akey;

  return pg_catalog.jsonb_build_object('messageId', new_id, 'awardedPoints', coalesce(awarded, 0));
end;
end;
end;$function$;

CREATE OR REPLACE FUNCTION public.reply_to_member_message(p_source_kind text, p_message_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
begin
  perform private.lock_message_lifecycle();
  declare caller uuid := (select auth.uid()); clean text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
    source public.member_messages%rowtype; post public.chapter_thread_posts%rowtype; result jsonb; new_id uuid; kind text;
  begin
    perform public.get_member_message_actions(p_source_kind, p_message_id);
    if pg_catalog.char_length(clean) not between 1 and 4000 then
      raise exception 'invalid message' using errcode = '22023';
    end if;
    if p_source_kind = 'private' then
      select * into source from public.member_messages where id = p_message_id;
      if private.can_actor_send_private_message(caller, source.conversation_id, 'member') is true then
        kind := 'member';
        if (select c.steward_user_id from public.member_conversations c where c.id = source.conversation_id) is null
           and not private.conversation_steward_reader_exists(source.conversation_id) then
          raise exception 'no steward assigned' using errcode = '22023', detail = 'no_steward_assigned';
        end if;
      elsif private.can_actor_send_private_message(caller, source.conversation_id, 'steward') is true
          and public.member_has_role(array['steward']) is true then kind := 'steward';
      else raise exception 'message unavailable' using errcode = '42501'; end if;
      result := (select pg_catalog.to_jsonb(m) from public.member_messages m
        where m.parent_message_id = p_message_id and m.sender_id = caller and m.body = clean
          and m.redacted_at is null and m.learning_removal_held_at is null and m.created_at > pg_catalog.clock_timestamp() - interval '60 seconds'
        order by m.created_at desc, m.id desc limit 1);
      if result is not null then return result; end if;
      perform private.message_action_admit();
      insert into public.member_messages(conversation_id, user_id, sender_kind, sender_name, body, parent_message_id, created_at)
        values(source.conversation_id, source.user_id, kind,
          case when kind = 'steward' then 'Chapter steward'
            else coalesce((select nullif(full_name, '') from public.member_profiles where id = caller), 'Member') end,
          clean, p_message_id, pg_catalog.clock_timestamp())
        returning id into new_id;
      update public.member_conversations set updated_at = pg_catalog.now() where id = source.conversation_id;
      result := (select pg_catalog.to_jsonb(m) from public.member_messages m where m.id = new_id);
    else
      select * into post from public.chapter_thread_posts where id = p_message_id;
      if not exists (select 1 from public.chapter_threads t join public.chapter_spaces s on s.id = t.space_id
        where t.id = post.thread_id and t.status = 'open' and private.can_read_chapter_space(s) is true
          and t.chapter_id = private.current_member_chapter()) then
        raise exception 'message unavailable' using errcode = '42501';
      end if;
      result := (select pg_catalog.to_jsonb(p) from public.chapter_thread_posts p
        where p.parent_post_id = p_message_id and p.author_id = caller and p.body = clean
          and p.deleted_at is null and p.created_at > pg_catalog.clock_timestamp() - interval '60 seconds'
        order by p.created_at desc, p.id desc limit 1);
      if result is not null then return result; end if;
      perform private.message_action_admit();
      insert into public.chapter_thread_posts(thread_id, body, parent_post_id)
        values(post.thread_id, clean, p_message_id) returning id into new_id;
      result := (select pg_catalog.to_jsonb(p) from public.chapter_thread_posts p where p.id = new_id);
    end if;
    perform private.message_action_audit(p_source_kind, new_id, 'replied');
    return result;
  end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.schedule_member_message(p_conversation_id uuid, p_body text, p_scheduled_for timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  conversation public.member_conversations%rowtype;
  sender_kind text;
  new_id uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if p_scheduled_for <= now() or p_scheduled_for > now() + interval '1 year' then
    raise exception 'invalid schedule time' using errcode = '22023';
  end if;
  select * into conversation from public.member_conversations where id = p_conversation_id for update;
  if not found then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  if private.can_actor_send_private_message(caller, p_conversation_id, 'member') then
    sender_kind := 'member';
    if conversation.steward_user_id is null and not private.conversation_steward_reader_exists(conversation.id) then
      raise exception 'no steward assigned' using errcode = '22023', detail = 'no_steward_assigned';
    end if;
  elsif public.member_has_role(array['steward'])
        and private.can_actor_send_private_message(caller, p_conversation_id, 'steward') then
    sender_kind := 'steward';
  else
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  insert into public.member_scheduled_messages(
    actor_id, conversation_id, recipient_id, sender_kind, body, scheduled_for)
  values (caller, conversation.id, conversation.user_id, sender_kind, clean_body, p_scheduled_for)
  returning id into new_id;
  perform private.learning_journal_append('scheduled_message_create', 'public.member_scheduled_messages', new_id::text, null,
    private.learning_fingerprint(private.learning_scheduled_message_state(new_id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object('id', new_id, 'status', 'pending');
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_scheduled_member_message(p_scheduled_message_id uuid, p_body text, p_scheduled_for timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if conversation.steward_user_id is null and not private.conversation_steward_reader_exists(conversation.id) then
      raise exception 'no steward assigned' using errcode = '22023', detail = 'no_steward_assigned';
    end if;
  elsif not (public.member_has_role(array['steward'])
      and private.can_actor_send_private_message(caller, conversation.id, 'steward')) then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  -- The graph, message lifecycle and schedule row are already locked.
  -- Keep edits permanent. Only an unbroken sequence may carry the
  -- original pending fingerprint forward; null original means conflict.
  if p_scheduled_for is distinct from scheduled.scheduled_for then
    update private.learning_action_journal j
    set schedule_original_at = case
          when j.after_fingerprint = private.learning_fingerprint(private.learning_scheduled_message_state(scheduled.id))
          then coalesce(j.schedule_original_at, scheduled.scheduled_for)
          else null end,
        schedule_expected_at = p_scheduled_for
    where j.target_table = 'public.member_scheduled_messages' and j.target_id = scheduled.id::text
      and j.actor_user_id = caller and j.organization_id = conversation.organization_id
      and j.organization_id = (select private.current_mobile_staff_organization())
      and j.period_id = private.learning_period_running(j.organization_id)
      and j.action_kind = 'scheduled_message_create' and j.state = 'active';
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

CREATE OR REPLACE FUNCTION public.list_item_share_conversations(p_after text DEFAULT NULL::text, p_selected_hat text DEFAULT 'member'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- #15944: the member's own conversations, and for a Steward those of the union they have open.
    where (c.user_id=auth.uid() or (c.user_id in (select m.user_id from public.organization_memberships m where m.organization_id=private.current_member_organization())
        and (c.organization_id is null or c.organization_id=private.current_member_organization())
        and private.item_union(c.user_id,c.organization_id,c.created_at)=private.current_member_organization()))
      and ((c.user_id=auth.uid() and (c.steward_user_id is not null or private.conversation_steward_reader_exists(c.id))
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

CREATE OR REPLACE FUNCTION private.dispatch_due_member_messaging(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  job record;
  reminder record;
  sender_name text;
  new_message_id uuid;
  sent_count integer := 0;
  reminder_count integer := 0;
  failed_count integer := 0;
begin
  perform private.lock_message_lifecycle();
  if p_limit not between 1 and 500 then raise exception 'invalid dispatch limit' using errcode = '22023'; end if;

  for job in
    select scheduled.* from public.member_scheduled_messages scheduled
    where scheduled.status = 'pending' and scheduled.scheduled_for <= now()
    order by scheduled.scheduled_for, scheduled.id
    limit p_limit
    for update skip locked
  loop
    if not private.can_actor_send_private_message(job.actor_id, job.conversation_id, job.sender_kind)
       or not exists (select 1 from public.member_profiles recipient where recipient.id = job.recipient_id)
       or not exists (
         select 1 from public.member_conversations conversation
         where conversation.id = job.conversation_id and conversation.user_id = job.recipient_id
       ) then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'authorization-revoked',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      failed_count := failed_count + 1;
      continue;
    end if;
    -- A member's scheduled message into a Chapter steward conversation that
    -- nobody could read fails instead of being stored as sent.
    if job.sender_kind = 'member'
       and exists (
         select 1 from public.member_conversations conversation
         where conversation.id = job.conversation_id and conversation.steward_user_id is null
       )
       and not private.conversation_steward_reader_exists(job.conversation_id) then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'authorization-revoked',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      -- The inbox lists only pending schedules, so tell the member it was not sent.
      insert into public.member_notifications(user_id, title, body, kind)
      values (job.actor_id, 'Scheduled message not sent',
        'Your chapter has no steward assigned yet, so a message you scheduled was not sent. To reach someone now, contact your chapter''s officers, such as the chapter President or Admin.',
        'messages');
      failed_count := failed_count + 1;
      continue;
    end if;
    begin
      if job.sender_kind = 'member' then
        select coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'Member') into sender_name
        from public.member_profiles profile where profile.id = job.actor_id;
      else
        sender_name := 'Chapter steward';
      end if;
      insert into public.member_messages(
        conversation_id, user_id, sender_kind, sender_name, body, scheduled_message_id)
      values (
        job.conversation_id, job.recipient_id, job.sender_kind, sender_name, job.body, job.id)
      on conflict (scheduled_message_id) do nothing
      returning id into new_message_id;
      if new_message_id is null then
        select id into new_message_id from public.member_messages where scheduled_message_id = job.id;
      end if;
      if job.sender_kind = 'member' then
        insert into public.member_action_log(user_id, action_key, action_kind)
        values (job.actor_id, 'message-' || new_message_id::text, 'message')
        on conflict (user_id, action_key) do nothing;
      end if;
      update public.member_conversations set updated_at = now() where id = job.conversation_id;
      update public.member_scheduled_messages
      set status = 'sent', sent_message_id = new_message_id, failure_reason = null,
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      sent_count := sent_count + 1;
    exception when others then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'dispatch-error',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      failed_count := failed_count + 1;
    end;
  end loop;

  for reminder in
    select pending.* from public.member_message_reminders pending
    where pending.status = 'pending' and pending.remind_at <= now()
    order by pending.remind_at, pending.id
    limit p_limit
    for update skip locked
  loop
    if not private.can_read_message_source(reminder.owner_id, reminder.source_kind,
      reminder.private_message_id, reminder.channel_post_id, reminder.task_message_id) then
      update public.member_message_reminders
      set status = 'failed', delivered_at = now() where id = reminder.id;
      failed_count := failed_count + 1;
      continue;
    end if;
    insert into public.member_notifications(user_id, title, body, kind, message_reminder_id)
    values (reminder.owner_id, 'Message reminder', 'Open Messages to review your reminder.', 'general', reminder.id)
    on conflict (message_reminder_id) do nothing;
    update public.member_message_reminders
    set status = 'delivered', delivered_at = now() where id = reminder.id;
    reminder_count := reminder_count + 1;
  end loop;

  return pg_catalog.jsonb_build_object(
    'sent', sent_count, 'reminders', reminder_count, 'failed', failed_count);
end;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.cw_resolve_source(p_actor uuid, p_kind text, p_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  clean_id text := pg_catalog.btrim(coalesce(p_id, ''));
  uid uuid;
  msg public.member_messages%rowtype;
  post_row public.chapter_thread_posts%rowtype;
  tmsg public.chapter_task_messages%rowtype;
  task_row public.chapter_tasks%rowtype;
  ev public.member_events%rowtype;
  scope_chapter text;
  scope_org uuid;
begin
  if p_actor is null or p_kind is null or clean_id = '' or pg_catalog.char_length(clean_id) > 200 then
    return pg_catalog.jsonb_build_object('ok', false);
  end if;
  if p_kind in ('private_message', 'channel_post', 'task_message', 'task') then
    begin
      uid := clean_id::uuid;
    exception when invalid_text_representation then
      return pg_catalog.jsonb_build_object('ok', false);
    end;
    clean_id := uid::text;
  end if;

  if p_kind = 'private_message' then
    if not private.can_read_message_source(p_actor, 'private', uid, null, null) then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select m.* into msg from public.member_messages m where m.id = uid;
    select p.chapter_id, c.organization_id into scope_chapter, scope_org
    from public.member_profiles p
    left join public.chapters c on c.id = p.chapter_id
    where p.id = msg.user_id;
    -- #15944: for a Steward the place is the conversation's own union and the member's chapter there.
    if msg.user_id is distinct from p_actor then
      select private.item_union(source.user_id, source.organization_id, source.created_at) into scope_org
      from public.member_conversations source where source.id = msg.conversation_id;
      scope_chapter := private.member_chapter_in_union(msg.user_id, scope_org);
    end if;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'kind', p_kind, 'id', clean_id,
      'state', case when msg.redacted_at is null then 'available' else 'removed' end,
      'chapterId', scope_chapter, 'organizationId', scope_org,
      'conversationId', msg.conversation_id, 'senderKind', msg.sender_kind,
      'href', case when msg.user_id = p_actor
        then '/m/messages?conversation=' || msg.conversation_id::text || '&message=' || clean_id
        else '/m/steward?thread=' || msg.conversation_id::text || '&message=' || clean_id end);
  elsif p_kind = 'channel_post' then
    if not private.can_read_message_source(p_actor, 'channel', null, uid, null) then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select po.* into post_row from public.chapter_thread_posts po where po.id = uid;
    select c.organization_id into scope_org from public.chapters c where c.id = post_row.chapter_id;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'kind', p_kind, 'id', clean_id, 'state', 'available',
      'chapterId', post_row.chapter_id, 'organizationId', scope_org,
      'threadId', post_row.thread_id,
      'href', '/m/messages?channel=' || post_row.thread_id::text || '&post=' || clean_id);
  elsif p_kind = 'task_message' then
    if not private.can_read_message_source(p_actor, 'task', null, null, uid) then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select tm.* into tmsg from public.chapter_task_messages tm where tm.id = uid;
    if not exists (select 1 from public.chapter_tasks t where t.id = tmsg.task_id and t.deleted_at is null) then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select c.organization_id into scope_org from public.chapters c where c.id = tmsg.chapter_id;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'kind', p_kind, 'id', clean_id, 'state', 'available',
      'chapterId', tmsg.chapter_id, 'organizationId', scope_org, 'taskId', tmsg.task_id,
      'href', '/m/messages?taskThread=' || tmsg.task_id::text || '&message=' || clean_id);
  elsif p_kind = 'task' then
    if not private.cw_task_readable(p_actor, uid) then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select t.* into task_row from public.chapter_tasks t where t.id = uid;
    select c.organization_id into scope_org from public.chapters c where c.id = task_row.chapter_id;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'kind', p_kind, 'id', clean_id, 'state', 'available',
      'chapterId', task_row.chapter_id, 'organizationId', scope_org,
      'title', task_row.title, 'status', task_row.status,
      'taskKey', pg_catalog.lower(task_row.chapter_id) || '-' || task_row.task_number::text,
      'href', '/m/tasks?task=' || clean_id);
  elsif p_kind = 'event' then
    if clean_id !~ '^[a-z0-9][a-z0-9-]{2,63}$' then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select e.* into ev from public.member_events e where e.id = clean_id;
    if not found
       or not private.member_can_access_event_scope_for_user(
         p_actor, ev.chapter_id, ev.is_public, ev.is_public_across_agencies) then
      return pg_catalog.jsonb_build_object('ok', false);
    end if;
    select c.organization_id into scope_org from public.chapters c where c.id = ev.chapter_id;
    return pg_catalog.jsonb_build_object(
      'ok', true, 'kind', p_kind, 'id', clean_id,
      'state', case when ev.cancelled_at is null then 'available' else 'cancelled' end,
      'chapterId', ev.chapter_id, 'organizationId', scope_org,
      'title', ev.title, 'startsAt', ev.starts_at, 'cancelledAt', ev.cancelled_at,
      'href', '/m/events?event=' || clean_id);
  end if;
  return pg_catalog.jsonb_build_object('ok', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_form(p_form_id uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  rec record;
  signature record;
  missing text;
  v_key text;
  had_event boolean;
  actual integer;
  current_digest text;
  form_union uuid;
  form_shut boolean;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status, template_key, template_version, answers, encrypted_content, case_id into rec
    from public.member_forms where id = p_form_id for update;
  if not found or rec.user_id <> caller then raise exception 'form not found' using errcode = '22023'; end if;
  if rec.status not in ('draft', 'returned') then raise exception 'form not submittable' using errcode = '22023'; end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and deletion_requested_at is not null) then
    raise exception 'wait for attachment deletion to finish' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and confirmed_at is null) then
    raise exception 'wait for every attachment upload to finish' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files ff
             where ff.form_id = p_form_id and ff.deletion_requested_at is null and ff.archived_at is null
               and not private.private_upload_is_current(ff.bucket_id, ff.object_name)) then
    raise exception 'wait for every attachment inspection to finish' using errcode = '22023';
  end if;
  -- What the submitter reviewed (#8705), in the shape sign_member_form takes:
  -- compared under the form lock before the signature check and before
  -- anything is filed, so the filed content, and the signature that must
  -- cover it, are the reviewed ones.
  if p_expected is not null then
    if pg_catalog.jsonb_typeof(p_expected) <> 'object'
       or (private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'dataVersion'))
       or (not private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'answers'))
       or pg_catalog.jsonb_typeof(p_expected->'attachmentIds') is distinct from 'array' then
      raise exception 'expected review must name the reviewed answers and attachments' using errcode = '22023';
    end if;
    if (private.form_template_is_sealed(rec.template_key)
          and (p_expected->>'dataVersion') is distinct from (rec.encrypted_content #>> '{answers,dataVersion}'))
       or (not private.form_template_is_sealed(rec.template_key)
          and (p_expected->'answers') is distinct from rec.answers)
       or ((
          select coalesce(pg_catalog.array_agg(distinct ff.id::text order by ff.id::text), '{}'::text[])
            from public.member_form_files ff
            where ff.form_id = p_form_id and ff.confirmed_at is not null and ff.archived_at is null
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'attachmentIds') seen(id)
        )) then
      raise exception 'form changed since review' using errcode = 'PT409',
        detail = 'form_changed_since_review';
    end if;
  end if;
  current_digest := private.form_content_digest(p_form_id);
  -- A signed-statement template needs the filer's current signature (drawn
  -- or typed); a template that is not one
  -- (private.form_template_requires_signature) submits without it.
  if private.form_template_requires_signature(rec.template_key) then
    select content_digest, signature_digest, strokes into signature
      from private.member_form_signatures
      where form_id = p_form_id and signer_kind = 'filer' and signer_user_id = caller;
    if signature.signature_digest is null
       or signature.content_digest <> current_digest
       or signature.signature_digest <> private.form_signature_digest(
         current_digest, caller, signature.strokes) then
      raise exception 'draw and save a current signature before submitting' using errcode = '22023';
    end if;
  end if;
  select k into missing
  from pg_catalog.unnest(private.form_required_keys(rec.template_key, rec.template_version)) as k
  -- The server-written "filled" list answers the check only for a sealed
  -- template's enveloped row; elsewhere answers.sealed and answers.filled are
  -- ordinary answers and cannot stand in for required ones (#6363 round 1).
  where case when private.form_template_is_sealed(rec.template_key) and rec.encrypted_content ? 'answers'
      and rec.answers->>'sealed' = 'true' then not coalesce(rec.answers->'filled' ? k, false)
    when pg_catalog.jsonb_typeof(rec.answers -> k) = 'array'
    then pg_catalog.jsonb_array_length(rec.answers -> k) = 0
    else pg_catalog.btrim(coalesce(rec.answers ->> k, '')) = '' end limit 1;
  if missing is not null then
    raise exception 'form incomplete: %', missing using errcode = '22023';
  end if;
  -- #15944: a form goes to its own union (private.form_union_now). One that
  -- no Steward could read there, because its member no longer belongs to that
  -- union, is refused before anything is stored.
  select home.union_id, home.shut into form_union, form_shut from private.form_union_now(p_form_id) home;
  if form_shut then
    raise exception 'form belongs to a union you are not in' using errcode = '22023', detail = 'form_union_left';
  end if;
  update public.member_forms set status='submitted', submitted_at=now(),
    organization_id=form_union,
    review_note=null, content_digest=current_digest, updated_at=now()
    where id=p_form_id and user_id=caller;
  v_key := 'form-' || p_form_id::text;
  had_event := exists (select 1 from public.member_point_events
                       where user_id = caller and action_key = v_key);
  insert into public.member_action_log (user_id, action_key, action_kind)
    values (caller, v_key, 'form') on conflict (user_id, action_key) do nothing;
  select points into actual from public.member_point_events
    where user_id = caller and action_key = v_key;
  -- #15944: when it was received and whether a Steward can read it now, so that
  -- the page can say both.
  return pg_catalog.jsonb_build_object('status', 'submitted', 'submittedAt', now(),
    'stewardCanRead', case when rec.case_id is null and rec.template_key in ('grievance', 'alliance_grievance')
      then private.member_sworn_form_reader_exists(caller, form_union) else private.member_steward_reader_exists(caller, form_union) end,
    'awardedPoints', case when had_event then 0 else coalesce(actual, 0) end);
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.discard_form_draft(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  rec record;
  sent_before boolean;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status, submitted_at, case_id into rec
    from public.member_forms where id = p_form_id for update;
  -- Someone else's form, a missing one and one that was ever submitted
  -- (submitted, in review, approved or returned) are refused alike.
  -- #15944: except one a Steward returned in a union its member has left, which
  -- submit_form refuses: it would stay, and stand in the way of a new one.
  sent_before := rec.submitted_at is not null;
  if not found or rec.user_id <> caller or rec.case_id is not null
     or not (rec.status = 'draft' and not sent_before
       or rec.status in ('draft', 'returned') and sent_before
         and (select home.shut from private.form_union_now(p_form_id) home)) then
    raise exception 'form not found' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id
               and (confirmed_at is null or deletion_requested_at is not null)) then
    raise exception 'wait for every attachment to finish' using errcode = '22023';
  end if;
  -- #12411: the draft is archived, not deleted. Signatures, co-signer
  -- invitations, attachments and steward shares stay with it for a restore.
  begin
    update public.member_forms
      set status = 'archived', archived_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.now()
      where id = p_form_id and user_id = caller and status in ('draft', 'returned');
  exception when insufficient_privilege then
    -- #15944: never a form that was sent once.
    if sent_before then raise; end if;
    -- With per-unit settings released, the row's unit trigger refuses any
    -- update of a draft stamped with a chapter or unit its author has left.
    -- Such a draft could not be restored there either, so the discard
    -- deletes it as it always did rather than leave it holding the slot.
    delete from public.member_forms where id = p_form_id and user_id = caller and status = 'draft';
    return pg_catalog.jsonb_build_object('formId', p_form_id, 'discarded', true, 'archived', false);
  end;
  return pg_catalog.jsonb_build_object('formId', p_form_id, 'discarded', true, 'archived', true);
end;
end
$function$;

CREATE OR REPLACE FUNCTION private.steward_conversation_member_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as (
    select (select auth.uid()) as id, private.current_member_organization() as organization_id
  ),
  -- The policy's staff_visible_member_ids('steward') holds the steward's
  -- authority, second factor, session and unit coverage; this set only names
  -- the chapters whose opened reading reaches the steward, from the grant
  -- rows themselves so a tenant of many chapters costs no per-chapter calls.
  opened as (
    select policy.chapter_id
      from private.chapter_access_policies policy
      join public.chapters chapter on chapter.id = policy.chapter_id
      join caller on chapter.organization_id = caller.organization_id
     where policy.steward_grievances
       and (exists (
             select 1 from public.organization_role_grants grant_row
              where grant_row.organization_id = caller.organization_id
                and grant_row.user_id = caller.id and grant_row.role = 'steward')
         or exists (
             select 1 from public.member_role_chapters r
              where r.user_id = caller.id and r.role = 'steward' and r.chapter_id = policy.chapter_id)
         or exists (
             select 1 from public.member_role_chapters r
               join public.chapters source on source.id = r.chapter_id and source.organization_id = caller.organization_id
               join private.chapter_access_policies source_policy
                 on source_policy.chapter_id = r.chapter_id and source_policy.steward_breadth = 'local' and source_policy.steward_grievances
              where r.user_id = caller.id and r.role = 'steward'))
  )
  select assigned.user_id
    from public.member_cases assigned
    join caller on assigned.steward_user_id = caller.id
   where assigned.learning_undone_at is null
     -- #15944: a case opens threads of its own union only.
     and (assigned.organization_id is null or assigned.organization_id = caller.organization_id)
  union
  select membership.user_id
    from public.member_chapter_memberships membership
   where membership.status = 'active'
     and membership.chapter_id in (select opened.chapter_id from opened);
$function$;

CREATE OR REPLACE FUNCTION private.steward_actor_reads_conversation(p_actor uuid, p_conversation uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from public.member_conversations conversation
     where conversation.id = p_conversation
       and (
         conversation.steward_user_id is null
         or conversation.steward_user_id = p_actor
         or exists (
           select 1 from public.member_cases assigned
            where assigned.user_id = conversation.user_id
              and assigned.steward_user_id = p_actor
              and assigned.learning_undone_at is null
              -- #15944: a case opens threads of its own union only.
              and (assigned.organization_id is null
                or assigned.organization_id = private.item_union(conversation.user_id, conversation.organization_id, conversation.created_at)))
         or exists (
           select 1
             from public.member_profiles actor_profile
             join public.chapters actor_chapter on actor_chapter.id = actor_profile.chapter_id
             join public.member_chapter_memberships membership
               on membership.user_id = conversation.user_id and membership.status = 'active'
             join public.chapters chapter
               on chapter.id = membership.chapter_id and chapter.organization_id = actor_chapter.organization_id
             join private.chapter_access_policies policy
               on policy.chapter_id = chapter.id and policy.steward_grievances
            where actor_profile.id = p_actor
              and (exists (
                    select 1 from public.organization_role_grants grant_row
                     where grant_row.organization_id = chapter.organization_id
                       and grant_row.user_id = p_actor and grant_row.role = 'steward')
                or exists (
                    select 1 from public.member_role_chapters r
                     where r.user_id = p_actor and r.role = 'steward' and r.chapter_id = policy.chapter_id)
                or exists (
                    select 1 from public.member_role_chapters r
                      join public.chapters source
                        on source.id = r.chapter_id and source.organization_id = chapter.organization_id
                      join private.chapter_access_policies source_policy
                        on source_policy.chapter_id = r.chapter_id
                       and source_policy.steward_breadth = 'local' and source_policy.steward_grievances
                     where r.user_id = p_actor and r.role = 'steward')))
       )
  );
$function$;

CREATE OR REPLACE FUNCTION public.list_conversation_named_items(p_query text DEFAULT ''::text, p_kind text DEFAULT NULL::text, p_after text DEFAULT NULL::text, p_locale text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- #15944: a form of the open union, asked only of its people; the caller's own form without a recorded union, as before.
    where ((f.user_id=auth.uid() and f.organization_id is null)
        or (f.user_id in (select m.user_id from public.organization_memberships m where m.organization_id=private.current_member_organization())
          and (f.organization_id is null or f.organization_id=private.current_member_organization())
          and (private.item_union(f.user_id,f.organization_id,coalesce(f.submitted_at,f.created_at))=private.current_member_organization()
            or f.organization_id is null and f.status in ('draft','returned') and exists (select 1 from public.member_profiles owner_profile
              join public.chapters owner_chapter on owner_chapter.id=owner_profile.chapter_id
              where owner_profile.id=f.user_id and owner_chapter.organization_id=private.current_member_organization()))))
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

comment on function private.steward_actor_reads_conversation(uuid, uuid) is
  '#14837: the steward conversation read rule of member_conversations_select (#14648, project decision; the maintainers ruling Q39, option A) for one actor and one conversation: the member''s general Chapter steward thread (steward_user_id null); or a thread addressed to the actor; or the actor is the assigned steward on one of the member''s cases; or the member is active in a chapter of the actor''s organization that opened steward reading where the actor holds a steward grant (organization-wide, in that chapter, or in a whole-local chapter). Callers also require private.steward_actor_reads_item or private.steward_reads_item (#15944).';

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name || '.' || pg_catalog.split_part(s.object_name,'(',1) in (
    'private.item_union',
    'private.member_chapter_in_union',
    'private.steward_covers_member_away',
    'private.steward_actor_reads_item',
    'private.steward_reads_item',
    'private.steward_reads_form',
    'private.item_in_open_union',
    'private.members_of_open_union_only',
    'private.steward_item_members_away',
    'private.steward_item_member_ids',
    'private.member_steward_reader_exists',
    'private.member_sworn_form_reader_exists',
    'private.form_union_now',
    'private.conversation_steward_reader_exists',
    'private.can_actor_send_private_message',
    'private.steward_conversation_ids',
    'public.send_steward_reply',
    'public.triage_steward_request',
    'public.get_steward_badge_counts',
    'public.steward_start_review',
    'public.return_form',
    'public.approve_form',
    'public.open_form_as_case',
    'public.can_access_form_filing',
    'public.get_form_filing_status',
    'private.can_read_member_form_object',
    'public.form_owner_in_steward_scope',
    'private.learning_undo_case',
    'private.member_form_scope_and_identity_allowed',
    'private.member_form_actor_scope_and_identity_allowed',
    'public.get_form_filing_payload',
    'private.conversation_named_item_payload',
    'private.engagement_can_read_message_target',
    'public.create_chapter_task_from_source',
    'public.create_member_contact_note',
    'public.list_member_sent_messages',
    'public.get_member_conversation_legal_holds',
    'public.list_legal_hold_conversations',
    'public.place_member_message_legal_hold',
    'public.list_steward_conversations',
    'public.list_steward_requests',
    'public.list_steward_forms',
    'public.start_member_conversation',
    'public.start_member_steward_conversation',
    'public.send_connected_workflow_message',
    'public.send_member_message',
    'public.reply_to_member_message',
    'public.schedule_member_message',
    'public.update_scheduled_member_message',
    'public.list_item_share_conversations',
    'private.dispatch_due_member_messaging',
    'private.cw_resolve_source',
    'public.submit_form',
    'public.discard_form_draft',
    'private.steward_conversation_member_ids',
    'private.steward_actor_reads_conversation',
    'public.list_conversation_named_items')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

alter table public.member_steward_requests
  add column organization_id uuid;
alter table public.member_steward_requests alter column organization_id set default private.current_member_organization();
create index member_steward_requests_organization_idx on public.member_steward_requests (organization_id) where organization_id is not null;
comment on column public.member_steward_requests.organization_id is
  'The union the request was made in, taken from the signed-in member at insert and never supplied by a client. Null for a request older than this column or written by a service: private.item_union then answers from the member''s memberships on that date (#15944).';
comment on column public.member_forms.organization_id is
  'The union a form belongs to: a sealed (FMLA) form''s from its draft on, because its envelope is bound to it, any other form''s from its first submission (#15944). Null for a draft and for a form submitted before that.';

alter policy member_conversations_select on public.member_conversations using (((( SELECT auth.uid() AS uid) = user_id) OR ((user_id IN ( SELECT private.steward_item_member_ids() AS steward_item_member_ids)) AND ((organization_id IS NULL) OR (organization_id = ( SELECT private.current_member_organization() AS current_member_organization))) AND ((user_id IN ( SELECT private.members_of_open_union_only() AS members_of_open_union_only)) OR private.item_in_open_union(user_id, organization_id, created_at)) AND ((steward_user_id IS NULL) OR (steward_user_id = ( SELECT auth.uid() AS uid)) OR (user_id IN ( SELECT private.steward_conversation_member_ids() AS steward_conversation_member_ids))))));
alter policy member_messages_select on public.member_messages using ((((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM public.member_conversations c
  WHERE ((c.id = member_messages.conversation_id) AND (c.user_id = ( SELECT auth.uid() AS uid)))))) OR ((user_id IN ( SELECT private.steward_item_member_ids() AS steward_item_member_ids)) AND (conversation_id IN ( SELECT private.steward_conversation_ids() AS steward_conversation_ids)))));
alter policy member_steward_requests_select on public.member_steward_requests using (((( SELECT auth.uid() AS uid) = user_id) OR ((user_id IN ( SELECT private.steward_item_member_ids() AS steward_item_member_ids)) AND ((organization_id IS NULL) OR (organization_id = ( SELECT private.current_member_organization() AS current_member_organization))) AND ((user_id IN ( SELECT private.members_of_open_union_only() AS members_of_open_union_only)) OR private.item_in_open_union(user_id, organization_id, created_at)))));
alter policy member_forms_select on public.member_forms using (((( SELECT auth.uid() AS uid) = user_id) OR ((template_key = 'alliance_grievance'::text) AND public.caller_is_accepted_cosigner(id)) OR ((status = ANY (ARRAY['submitted'::text, 'in_review'::text])) AND (user_id IN ( SELECT private.steward_item_member_ids() AS steward_item_member_ids)) AND ((organization_id IS NULL) OR (organization_id = ( SELECT private.current_member_organization() AS current_member_organization))) AND ((user_id IN ( SELECT private.members_of_open_union_only() AS members_of_open_union_only)) OR private.item_in_open_union(user_id, organization_id, COALESCE(submitted_at, created_at)))) OR ((id = ANY (( SELECT private.caller_steward_share_form_ids() AS caller_steward_share_form_ids)::uuid[])) AND private.member_draft_shared_to_caller(member_forms.*))));
alter policy member_forms_case_identity_scope on public.member_forms using ((((case_id IS NULL) AND (template_key <> ALL (ARRAY['grievance'::text, 'alliance_grievance'::text]))) OR (((( SELECT auth.uid() AS uid) = user_id) OR (template_key = 'alliance_grievance'::text) OR ((status = ANY (ARRAY['submitted'::text, 'in_review'::text])) AND (user_id IN ( SELECT private.steward_item_member_ids() AS steward_item_member_ids))) OR (id = ANY (( SELECT private.caller_steward_share_form_ids() AS caller_steward_share_form_ids)::uuid[]))) AND private.member_form_scope_and_identity_allowed(member_forms.*))));
alter policy member_form_files_select_authorized on public.member_form_files using (((( SELECT private.mfa_satisfied() AS mfa_satisfied) AND (EXISTS ( SELECT 1
   FROM public.member_forms f
  WHERE ((f.id = member_form_files.form_id) AND ((f.user_id = ( SELECT auth.uid() AS uid)) OR ((f.status = ANY (ARRAY['submitted'::text, 'in_review'::text, 'approved'::text])) AND public.member_has_role(ARRAY['steward'::text]) AND private.steward_reads_form(f.id))))))) OR (EXISTS ( SELECT 1
   FROM public.member_forms f
  WHERE ((f.id = member_form_files.form_id) AND private.member_draft_shared_to_caller(f.*))))));
comment on policy member_conversations_select on public.member_conversations is 'The member''s own conversations, and a covering steward''s: the member''s general Chapter steward thread (steward_user_id null) as before, and a thread addressed to one steward (#14648, project decision; the maintainers ruling Q39 option A) when it is with them, or its member is in private.steward_conversation_member_ids: assigned to them on a case, or active in a chapter that opened steward reading where they hold a steward grant. #15944: and only in the union the conversation belongs to.';
comment on policy member_messages_select on public.member_messages is 'The member''s own messages in their own conversations, and a steward''s in a conversation member_conversations_select admits to them (#14648, project decision). #15944: that conversation belongs to the union the Steward has open.';
comment on policy member_steward_requests_select on public.member_steward_requests is 'PERF-UG-RLS-MULTIPLE-PERMISSIVE-POLICIES-MERGE-20261028: one permissive SELECT policy, the OR of the former member_steward_requests_select_own; member_steward_requests_select_steward (Steward visibility is the set-wise equivalent of staff_can_see_user). #15944: a Steward reads a request only in the union it belongs to: decided by the memberships of its member on its date, and narrowed by the union recorded on it.';
comment on policy member_forms_select on public.member_forms is 'Combine established form reads with active individual draft sharing. Restrictive form scope and private-identity guards apply to both branches; sealed drafts remain excluded from sharing. #7502: the draft-sharing check runs only for forms shared with the caller as steward (private.caller_steward_share_form_ids, resolved once per statement), not for every form. #15944: the Steward branch holds only in the union the form belongs to: decided by the memberships of its member on the date it was sent, and narrowed by the union recorded on it.';
comment on policy member_forms_case_identity_scope on public.member_forms is 'Limit every existing read and write path to active chapter and container authority; private grievance identities require an assigned or oversight role. #7502: a form with no case whose template is neither grievance nor alliance_grievance passes outright, as it does in private.member_form_scope_and_identity_allowed; any other form is checked only where member_forms_select can admit it (its branches without their per-row function calls), which leaves every read unchanged while member_forms_select is the only permissive read policy on the table. #15944: the Steward branch follows member_forms_select, also for a member who has another union open.';
comment on policy member_form_files_select_authorized on public.member_form_files is 'Combine established file reads with an active, individual steward draft share. The shared helper excludes sealed drafts and requires current steward scope. #15944: a Steward reads a file where private.steward_reads_form admits its form, by the form''s own union.';

notify pgrst, 'reload schema';
commit;

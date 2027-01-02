-- Steward writes follow conversation read.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('private.can_actor_send_private_message(uuid,uuid,text)', 'bf6332636d9d44f15791f240d90b737b'),
    ('public.send_steward_reply(uuid,text)', '387328c8990f235a855815a1f4525d62'),
    ('private.steward_conversation_member_ids()', 'bde1c22b00300477f3416b435d67ab22')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
          from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

-- 1. The conversation read rule for one actor. The organization is the
--    actor's own (their profile chapter's), as private.current_member_organization
--    is for the signed-in caller; every caller also requires
--    private.staff_actor_can_see_user, which holds the same organization.
create function private.steward_actor_reads_conversation(p_actor uuid, p_conversation uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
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
              and assigned.learning_undone_at is null)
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
revoke all on function private.steward_actor_reads_conversation(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.steward_actor_reads_conversation(uuid, uuid) is
  '#14837: the steward conversation read rule of member_conversations_select (#14648, project decision; the maintainers ruling Q39, option A) for one actor and one conversation: the member''s general Chapter steward thread (steward_user_id null); or a thread addressed to the actor; or the actor is the assigned steward on one of the member''s cases; or the member is active in a chapter of the actor''s organization that opened steward reading where the actor holds a steward grant (organization-wide, in that chapter, or in a whole-local chapter). Callers also require private.staff_actor_can_see_user.';

-- 2. The shared private-message gate.
create or replace function private.can_actor_send_private_message(p_actor uuid, p_conversation uuid, p_sender_kind text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce((
    select case p_sender_kind
      when 'member' then c.user_id = p_actor
        and exists (select 1 from public.member_profiles p where p.id = p_actor)
      -- #14837: a steward writes only where member_conversations_select lets them read.
      when 'steward' then private.staff_actor_can_see_user(p_actor, c.user_id)
        and private.steward_actor_reads_conversation(p_actor, c.id)
      else false
    end
    from public.member_conversations c
    join public.member_profiles recipient on recipient.id = c.user_id
    where c.id = p_conversation
  ), false)
$function$;

-- 3. The steward reply.
create or replace function public.send_steward_reply(p_conversation_id uuid, p_body text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
    and public.staff_can_see_user(user_id, 'steward')
    and private.steward_actor_reads_conversation(caller, id);

  if not found then
    raise exception 'conversation not found' using errcode = '22023';
  end if;

  insert into public.member_messages (conversation_id, user_id, sender_kind, sender_name, body)
  values (convo.id, convo.user_id, 'steward', 'Chapter steward', clean_body);

  update public.member_conversations set updated_at = now() where id = convo.id;

  return pg_catalog.jsonb_build_object('conversationId', convo.id);
end;
end;
end;
$function$;

-- Refresh existing lifecycle receipts for the replaced functions, and record
-- the new helper wherever the lifecycle surface lists it.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'private.can_actor_send_private_message(uuid,uuid,text)'::regprocedure,
     'public.send_steward_reply(uuid,text)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and surface.schema_name = 'private'
   and pg_catalog.split_part(surface.object_name, '(', 1) = 'steward_actor_reads_conversation'
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

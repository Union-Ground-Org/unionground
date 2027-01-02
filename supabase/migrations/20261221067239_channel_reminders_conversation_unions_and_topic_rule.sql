-- Channel reminders conversation unions and topic rule.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = '';

-- ===== 1. #16532, reminders for channel staff =====

do $guard$
declare
  expected record;
begin
  for expected in select * from (values
      ('private.channel_posting_refusal(uuid,uuid)', 'e6f7c1d3c23dfe73b609949c63e5e163', '00ef0905691ef747dc8c212965c3fb16', '00ef0905691ef747dc8c212965c3fb16'),
      ('public.create_channel_here_reminder(uuid,timestamptz,text)', '7e518789b2246abff08258e2d9ee6701', 'f4591ed10a4c825cd29ca048914e71bb', null),
      ('private.dispatch_due_here_reminders(integer)', '95667fccf240f9e2c3762d1fd19ed6f2', '76d4fbad6651dcce9f96bec7db37bb50', null),
      ('private.learning_undo_message_reminder(text,jsonb)', 'dc2b85f5da22c4e9802f452194729dab', 'c7e16eaa75555a9e1262f9e1ebe2b003', null)
  ) as pins(signature, src, def, review)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where p.oid=pg_catalog.to_regprocedure(expected.signature)
        and p.prosecdef and p.proconfig=array['search_path=""']::text[]
        and pg_catalog.pg_get_userbyid(p.proowner)='postgres'
        and p.proacl::text = case when n.nspname='public'
          then '{postgres=X/postgres,authenticated=X/postgres}' else '{postgres=X/postgres}' end
        and pg_catalog.md5(p.prosrc)=expected.src
        and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))=expected.def
        and (select count(*) from pg_catalog.pg_proc other
             where other.pronamespace=p.pronamespace and other.proname=p.proname)=1
        and (select r.definition_hash from private.account_lifecycle_trigger_review r
             where r.kind='function' and r.schema_name=n.nspname and r.table_name=''
             and r.object_name=p.proname||'('||pg_catalog.pg_get_function_identity_arguments(p.oid)||')')
            is not distinct from expected.review
    ) then
      raise exception 'channel reminder before mismatch: %', expected.signature using errcode='55000';
    end if;
  end loop;
end;
$guard$;

-- A plain insert: it stops if the key is already in use.
insert into private.notification_copy (key, lang, title, body) values
  ('reminder.here.not_sent', 'en', 'Your reminder in {channel} was not sent',
   'The channel takes no posts right now, so its staff were not reminded. Tell them another way if it cannot wait.'),
  ('reminder.here.not_sent', 'es', 'Tu recordatorio en {channel} no se envió',
   'El canal no acepta publicaciones en este momento, así que no se le recordó a su equipo. Avísales de otra forma si no puede esperar.');

create or replace function public.create_channel_here_reminder(p_space_id uuid, p_remind_at timestamptz, p_note text)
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
  clean_note text := pg_catalog.btrim(coalesce(p_note, ''));
  space_row public.chapter_spaces%rowtype;
  org uuid;
  refusal text;
  reminder_row public.member_message_reminders%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into space_row from public.chapter_spaces s where s.id = p_space_id;
  -- The chapter_thread_posts insert policy's standing, at channel level: the
  -- caller's selected chapter and a channel they can read. Missing, archived,
  -- another chapter's and unreadable channels give one answer.
  if not found or space_row.archived_at is not null or not private.can_read_chapter_space(space_row) then
    raise exception 'channel unavailable' using errcode = '42501';
  end if;
  select c.organization_id into org from public.chapters c where c.id = space_row.chapter_id;
  if org is null or org is distinct from private.current_member_organization() then
    raise exception 'channel unavailable' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.messaging.remind_here') then
    raise exception 'channel staff reminders are turned off for this organization'
      using errcode = '42501', detail = 'feature-disabled';
  end if;
  if not private.remind_here_staff_reads_space(caller, space_row.id) then
    raise exception 'only chapter staff can remind the channel staff'
      using errcode = '42501', detail = 'staff-required';
  end if;
  -- A retry needs the same current posting authority as a new request.
  refusal := private.channel_posting_refusal(caller, space_row.id);
  if refusal is not null then
    raise exception 'this channel takes no post from you now' using errcode = '42501', hint = refusal;
  end if;
  if pg_catalog.char_length(clean_note) not between 1 and 500 then
    raise exception 'reminder must be between 1 and 500 characters' using errcode = '22023';
  end if;
  if p_remind_at is null or p_remind_at <= pg_catalog.now()
     or p_remind_at > pg_catalog.now() + interval '1 year' then
    raise exception 'invalid reminder time' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('remind-here:' || caller::text || ':' || space_row.id::text, 509));

  -- A retried request returns the reminder it already created.
  select r.* into reminder_row
  from public.member_message_reminders r
  where r.owner_id = caller and r.audience = 'here' and r.source_kind = 'space'
    and r.source_ref = space_row.id::text and r.status = 'scheduled'
    and r.remind_at = p_remind_at and r.note = clean_note
  order by r.created_at, r.id
  limit 1;
  if found then
    return pg_catalog.jsonb_build_object(
      'id', reminder_row.id, 'remindAt', reminder_row.remind_at,
      'status', 'scheduled', 'coalesced', true);
  end if;

  -- The connected-reminder bounds: 20 scheduled per source, 500 open overall.
  if (select pg_catalog.count(*) from public.member_message_reminders r
      where r.owner_id = caller and r.audience = 'here' and r.source_ref = space_row.id::text
        and r.status = 'scheduled') >= 20 then
    raise exception 'reminder limit reached: 20 scheduled per channel' using errcode = '54000';
  end if;
  if (select pg_catalog.count(*) from public.member_message_reminders r
      where r.owner_id = caller and r.status in ('pending', 'scheduled')) >= 500 then
    raise exception 'reminder limit reached: 500 scheduled' using errcode = '54000';
  end if;

  insert into public.member_message_reminders (
    owner_id, source_kind, source_ref, audience, note, remind_at, status)
  values (caller, 'space', space_row.id::text, 'here', clean_note, p_remind_at, 'scheduled')
  returning * into reminder_row;
  perform private.learning_reminder_journal('message_reminder_set', reminder_row.id, null);

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    org, 'messages', 'message.remind_here.created', 'create', caller,
    'message', reminder_row.id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('sourceKind', 'space', 'sourceId', space_row.id::text)
  );

  return pg_catalog.jsonb_build_object(
    'id', reminder_row.id, 'remindAt', reminder_row.remind_at,
    'status', 'scheduled', 'coalesced', false);
end;
end;
end;
$function$;

create or replace function private.learning_undo_message_reminder(p_mode text, p_entry jsonb)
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
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  reminder public.member_message_reminders%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_message_reminders r where r.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_message_reminder_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'message_reminder_set' then return null; end if;
    return image;
  elsif p_mode = 'check' then
    select r.* into reminder from public.member_message_reminders r where r.id = target and r.owner_id = caller;
    if reminder.id is null then
      raise exception 'this reminder is no longer yours to change' using errcode = '42501';
    end if;
    -- Removing your own reminder remains yours. Putting a channel-staff
    -- send back in the queue needs create_channel_here_reminder's current
    -- staff, channel, organization and feature authority, not ownership alone.
    if p_entry ->> 'action_kind' = 'message_reminder_change'
       and image ->> 'audience' = 'here' and image ->> 'status' in ('pending', 'scheduled')
       -- A validated older creation in this exact chain cancels the
       -- reminder before commit. No send is requeued by that net undo.
       -- Standalone change undo has no such creation in its chain.
       and not exists (
         select 1 from private.learning_action_journal j
         where j.id::text in (select value from pg_catalog.jsonb_array_elements_text(
             coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and j.action_kind = 'message_reminder_set' and j.state = 'active'
           and j.target_table = p_entry ->> 'target_table' and j.target_id = target::text
           and j.actor_user_id = caller and j.organization_id = (p_entry ->> 'organization_id')::uuid
           and (j.created_at, j.id) < ((p_entry ->> 'created_at')::timestamptz, (p_entry ->> 'id')::uuid))
       and not exists (
         select 1 from public.chapter_spaces space
         join public.chapters chapter on chapter.id = space.chapter_id
         where space.id::text = reminder.source_ref and reminder.source_kind = 'space'
           and space.archived_at is null and private.can_read_chapter_space(space)
           and chapter.organization_id = private.current_member_organization()
           and private.organization_feature_enabled(chapter.organization_id, 'features.messaging.remind_here')
           and private.remind_here_staff_reads_space(caller, space.id)
           and private.channel_posting_refusal(caller, space.id) is null) then
      raise exception 'channel staff reminder authority required' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if p_entry ->> 'action_kind' = 'message_reminder_set' then
    update public.member_message_reminders r
    set status = 'cancelled', updated_at = pg_catalog.now()
    where r.id = target and r.owner_id = caller and r.status in ('pending', 'scheduled');
  else
    update public.member_message_reminders r
    set status = image ->> 'status', remind_at = (image ->> 'remind_at')::timestamptz, note = image ->> 'note',
        title = image ->> 'title', repeat_rule = image ->> 'repeat_rule', time_zone = image ->> 'time_zone',
        audience = image ->> 'audience', snooze_count = (image ->> 'snooze_count')::smallint,
        completed_at = (image ->> 'completed_at')::timestamptz, delivered_at = (image ->> 'delivered_at')::timestamptz,
        -- The restored instant stands; a later repeat takes its clock time from it.
        local_anchor = null, occurrence = null,
        updated_at = pg_catalog.now()
    where r.id = target and r.owner_id = caller;
  end if;
  return null;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.dispatch_due_here_reminders(p_limit integer DEFAULT 100)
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
  reminder record;
  target_space uuid;
  space_chapter text;
  org uuid;
  author_name text;
  recipient uuid;
  preference_decision text;
  reached integer;
  suppressed integer;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    for reminder in
      select due.*
      from public.member_message_reminders due
      where due.status = 'scheduled'
        and due.audience = 'here'
        and due.source_kind = 'space'
        and due.remind_at <= pg_catalog.now()
      order by due.remind_at, due.id
      limit p_limit
      for update skip locked
    loop
      begin
        target_space := case
          when reminder.source_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then reminder.source_ref::uuid end;
        select s.chapter_id, c.organization_id into space_chapter, org
        from public.chapter_spaces s
        join public.chapters c on c.id = s.chapter_id
        where s.id = target_space and s.archived_at is null;
        -- The switch and the creator's standing are re-checked at fire time:
        -- a creator who left the channel's staff no longer reaches it.
        if org is null
           or not private.organization_feature_enabled(org, 'features.messaging.remind_here')
           or not private.remind_here_staff_reads_space(reminder.owner_id, target_space) then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;
        -- #16532: the channel takes no post from the creator now. They are told
        -- once, with the channel's name and without the note; its staff hear nothing.
        if private.channel_posting_refusal(reminder.owner_id, target_space) is not null then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          perform private.notify_member(reminder.owner_id, 'reminder.here.not_sent',
            (select pg_catalog.jsonb_build_object('channel', case when author.language = 'es'
                then coalesce(nullif(pg_catalog.btrim(space.name_es), ''), space.name) else space.name end)
              from public.chapter_spaces space
              left join public.member_profiles author on author.id = reminder.owner_id
              where space.id = target_space), 'messages');
          failed_count := failed_count + 1;
          continue;
        end if;

        select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'A steward') into author_name
        from public.member_profiles p where p.id = reminder.owner_id;
        author_name := coalesce(author_name, 'A steward');

        reached := 0;
        suppressed := 0;
        for recipient in
          select candidate.user_id
          from (
            select g.user_id from public.organization_role_grants g
            where g.organization_id = org
              and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            union
            select rc.user_id from public.member_role_chapters rc
            where rc.chapter_id = space_chapter
              and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
          ) candidate
          where private.remind_here_staff_reads_space(candidate.user_id, target_space)
          order by candidate.user_id
          limit 200
        loop
          preference_decision := private.channel_alert_decision(org, target_space, recipient, 'here');
          insert into private.channel_here_reminder_deliveries
            (reminder_id, recipient_id, delivery_status, suppression_reason)
          values (reminder.id, recipient,
            case when preference_decision = 'deliver' then 'delivered' else 'suppressed' end,
            case when preference_decision = 'deliver' then null else preference_decision end)
          on conflict (reminder_id, recipient_id) do nothing;
          if found then
            if preference_decision = 'deliver' then
              perform private.notify_member(
                recipient, 'reminder.here',
                pg_catalog.jsonb_build_object('name', author_name, 'named_account_id', reminder.owner_id), 'messages');
              reached := reached + 1;
            else
              suppressed := suppressed + 1;
            end if;
          end if;
        end loop;

        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;

        insert into public.organization_audit_ledger (
          organization_id, domain, event_type, action, actor_user_id,
          entity_type, entity_id, idempotency_key, metadata
        ) values (
          org, 'messages', 'message.remind_here.delivered', 'send', reminder.owner_id,
          'message', reminder.id::text, extensions.gen_random_uuid(),
          pg_catalog.jsonb_build_object('sourceKind', 'space', 'sourceId', target_space::text,
            'deliveredCount', reached, 'suppressedCount', suppressed)
        );
        delivered_count := delivered_count + 1;
      exception when others then
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'here reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          null;
        end;
      end;
    end loop;
  exception when others then
    raise warning 'here reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
end;
end;
$function$;

-- All three already exist. The posting helper is already a trigger dependency.
-- Refresh only existing review entries for the three exact signatures.
update private.account_lifecycle_trigger_review r
set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where r.kind = 'function' and r.schema_name = n.nspname and r.table_name = ''
  and r.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
  and p.oid in (
    'public.create_channel_here_reminder(uuid,timestamptz,text)'::pg_catalog.regprocedure,
    'private.learning_undo_message_reminder(text,jsonb)'::pg_catalog.regprocedure,
    'private.dispatch_due_here_reminders(integer)'::pg_catalog.regprocedure
  );

do $guard$
declare
  expected record;
begin
  for expected in select * from (values
      ('private.channel_posting_refusal(uuid,uuid)', 'e6f7c1d3c23dfe73b609949c63e5e163', '00ef0905691ef747dc8c212965c3fb16', '00ef0905691ef747dc8c212965c3fb16'),
      ('public.create_channel_here_reminder(uuid,timestamptz,text)', 'c7c309599a678008347e086b05a0c99c', 'c9cfc5f8dc6e19e06515eddcccbe6c2f', null),
      ('private.dispatch_due_here_reminders(integer)', '77566331984d358fd49a410ed879eaf1', 'ae30d15e15eb9a0724e757a2796cd9d7', null),
      ('private.learning_undo_message_reminder(text,jsonb)', '50fb65790e4da1d88b5ab981ddb950e5', '19a5872f921f4b668af02d35a7dabd77', null)
  ) as pins(signature, src, def, review)
  loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where p.oid=pg_catalog.to_regprocedure(expected.signature)
        and p.prosecdef and p.proconfig=array['search_path=""']::text[]
        and pg_catalog.pg_get_userbyid(p.proowner)='postgres'
        and p.proacl::text = case when n.nspname='public'
          then '{postgres=X/postgres,authenticated=X/postgres}' else '{postgres=X/postgres}' end
        and pg_catalog.md5(p.prosrc)=expected.src
        and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))=expected.def
        and (select count(*) from pg_catalog.pg_proc other
             where other.pronamespace=p.pronamespace and other.proname=p.proname)=1
        and (select r.definition_hash from private.account_lifecycle_trigger_review r
             where r.kind='function' and r.schema_name=n.nspname and r.table_name=''
             and r.object_name=p.proname||'('||pg_catalog.pg_get_function_identity_arguments(p.oid)||')')
            is not distinct from expected.review
    ) then
      raise exception 'channel reminder after mismatch: %', expected.signature using errcode='55000';
    end if;
  end loop;
end;
$guard$;

-- ===== 2. #15989, the union of a conversation =====

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.item_union(uuid,uuid,timestamptz)', '1e04194df301b38a08f81d091e2ac97a'),
    ('private.conversation_steward_reader_exists(uuid)', '7f64b5e610d4d123632493517d13bd54'),
    ('private.member_steward_reader_exists(uuid,uuid)', '0b776da881d75f4d7039356689f009cc'),
    ('private.member_message_steward_recipients(uuid)', '7f5155d6a60beee825bb8fb30070a174')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and p.prosecdef) is distinct from reviewed.digest then
      raise exception 'unreviewed rule: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'public'::pg_catalog.regnamespace
      and p.proname = 'get_my_steward_conversation_unions') then
    raise exception 'public.get_my_steward_conversation_unions already exists' using errcode = '55000';
  end if;
end;
$preflight$;

create function public.get_my_steward_conversation_unions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied()
     or private.current_member_organization() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Nothing to tell apart for a member of one union.
  if (select pg_catalog.count(distinct m.organization_id) from public.organization_memberships m where m.user_id = caller) < 2 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'conversationId', own.id,
        'union', (select o.name from public.organizations o where o.id = private.item_union(caller, own.organization_id, own.created_at)),
        'stewardCanRead', case when own.steward_user_id is null then private.conversation_steward_reader_exists(own.id)
          else exists (select 1 from private.member_message_steward_recipients(own.id)) end)
      order by own.updated_at desc, own.id)
    from (select c.id, c.organization_id, c.steward_user_id, c.created_at, c.updated_at
      from public.member_conversations c where c.user_id = caller
      order by c.updated_at desc, c.id limit 100) own), '[]'::jsonb);
end;

end;
$function$;

revoke all on function public.get_my_steward_conversation_unions() from public, anon, authenticated, service_role;
grant execute on function public.get_my_steward_conversation_unions() to authenticated;
comment on function public.get_my_steward_conversation_unions() is
  'For a member of several unions: of each of their own conversations with Stewards, the name of the union it belongs to and whether a Steward there could read a message now. Names no Steward and shows nothing else (#15989).';

-- ===== 3. #15989, topics change only in the open chapter =====

do $guard$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_expr(polqual, polrelid))
      from pg_catalog.pg_policy
      where polrelid = 'public.chapter_threads'::regclass
        and polname = 'chapter_threads_update_owner_staff' and polcmd = 'w' and polpermissive
        and polroles = array['authenticated'::pg_catalog.regrole::oid]
        and pg_catalog.md5(pg_catalog.pg_get_expr(polwithcheck, polrelid)) = '36052bb8bab0f0bdd70eda57d2ce4258')
      is distinct from '94267d36ef5d0e2df85a00f542889e6f' then
    raise exception 'Unexpected chapter thread update rule' using errcode = '55000';
  end if;
end;
$guard$;

alter policy chapter_threads_update_owner_staff on public.chapter_threads
  using (
    chapter_id = (select private.current_member_chapter())
    and (created_by = (select auth.uid())
      or public.member_has_role(array['steward','coordinator','advisor','admin']))
  );

comment on policy chapter_threads_update_owner_staff on public.chapter_threads is
  'Authors and staff may edit a discussion only in the open chapter. Both the original and updated rows must belong there so a role cannot move a discussion across chapters or unions.';

commit;

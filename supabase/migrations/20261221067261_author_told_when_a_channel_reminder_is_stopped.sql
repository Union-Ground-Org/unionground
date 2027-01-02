-- UX-UNIONGROUND-CHANNEL-REMINDER-REFUSED-WHEN-DUE-NOT-TOLD-IN-EVERY-CASE-20261230 (Refs #16532)
-- The author of a reminder for a channel's staff hears when it did not go out because the
-- channel was archived meanwhile. A Read only channel is said as before. Staff only stops
-- nobody here: whoever has the staff standing may post there.
--
-- Since 20261221067239 the author is told when the channel takes no post from them. An
-- archived channel was left out: the delivery looked only for channels that are not
-- archived, and the staff rule refuses them too, so the reminder failed without a word.
--
-- 1. private.channel_staff_standing is the staff rule of private.remind_here_staff_reads_space
--    without the question whether the channel is archived; that function now asks it, so the
--    rule exists once. Nobody can read or be reached through an archived channel by it.
-- 2. private.dispatch_due_here_reminders asks the standing first. An author who left the
--    staff, the chapter or a private channel still hears nothing. The others get one notice
--    with the channel's name, never the note. The reminder is failed before the notice, so
--    another run finds nothing to tell, and it is not replayed when the channel comes back.
-- 3. One notice text in English and Spanish, stored for apps that do not know it.
--
-- No table, trigger, right or index changes. No earlier reminder is told about.
-- It stands on 20261221067246, whose text of the delivery it changes, and refuses without it.
-- Rollback: supabase/rollback/20261221067261_author_told_when_a_channel_reminder_is_stopped.sql, before the one of 20261221067246.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = '';

do $pin$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('private.dispatch_due_here_reminders(integer)', '8111b98c0dff33275aad8bb884a9608c'),
    ('private.remind_here_staff_reads_space(uuid,uuid)', 'ddad402ba130616408cfe85fcffb38d0'),
    ('private.channel_posting_refusal(uuid,uuid)', 'e6f7c1d3c23dfe73b609949c63e5e163')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and p.prosecdef
      and p.proconfig = array['search_path=""']::text[] and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$pin$;

do $new$
begin
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'channel_staff_standing') then
    raise exception 'private.channel_staff_standing already exists' using errcode = '55000';
  end if;
end;
$new$;

-- A plain insert: it stops if a key is already in use.
insert into private.notification_copy (key, lang, title, body) values
  ('reminder.here.not_sent.archived', 'en', 'Your reminder in {channel} was not sent',
   'The channel was archived, so its staff were not reminded. Tell them another way if it cannot wait.'),
  ('reminder.here.not_sent.archived', 'es', 'Tu recordatorio en {channel} no se envió',
   'El canal se archivó, así que no se le recordó a su equipo. Avísales de otra forma si no puede esperar.');

create function private.channel_staff_standing(p_user_id uuid, p_space_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_user_id is not null and exists (
    select 1
    from public.chapter_spaces s
    join public.chapters c on c.id = s.chapter_id
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p_user_id and om.status = 'active'
    join public.member_chapter_memberships cm
      on cm.chapter_id = s.chapter_id and cm.user_id = p_user_id and cm.status = 'active'
    where s.id = p_space_id
      and (
        exists (
          select 1 from public.organization_role_grants g
          where g.organization_id = c.organization_id and g.user_id = p_user_id
            and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
        )
        or exists (
          select 1 from private.effective_chapter_roles rc
          where rc.user_id = p_user_id and rc.chapter_id = s.chapter_id
            and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
        )
      )
      and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor(p_user_id))
      and (
        s.visibility in ('chapter', 'staff')
        or s.created_by = p_user_id
        or exists (
          select 1 from public.chapter_space_members sm
          where sm.space_id = s.id and sm.user_id = p_user_id
        )
      )
  );
$function$;
revoke all on function private.channel_staff_standing(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.channel_staff_standing(uuid, uuid) is
  'Whether this person is staff of this channel by their standing and its visibility, also when it is archived. For private.remind_here_staff_reads_space and for telling an author that their own reminder was stopped; it opens no archived channel.';

CREATE OR REPLACE FUNCTION private.remind_here_staff_reads_space(p_user_id uuid, p_space_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.channel_staff_standing(p_user_id, p_space_id) and exists (
    select 1 from public.chapter_spaces s where s.id = p_space_id and s.archived_at is null
  );
$function$;

create or replace function private.dispatch_due_here_reminders(p_limit integer DEFAULT 100)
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
  refusal text;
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
        where s.id = target_space;
        -- The switch and the creator's standing are re-checked at fire time:
        -- a creator who left the channel's staff no longer reaches it.
        if org is null
           or not private.organization_feature_enabled(org, 'features.messaging.remind_here')
           or not private.channel_staff_standing(reminder.owner_id, target_space) then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;
        -- #16532: the channel takes no post from the creator now, or was archived.
        -- They are told once which it was, with the channel's name and without the
        -- note; its staff hear nothing. Who may no longer read it left just above.
        refusal := private.channel_posting_refusal(reminder.owner_id, target_space);
        if refusal is not null then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          perform private.notify_member_of_organization(org, reminder.owner_id,
            case refusal when 'channel-archived' then 'reminder.here.not_sent.archived' else 'reminder.here.not_sent' end,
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
              perform private.notify_member_of_organization(org, 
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

-- Account deletion compares every function a trigger can reach with a reviewed list.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where p.oid in ('private.dispatch_due_here_reminders(integer)'::regprocedure, 'private.remind_here_staff_reads_space(uuid,uuid)'::regprocedure)
   and reviewed.kind = 'function' and reviewed.table_name = ''
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and surface.schema_name = 'private'
   and surface.object_name = 'channel_staff_standing(p_user_id uuid, p_space_id uuid)';
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$review$;

do $pin$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('private.dispatch_due_here_reminders(integer)', '0e46eabd087572ae7146493676dd2d0f'),
    ('private.remind_here_staff_reads_space(uuid,uuid)', 'b1553c17451dc78ebbfeb0748f91e6dc'),
    ('private.channel_staff_standing(uuid,uuid)', 'ac212737b8b440b42807ee6d4d52cb4f'),
    ('private.channel_posting_refusal(uuid,uuid)', 'e6f7c1d3c23dfe73b609949c63e5e163')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and p.prosecdef
      and p.proconfig = array['search_path=""']::text[] and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$pin$;

commit;

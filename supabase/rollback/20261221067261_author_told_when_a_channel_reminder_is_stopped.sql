-- Undo of 20261221067261. It puts back the exact delivery text of 20261221067246 and refuses,
-- leaving everything as it is, when a later file changed one of the parts. It must run before
-- the undo of 20261221067246. The author of a reminder in an archived channel then hears
-- nothing again. Notices already sent stay.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = '';

do $pin$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('private.dispatch_due_here_reminders(integer)', '0e46eabd087572ae7146493676dd2d0f'),
    ('private.remind_here_staff_reads_space(uuid,uuid)', 'b1553c17451dc78ebbfeb0748f91e6dc'),
    ('private.channel_staff_standing(uuid,uuid)', 'ac212737b8b440b42807ee6d4d52cb4f')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and p.prosecdef
      and p.proconfig = array['search_path=""']::text[] and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$pin$;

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
          perform private.notify_member_of_organization(org, reminder.owner_id, 'reminder.here.not_sent',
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

CREATE OR REPLACE FUNCTION private.remind_here_staff_reads_space(p_user_id uuid, p_space_id uuid)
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
      and s.archived_at is null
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

delete from private.account_lifecycle_trigger_review
 where kind = 'function' and schema_name = 'private' and table_name = ''
   and object_name = 'channel_staff_standing(p_user_id uuid, p_space_id uuid)';
drop function private.channel_staff_standing(uuid, uuid);
delete from private.notification_copy where key = 'reminder.here.not_sent.archived';

-- Account deletion compares every function a trigger can reach with a reviewed list.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where p.oid in ('private.dispatch_due_here_reminders(integer)'::regprocedure, 'private.remind_here_staff_reads_space(uuid,uuid)'::regprocedure)
   and reviewed.kind = 'function' and reviewed.table_name = ''
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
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
    ('private.dispatch_due_here_reminders(integer)', '8111b98c0dff33275aad8bb884a9608c'),
    ('private.remind_here_staff_reads_space(uuid,uuid)', 'ddad402ba130616408cfe85fcffb38d0')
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

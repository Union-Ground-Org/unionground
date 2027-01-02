-- Rollback of 20261221067086_same_write_within_seconds_saves_once.sql (#15766): the eleven writes answer directly again.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

drop trigger a05_drop_repeated_insert on public.chapter_thread_posts;
drop trigger z95_drop_repeated_insert on public.chapter_thread_posts;
drop trigger a05_mark_repeated_insert on public.chapter_thread_posts;
drop trigger a05_drop_repeated_insert on public.member_intake_reports;
drop trigger a05_mark_repeated_insert on public.member_intake_reports;
create or replace trigger z90_learning_journal_sent after insert on public.chapter_thread_posts
  for each row execute function private.learning_journal_sent();
drop function private.drop_repeated_post();
drop function private.drop_repeated_report();
drop function private.mark_repeated_insert();


drop function public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean, text, text);
alter function private.open_member_case_once(uuid, text, text, text, date, text, date, text, text, boolean, text, text) set schema public;
alter function public.open_member_case_once(uuid, text, text, text, date, text, date, text, text, boolean, text, text) rename to open_member_case;
revoke all on function public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean, text, text) to authenticated;

drop function public.attach_member_evidence_log_to_case(uuid, uuid, text, text, boolean);
alter function private.attach_member_evidence_log_to_case_once(uuid, uuid, text, text, boolean) set schema public;
alter function public.attach_member_evidence_log_to_case_once(uuid, uuid, text, text, boolean) rename to attach_member_evidence_log_to_case;
revoke all on function public.attach_member_evidence_log_to_case(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.attach_member_evidence_log_to_case(uuid, uuid, text, text, boolean) to authenticated;

drop function public.send_member_message(uuid, text);
alter function private.send_member_message_once(uuid, text) set schema public;
alter function public.send_member_message_once(uuid, text) rename to send_member_message;
revoke all on function public.send_member_message(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.send_member_message(uuid, text) to authenticated, service_role;

drop function public.send_steward_reply(uuid, text);
alter function private.send_steward_reply_once(uuid, text) set schema public;
alter function public.send_steward_reply_once(uuid, text) rename to send_steward_reply;
revoke all on function public.send_steward_reply(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.send_steward_reply(uuid, text) to authenticated, service_role;

drop function public.start_member_steward_conversation(uuid, text);
alter function private.start_member_steward_conversation_once(uuid, text) set schema public;
alter function public.start_member_steward_conversation_once(uuid, text) rename to start_member_steward_conversation;
revoke all on function public.start_member_steward_conversation(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.start_member_steward_conversation(uuid, text) to authenticated;

drop function public.add_chapter_task_comment(uuid, text, uuid[]);
CREATE OR REPLACE FUNCTION private.add_chapter_task_comment_once(p_task_id uuid, p_body text, p_mention_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_name text;
  task_row public.chapter_tasks%rowtype;
  clean_mentions uuid[] := '{}';
  inserted public.chapter_task_comments%rowtype;
  recipient uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'comment must be between 1 and 2000 characters' using errcode = '22023';
  end if;

  select t.*
    into task_row
  from public.chapter_tasks t
  join public.member_profiles p
    on p.id = caller
   and p.chapter_id = t.chapter_id
  where t.id = p_task_id
    and t.deleted_at is null
  for update of t;

  select p.full_name
    into caller_name
  from public.member_profiles p
  where p.id = caller;

  if task_row.id is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(coalesce(p_mention_ids, '{}')) mention_id
    where not exists (
      select 1 from public.member_profiles p
      where p.id = mention_id and p.chapter_id = task_row.chapter_id
    )
  ) then
    raise exception 'mentioned member must belong to this chapter' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct mention_id order by mention_id), '{}')
    into clean_mentions
  from unnest(coalesce(p_mention_ids, '{}')) mention_id;

  insert into public.chapter_task_comments (
    task_id, chapter_id, author_id, body, mentioned_user_ids
  ) values (
    task_row.id, task_row.chapter_id, caller, btrim(p_body), clean_mentions
  ) returning * into inserted;

  for recipient in
    select distinct audience.user_id
    from (
      select task_row.created_by as user_id
      union all select task_row.assignee_id
      union all select unnest(clean_mentions)
      -- UB-CW-05: watchers join the comment audience.
      union all select w.user_id from public.chapter_task_watchers w where w.task_id = task_row.id
    ) audience
    join public.member_profiles recipient_profile
      on recipient_profile.id = audience.user_id
     and recipient_profile.chapter_id = task_row.chapter_id
    where audience.user_id is not null and audience.user_id <> caller
  loop
    perform private.notify_member(
      recipient,
      'task.comment',
      pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')),
      'tasks'
    );
  end loop;

  perform private.learning_journal_append('task_comment', 'public.chapter_task_comments', inserted.id::text);
  return pg_catalog.jsonb_build_object(
    'id', inserted.id,
    'taskId', inserted.task_id,
    'chapterId', inserted.chapter_id,
    'authorId', inserted.author_id,
    'body', inserted.body,
    'mentionedUserIds', inserted.mentioned_user_ids,
    'createdAt', inserted.created_at
  );
end;
end
$function$;
alter function private.add_chapter_task_comment_once(uuid, text, uuid[]) set schema public;
alter function public.add_chapter_task_comment_once(uuid, text, uuid[]) rename to add_chapter_task_comment;
revoke all on function public.add_chapter_task_comment(uuid, text, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.add_chapter_task_comment(uuid, text, uuid[]) to service_role, authenticated;

drop function public.add_my_case_update(uuid, text, date);
alter function private.add_my_case_update_once(uuid, text, date) set schema public;
alter function public.add_my_case_update_once(uuid, text, date) rename to add_my_case_update;
revoke all on function public.add_my_case_update(uuid, text, date) from public, anon, authenticated, service_role;
grant execute on function public.add_my_case_update(uuid, text, date) to authenticated;

drop function public.steward_add_case_note(uuid, text, date);
alter function private.steward_add_case_note_once(uuid, text, date) set schema public;
alter function public.steward_add_case_note_once(uuid, text, date) rename to steward_add_case_note;
revoke all on function public.steward_add_case_note(uuid, text, date) from public, anon, authenticated, service_role;
grant execute on function public.steward_add_case_note(uuid, text, date) to authenticated;

drop function public.coordinator_add_case_note(uuid, text);
alter function private.coordinator_add_case_note_once(uuid, text) set schema public;
alter function public.coordinator_add_case_note_once(uuid, text) rename to coordinator_add_case_note;
revoke all on function public.coordinator_add_case_note(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_add_case_note(uuid, text) to authenticated, service_role;

drop function public.request_member_steward(text);
alter function private.request_member_steward_once(text) set schema public;
alter function public.request_member_steward_once(text) rename to request_member_steward;
revoke all on function public.request_member_steward(text) from public, anon, authenticated, service_role;
grant execute on function public.request_member_steward(text) to authenticated;

drop function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text);
alter function private.create_member_evidence_log_entry_once(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) set schema public;
alter function public.create_member_evidence_log_entry_once(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) rename to create_member_evidence_log_entry;
revoke all on function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) to authenticated;

drop function private.keep_write_answer(bytea, jsonb);
drop function private.first_write_answer(bytea, text, text);
drop function private.kept_write_answer(bytea);
drop function private.repeated_write_key(text, jsonb);
drop table private.repeated_writes;

do $review$
begin
  delete from private.account_lifecycle_trigger_review
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'chapter_thread_posts', 'a05_drop_repeated_insert'),
    ('trigger', 'public', 'chapter_thread_posts', 'a05_mark_repeated_insert'),
    ('trigger', 'public', 'member_intake_reports', 'a05_drop_repeated_insert'),
    ('trigger', 'public', 'member_intake_reports', 'a05_mark_repeated_insert'),
    ('function', 'private', '', 'drop_repeated_post()'),
    ('function', 'private', '', 'drop_repeated_report()'),
    ('function', 'private', '', 'kept_write_answer(p_key bytea)'),
    ('trigger', 'public', 'chapter_thread_posts', 'z95_drop_repeated_insert'),
    ('function', 'private', '', 'keep_write_answer(p_key bytea, p_answer jsonb)'),
    ('function', 'private', '', 'mark_repeated_insert()'),
    ('function', 'private', '', 'repeated_write_key(p_write text, p_sent jsonb)')
  );
  update private.account_lifecycle_trigger_review review set definition_hash = surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
  where (review.kind, review.schema_name, review.table_name, review.object_name)
      = ('trigger', 'public', 'chapter_thread_posts', 'z90_learning_journal_sent')
    and (surface.kind, surface.schema_name, surface.table_name, surface.object_name)
      = ('trigger', 'public', 'chapter_thread_posts', 'z90_learning_journal_sent');
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete trigger review' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

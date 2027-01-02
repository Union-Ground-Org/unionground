-- #9537: an authorized caller may replay a task reply without sending it twice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.send_chapter_task_message(uuid,text)')
      and pg_catalog.md5(p.prosrc) = 'd389a52ddfc9af55b138f1a8733cca93'
  ) then
    raise exception 'unreviewed predecessor: send_chapter_task_message(uuid,text)' using errcode = '55000';
  end if;
end
$preflight$;

alter table public.chapter_task_messages add column send_operation_id uuid;
create unique index chapter_task_messages_send_operation_uidx
  on public.chapter_task_messages (task_id, sender_id, send_operation_id)
  where send_operation_id is not null;

create function private.write_chapter_task_message(
  p_task_id uuid,
  p_body text,
  p_operation_id uuid,
  p_require_operation_id boolean
)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_name text;
  task_row public.chapter_tasks%rowtype;
  recipient uuid;
  inserted public.chapter_task_messages%rowtype;
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then
    raise exception 'message must be between 1 and 2000 characters'
      using errcode = '22023';
  end if;

  select t.*
    into task_row
  from public.chapter_tasks t
  join public.member_profiles caller_profile
    on caller_profile.id = caller
   and caller_profile.chapter_id = t.chapter_id
  where t.id = p_task_id
  for update of t;

  if task_row.id is null then
    raise exception 'task unavailable' using errcode = '22023';
  end if;

  if caller is distinct from task_row.created_by
     and caller is distinct from task_row.assignee_id then
    raise exception 'task unavailable' using errcode = '22023';
  end if;

  if caller = task_row.assignee_id then
    recipient := task_row.created_by;
  else
    recipient := task_row.assignee_id;
  end if;

  if recipient is null or recipient = caller then
    raise exception 'task has no message recipient' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.member_profiles recipient_profile
    where recipient_profile.id = recipient
      and recipient_profile.chapter_id = task_row.chapter_id
  ) then
    raise exception 'message recipient is unavailable' using errcode = '22023';
  end if;

  -- Resolve current access and the current recipient before looking up a
  -- receipt. The task row is locked, so equal keys serialize on this task.
  if p_require_operation_id and p_operation_id is null then
    raise exception 'task reply requires an operation key' using errcode = '22023';
  end if;

  if p_operation_id is not null then
    select m.* into inserted
    from public.chapter_task_messages m
    where m.task_id = task_row.id
      and m.sender_id = caller
      and m.send_operation_id = p_operation_id;

    if found and (inserted.recipient_id is distinct from recipient
                   or inserted.chapter_id is distinct from task_row.chapter_id
                   or inserted.body is distinct from btrim(p_body)) then
      raise exception 'task reply retry does not match the original send' using errcode = '22023';
    end if;
  end if;

  if inserted.id is null then
    insert into public.chapter_task_messages (
      task_id, chapter_id, sender_id, recipient_id, body, send_operation_id
    )
    values (
      task_row.id, task_row.chapter_id, caller, recipient, btrim(p_body), p_operation_id
    )
    returning * into inserted;

    select p.full_name into caller_name
    from public.member_profiles p where p.id = caller;

    perform private.notify_member(
      recipient, 'task.message',
      pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');

    perform private.learning_journal_append('task_message', 'public.chapter_task_messages', inserted.id::text);
  end if;

  return jsonb_build_object(
    'id', inserted.id,
    'taskId', inserted.task_id,
    'chapterId', inserted.chapter_id,
    'senderId', inserted.sender_id,
    'recipientId', inserted.recipient_id,
    'body', inserted.body,
    'createdAt', inserted.created_at
  );
end;
end
$$;

revoke all on function private.write_chapter_task_message(uuid, text, uuid, boolean)
  from public, anon, authenticated, service_role;

-- Installed clients and internal callers still use the original signature.
create or replace function public.send_chapter_task_message(p_task_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return private.write_chapter_task_message(p_task_id, p_body, null, false);
end;
$function$;

create function public.send_chapter_task_message(p_task_id uuid, p_body text, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  return private.write_chapter_task_message(p_task_id, p_body, p_operation_id, true);
end;
$function$;
revoke all on function public.send_chapter_task_message(uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.send_chapter_task_message(uuid, text, uuid) to authenticated;
notify pgrst, 'reload schema';
commit;

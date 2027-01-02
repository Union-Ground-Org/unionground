-- BUG-UNIONGROUND-SAME-WRITE-SENT-TWICE-WITHIN-SECONDS-SAVES-TWICE-20261224 (#15766)
-- Installed Android versions send a write again by themselves when the connection
-- drops before the answer (#15761), about a second later. These writes carry no
-- key, so the server saved both. Now the same write, sent by the same sign-in
-- within 10 seconds, is saved once and the second request gets the first answer.
--
-- "The same" is everything the person sent, their sign-in and their chapter. Two
-- requests at one moment take turns: every one of these writes already holds the
-- case-graph lock, and the answer is looked up under it.
--
-- Eleven functions keep their bodies and move to private.*_once (one drops an
-- unused start value); the public function of the same name asks for an earlier
-- answer first. Channel posts and problem reports are plain table inserts, see
-- the triggers below.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

-- No person, no words: the key is a one-way hash, and the answer (it can hold the
-- text of a note) opens only with what was sent, which is not kept.
create table private.repeated_writes (
  write_key bytea primary key,
  saved_at timestamptz not null default pg_catalog.clock_timestamp(),
  answer bytea not null
);
create index repeated_writes_saved_at_idx on private.repeated_writes (saved_at);
alter table private.repeated_writes enable row level security;
revoke all on private.repeated_writes from public, anon, authenticated, service_role;
comment on table private.repeated_writes is
  'The answers of the last 10 seconds'' writes, so a write that a phone repeats by itself is saved once (#15766). Hashed key, encrypted answer, no person. Every one of these writes removes older rows.';

-- p_write is the path the API was asked for. When one of these writes runs inside
-- another function (a macro, a send to several people, an issue made a case), the
-- path is another one, there is no key, and it saves as before: that function
-- may well mean the same words twice.
-- The first 32 bytes name the write in the table, the last 32 open its answer.
create function private.repeated_write_key(p_write text, p_sent jsonb)
returns bytea language sql stable security definer set search_path = '' as $$
  select pg_catalog.sha512(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
    p_write, auth.uid(), auth.jwt() ->> 'session_id', private.current_member_chapter(), p_sent)::text, 'UTF8'))
  where pg_catalog.current_setting('request.path', true) = p_write and auth.uid() is not null;
$$;

create function private.kept_write_answer(p_key bytea)
returns jsonb language sql volatile security definer set search_path = '' as $$
  select extensions.pgp_sym_decrypt(w.answer, pg_catalog.encode(pg_catalog.substr(p_key, 33), 'hex'))::jsonb
  from private.repeated_writes w
  where w.write_key = pg_catalog.substr(p_key, 1, 32)
    and w.saved_at > pg_catalog.clock_timestamp() - interval '10 seconds';
$$;

-- The earlier answer counts only while what it saved still stands: whoever takes
-- a message back, undoes a case or a note, or detaches or removes a log entry and
-- then sends the same again within the 10 seconds means it, and it is saved.
create function private.first_write_answer(p_key bytea, p_write text, p_words text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  kept jsonb := private.kept_write_answer(p_key);
  stands boolean;
begin
  if kept is null then
    return null;
  end if;
  case p_write
    when '/rpc/open_member_case' then
      stands := exists (select 1 from public.member_cases c
        where c.id = (kept ->> 'caseId')::uuid and c.learning_undone_at is null);
    when '/rpc/attach_member_evidence_log_to_case' then
      stands := exists (select 1 from public.member_evidence_log_entries e
        where e.id = (kept ->> 'id')::uuid and e.attached_case_id = (kept ->> 'attachedCaseId')::uuid and e.archived_at is null);
    when '/rpc/create_member_evidence_log_entry' then
      stands := exists (select 1 from public.member_evidence_log_entries e
        where e.id = (kept ->> 'id')::uuid and e.archived_at is null);
    when '/rpc/send_member_message', '/rpc/start_member_steward_conversation' then
      stands := exists (select 1 from public.member_messages s
        where s.id = (kept ->> 'messageId')::uuid and s.redacted_at is null and s.learning_removal_held_at is null);
    when '/rpc/send_steward_reply' then
      -- This answer names only the conversation, so the reply is found by its words.
      stands := exists (select 1 from public.member_messages s
        where s.conversation_id = (kept ->> 'conversationId')::uuid and s.sender_id = auth.uid() and s.body = pg_catalog.btrim(p_words)
          and s.created_at > pg_catalog.now() - interval '20 seconds' and s.redacted_at is null and s.learning_removal_held_at is null);
    when '/rpc/add_my_case_update', '/rpc/steward_add_case_note', '/rpc/coordinator_add_case_note' then
      stands := exists (select 1 from public.member_case_updates u
        where u.id = (kept ->> 'id')::uuid and u.learning_undone_at is null);
    when '/rpc/add_chapter_task_comment' then
      stands := exists (select 1 from public.chapter_task_comments t where t.id = (kept ->> 'id')::uuid);
    when '/rpc/request_member_steward' then
      stands := exists (select 1 from public.member_steward_requests r where r.id = (kept ->> 'id')::uuid);
    else
      stands := false;
  end case;
  return case when stands then kept end;
end;
$$;

create function private.keep_write_answer(p_key bytea, p_answer jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  delete from private.repeated_writes where saved_at <= pg_catalog.clock_timestamp() - interval '10 seconds';
  if p_key is not null and p_answer is not null then
    insert into private.repeated_writes (write_key, answer)
    values (pg_catalog.substr(p_key, 1, 32),
      extensions.pgp_sym_encrypt(p_answer::text, pg_catalog.encode(pg_catalog.substr(p_key, 33), 'hex')))
    on conflict (write_key) do update set saved_at = excluded.saved_at, answer = excluded.answer;
  end if;
  return p_answer;
end;
$$;

revoke all on function private.repeated_write_key(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.kept_write_answer(bytea) from public, anon, authenticated, service_role;
revoke all on function private.first_write_answer(bytea, text, text) from public, anon, authenticated, service_role;
revoke all on function private.keep_write_answer(bytea, jsonb) from public, anon, authenticated, service_role;


-- open_member_case
alter function public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean, text, text) rename to open_member_case_once;
alter function public.open_member_case_once(uuid, text, text, text, date, text, date, text, text, boolean, text, text) set schema private;
revoke all on function private.open_member_case_once(uuid, text, text, text, date, text, date, text, text, boolean, text, text) from public, anon, authenticated, service_role;
create function public.open_member_case(p_member_id uuid, p_title text, p_case_type text, p_articles text, p_deadline date, p_description text, p_incident_date date, p_remedy_sought text, p_filing_status text, p_assign_self boolean, p_expected_chapter_id text default null, p_acting_role text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid(), p_member_id], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/open_member_case', pg_catalog.jsonb_build_array(p_member_id, p_title, p_case_type, p_articles, p_deadline, p_description, p_incident_date, p_remedy_sought, p_filing_status, p_assign_self, p_expected_chapter_id, p_acting_role));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/open_member_case');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.open_member_case_once(p_member_id, p_title, p_case_type, p_articles, p_deadline, p_description, p_incident_date, p_remedy_sought, p_filing_status, p_assign_self, p_expected_chapter_id, p_acting_role)));
end;
$$;
revoke all on function public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean, text, text) to authenticated;

-- attach_member_evidence_log_to_case
alter function public.attach_member_evidence_log_to_case(uuid, uuid, text, text, boolean) rename to attach_member_evidence_log_to_case_once;
alter function public.attach_member_evidence_log_to_case_once(uuid, uuid, text, text, boolean) set schema private;
revoke all on function private.attach_member_evidence_log_to_case_once(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
create function public.attach_member_evidence_log_to_case(p_entry_id uuid, p_case_id uuid default null, p_new_case_title text default null, p_new_case_type text default 'Pay', p_include_notes boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  sent_key := private.repeated_write_key('/rpc/attach_member_evidence_log_to_case', pg_catalog.jsonb_build_array(p_entry_id, p_case_id, p_new_case_title, p_new_case_type, p_include_notes));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/attach_member_evidence_log_to_case');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.attach_member_evidence_log_to_case_once(p_entry_id, p_case_id, p_new_case_title, p_new_case_type, p_include_notes)));
end;
$$;
revoke all on function public.attach_member_evidence_log_to_case(uuid, uuid, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.attach_member_evidence_log_to_case(uuid, uuid, text, text, boolean) to authenticated;

-- send_member_message
alter function public.send_member_message(uuid, text) rename to send_member_message_once;
alter function public.send_member_message_once(uuid, text) set schema private;
revoke all on function private.send_member_message_once(uuid, text) from public, anon, authenticated, service_role;
create function public.send_member_message(p_conversation_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/send_member_message', pg_catalog.jsonb_build_array(p_conversation_id, p_body));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/send_member_message');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.send_member_message_once(p_conversation_id, p_body)));
end;
$$;
revoke all on function public.send_member_message(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.send_member_message(uuid, text) to authenticated, service_role;

-- send_steward_reply
alter function public.send_steward_reply(uuid, text) rename to send_steward_reply_once;
alter function public.send_steward_reply_once(uuid, text) set schema private;
revoke all on function private.send_steward_reply_once(uuid, text) from public, anon, authenticated, service_role;
create function public.send_steward_reply(p_conversation_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/send_steward_reply', pg_catalog.jsonb_build_array(p_conversation_id, p_body));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/send_steward_reply', p_body);
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.send_steward_reply_once(p_conversation_id, p_body)));
end;
$$;
revoke all on function public.send_steward_reply(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.send_steward_reply(uuid, text) to authenticated, service_role;

-- start_member_steward_conversation
alter function public.start_member_steward_conversation(uuid, text) rename to start_member_steward_conversation_once;
alter function public.start_member_steward_conversation_once(uuid, text) set schema private;
revoke all on function private.start_member_steward_conversation_once(uuid, text) from public, anon, authenticated, service_role;
create function public.start_member_steward_conversation(p_steward_user_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/start_member_steward_conversation', pg_catalog.jsonb_build_array(p_steward_user_id, p_body));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/start_member_steward_conversation');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.start_member_steward_conversation_once(p_steward_user_id, p_body)));
end;
$$;
revoke all on function public.start_member_steward_conversation(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.start_member_steward_conversation(uuid, text) to authenticated;

-- add_chapter_task_comment
alter function public.add_chapter_task_comment(uuid, text, uuid[]) rename to add_chapter_task_comment_once;
alter function public.add_chapter_task_comment_once(uuid, text, uuid[]) set schema private;
-- Its body once more, only without a start value that is never read: the database
-- lint knows that old warning by the public name and would report a new one.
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
  clean_mentions uuid[];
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
revoke all on function private.add_chapter_task_comment_once(uuid, text, uuid[]) from public, anon, authenticated, service_role;
create function public.add_chapter_task_comment(p_task_id uuid, p_body text, p_mention_ids uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/add_chapter_task_comment', pg_catalog.jsonb_build_array(p_task_id, p_body, p_mention_ids));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/add_chapter_task_comment');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.add_chapter_task_comment_once(p_task_id, p_body, p_mention_ids)));
end;
$$;
revoke all on function public.add_chapter_task_comment(uuid, text, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.add_chapter_task_comment(uuid, text, uuid[]) to authenticated, service_role;

-- add_my_case_update
alter function public.add_my_case_update(uuid, text, date) rename to add_my_case_update_once;
alter function public.add_my_case_update_once(uuid, text, date) set schema private;
revoke all on function private.add_my_case_update_once(uuid, text, date) from public, anon, authenticated, service_role;
create function public.add_my_case_update(p_case_id uuid, p_body text, p_occurred_on date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/add_my_case_update', pg_catalog.jsonb_build_array(p_case_id, p_body, p_occurred_on));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/add_my_case_update');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.add_my_case_update_once(p_case_id, p_body, p_occurred_on)));
end;
$$;
revoke all on function public.add_my_case_update(uuid, text, date) from public, anon, authenticated, service_role;
grant execute on function public.add_my_case_update(uuid, text, date) to authenticated;

-- steward_add_case_note
alter function public.steward_add_case_note(uuid, text, date) rename to steward_add_case_note_once;
alter function public.steward_add_case_note_once(uuid, text, date) set schema private;
revoke all on function private.steward_add_case_note_once(uuid, text, date) from public, anon, authenticated, service_role;
create function public.steward_add_case_note(p_case_id uuid, p_body text, p_occurred_on date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/steward_add_case_note', pg_catalog.jsonb_build_array(p_case_id, p_body, p_occurred_on));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/steward_add_case_note');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.steward_add_case_note_once(p_case_id, p_body, p_occurred_on)));
end;
$$;
revoke all on function public.steward_add_case_note(uuid, text, date) from public, anon, authenticated, service_role;
grant execute on function public.steward_add_case_note(uuid, text, date) to authenticated;

-- coordinator_add_case_note
alter function public.coordinator_add_case_note(uuid, text) rename to coordinator_add_case_note_once;
alter function public.coordinator_add_case_note_once(uuid, text) set schema private;
revoke all on function private.coordinator_add_case_note_once(uuid, text) from public, anon, authenticated, service_role;
create function public.coordinator_add_case_note(p_case_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/coordinator_add_case_note', pg_catalog.jsonb_build_array(p_case_id, p_body));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/coordinator_add_case_note');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.coordinator_add_case_note_once(p_case_id, p_body)));
end;
$$;
revoke all on function public.coordinator_add_case_note(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_add_case_note(uuid, text) to authenticated, service_role;

-- request_member_steward
alter function public.request_member_steward(text) rename to request_member_steward_once;
alter function public.request_member_steward_once(text) set schema private;
revoke all on function private.request_member_steward_once(text) from public, anon, authenticated, service_role;
create function public.request_member_steward(p_lesson_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/request_member_steward', pg_catalog.jsonb_build_array(p_lesson_id));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/request_member_steward');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.request_member_steward_once(p_lesson_id)));
end;
$$;
revoke all on function public.request_member_steward(text) from public, anon, authenticated, service_role;
grant execute on function public.request_member_steward(text) to authenticated;

-- create_member_evidence_log_entry
alter function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) rename to create_member_evidence_log_entry_once;
alter function public.create_member_evidence_log_entry_once(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) set schema private;
revoke all on function private.create_member_evidence_log_entry_once(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) from public, anon, authenticated, service_role;
create function public.create_member_evidence_log_entry(p_entry_kind text, p_title text, p_notes text default null, p_occurred_at timestamptz default null, p_hours_worked numeric default null, p_work_date date default null, p_pay_offer_facility text default null, p_pay_offer_shift_date date default null, p_pay_offer_shift_start timestamptz default null, p_pay_offer_shift_end timestamptz default null, p_pay_offer_role text default null, p_pay_offer_rate_cents integer default null, p_pay_offer_currency text default null, p_pay_offer_agency text default null, p_witness_name text default null, p_witness_contact text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/rpc/create_member_evidence_log_entry', pg_catalog.jsonb_build_array(p_entry_kind, p_title, p_notes, p_occurred_at, p_hours_worked, p_work_date, p_pay_offer_facility, p_pay_offer_shift_date, p_pay_offer_shift_start, p_pay_offer_shift_end, p_pay_offer_role, p_pay_offer_rate_cents, p_pay_offer_currency, p_pay_offer_agency, p_witness_name, p_witness_contact));
  if private.mfa_satisfied() then
    first_answer := private.first_write_answer(sent_key, '/rpc/create_member_evidence_log_entry');
  end if;
  return coalesce(first_answer,
    private.keep_write_answer(sent_key, private.create_member_evidence_log_entry_once(p_entry_kind, p_title, p_notes, p_occurred_at, p_hours_worked, p_work_date, p_pay_offer_facility, p_pay_offer_shift_date, p_pay_offer_shift_start, p_pay_offer_shift_end, p_pay_offer_role, p_pay_offer_rate_cents, p_pay_offer_currency, p_pay_offer_agency, p_witness_name, p_witness_contact)));
end;
$$;
revoke all on function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_member_evidence_log_entry(text, text, text, timestamptz, numeric, date, text, date, timestamptz, timestamptz, text, integer, text, text, text, text) to authenticated;

-- Channel posts and problem reports. Both apps insert the row themselves and ask
-- for it back, so refusing the repeat, or skipping it, would show the person an
-- error although the first one was saved. The repeat is therefore answered with
-- the row it asked for, and that row is removed again in the same statement,
-- before anyone else can see it: no second post, notice or practice entry. Its
-- id is its own; the list loads the first one.
create function private.mark_repeated_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/' || tg_table_name, pg_catalog.to_jsonb(new) - array['id', 'created_at', 'updated_at']);
  first_answer := private.kept_write_answer(sent_key);
  -- As above: a post or report that is gone again does not count.
  if tg_table_name = 'chapter_thread_posts' then
    if not exists (select 1 from public.chapter_thread_posts p where p.id = (first_answer ->> 'id')::uuid and p.deleted_at is null) then
      first_answer := null;
    end if;
  elsif not exists (select 1 from public.member_intake_reports r where r.id = (first_answer ->> 'id')::uuid) then
    first_answer := null;
  end if;
  if first_answer is null then
    perform private.keep_write_answer(sent_key, pg_catalog.jsonb_build_object('id', new.id, 'createdAt', new.created_at));
  else
    new.created_at := (first_answer ->> 'createdAt')::timestamptz;
  end if;
  perform pg_catalog.set_config('union_ground.repeated_insert', case when first_answer is null then '' else new.id::text end, true);
  return new;
end;
$$;

create function private.drop_repeated_post()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delete from public.chapter_thread_posts where id = new.id;
  delete from private.record_translations
  where source_table = 'public.chapter_thread_posts' and source_id = new.id::text;
  return null;
end;
$$;

create function private.drop_repeated_report()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delete from public.member_intake_reports where id = new.id;
  return null;
end;
$$;
revoke all on function private.mark_repeated_insert() from public, anon, authenticated, service_role;
revoke all on function private.drop_repeated_post() from public, anon, authenticated, service_role;
revoke all on function private.drop_repeated_report() from public, anon, authenticated, service_role;

-- Only a person's own insert: a function that posts for someone keeps its row.
-- After the lock (a00) and before the triggers that fill the row or tell others.
create trigger a05_mark_repeated_insert before insert on public.chapter_thread_posts
  for each row when (current_user = 'authenticated') execute function private.mark_repeated_insert();
create trigger a05_drop_repeated_insert after insert on public.chapter_thread_posts
  for each row when (current_user = 'authenticated' and pg_catalog.current_setting('union_ground.repeated_insert', true) = new.id::text)
  execute function private.drop_repeated_post();
-- Once more at the end: the translation trigger in between writes down the
-- Spanish text of the row it is given, also when that row is gone.
create trigger z95_drop_repeated_insert after insert on public.chapter_thread_posts
  for each row when (current_user = 'authenticated' and pg_catalog.current_setting('union_ground.repeated_insert', true) = new.id::text)
  execute function private.drop_repeated_post();
create trigger a05_mark_repeated_insert before insert on public.member_intake_reports
  for each row when (current_user = 'authenticated') execute function private.mark_repeated_insert();
create trigger a05_drop_repeated_insert after insert on public.member_intake_reports
  for each row when (current_user = 'authenticated' and pg_catalog.current_setting('union_ground.repeated_insert', true) = new.id::text)
  execute function private.drop_repeated_report();
-- The practice journal writes from the row it is given, so it skips a repeat.
-- The alert trigger reads the row and finds none.
create or replace trigger z90_learning_journal_sent after insert on public.chapter_thread_posts
  for each row when (pg_catalog.current_setting('union_ground.repeated_insert', true) is distinct from new.id::text)
  execute function private.learning_journal_sent();

-- Review what this file created, and the journal trigger's new condition. An
-- account deletion removes posts and reports; it never inserts one, so none of
-- these runs then.
do $review$
declare
  reviewed integer;
begin
  insert into private.account_lifecycle_trigger_review
    (kind, schema_name, table_name, object_name, definition_hash)
  select kind, schema_name, table_name, object_name, definition_hash
  from private.account_lifecycle_trigger_surface()
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'chapter_thread_posts', 'a05_drop_repeated_insert'),
    ('trigger', 'public', 'chapter_thread_posts', 'a05_mark_repeated_insert'),
    ('trigger', 'public', 'member_intake_reports', 'a05_drop_repeated_insert'),
    ('trigger', 'public', 'member_intake_reports', 'a05_mark_repeated_insert'),
    ('function', 'private', '', 'drop_repeated_post()'),
    ('function', 'private', '', 'drop_repeated_report()'),
    ('function', 'private', '', 'kept_write_answer(p_key bytea)'),
    ('function', 'private', '', 'keep_write_answer(p_key bytea, p_answer jsonb)'),
    ('function', 'private', '', 'mark_repeated_insert()'),
    ('function', 'private', '', 'repeated_write_key(p_write text, p_sent jsonb)'),
    ('trigger', 'public', 'chapter_thread_posts', 'z90_learning_journal_sent'),
    ('trigger', 'public', 'chapter_thread_posts', 'z95_drop_repeated_insert')
  )
  on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
  get diagnostics reviewed = row_count;
  if reviewed <> 12 or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete trigger review' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;

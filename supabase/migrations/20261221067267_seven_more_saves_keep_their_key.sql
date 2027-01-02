-- BUG-UNIONGROUND-SEVEN-MORE-SAVES-STORED-TWICE-AFTER-A-LOST-ANSWER-20261225
-- (#16468): a problem report, a hub document, a data request, a reply to one message, an
-- office document, a new record and new minutes were stored a second time when
-- the person sent them again after the answer was lost.
--
-- Each of them now has a form that takes a key the app makes once per save. The
-- same key and the same content answer with the first row: nothing is stored,
-- recorded or told to anybody again. The same key with anything else is refused
-- (22023). Access is checked before a row is answered. Two sends at once wait for
-- each other. Apps already installed keep saving without a key, as before.
--
-- The first three are plain inserts. Their keyed forms run as the person who
-- saves, so every row rule, column right and trigger holds as for the insert.
-- The others are functions that make their own row; each gets a second form
-- beside the first, which needs the key and therefore never fits a call without.
-- Rollback: supabase/rollback/20261221067267_seven_more_saves_keep_their_key.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The functions the keyed forms call, as reviewed: each makes one row in one
-- transaction and answers with it. Minutes go through save_institutional_record.
-- save_scoped_institutional_record is the text of 20261221067246, which tells a large chapter
-- of published minutes in portions: that file goes first.
do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.reply_to_member_message(text,uuid,text)', 'b57df30caf7b5be35ada8915b8cd3bc0'),
    ('public.create_chapter_office_document(text,text,text,text,uuid,uuid,boolean)', 'd8ba4a06682e845362f942f6f91cc673'),
    ('public.save_scoped_institutional_record(uuid,text,text,text,timestamptz,text,text,boolean,text,integer,jsonb,uuid,uuid,text,uuid)', '8cb03509e2fd30ed04759665765f44d7'),
    ('public.save_chapter_minutes(uuid,text,text,timestamptz,text,text,text,boolean,text,integer,jsonb)', '7df736a36a0d32a877504b358427cf8d'),
    ('public.save_institutional_record(uuid,text,text,text,timestamptz,text,text,boolean,text,integer,jsonb)', '0d4836ad20565f6b9171cb81bbf3f9a6')
  ) as v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

-- A receipt links to its author only for deletion. No words are stored.
create table private.kept_save_keys (
  save_key bytea primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  save_scope bytea not null,
  sent bytea not null,
  row_id uuid not null,
  saved_at timestamptz not null default pg_catalog.clock_timestamp()
);
create index kept_save_keys_user_idx on private.kept_save_keys (user_id);
create index kept_save_keys_saved_at_idx on private.kept_save_keys (saved_at);
alter table private.kept_save_keys enable row level security;
alter table private.kept_save_keys force row level security;
revoke all on private.kept_save_keys from public, anon, authenticated, service_role;
comment on table private.kept_save_keys is
  'Retry receipts expire after seven days. Lookups remove the expired key and up to 250 other expired receipts. Account deletion cascades immediately.';

create trigger a00_case_graph_lock before insert or update or delete on private.kept_save_keys
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.kept_save_keys
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values ('private', 'kept_save_keys', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Short-lived internal retry receipts, not source content. The author link exists to remove them on account deletion.');

-- The row this person already saved under this key, or null. Takes the person's
-- lock first: the same save on its way ends before this one looks.
create function private.row_saved_under_key(p_save text, p_sent jsonb, p_operation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  kept private.kept_save_keys%rowtype;
  requested bytea;
  plain boolean;
  organization uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- The three plain inserts ask only for the person, the chapter and two-step,
  -- as their row rules do: a suspended union still takes them.
  plain := coalesce(p_save in ('intake_report', 'hub_document', 'data_request'), false);
  if not plain then organization := private.current_member_organization(); end if;
  if (select auth.uid()) is null or private.current_member_chapter() is null or private.mfa_satisfied() is not true
     or (organization is null and not plain) then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_operation_id is null then
    raise exception 'a save key is required' using errcode = '22023';
  end if;
  requested := pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_save, (select auth.uid()), p_operation_id)::text, 'UTF8'));
  -- Expiry of this key cannot depend on its place in the backlog. Keep
  -- unrelated cleanup short under the shared gate: an invoker insert looks
  -- up its key twice, so at most 500 other rows per request.
  delete from private.kept_save_keys
   where save_key = requested and saved_at <= pg_catalog.statement_timestamp() - interval '7 days';
  delete from private.kept_save_keys k using (
    select save_key from private.kept_save_keys
     where saved_at <= pg_catalog.statement_timestamp() - interval '7 days'
     order by saved_at limit 250
  ) expired where k.save_key = expired.save_key;
  select k.* into kept from private.kept_save_keys as k
   where k.save_key = requested and k.user_id = (select auth.uid());
  if kept.row_id is not null and kept.save_scope is distinct from
     pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(organization, private.current_member_chapter())::text, 'UTF8')) then
    raise exception 'save scope changed' using errcode = '42501';
  end if;
  if kept.row_id is not null and kept.sent is distinct from
     pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_operation_id, p_sent)::text, 'UTF8')) then
    raise exception 'save retry does not match the original save' using errcode = '22023';
  end if;
  return kept.row_id;
end;
$function$;
revoke all on function private.row_saved_under_key(text, jsonb, uuid) from public, anon, authenticated, service_role;

create function private.keep_save_key(p_save text, p_sent jsonb, p_operation_id uuid, p_row_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  insert into private.kept_save_keys (save_key, user_id, save_scope, sent, row_id)
  values (pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_save, (select auth.uid()), p_operation_id)::text, 'UTF8')),
    (select auth.uid()),
    pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(case when p_save not in ('intake_report', 'hub_document', 'data_request') then private.current_member_organization() end, private.current_member_chapter())::text, 'UTF8')),
    pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_operation_id, p_sent)::text, 'UTF8')), p_row_id);
end;
$function$;
revoke all on function private.keep_save_key(text, jsonb, uuid, uuid) from public, anon, authenticated, service_role;

-- The invoker forms can look up their own three kinds only. They cannot
-- supply a receipt to a definer reader or overwrite a previous association.
create function private.insert_save_key(p_save text, p_sent jsonb, p_operation_id uuid, p_row_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare
  prior uuid;
  caller uuid;
  chapter text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if p_save is null or p_save not in ('intake_report', 'hub_document', 'data_request') then
    raise exception 'invalid save kind' using errcode = '42501';
  end if;
  prior := private.row_saved_under_key(p_save, p_sent, p_operation_id);
  if p_row_id is null then return prior; end if;
  chapter := private.current_member_chapter();
  if prior is not null or not (case p_save
    when 'intake_report' then exists (
      select 1 from public.member_intake_reports r
       where r.id = p_row_id and r.reporter_id = caller and r.chapter_id = chapter
         and pg_catalog.jsonb_build_array(r.category, r.title, r.details) = p_sent)
    when 'hub_document' then exists (
      select 1 from public.chapter_documents d
       where d.id = p_row_id and d.created_by = caller and d.chapter_id = chapter
         and d.access_unit_id is null and d.access_committee_id is null
         and pg_catalog.jsonb_build_array(d.title, d.document_type, d.summary, d.body, d.visibility, d.status) = p_sent)
    when 'data_request' then exists (
      select 1 from public.chapter_governance_requests r
       where r.id = p_row_id and r.requester_id = caller and r.chapter_id = chapter
         and pg_catalog.jsonb_build_array(r.request_type, r.details) = p_sent)
    else false end) then
    raise exception 'save unavailable' using errcode = '42501';
  end if;
  perform private.keep_save_key(p_save, p_sent, p_operation_id, p_row_id);
  return p_row_id;
end;
$function$;
revoke all on function private.insert_save_key(text, jsonb, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.insert_save_key(text, jsonb, uuid, uuid) to authenticated;

-- A problem report.
create function public.send_member_intake_report(p_category text, p_title text, p_details text, p_operation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  sent jsonb := pg_catalog.jsonb_build_array(p_category, p_title, p_details);
  first_id uuid := private.insert_save_key('intake_report', sent, p_operation_id, null);
  -- #16466: the table does not grant case_id, even on the sender's own row.
  saved record;
begin
  if first_id is not null then
    select r.id, r.chapter_id, r.reporter_id, r.category, r.title, r.details, r.status,
           r.assigned_to, r.thread_id, r.task_id, r.created_at, r.updated_at
      into saved from public.member_intake_reports as r where r.id = first_id
        and r.reporter_id = (select auth.uid()) and r.chapter_id = private.current_member_chapter();
    if not found then raise exception 'save unavailable' using errcode = '42501'; end if;
    return pg_catalog.to_jsonb(saved);
  end if;
  insert into public.member_intake_reports (category, title, details) values (p_category, p_title, p_details)
    returning id, chapter_id, reporter_id, category, title, details, status,
              assigned_to, thread_id, task_id, created_at, updated_at into saved;
  -- 067086 can drop the duplicate after RETURNING, copying the original's
  -- created_at. Recover only an unambiguous, still visible original.
  if not exists (select 1 from public.member_intake_reports r where r.id = saved.id) then
    select r.id, r.chapter_id, r.reporter_id, r.category, r.title, r.details, r.status,
           r.assigned_to, r.thread_id, r.task_id, r.created_at, r.updated_at
      into strict saved from public.member_intake_reports r
      where r.reporter_id = (select auth.uid()) and r.chapter_id = private.current_member_chapter()
        and r.created_at = saved.created_at and r.category = p_category
        and r.title = p_title and r.details = p_details;
  end if;
  perform private.insert_save_key('intake_report', sent, p_operation_id, saved.id);
  return pg_catalog.to_jsonb(saved);
end;
$function$;
revoke all on function public.send_member_intake_report(text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.send_member_intake_report(text, text, text, uuid) to authenticated;
comment on function public.send_member_intake_report(text, text, text, uuid) is
  '#16468: a problem report under a key, saved as the person''s own insert. The same key and report answer with the first one; the same key with anything else is refused (22023).';

-- A document in the hub.
create function public.add_chapter_document(p_title text, p_document_type text, p_summary text, p_body text, p_visibility text, p_status text, p_operation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  sent jsonb := pg_catalog.jsonb_build_array(p_title, p_document_type, p_summary, p_body, p_visibility, p_status);
  first_id uuid := private.insert_save_key('hub_document', sent, p_operation_id, null);
  saved public.chapter_documents%rowtype;
begin
  if first_id is not null then
    select d.* into saved from public.chapter_documents as d where d.id = first_id
      and d.created_by = (select auth.uid()) and d.chapter_id = private.current_member_chapter()
      and d.access_unit_id is null and d.access_committee_id is null;
    if not found then raise exception 'save unavailable' using errcode = '42501'; end if;
    return pg_catalog.to_jsonb(saved);
  end if;
  insert into public.chapter_documents (title, document_type, summary, body, visibility, status, published_at)
  values (p_title, p_document_type, p_summary, p_body, p_visibility, p_status, case when p_status = 'published' then pg_catalog.now() end)
  returning * into saved;
  perform private.insert_save_key('hub_document', sent, p_operation_id, saved.id);
  return pg_catalog.to_jsonb(saved);
end;
$function$;
revoke all on function public.add_chapter_document(text, text, text, text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.add_chapter_document(text, text, text, text, text, text, uuid) to authenticated;
comment on function public.add_chapter_document(text, text, text, text, text, text, uuid) is
  '#16468: a hub document under a key, saved as the person''s own insert. The same key and document answer with the first one; the same key with anything else is refused (22023).';

-- A request about the person's own data.
create function public.submit_chapter_governance_request(p_request_type text, p_details text, p_operation_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  sent jsonb := pg_catalog.jsonb_build_array(p_request_type, p_details);
  first_id uuid := private.insert_save_key('data_request', sent, p_operation_id, null);
  saved public.chapter_governance_requests%rowtype;
begin
  if first_id is not null then
    select r.* into saved from public.chapter_governance_requests as r where r.id = first_id
      and r.requester_id = (select auth.uid()) and r.chapter_id = private.current_member_chapter();
    if not found then raise exception 'save unavailable' using errcode = '42501'; end if;
    return pg_catalog.to_jsonb(saved);
  end if;
  insert into public.chapter_governance_requests (request_type, details) values (p_request_type, p_details) returning * into saved;
  perform private.insert_save_key('data_request', sent, p_operation_id, saved.id);
  return pg_catalog.to_jsonb(saved);
end;
$function$;
revoke all on function public.submit_chapter_governance_request(text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.submit_chapter_governance_request(text, text, uuid) to authenticated;
comment on function public.submit_chapter_governance_request(text, text, uuid) is
  '#16468: a data request under a key, saved as the person''s own insert. The same key and request answer with the first one; the same key with anything else is refused (22023).';

-- They carry typed words, so they are practice for the shared demo's people, as
-- the plain inserts are (20261221067226).
insert into private.shared_demo_practice_calls (path) values
  ('/rpc/send_member_intake_report'), ('/rpc/add_chapter_document'), ('/rpc/submit_chapter_governance_request');

-- A reply to one message. The form without a key still gives the same words
-- under the same message within 60 seconds the first reply, also here.
create function public.reply_to_member_message(p_source_kind text, p_message_id uuid, p_body text, p_operation_id uuid)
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
  sent jsonb := pg_catalog.jsonb_build_array(p_source_kind, p_message_id, p_body);
  first_id uuid;
  answer jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Refuses whoever may not read the message.
  perform public.get_member_message_actions(p_source_kind, p_message_id);
  first_id := private.row_saved_under_key('reply', sent, p_operation_id);
  if first_id is not null then
    if p_source_kind = 'private' then
      answer := (select pg_catalog.to_jsonb(m) from public.member_messages m
        join public.member_messages parent on parent.id = m.parent_message_id and parent.conversation_id = m.conversation_id
        where m.id = first_id and m.sender_id = caller and parent.id = p_message_id
          and m.learning_removal_held_at is null and m.redacted_at is null
          and parent.learning_removal_held_at is null and parent.redacted_at is null
          and private.can_read_message_source(caller, 'private', m.id, null, null)
          and private.can_read_message_source(caller, 'private', parent.id, null, null));
    else
      answer := (select pg_catalog.to_jsonb(p) from public.chapter_thread_posts p
        join public.chapter_thread_posts parent on parent.id = p.parent_post_id and parent.thread_id = p.thread_id
        where p.id = first_id and p.author_id = caller and parent.id = p_message_id
          and p.deleted_at is null and p.removed_at is null and parent.deleted_at is null and parent.removed_at is null
          and private.can_read_message_source(caller, 'channel', null, p.id, null)
          and private.can_read_message_source(caller, 'channel', null, parent.id, null));
    end if;
    if answer is null then raise exception 'message unavailable' using errcode = '42501'; end if;
    return answer;
  end if;
  answer := public.reply_to_member_message(p_source_kind, p_message_id, p_body);
  perform private.keep_save_key('reply', sent, p_operation_id, (answer ->> 'id')::uuid);
  return answer;
end;
end;
end;
$function$;
revoke all on function public.reply_to_member_message(text, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.reply_to_member_message(text, uuid, text, uuid) to authenticated;
comment on function public.reply_to_member_message(text, uuid, text, uuid) is
  'The same key and reply answer with the first one and store nothing again; the same key with anything else is refused (22023).';

create function public.create_chapter_office_document(p_chapter text, p_title text, p_body text, p_summary text, p_unit uuid, p_committee uuid, p_published boolean, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  sent jsonb := pg_catalog.jsonb_build_array(p_chapter, p_title, p_body, p_summary, p_unit, p_committee, p_published);
  first_id uuid;
  answer jsonb;
begin
  -- As the form without a key.
  if not private.mfa_satisfied() or private.member_pin_session_restricted()
    or p_chapter is distinct from private.current_member_chapter()
    or not private.chapter_officer_can_for_scope(p_chapter, 'documents', p_unit, p_committee) then
    raise exception 'document access required' using errcode = '42501';
  end if;
  first_id := private.row_saved_under_key('office_document', sent, p_operation_id);
  if first_id is not null then
    answer := (select pg_catalog.to_jsonb(d) from public.chapter_documents as d
      where d.id = first_id and d.chapter_id = p_chapter and d.created_by = (select auth.uid())
        and d.access_unit_id is not distinct from p_unit and d.access_committee_id is not distinct from p_committee
        and private.chapter_officer_can_for_scope(d.chapter_id, 'documents', d.access_unit_id, d.access_committee_id));
    if answer is null then raise exception 'document unavailable' using errcode = '42501'; end if;
    return answer;
  end if;
  answer := public.create_chapter_office_document(p_chapter, p_title, p_body, p_summary, p_unit, p_committee, p_published);
  perform private.keep_save_key('office_document', sent, p_operation_id, (answer ->> 'id')::uuid);
  return answer;
end;
end;
$function$;
revoke all on function public.create_chapter_office_document(text, text, text, text, uuid, uuid, boolean, uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_chapter_office_document(text, text, text, text, uuid, uuid, boolean, uuid) to authenticated;
comment on function public.create_chapter_office_document(text, text, text, text, uuid, uuid, boolean, uuid) is
  'The same key and document answer with the first one and store nothing again; the same key with anything else is refused (22023).';

-- The record a new record's key made, as the save answers it, or null. The person
-- must still be allowed to work with it.
create function private.record_saved_under_key(p_save text, p_sent jsonb, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  ctx record;
  first_id uuid;
  target public.chapter_records%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(false);
  first_id := private.row_saved_under_key(p_save, p_sent, p_operation_id);
  if first_id is null then return null; end if;
  select r.* into target from public.chapter_records as r
   where r.id = first_id and r.chapter_id = ctx.chapter_id and r.created_by = ctx.caller_id;
  if target.id is null or target.archived_at is not null
    or private.chapter_record_manageable(target.chapter_id, target.access_unit_id, target.access_committee_id) is not true
    or (target.record_type = 'member_contact' and (
      private.member_has_chapter_role(target.chapter_id, array['steward','coordinator','advisor','admin','vp'])
      or private.chapter_organization_role_allowed(target.chapter_id, array['steward','coordinator','advisor','admin','vp'])
      or private.chapter_member_contact_container_allowed(target.chapter_id, target.access_unit_id, target.access_committee_id)
    ) is not true)
    or (target.record_type in ('management_contact', 'member_contact') and private.can_read_chapter_contact_record(target.chapter_id) is not true) then
    raise exception 'record outside access scope' using errcode = '42501';
  end if;
  return pg_catalog.to_jsonb(target) || pg_catalog.jsonb_build_object('delivered', (
    select pg_catalog.count(*) from public.meeting_minutes_dispatches as d
     where d.record_id = target.id and d.version = 1 and d.status = 'delivered'));
end;
$function$;
revoke all on function private.record_saved_under_key(text, jsonb, uuid) from public, anon, authenticated, service_role;

-- New records only: an edit is checked by its version (PT409).
create function public.save_scoped_institutional_record(p_record_id uuid, p_record_type text, p_title text, p_body text, p_occurred_at timestamptz, p_visibility text, p_action text, p_pinned boolean, p_gap_note text, p_expected_version integer, p_attendance jsonb, p_access_unit_id uuid, p_access_committee_id uuid, p_expected_chapter text, p_expected_organization uuid, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  sent jsonb := pg_catalog.jsonb_build_array(p_record_type, p_title, p_body, p_occurred_at at time zone 'UTC', p_visibility, p_action, p_pinned,
    p_gap_note, p_attendance, p_access_unit_id, p_access_committee_id, p_expected_chapter, p_expected_organization);
  answer jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_record_id is not null or p_expected_version is not null then
    raise exception 'only a new record takes a key' using errcode = '22023';
  end if;
  answer := private.record_saved_under_key('record', sent, p_operation_id);
  if answer is not null then return answer; end if;
  answer := public.save_scoped_institutional_record(null::uuid, p_record_type, p_title, p_body, p_occurred_at, p_visibility, p_action, p_pinned,
    p_gap_note, null::integer, p_attendance, p_access_unit_id, p_access_committee_id, p_expected_chapter, p_expected_organization);
  perform private.keep_save_key('record', sent, p_operation_id, (answer ->> 'id')::uuid);
  return answer;
end;
end;
$function$;
revoke all on function public.save_scoped_institutional_record(uuid, text, text, text, timestamptz, text, text, boolean, text, integer, jsonb, uuid, uuid, text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_scoped_institutional_record(uuid, text, text, text, timestamptz, text, text, boolean, text, integer, jsonb, uuid, uuid, text, uuid, uuid) to authenticated;
comment on function public.save_scoped_institutional_record(uuid, text, text, text, timestamptz, text, text, boolean, text, integer, jsonb, uuid, uuid, text, uuid, uuid) is
  'A new record: the same key and record answer with the first one, store nothing and tell nobody again; the same key with anything else is refused (22023).';

create function public.save_chapter_minutes(p_record_id uuid, p_title text, p_body text, p_occurred_at timestamptz, p_location text, p_visibility text, p_action text, p_pinned boolean, p_gap_note text, p_expected_version integer, p_attendance jsonb, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  sent jsonb := pg_catalog.jsonb_build_array(p_title, p_body, p_occurred_at at time zone 'UTC', p_location, p_visibility, p_action, p_pinned, p_gap_note, p_attendance);
  answer jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_record_id is not null or p_expected_version is not null then
    raise exception 'only new minutes take a key' using errcode = '22023';
  end if;
  answer := private.record_saved_under_key('minutes', sent, p_operation_id);
  if answer is not null then return answer; end if;
  answer := public.save_chapter_minutes(null::uuid, p_title, p_body, p_occurred_at, p_location, p_visibility, p_action, p_pinned, p_gap_note, null::integer, p_attendance);
  perform private.keep_save_key('minutes', sent, p_operation_id, (answer ->> 'id')::uuid);
  return answer;
end;
end;
$function$;
revoke all on function public.save_chapter_minutes(uuid, text, text, timestamptz, text, text, text, boolean, text, integer, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_chapter_minutes(uuid, text, text, timestamptz, text, text, text, boolean, text, integer, jsonb, uuid) to authenticated;
comment on function public.save_chapter_minutes(uuid, text, text, timestamptz, text, text, text, boolean, text, integer, jsonb, uuid) is
  'New minutes: the same key and minutes answer with the first ones, store nothing and tell nobody again; the same key with anything else is refused (22023).';

-- Match account_lifecycle_trigger_surface without scanning every function
-- while the foreign key holds a lock on auth.users.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select 'trigger', 'private', 'kept_save_keys', t.tgname::text,
       pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text)
from pg_catalog.pg_trigger t
where t.tgrelid = 'private.kept_save_keys'::pg_catalog.regclass
  and t.tgname in ('a00_case_graph_lock', 'z99_case_graph_keys');

notify pgrst, 'reload schema';
commit;

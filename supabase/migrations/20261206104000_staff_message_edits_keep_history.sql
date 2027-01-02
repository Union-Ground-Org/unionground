-- REQ-UNIONGROUND-NON-MEMBER-MESSAGE-EDITS-KEEP-HISTORY-20261206 (#12629).
--
-- The owner ruled on Dec 6, 2026 (#12620) that messages written by stewards,
-- officers, staff and leadership "must be kept as part of the record". Their
-- authors could still edit such a message (within the sender's 15-minute edit
-- window) and the edit kept no earlier version. Now:
-- - public.edit_member_message keeps the replaced text of every message not
--   written as a member in private.member_message_revisions before it applies
--   the edit; an empty edit is still refused (1 to 4000 characters);
-- - public.list_member_message_revisions lets anyone who can read the message
--   read its earlier versions;
-- - private.redact_member_message_row, still the only path that destroys a
--   delivered body, destroys the revisions with it, so retention expiry,
--   account closure and a member's own removal leave no copy, and a
--   preservation order keeps them exactly as it keeps the message.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.edit_member_message(uuid,text)'::regprocedure)) is distinct from '5aa78e78d46853e5fdd5d354c94cd242' then
    raise exception 'unreviewed predecessor: public.edit_member_message(uuid, text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.redact_member_message_row(uuid,text,uuid)'::regprocedure)) is distinct from 'd3017b99e5c9eda6e073eb5c36ef825e' then
    raise exception 'unreviewed predecessor: private.redact_member_message_row(uuid, text, uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

create table private.member_message_revisions (
  message_id uuid not null references public.member_messages(id) on delete cascade,
  revision integer not null check (revision >= 1),
  body text not null check (pg_catalog.char_length(body) between 1 and 4000),
  edited_by uuid references auth.users(id) on delete set null,
  replaced_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (message_id, revision)
);
create index member_message_revisions_edited_by_idx on private.member_message_revisions(edited_by);
alter table private.member_message_revisions enable row level security;
alter table private.member_message_revisions force row level security;
revoke all on private.member_message_revisions from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.member_message_revisions
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_message_revisions
for each row execute function private.lock_case_graph_row_keys('{edited_by}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values (
  'private', 'member_message_revisions', 'edited_by',
  'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
  'Earlier versions of a staff-written message belong to the union''s record of that conversation; the editor reference is cleared when the editor''s account is deleted, and the versions are destroyed with the message body by private.redact_member_message_row.'
);

create or replace function public.edit_member_message(p_message_id uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  declare state jsonb; prior_body text; prior_kind text; clean text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  begin
    if (select auth.uid()) is null or private.mfa_satisfied() is not true then
      raise exception 'message unavailable' using errcode = '42501';
    end if;
    state := public.get_member_message_actions('private', p_message_id);
    if (state->>'canEdit')::boolean is not true then
      raise exception 'message unavailable' using errcode = '42501';
    end if;
    if pg_catalog.char_length(clean) not between 1 and 4000 then
      raise exception 'invalid message' using errcode = '22023';
    end if;
    perform 1 from public.member_messages where id = p_message_id for update;
    -- #12629: a message written as staff is part of the union's record, so
    -- every earlier version is kept before the edit replaces it. A member's
    -- own message keeps no history: the member may remove it outright.
    select m.body, m.sender_kind into prior_body, prior_kind
      from public.member_messages m where m.id = p_message_id;
    if prior_kind is distinct from 'member' and prior_body is distinct from clean then
      insert into private.member_message_revisions (message_id, revision, body, edited_by)
      values (p_message_id,
        coalesce((select pg_catalog.max(r.revision) from private.member_message_revisions r where r.message_id = p_message_id), 0) + 1,
        prior_body, (select auth.uid()));
    end if;
    update public.member_messages set body = clean, edited_at = pg_catalog.clock_timestamp() where id = p_message_id;
    -- Dispatch keeps a second body copy; an edit must replace that copy too.
    update public.member_scheduled_messages set body = clean where sent_message_id = p_message_id;
    perform private.message_action_audit('private', p_message_id, 'edited');
    perform private.learning_journal_append('message_edit', 'public.member_messages', p_message_id::text);
    return (select pg_catalog.to_jsonb(m) from public.member_messages m where m.id = p_message_id);
  end;
end;
$function$;


create or replace function private.redact_member_message_row(
  p_message_id uuid,
  p_reason text,
  p_actor uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  message_row public.member_messages%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_reason not in ('sender_removed', 'staff_removed', 'retention_expired', 'account_closed') then
    raise exception 'unsupported redaction reason' using errcode = '22023';
  end if;

  perform private.lock_member_message_conversation(m.conversation_id)
  from public.member_messages m where m.id = p_message_id;
  select m.* into message_row
  from public.member_messages m
  where m.id = p_message_id
  for update;
  if message_row.id is null then
    return false;
  end if;
  if message_row.redacted_at is not null then
    return false;
  end if;
  if private.member_message_under_legal_hold(message_row.conversation_id) then
    raise exception 'conversation is under a preservation order' using errcode = '42501';
  end if;

  update public.member_messages m
    set body = '',
        body_sha256 = pg_catalog.encode(
          extensions.digest(message_row.body, 'sha256'), 'hex'),
        original_length = pg_catalog.char_length(message_row.body),
        redacted_at = pg_catalog.now(),
        redacted_by = p_actor,
        redaction_reason = p_reason,
        learning_removal_held_at = null
    where m.id = message_row.id;

  -- Sweep the dispatched copy; section 6 invalidates persisted briefings.
  update public.member_scheduled_messages s
    set body = '', redacted_at = pg_catalog.now()
    where s.sent_message_id = message_row.id and s.redacted_at is null;

  -- #12629: earlier versions of a staff-written message are further copies
  -- of its text, destroyed here with the body, so retention expiry and
  -- account closure leave no copy behind.
  delete from private.member_message_revisions r where r.message_id = message_row.id;

  return true;
end;
$function$;


create function public.list_member_message_revisions(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_message_id is null
     or not private.can_read_message_source(caller, 'private', p_message_id, null, null) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object('revisions', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'revision', r.revision, 'body', r.body, 'replacedAt', r.replaced_at) order by r.revision)
    from private.member_message_revisions r
    where r.message_id = p_message_id), '[]'::jsonb));
end;
$function$;
revoke all on function public.list_member_message_revisions(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_member_message_revisions(uuid) to authenticated;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name = 'member_message_revisions')
 or (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name = 'redact_member_message_row(p_message_id uuid, p_reason text, p_actor uuid)')
 or (s.kind = 'function' and s.schema_name = 'public'
   and s.object_name in ('edit_member_message(p_message_id uuid, p_body text)', 'list_member_message_revisions(p_message_id uuid)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;

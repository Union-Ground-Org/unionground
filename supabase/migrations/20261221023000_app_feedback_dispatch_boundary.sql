-- REQ-UNIONGROUND-APP-FEEDBACK-TO-DEVELOPERS-20261210 (#13905): prepare the
-- database for sending App feedback to Union Ground's developers. The release
-- switch stays OFF: nothing here turns it on, stores a message, sets a
-- retention period or changes a stored report.
--
-- What changes:
-- * The release row gains the approved legal pack, whether the chapter topic is
--   retired, and a generation that changes on every write to the row. ON needs
--   an approved pack and a retired topic together, so a person's words can
--   never have two destinations.
-- * The five feedback functions lose their direct Data API grant. Their bodies
--   and checks are unchanged. They are reached only through
--   public.dispatch_app_feedback, called as the signed-in person with a
--   one-use, ten-second ticket that only the backend can issue after it has
--   verified the published legal pack. Any write to the release row makes every
--   earlier admission and ticket useless, even when the same pack returns.
-- * Clients released before this get 42501 from those functions, the answer
--   they already hide App feedback on.
-- * A new chapter report under the old App feedback topic is refused only once
--   that topic is retired. Until then Be heard and Member voice are unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
begin
  if not exists (select from private.app_feedback_release where singleton and not enabled for update) then
    raise exception 'Expected exactly the original OFF state';
  end if;
end;
$check$;
-- Retirement survives suspension. Only an explicit, separate privileged
-- reversal can clear it. No public setters, no clock or client version.
alter table private.app_feedback_release
  add column generation text,
  add column chapter_retired boolean not null default false,
  add column approved_pack jsonb,
  add constraint feedback_exclusive_destination check (
    not enabled or (chapter_retired and approved_pack is not null
      and (pg_catalog.jsonb_typeof(approved_pack) = 'object')
      and approved_pack ?& array['release','content','versions']));

-- Never derive a generation from content, wall time or an operator value.
-- nextval is nontransactional and fails on exhaustion; the random suffix
-- also separates independent installations. Rotate even on a same-pack write.
create sequence private.feedback_generation_seq as bigint no cycle;
revoke all on sequence private.feedback_generation_seq from public, anon, authenticated, service_role;
create function private.rotate_feedback_generation() returns trigger
language plpgsql security definer set search_path = ''
as $fn$
begin
  if tg_op = 'UPDATE' and old.chapter_retired and not new.chapter_retired
      and (old.enabled or new.enabled or new.approved_pack is not null) then
    raise exception 'separate disabled feedback reversal required' using errcode = '42501';
  end if;
  new.generation := pg_catalog.nextval('private.feedback_generation_seq'::regclass)::text
    || ':' || pg_catalog.gen_random_uuid()::text;
  return new;
end;
$fn$;
revoke all on function private.rotate_feedback_generation() from public, anon, authenticated, service_role;
create trigger rotate_feedback_generation before insert or update on private.app_feedback_release
  for each row execute function private.rotate_feedback_generation();
-- Initialize only the locked, disabled singleton through the same trigger.
update private.app_feedback_release set generation = null where singleton and not enabled;
alter table private.app_feedback_release alter column generation set not null;

create function public.get_app_feedback_destination() returns text
language sql stable security definer set search_path = ''
as $fn$
  select case when chapter_retired then 'developers' else 'chapter' end
  from private.app_feedback_release where singleton and auth.uid() is not null
    and private.mfa_satisfied() is true;
$fn$;
revoke all on function public.get_app_feedback_destination() from public, anon, authenticated, service_role;
grant execute on function public.get_app_feedback_destination() to authenticated;

-- All eligible inserts take a shared row lock on the same singleton the
-- operator changes at cutover. Never touch updates, history, or other topics.
create function private.check_new_chapter_feedback_topic() returns trigger
language plpgsql security definer set search_path = ''
as $fn$
declare retired boolean;
begin
  select chapter_retired into retired from private.app_feedback_release where singleton for share;
  if retired is distinct from false then
    raise exception 'chapter feedback unavailable' using errcode = '42501',
      hint = 'chapter-feedback-retired';
  end if;
  return new;
end;
$fn$;
revoke all on function private.check_new_chapter_feedback_topic() from public, anon, authenticated, service_role;
create trigger check_new_chapter_feedback_topic before insert on public.member_intake_reports
  for each row when (new.category = 'app_feedback' and current_user = 'authenticated')
  execute function private.check_new_chapter_feedback_topic();

-- Existing bodies stay intact, including the original caller, session,
-- operator step-up, consent, visitor, Q55, idempotency and export checks.
-- The gateway never uses a service token to run one of these functions.
revoke all on function public.get_my_app_feedback_context(uuid,text,text),
  public.send_app_feedback(text,text,text,text,text,text,text,text,uuid,text,text,boolean,uuid),
  public.get_my_app_feedback(timestamptz,uuid,uuid),
  public.get_operator_app_feedback(timestamptz,uuid),
  public.mark_operator_app_feedback_read(uuid) from public, anon, authenticated, service_role;

-- One backend-only operation ticket. It never travels to a client. No
-- bearer, account, body, contact or visitor data stored. A short dispatch
-- deadline is independent of message retention. Unused tickets are inert
-- after expiry. Every release write invalidates outstanding admissions
-- and tickets, including a return to exactly the same approved pack.
create table private.feedback_dispatch (
  id uuid primary key default gen_random_uuid(), operation text not null,
  pack jsonb not null, generation text not null, expires_at timestamptz not null
);
create index feedback_dispatch_expiry on private.feedback_dispatch(expires_at);
alter table private.feedback_dispatch enable row level security;
revoke all on private.feedback_dispatch from public, anon, authenticated, service_role;
comment on table private.feedback_dispatch is
  '#13905: one-use App feedback tickets issued to the backend only, each good for ten seconds. No account, words, contact or visitor. Expired tickets are removed by the next issue.';

-- The authenticated gateway takes one admission snapshot before verifying
-- publication. No API user can read the generation or mint a ticket.
create function public.begin_feedback_verification() returns text
language sql volatile security definer set search_path = ''
as $fn$
  select generation from private.app_feedback_release
  where singleton and enabled and chapter_retired and approved_pack is not null for share;
$fn$;
revoke all on function public.begin_feedback_verification() from public, anon, authenticated, service_role;
grant execute on function public.begin_feedback_verification() to service_role;

create function private.check_feedback_pack(p_pack jsonb, p_generation text) returns void
language plpgsql security definer set search_path = ''
as $fn$
declare admitted boolean;
begin
  select enabled and chapter_retired and generation = p_generation and approved_pack = p_pack into admitted
  from private.app_feedback_release where singleton for share;
  if admitted is not true or public.legal_acceptance_pack_ready(p_pack->'versions') is not true then
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
end;
$fn$;
revoke all on function private.check_feedback_pack(jsonb,text) from public, anon, authenticated, service_role;
create function public.issue_feedback_dispatch(p_operation text, p_pack jsonb, p_generation text) returns uuid
language plpgsql security definer set search_path = ''
as $fn$
declare ticket uuid;
begin
  perform private.check_feedback_pack(p_pack, p_generation);
  delete from private.feedback_dispatch where expires_at <= pg_catalog.clock_timestamp();
  insert into private.feedback_dispatch(operation,pack,generation,expires_at)
    values (p_operation,p_pack,p_generation,pg_catalog.clock_timestamp()+interval '10 seconds') returning id into ticket;
  return ticket;
end;
$fn$;
revoke all on function public.issue_feedback_dispatch(text,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.issue_feedback_dispatch(text,jsonb,text) to service_role;

create function public.dispatch_app_feedback(p_ticket uuid, p_operation text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare permit private.feedback_dispatch%rowtype;
begin
  -- This entry reaches send and mark-read. Take the writer gate before
  -- authentication reads, ticket consumption or the release-row lock.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if auth.uid() is null or private.mfa_satisfied() is not true then
    if p_operation in ('get_operator_app_feedback', 'mark_operator_app_feedback_read') then
      raise exception 'platform operator required' using errcode = '42501';
    end if;
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
  delete from private.feedback_dispatch where id=p_ticket and operation=p_operation returning * into permit;
  if not found then
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
  perform private.check_feedback_pack(permit.pack, permit.generation);
  if permit.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'feedback unavailable' using errcode = '42501';
  end if;
  case p_operation
    when 'get_my_app_feedback_context' then
      return public.get_my_app_feedback_context((p_args->>'p_organization_id')::uuid,p_args->>'p_chapter_id',p_args->>'p_role');
    when 'send_app_feedback' then
      return public.send_app_feedback(p_args->>'p_body',p_args->>'p_screen',p_args->>'p_platform',p_args->>'p_app_version',
        p_args->>'p_device',p_args->>'p_system',p_args->>'p_browser',p_args->>'p_language',
        (p_args->>'p_organization_id')::uuid,p_args->>'p_chapter_id',p_args->>'p_role',
        (p_args->>'p_reply_allowed')::boolean,(p_args->>'p_client_key')::uuid);
    when 'get_my_app_feedback' then
      return public.get_my_app_feedback((p_args->>'p_before_created_at')::timestamptz,
        (p_args->>'p_before_id')::uuid,(p_args->>'p_client_key')::uuid);
    when 'get_operator_app_feedback' then
      return public.get_operator_app_feedback((p_args->>'p_before_created_at')::timestamptz,(p_args->>'p_before_id')::uuid);
    when 'mark_operator_app_feedback_read' then
      return public.mark_operator_app_feedback_read((p_args->>'p_id')::uuid);
    else raise exception 'unknown operation' using errcode = '22023';
  end case;
end;
$fn$;
revoke all on function public.dispatch_app_feedback(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dispatch_app_feedback(uuid,text,jsonb) to authenticated;
-- This BEFORE INSERT guard only reads and share-locks the release row
-- for new authenticated app_feedback reports. It returns NEW unchanged
-- or refuses the insert. No write, nested callback, or UPDATE/DELETE
-- event: reporter cascade, assignment/link SET NULL and chapter-key
-- cascades do not invoke it. The release trigger changes only NEW.generation
-- on the private singleton and advances a private sequence. No FK edges.
do $review$
declare recorded integer;
begin
  insert into private.account_lifecycle_trigger_review
    (kind, schema_name, table_name, object_name, definition_hash)
  select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
  where (s.kind, s.schema_name, s.table_name, s.object_name) in (
    ('trigger', 'public', 'member_intake_reports', 'check_new_chapter_feedback_topic'),
    ('function', 'private', '', 'check_new_chapter_feedback_topic()'),
    ('trigger', 'private', 'app_feedback_release', 'rotate_feedback_generation'),
    ('function', 'private', '', 'rotate_feedback_generation()')
  );
  get diagnostics recorded = row_count;
  if recorded <> 4 then
    raise exception 'expected four new feedback lifecycle review entries';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;

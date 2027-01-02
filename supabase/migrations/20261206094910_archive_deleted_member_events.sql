-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
-- "Saved published events (delete_member_event / restore_member_event)".
--
-- delete_member_event removed a saved event for good: the row went, and its
-- RSVPs, contact consent, message links, minutes-notice settings and check-in
-- codes went with it by cascade. Event staff had no way back.
--
-- 1. Deleting an event now keeps a private copy first: the event row and its
--    RSVPs in private.member_event_archives and
--    private.member_event_archived_rsvps, and its minutes-notice settings as
--    a list on the archive row. The live row is then deleted exactly as
--    before, so every reader, calendar feed, reminder sweep, analytics count
--    and export keeps excluding it with no change. The check-in refusal, the
--    learning-period journal and hold, and the audit row stay as they were.
-- 2. public.list_archived_member_events lists the caller's chapter's archived
--    events for event staff of that chapter, newest first, in pages.
-- 3. public.restore_archived_member_event puts one archived event back under
--    its original id, after the staff role and chapter are checked again.
--    It is a quiet restore, separate from restore_member_event (which undoes
--    a cancellation and tells the people going):
--    - it publishes nothing: the event comes back unshared (is_public and
--      is_public_across_agencies off); sharing it again is an ordinary edit;
--    - it tells nobody: no notification, email or outbox row is written;
--    - it schedules nothing: the event reminder is marked handled and a
--      minutes notice that was still waiting is not put back (settings
--      already sent or expired come back as history);
--    - it issues no check-in token: per-person check-in tokens and
--      wrong-code counters are never kept, and the event's own check-in code
--      comes back unchanged;
--    - it regrants nothing: organizer contact consent and organizer message
--      links are not kept, so people give consent again, and an organizer
--      who is no longer eligible for the event is cleared.
--    The RSVPs come back as they were, with their original times.
--
-- An event's id is the web name staff chose, and a new event may take the
-- name of a deleted one, so each archive has its own id and one web name may
-- have several archives. Restore refuses, with the reason, while a live event
-- uses the name.
--
-- Erasure, cancellation and the learning period stay separate actions. An
-- archived RSVP is removed with its account (on delete cascade), and an
-- archive goes with its chapter. A learning-period undo of a practised
-- delete puts the event back from its own held copy; the archive copy it
-- leaves (same id and creation time as the live event) is left out of the
-- list, replaced by the next delete of that event, and cleared by a restore
-- attempt.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  old_source text;
begin
  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.delete_member_event(text)');
  if old_source is distinct from '7e4ea5cfc9fcfe8ae6da79b0ab1fdea9' then
    raise exception 'public.delete_member_event has an unexpected definition';
  end if;
  if pg_catalog.to_regprocedure('public.list_archived_member_events(integer, integer)') is not null
     or pg_catalog.to_regprocedure('public.restore_archived_member_event(uuid)') is not null
     or pg_catalog.to_regclass('private.member_event_archives') is not null then
    raise exception 'the event archive already exists';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------------
-- 1. Archive storage (RPC-only, like the learning-period held events)
-- ---------------------------------------------------------------------------
create table private.member_event_archives (
  id uuid primary key default extensions.gen_random_uuid(),
  event_id text not null,
  chapter_id text not null references public.chapters(id) on update cascade on delete cascade,
  organizer_id uuid references auth.users(id) on delete set null,
  archived_by uuid references auth.users(id) on delete set null,
  archived_at timestamptz not null default pg_catalog.clock_timestamp(),
  event_row jsonb not null,
  minutes_notices jsonb not null default '[]'::jsonb,
  constraint member_event_archives_row check (
    pg_catalog.jsonb_typeof(event_row) = 'object' and event_row ->> 'id' = event_id
    and not event_row ? 'organizer_id' and not event_row ? 'chapter_id'),
  constraint member_event_archives_minutes_notices check (pg_catalog.jsonb_typeof(minutes_notices) = 'array')
);
create index member_event_archives_chapter_idx on private.member_event_archives (chapter_id, archived_at desc, id);
create index member_event_archives_event_idx on private.member_event_archives (event_id);
create index member_event_archives_organizer_idx on private.member_event_archives (organizer_id);
create index member_event_archives_archived_by_idx on private.member_event_archives (archived_by);

create table private.member_event_archived_rsvps (
  archive_id uuid not null references private.member_event_archives(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (archive_id, user_id)
);
create index member_event_archived_rsvps_user_idx on private.member_event_archived_rsvps (user_id);

alter table private.member_event_archives enable row level security;
alter table private.member_event_archives force row level security;
revoke all on table private.member_event_archives from public, anon, authenticated, service_role;
create policy mfa_assurance on private.member_event_archives as restrictive for all to authenticated using (private.mfa_satisfied()) with check (private.mfa_satisfied());
comment on policy mfa_assurance on private.member_event_archives is 'Restrictive session MFA defense for RPC-only storage. No client table grants or permissive policy; only delete_member_event, list_archived_member_events and restore_archived_member_event reach it.';
alter table private.member_event_archived_rsvps enable row level security;
alter table private.member_event_archived_rsvps force row level security;
revoke all on table private.member_event_archived_rsvps from public, anon, authenticated, service_role;
create policy mfa_assurance on private.member_event_archived_rsvps as restrictive for all to authenticated using (private.mfa_satisfied()) with check (private.mfa_satisfied());
comment on policy mfa_assurance on private.member_event_archived_rsvps is 'Restrictive session MFA defense for RPC-only storage. No client table grants or permissive policy; only delete_member_event, list_archived_member_events and restore_archived_member_event reach it.';

create trigger a00_case_graph_lock before insert or update or delete on private.member_event_archives
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_event_archives
for each row execute function private.lock_case_graph_row_keys('{archived_by},{organizer_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.member_event_archived_rsvps
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_event_archived_rsvps
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

comment on table private.member_event_archives is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): a deleted event kept for restore by event staff of its chapter. event_row is the deleted member_events row without organizer_id (kept as a column so it follows the account) and chapter_id; minutes_notices are its minutes-notice settings. Removed when the event is restored or deleted again.';
comment on table private.member_event_archived_rsvps is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): the RSVPs of an archived event, put back unchanged by restore_archived_member_event. Removed with the account.';

-- ---------------------------------------------------------------------------
-- 2. Delete keeps the archive copy, then deletes as before
-- ---------------------------------------------------------------------------
create or replace function public.delete_member_event(p_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  ev public.member_events%rowtype;
  attended integer;
  learning_entry uuid;
  kept_archive uuid;
begin
  if caller is null or not private.member_can_manage_events() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;

  select * into ev from public.member_events
  where id = p_id and chapter_id = caller_chapter
  for update;
  if not found then
    raise exception 'unknown event' using errcode = '22023';
  end if;

  select pg_catalog.count(*) into attended
  from public.member_event_checkins where event_id = p_id;
  if attended > 0 then
    raise exception 'this event has % check-in(s) and cannot be deleted', attended
      using errcode = '22023', detail = 'event_has_attendance';
  end if;

  -- During a learning period the delete is practised: the event and what
  -- its delete cascades are held under the journal entry first, so undo can
  -- put them back; the close completes a delete that is kept.
  learning_entry := private.learning_event_journal('event_delete', p_id,
    private.learning_event_state(p_id), null, '{"live": false}'::jsonb);
  if learning_entry is not null then
    perform private.learning_event_hold(learning_entry, p_id);
  end if;

  -- #12411: every delete keeps the event for restore. A copy of this same
  -- event (same id and creation time) left by a learning-period undo of an
  -- earlier delete is replaced; an earlier event that used the same web name
  -- keeps its own archive.
  delete from private.member_event_archives a
  where a.event_id = p_id and (a.event_row ->> 'created_at')::timestamptz = ev.created_at;
  insert into private.member_event_archives (event_id, chapter_id, organizer_id, archived_by, event_row, minutes_notices)
  values (ev.id, ev.chapter_id, ev.organizer_id, caller,
    pg_catalog.to_jsonb(ev) - array['organizer_id', 'chapter_id', 'check_in_offered', 'sort_at']::text[],
    coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(n) - 'event_id' order by n.record_id)
      from private.meeting_minutes_event_notices n where n.event_id = p_id), '[]'::jsonb))
  returning id into kept_archive;
  insert into private.member_event_archived_rsvps (archive_id, user_id, status, created_at, updated_at)
  select kept_archive, r.user_id, r.status, r.created_at, r.updated_at
  from public.member_event_rsvps r where r.event_id = p_id;

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'delete_event', pg_catalog.jsonb_build_object(
    'eventId', p_id, 'title', ev.title, 'chapterId', caller_chapter,
    'startsAt', ev.starts_at, 'archived', true));

  delete from public.member_events
  where id = p_id and chapter_id = caller_chapter;

  return pg_catalog.jsonb_build_object('id', p_id, 'deleted', true, 'archived', true);
end;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 3. The authorized list
-- ---------------------------------------------------------------------------
-- A copy whose event is live again under the same id and creation time (a
-- learning-period undo put it back) is not a deleted event and is left out.
-- An archive whose web name another live event now uses is listed with
-- id_taken, because restore refuses it until that name is free.
create function public.list_archived_member_events(p_offset integer default 0, p_limit integer default 51)
returns table (
  archive_id uuid,
  event_id text,
  title text,
  starts_at timestamptz,
  ends_at timestamptz,
  event_kind text,
  event_date date,
  location text,
  was_public boolean,
  was_cancelled boolean,
  rsvp_count integer,
  id_taken boolean,
  archived_at timestamptz,
  archived_by_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
begin
  if caller is null or not private.mfa_satisfied() or not private.member_can_manage_events() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 101 then
    raise exception 'invalid archive page' using errcode = '22023';
  end if;

  return query
  select a.id,
    a.event_id,
    a.event_row ->> 'title',
    (a.event_row ->> 'starts_at')::timestamptz,
    (a.event_row ->> 'ends_at')::timestamptz,
    a.event_row ->> 'event_kind',
    (a.event_row ->> 'event_date')::date,
    a.event_row ->> 'location',
    coalesce((a.event_row ->> 'is_public')::boolean, false)
      or coalesce((a.event_row ->> 'is_public_across_agencies')::boolean, false),
    a.event_row ->> 'cancelled_at' is not null,
    (select pg_catalog.count(*)::integer from private.member_event_archived_rsvps r
      where r.archive_id = a.id and r.status = 'going'),
    exists (select 1 from public.member_events e where e.id = a.event_id),
    a.archived_at,
    nullif(pg_catalog.btrim(coalesce(p.full_name, '')), '')
  from private.member_event_archives a
  left join public.member_profiles p on p.id = a.archived_by
  where a.chapter_id = caller_chapter
    and not exists (
      select 1 from public.member_events e
      where e.id = a.event_id and e.created_at = (a.event_row ->> 'created_at')::timestamptz)
  order by a.archived_at desc, a.id
  offset p_offset
  limit p_limit;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 4. The quiet restore
-- ---------------------------------------------------------------------------
create function public.restore_archived_member_event(p_archive_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  arch private.member_event_archives%rowtype;
  live public.member_events%rowtype;
  restored public.member_events%rowtype;
  rsvps integer;
  waiting_notices integer;
  organizer_cleared boolean := false;
begin
  if caller is null or not private.mfa_satisfied() or not private.member_can_manage_events() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;

  select * into arch from private.member_event_archives a
  where a.id = p_archive_id and a.chapter_id = caller_chapter
  for update;
  if not found then
    raise exception 'archived event not found' using errcode = '22023', detail = 'archived_event_missing';
  end if;

  -- Same order lock every event creation takes, so the place is free.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member_events:order_index:' || arch.chapter_id, 509));

  select e.* into live from public.member_events e where e.id = arch.event_id;
  if found then
    if live.created_at = (arch.event_row ->> 'created_at')::timestamptz then
      -- The same event is live again (a learning-period undo put it back).
      delete from private.member_event_archives a where a.id = arch.id;
      return pg_catalog.jsonb_build_object('archiveId', arch.id, 'id', arch.event_id, 'restored', false, 'alreadyLive', true);
    end if;
    raise exception 'another event now uses this web name' using errcode = '55000', detail = 'event_id_taken';
  end if;

  insert into public.member_events (
    id, title, starts_at, location, summary, check_in_code, order_index, created_at,
    reminder_notice_sent_at, cancelled_at, cancelled_reason, chapter_id, is_public,
    is_public_across_agencies, organizer_id, agenda, ends_at, event_kind, event_date,
    series_id, rsvp_open, quorum_count, version, recurrence_rule)
  select r.id, r.title, r.starts_at, r.location, r.summary, r.check_in_code,
    case when exists (select 1 from public.member_events o where o.chapter_id = arch.chapter_id and o.order_index = r.order_index)
      then coalesce((select pg_catalog.max(o.order_index) + 1 from public.member_events o where o.chapter_id = arch.chapter_id), 1)
      else r.order_index end,
    r.created_at,
    -- Nothing is scheduled: the event reminder counts as handled.
    coalesce(r.reminder_notice_sent_at, pg_catalog.clock_timestamp()),
    r.cancelled_at, r.cancelled_reason, arch.chapter_id,
    -- Nothing is published: the event comes back unshared.
    false, false,
    arch.organizer_id, r.agenda, r.ends_at, r.event_kind, r.event_date,
    -- RSVP collection stays open until the kept answers are back.
    r.series_id, true, r.quorum_count, r.version + 1, r.recurrence_rule
  from pg_catalog.jsonb_populate_record(null::public.member_events, arch.event_row) r
  returning * into restored;

  insert into public.member_event_rsvps (event_id, user_id, status, created_at, updated_at)
  select restored.id, r.user_id, r.status, r.created_at, r.updated_at
  from private.member_event_archived_rsvps r where r.archive_id = arch.id;
  get diagnostics rsvps = row_count;
  if not coalesce((arch.event_row ->> 'rsvp_open')::boolean, true) then
    update public.member_events e set rsvp_open = false where e.id = restored.id;
  end if;

  -- Nothing is regranted: an organizer who is no longer eligible is cleared.
  if restored.organizer_id is not null and not private.cw_event_candidate_ok(restored.organizer_id, restored.id) then
    update public.member_events e set organizer_id = null where e.id = restored.id;
    organizer_cleared := true;
  end if;

  -- Minutes notices already sent or expired come back as history; one that
  -- was still waiting is not scheduled again.
  insert into private.meeting_minutes_event_notices (
    record_id, organization_id, chapter_id, event_id, audience, hours_before, status, outcome,
    recipient_count, failed_count, processed_at, created_at, updated_at)
  select n.record_id, n.organization_id, n.chapter_id, restored.id, n.audience, n.hours_before, n.status, n.outcome,
    n.recipient_count, n.failed_count, n.processed_at, n.created_at, n.updated_at
  from pg_catalog.jsonb_array_elements(arch.minutes_notices) j(notice)
  cross join lateral pg_catalog.jsonb_populate_record(null::private.meeting_minutes_event_notices, j.notice) n
  where n.status <> 'scheduled'
    and exists (select 1 from public.chapter_records cr where cr.id = n.record_id)
  on conflict (record_id) do nothing;
  select pg_catalog.count(*)::integer into waiting_notices
  from pg_catalog.jsonb_array_elements(arch.minutes_notices) j(notice)
  where j.notice ->> 'status' = 'scheduled';

  delete from private.member_event_archives a where a.id = arch.id;

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'restore_event', pg_catalog.jsonb_build_object(
    'eventId', restored.id, 'title', restored.title, 'chapterId', arch.chapter_id,
    'archived', true, 'rsvps', rsvps, 'organizerCleared', organizer_cleared,
    'minutesNoticesNotRescheduled', waiting_notices));

  return pg_catalog.jsonb_build_object(
    'archiveId', arch.id, 'id', restored.id, 'restored', true, 'rsvps', rsvps,
    'organizerCleared', organizer_cleared, 'minutesNoticesNotRescheduled', waiting_notices);
end;
end;
$function$;

revoke all on function public.list_archived_member_events(integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.restore_archived_member_event(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_member_events(integer, integer) to authenticated;
grant execute on function public.restore_archived_member_event(uuid) to authenticated;

comment on function public.list_archived_member_events(integer, integer) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): event staff list the deleted events of their own chapter, newest first, in pages of at most 101; id_taken marks one whose web name a live event now uses.';
comment on function public.restore_archived_member_event(uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): event staff of the chapter put one deleted event back under its id, unshared, with its RSVPs, sending, scheduling, issuing and regranting nothing. Separate from restore_member_event, which undoes a cancellation.';

-- ---------------------------------------------------------------------------
-- 5. Account lifecycle
-- ---------------------------------------------------------------------------
insert into private.account_lifecycle_manifest(schema_name,table_name,user_column,delete_disposition,export_disposition,export_inventory_basis,exclusion_reason,note) values
 ('private','member_event_archives','organizer_id','pseudonymize','excluded_with_reason','auth_user_fk','Staff attribution on a deleted event kept for restore by chapter event staff; the event itself is chapter content.','The organizer becomes null on account deletion; a restored event has no organizer.'),
 ('private','member_event_archives','archived_by','pseudonymize','excluded_with_reason','auth_user_fk','The staff member who deleted an event, shown only to chapter event staff in Archived events.','Becomes null on account deletion; the archive shows no name.'),
 ('private','member_event_archived_rsvps','user_id','cascade','excluded_with_reason','auth_user_fk','A kept copy of an RSVP to a deleted event, read only to restore it; it is exported again once the event is restored.','Removed with the account; a restored event lacks that RSVP.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.schema_name = 'private' and s.table_name in ('member_event_archives', 'member_event_archived_rsvps')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $assert_event_archive_trigger_review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the event archive';
  end if;
end;
$assert_event_archive_trigger_review$;

commit;

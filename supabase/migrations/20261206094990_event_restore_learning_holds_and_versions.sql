-- Ledger 1220, record #12411 (REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204):
-- the follow-up to the deleted-event archive (20261206094910), from its
-- review.
--
-- 1. A practised delete keeps its web name. During a learning period a
--    delete is practised: the event is held under the journal entry so an
--    undo can put it back under the same id. create_member_event_model
--    already treats that id as taken (20261202224336), but
--    restore_archived_member_event only looked for a live event, so a
--    restore could take the name and the undo then failed (55000). Restore
--    now refuses while such a hold is active (55000, detail event_id_held),
--    and the archive list marks it (id_held), so the page says why.
-- 2. A restored event continues past every copy of its web name. Restore set
--    the archived version + 1, so a stale editor opened on a later event of
--    the same name could save into the restored one (the edit functions
--    compare the expected version on the id alone). It now takes one past the
--    highest version among the archived row, every held copy and every other
--    archive of that name, as a creation does for held copies
--    (20261104110000).
-- 3. Restored minutes-notice history takes the archive's chapter, which
--    follows a chapter id change (on update cascade), and that chapter's
--    organization, instead of the ids saved when the event was deleted.
-- 4. The archive list pages by a cursor (archived time and archive id)
--    instead of an offset, so a delete or restore by someone else between
--    two pages neither repeats nor skips a row.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = pg_catalog.to_regprocedure('public.restore_archived_member_event(uuid)'))
     is distinct from 'dbec0cb94fbad6548d578d73b8e65848' then
    raise exception 'public.restore_archived_member_event has an unexpected definition';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = pg_catalog.to_regprocedure('public.list_archived_member_events(integer, integer)'))
     is distinct from 'fd39cf9f8483fbcb75bfee6800205358' then
    raise exception 'public.list_archived_member_events has an unexpected definition';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------------
-- 1. The list: a cursor page, and a held web name marked
-- ---------------------------------------------------------------------------
drop function public.list_archived_member_events(integer, integer);

create function public.list_archived_member_events(
  p_before_archived_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 51)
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
  id_held boolean,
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
  if p_limit is null or p_limit < 1 or p_limit > 101
     or (p_before_archived_at is null) <> (p_before_id is null) then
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
    exists (select 1 from private.learning_held_member_events h
      join private.learning_action_journal j on j.id = h.entry_id
      where h.event_id = a.event_id and j.action_kind = 'event_delete' and j.state = 'active'),
    a.archived_at,
    nullif(pg_catalog.btrim(coalesce(p.full_name, '')), '')
  from private.member_event_archives a
  left join public.member_profiles p on p.id = a.archived_by
  where a.chapter_id = caller_chapter
    and not exists (
      select 1 from public.member_events e
      where e.id = a.event_id and e.created_at = (a.event_row ->> 'created_at')::timestamptz)
    and (p_before_archived_at is null
      or a.archived_at < p_before_archived_at
      or (a.archived_at = p_before_archived_at and a.id > p_before_id))
  order by a.archived_at desc, a.id
  limit p_limit;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 2. The quiet restore: held names refused, versions past every copy,
--    minutes notices under the archive's chapter
-- ---------------------------------------------------------------------------
create or replace function public.restore_archived_member_event(p_archive_id uuid)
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
  next_version integer;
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

  -- Ledger 1220: a practised delete that can still be undone keeps the name,
  -- as it does for a new event (create_member_event_model).
  if exists (select 1 from private.learning_held_member_events h
    join private.learning_action_journal j on j.id = h.entry_id
    where h.event_id = arch.event_id and j.action_kind = 'event_delete' and j.state = 'active') then
    raise exception 'a practised delete of this web name can still be undone' using errcode = '55000', detail = 'event_id_held';
  end if;

  -- Ledger 1220: one past every copy of this web name, so an editor opened on
  -- any earlier or later event of that name cannot save into this one.
  select greatest(
      coalesce((arch.event_row ->> 'version')::integer, 0),
      coalesce((select pg_catalog.max((h.event_row ->> 'version')::integer)
        from private.learning_held_member_events h where h.event_id = arch.event_id), 0),
      coalesce((select pg_catalog.max((o.event_row ->> 'version')::integer)
        from private.member_event_archives o where o.event_id = arch.event_id and o.id <> arch.id), 0)) + 1
    into next_version;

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
    r.series_id, true, r.quorum_count, next_version, r.recurrence_rule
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
  -- was still waiting is not scheduled again. Ledger 1220: they take the
  -- archive's chapter, which follows a chapter id change, and its organization.
  insert into private.meeting_minutes_event_notices (
    record_id, organization_id, chapter_id, event_id, audience, hours_before, status, outcome,
    recipient_count, failed_count, processed_at, created_at, updated_at)
  select n.record_id, coalesce(ch.organization_id, n.organization_id), arch.chapter_id, restored.id,
    n.audience, n.hours_before, n.status, n.outcome,
    n.recipient_count, n.failed_count, n.processed_at, n.created_at, n.updated_at
  from pg_catalog.jsonb_array_elements(arch.minutes_notices) j(notice)
  cross join lateral pg_catalog.jsonb_populate_record(null::private.meeting_minutes_event_notices, j.notice) n
  left join public.chapters ch on ch.id = arch.chapter_id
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

revoke all on function public.list_archived_member_events(timestamptz, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_member_events(timestamptz, uuid, integer) to authenticated;

comment on function public.list_archived_member_events(timestamptz, uuid, integer) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): event staff list the deleted events of their own chapter, newest first, a page of at most 101 after a cursor (archived time, archive id); id_taken marks one whose web name a live event uses, id_held one whose web name a practised delete still holds.';
comment on function public.restore_archived_member_event(uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): event staff of the chapter put one deleted event back under its id, unshared, with its RSVPs, sending, scheduling, issuing and regranting nothing; refused while a live event or a practised delete holds the web name; its version continues past every copy of that name. Separate from restore_member_event, which undoes a cancellation.';

commit;

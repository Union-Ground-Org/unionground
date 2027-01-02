-- PERF-UNIONGROUND-NEW-EVENT-ANNOUNCED-TO-EVERYBODY-IN-ONE-STEP-20261230 (first two lines of #16791)
--
-- A new event was announced to everybody in one step inside the organizer's
-- save. If one person's notice failed, the event was saved, nobody was told and
-- nobody learned of it. At 10,052 people it held every other save for 3.7
-- seconds; past the 8 seconds a save may take, the event itself was not saved.
--
-- It now goes the way of a changed event (#16097, 20261221067246): the save
-- tells its first people for half a second, which in an ordinary chapter is
-- everybody, and event-notices-tick tells the rest. Somebody whose notice fails
-- is passed over, tried again and reported; the others are told.
--
-- While the event is cancelled the rest waits, and goes on if it is restored.
-- It ends when the event begins, is deleted, or was created seven days ago.
--
-- A cancelled event cannot be deleted either while somebody passed over for the
-- cancellation still waits to hear of it (BUG-UNIONGROUND-NOTICES-TO-LARGE-CHAPTERS-SMALL-GAPS-20261230).
-- The undo of 20261221067246 knows the former text of that function, so it
-- refuses while this file is installed.
--
-- Unchanged: who is told (everybody with an active membership in a chapter the
-- event is for, except the organizer), the wording, settings and limits. No job
-- is added. Of a series only the first date is announced, as before.
--
-- Stands on 20261221067246, which must be applied first.
-- Rollback: supabase/rollback/20261221067256_new_events_tell_their_people_in_portions.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('private.notice_send_state(text,text,text)', '0e7ffdb5b675f49e2837f136c4462559'),
    ('private.notice_send_list(private.notice_sends)', '14d55e5f50844834dcdb4e69493a9819'),
    ('private.notice_send_people(private.notice_sends,integer)', 'c4f5cbdd9afabe20cf2b12345598df79'),
    ('public.delete_member_event(text)', 'ac14090c80afb547479259396d754581'),
    ('public.create_member_event(text,text,timestamptz,text,text,text,boolean,boolean)', 'b80a08f782148c884107b65c06589422'),
    ('public.create_member_event_model(text,text,timestamptz,text,text,text,boolean,boolean,text,date,timestamptz,integer,text,text,integer,date)', 'cadb4053f8d38729c0f9a1369646baf5')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function private.notice_send_state(p_kind text, p_source_id text, p_notice text)
returns text language plpgsql stable security definer set search_path = ''
as $function$
declare
  ev public.member_events%rowtype;
  state text;
begin
  if p_kind = 'event' then
    select * into ev from public.member_events e where e.id = p_source_id;
    if not found then return 'source_gone'; end if;
    return case
      when p_notice = 'cancelled' then case when ev.cancelled_at is null then 'event_restored' else 'due' end
      when p_notice = 'restored' then case when ev.cancelled_at is null then 'due' else 'event_cancelled' end
      when p_notice = 'created' and ev.created_at < pg_catalog.now() - interval '7 days' then 'event_old'
      when ev.starts_at <= pg_catalog.now() then 'event_started'
      when p_notice = 'reminder' and ev.starts_at > pg_catalog.now() + interval '24 hours' then 'event_moved'
      when ev.cancelled_at is null then 'due'
      -- Goes on where it stopped if the event is restored; starting over would tell people twice.
      else 'rest' end;
  elsif p_kind = 'live_poll' then
    select case when p.state <> 'closed' then 'poll_open'
        when p.closed_at < pg_catalog.now() - interval '7 days' then 'poll_old' else 'due' end
      into state from public.organization_live_polls p where p.id = p_source_id::uuid;
    return coalesce(state, 'source_gone');
  elsif p_kind = 'record' then
    select case
        when r.archived_at is not null or r.lifecycle_status = 'archived' then 'record_archived'
        when r.lifecycle_status <> 'published' then 'record_not_published'
        when r.record_type <> 'minutes' then 'record_changed'
        when r.visibility <> 'chapter' then 'record_staff_only'
        else 'due' end
      into state from public.chapter_records r where r.id = p_source_id::uuid;
    return coalesce(state, 'source_gone');
  end if;
  select case
      when e.cancelled_at is not null then 'event_cancelled'
      when r.archived_at is not null or r.lifecycle_status = 'archived' then 'record_archived'
      when e.starts_at <= pg_catalog.now() and r.lifecycle_status <> 'published' then 'record_not_published'
      when e.starts_at <= pg_catalog.now() then 'event_started'
      when n.audience = 'all_members' and r.visibility <> 'chapter' then 'record_staff_only'
      when r.lifecycle_status <> 'published' then 'rest'
      -- Last, so that a person passed over is still told after the others are done.
      when n.status <> 'scheduled' then 'closed'
      else 'due' end
    into state
    from private.meeting_minutes_event_notices n
    join public.member_events e on e.id = n.event_id
    join public.chapter_records r on r.id = n.record_id
    where n.record_id = p_source_id::uuid;
  return coalesce(state, 'source_gone');
end;
$function$;

create or replace function private.notice_send_list(p_send private.notice_sends)
returns table (user_id uuid, place text) language plpgsql stable security definer set search_path = '' set enable_nestloop = 'off'
as $function$
begin
  if p_send.source_kind = 'live_poll' then
    return query
      select voter.id, voter.key
      from (
        select distinct v.voter_user_id as id, pg_catalog.md5(p_send.source_id || ':' || v.voter_user_id::text) collate "C" as key
        from public.organization_live_poll_votes v
        join public.organization_memberships m on m.organization_id = v.organization_id and m.user_id = v.voter_user_id
         and m.status = 'active' and m.revoked_at is null
        where v.poll_id = p_send.source_id::uuid and v.organization_id = p_send.organization_id
      ) voter
      where voter.key > p_send.told_through;
  elsif p_send.source_kind = 'event' then
    -- A new event: everybody with an active membership in a chapter it is for, whichever chapter they have open (#16077).
    return query
      select person.id, person.key
      from (
        select distinct recipient.user_id as id, pg_catalog.md5(p_send.source_id || ':' || recipient.user_id::text) collate "C" as key
        from public.member_events ev
        join public.chapters publisher_chapter on publisher_chapter.id = ev.chapter_id
          and publisher_chapter.organization_id = p_send.organization_id
        join public.chapters recipient_chapter on recipient_chapter.organization_id = publisher_chapter.organization_id
        join public.member_chapter_memberships recipient on recipient.chapter_id = recipient_chapter.id
          and recipient.status = 'active'
        join public.organization_memberships recipient_membership
          on recipient_membership.user_id = recipient.user_id
          and recipient_membership.organization_id = publisher_chapter.organization_id
          and recipient_membership.status = 'active'
        where ev.id = p_send.source_id
          and recipient.user_id is distinct from p_send.actor
          and (
            recipient_chapter.id = publisher_chapter.id
            or ev.is_public_across_agencies
            or (ev.is_public and publisher_chapter.region is not null
                and recipient_chapter.region = publisher_chapter.region)
          )
      ) person
      where person.key > p_send.told_through;
  elsif p_send.source_kind = 'record' then
    return query
      select cm.user_id, spot.key
      from public.chapter_records r
      join public.member_chapter_memberships cm on cm.chapter_id = r.chapter_id and cm.status = 'active'
      join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = p_send.organization_id and om.status = 'active'
      cross join lateral (select pg_catalog.md5(p_send.source_id || ':' || cm.user_id::text) collate "C" as key) spot
      where r.id = p_send.source_id::uuid and spot.key > p_send.told_through;
  else
    return query
      select cm.user_id, spot.key
      from private.meeting_minutes_event_notices n
      join public.member_chapter_memberships cm on cm.chapter_id = n.chapter_id and cm.status = 'active'
      join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = n.organization_id and om.status = 'active'
      cross join lateral (select pg_catalog.md5(p_send.source_id || ':' || cm.user_id::text) collate "C" as key) spot
      where n.record_id = p_send.source_id::uuid and spot.key > p_send.told_through;
  end if;
end;
$function$;

create or replace function private.notice_send_people(p_send private.notice_sends, p_limit integer)
returns table (user_id uuid, place text) language plpgsql stable security definer set search_path = ''
as $function$
declare
  minutes record;
  event_created_at timestamptz;
begin
  if p_send.source_kind = 'event' and p_send.by_last_heard then
    -- An event id can be used again, so the notices of an earlier event with this id do not count.
    select e.created_at into event_created_at from public.member_events e where e.id = p_send.source_id;
    -- Ordered first (offset 0), so that only the next people are looked up.
    return query
      select going.user_id, going.key
      from (
        select rv.user_id, spot.key
        from public.member_event_rsvps rv
        cross join lateral (select pg_catalog.md5(p_send.source_id || ':' || rv.user_id::text) collate "C" as key) spot
        where rv.event_id = p_send.source_id and rv.status = 'going' and rv.user_id is distinct from p_send.actor
          and spot.key > p_send.told_through
        order by spot.key offset 0
      ) going
      cross join lateral (
        select (
          select heard.source_event_change
          from private.member_notification_event_sources heard
          join public.member_notifications notice on notice.id = heard.notification_id
          where heard.source_event_id = p_send.source_id and heard.user_id = going.user_id
            and heard.source_event_created_at = event_created_at and heard.source_event_change in ('cancelled', 'restored')
          order by heard.told_at desc nulls last, notice.created_at desc limit 1
        ) as change
      ) last_heard
      where going.user_id = any (p_send.changed_by)
        or case when p_send.notice = 'cancelled' then last_heard.change is distinct from 'cancelled' else last_heard.change = 'cancelled' end
      order by going.key limit p_limit;
  elsif p_send.source_kind = 'event' and p_send.notice <> 'created' then
    return query
      select rv.user_id, spot.key
      from public.member_event_rsvps rv
      cross join lateral (select pg_catalog.md5(p_send.source_id || ':' || rv.user_id::text) collate "C" as key) spot
      where rv.event_id = p_send.source_id and rv.status = 'going' and rv.user_id is distinct from p_send.actor
        and spot.key > p_send.told_through
      order by spot.key limit p_limit;
  elsif p_send.source_kind in ('live_poll', 'event') then
    return query
      select voter.user_id, voter.place from private.notice_send_list(p_send) voter order by voter.place limit p_limit;
  else
    if p_send.source_kind = 'record' then
      select r.chapter_id, 'all_members' as audience, r.access_unit_id, r.access_committee_id into minutes
        from public.chapter_records r where r.id = p_send.source_id::uuid;
    else
      select n.chapter_id, n.audience, r.access_unit_id, r.access_committee_id into minutes
        from private.meeting_minutes_event_notices n join public.chapter_records r on r.id = n.record_id
        where n.record_id = p_send.source_id::uuid;
    end if;
    if not found then return; end if;
    -- Ordered first (offset 0 keeps it that way), so that only the next people are asked for their access.
    return query
      select member.user_id, member.place
      from (select list.user_id, list.place from private.notice_send_list(p_send) list order by list.place offset 0) member
      where private.chapter_scope_recipient_allowed(minutes.chapter_id, minutes.access_unit_id, minutes.access_committee_id, member.user_id)
        and (minutes.audience = 'all_members' or private.actor_has_chapter_staff_role(member.user_id, minutes.chapter_id))
      order by member.place limit p_limit;
  end if;
end;
$function$;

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
  -- #16097: the answers go with the event, and with them who still has to hear of the cancellation.
  if exists (select 1 from private.notice_sends s where s.source_kind = 'event' and s.source_id = p_id and s.notice = 'cancelled')
     -- #16791: also while somebody passed over for it waits for the next try, at most seven days.
     or exists (select 1 from private.notice_misses m where m.send_kind = 'event' and m.source_id = p_id and m.notice = 'cancelled') then
    raise exception 'people are still being told that this event was cancelled; try again in a few minutes'
      using errcode = '22023', detail = 'event_people_being_told';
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

create or replace function public.create_member_event(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean DEFAULT false, p_is_public_across_agencies boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Preserve the installed lifecycle -> case-graph -> tenant lock order.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  -- NULL or empty: no check-in code (a deadline or reminder).
  clean_code text := nullif(p_check_in_code, '');
begin
  if caller is null or not private.member_can_manage_events() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;
  if p_is_public is null or p_is_public_across_agencies is null then
    raise exception 'event visibility is required' using errcode = '22023';
  end if;
  if p_id is null or p_id !~ '^[a-z0-9][a-z0-9-]{2,63}$' then
    raise exception 'invalid event id' using errcode = '22023';
  end if;
  if p_title is null or pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 3 and 120 or p_title ~ '[[:cntrl:]]' then
    raise exception 'invalid title' using errcode = '22023';
  end if;
  if p_starts_at is null then
    raise exception 'invalid start time' using errcode = '22023';
  end if;
  if p_location is null or pg_catalog.char_length(pg_catalog.btrim(p_location)) not between 1 and 120 or p_location ~ '[[:cntrl:]]' then
    raise exception 'invalid location' using errcode = '22023';
  end if;
  if p_summary is null or pg_catalog.char_length(pg_catalog.btrim(p_summary)) not between 1 and 500 or p_summary ~ '[[:cntrl:]]' then
    raise exception 'invalid summary' using errcode = '22023';
  end if;
  if clean_code is not null and clean_code !~ '^SG-[0-9A-Z]{3,12}$' then
    raise exception 'invalid check-in code' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member_events:order_index:' || caller_chapter, 509));
  -- An id a practised delete may still put back is taken; a hidden
  -- creation's tombstone reserves nothing, since nothing restores it.
  if exists (select 1 from public.member_events where id = p_id)
     or exists (select 1 from private.learning_held_member_events h
       join private.learning_action_journal j on j.id = h.entry_id
       where h.event_id = p_id and j.action_kind = 'event_delete' and j.state = 'active') then
    raise exception 'event id already exists' using errcode = '22023';
  end if;

  insert into public.member_events (
    id, title, starts_at, location, summary, check_in_code, order_index,
    chapter_id, is_public, is_public_across_agencies)
  values (
    p_id, pg_catalog.btrim(p_title), p_starts_at, pg_catalog.btrim(p_location),
    pg_catalog.btrim(p_summary), clean_code,
    coalesce((select pg_catalog.max(order_index) + 1 from public.member_events where chapter_id = caller_chapter), 1),
    caller_chapter, p_is_public, p_is_public_across_agencies);

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'create_event', pg_catalog.jsonb_build_object(
    'eventId', p_id, 'title', pg_catalog.btrim(p_title),
    'chapterId', caller_chapter,
    'isPublic', p_is_public,
    'isPublicAcrossAgencies', p_is_public_across_agencies));

  -- #16791: the first people at once, which in an ordinary chapter is everybody; event-notices-tick tells the rest.
  perform private.announce_new_event(p_id, caller);

  -- A reused id continues the version its hidden creation left, so an
  -- editor opened on that event can never save into this one.
  update public.member_events e set version = held.next_version
  from (select pg_catalog.max((h.event_row ->> 'version')::integer) + 1 as next_version
    from private.learning_held_member_events h where h.event_id = p_id) held
  where e.id = p_id and held.next_version is not null;
  perform private.learning_event_journal('event_create', p_id, null);
  return pg_catalog.jsonb_build_object('id', p_id, 'created', true);
end;
end;
$function$;

-- fixed-zone: the default of an argument older apps leave out, unchanged; new repeat rules use the group's own zone.
create or replace function public.create_member_event_model(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean DEFAULT false, p_is_public_across_agencies boolean DEFAULT false, p_kind text DEFAULT 'meeting'::text, p_event_date date DEFAULT NULL::date, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_occurrences integer DEFAULT 1, p_timezone text DEFAULT 'America/New_York'::text, p_repeat_frequency text DEFAULT 'monthly'::text, p_repeat_interval integer DEFAULT 1, p_repeat_through date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Preserve the installed lifecycle -> case-graph -> tenant lock order.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  occurrence_id text;
  occurrence_start timestamptz;
  occurrence_end timestamptz;
  occurrence_code text;
  schedule timestamptz[];
  schedule_zone text := p_timezone;
  repeat_rule jsonb;
  series uuid;
  ids jsonb := '[]'::jsonb;
  learning_parent uuid;
  learning_entry uuid;
begin
  if caller is null or not private.member_can_manage_events() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;
  if p_is_public is null or p_is_public_across_agencies is null then
    raise exception 'event visibility is required' using errcode = '22023';
  end if;
  if p_id is null or p_id !~ '^[a-z0-9][a-z0-9-]{2,63}$' then
    raise exception 'invalid event id' using errcode = '22023';
  end if;
  if p_title is null or pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 3 and 120 or p_title ~ '[[:cntrl:]]' then
    raise exception 'invalid title' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('meeting', 'deadline', 'date_only')
     or (p_kind = 'meeting' and (p_starts_at is null or p_event_date is not null))
     or (p_kind <> 'meeting' and (p_event_date is null or p_starts_at is not null or p_ends_at is not null or nullif(p_check_in_code, '') is not null))
     or (p_ends_at is not null and p_ends_at <= p_starts_at)
     or (p_kind <> 'meeting' and (p_occurrences is distinct from 1
       or p_repeat_frequency is distinct from 'monthly' or p_repeat_through is not null)) then
    raise exception 'invalid event schedule' using errcode = '22023';
  end if;
  -- New repeat options use the group's zone. Keep the zone argument for
  -- existing monthly and weekly clients while their UI migrates to group zones.
  if p_repeat_frequency = 'monthly_nth_weekday' or p_repeat_through is not null or p_occurrences > 12 then
    schedule_zone := private.record_time_zone(null, caller_chapter);
  end if;
  schedule := private.member_event_repeat_starts(
    p_starts_at, schedule_zone, p_repeat_frequency, p_repeat_interval, p_occurrences, p_repeat_through);
  if pg_catalog.cardinality(schedule) > 1 then
    series := extensions.gen_random_uuid();
    repeat_rule := pg_catalog.jsonb_build_object(
      'frequency', p_repeat_frequency, 'interval', p_repeat_interval,
      'anchor', p_starts_at at time zone schedule_zone, 'zone', schedule_zone,
      'count', p_occurrences, 'through', p_repeat_through);
  end if;
  if p_location is null or pg_catalog.char_length(pg_catalog.btrim(p_location)) not between 1 and 120 or p_location ~ '[[:cntrl:]]' then
    raise exception 'invalid location' using errcode = '22023';
  end if;
  if p_summary is null or pg_catalog.char_length(pg_catalog.btrim(p_summary)) not between 1 and 500 or p_summary ~ '[[:cntrl:]]' then
    raise exception 'invalid summary' using errcode = '22023';
  end if;
  if nullif(p_check_in_code, '') is not null and p_check_in_code !~ '^SG-[0-9A-Z]{3,12}$' then
    raise exception 'invalid check-in code' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member_events:order_index:' || caller_chapter, 509));
  -- An id a practised delete may still put back is taken; a hidden
  -- creation's tombstone reserves nothing, since nothing restores it.
  if exists (select 1 from public.member_events where id = p_id)
     or exists (select 1 from private.learning_held_member_events h
       join private.learning_action_journal j on j.id = h.entry_id
       where h.event_id = p_id and j.action_kind = 'event_delete' and j.state = 'active') then
    raise exception 'event id already exists' using errcode = '22023';
  end if;

  -- Finite series: each row owns its RSVP, check-in code, audit and lifecycle.
  for occurrence in 0..pg_catalog.cardinality(schedule) - 1 loop
    occurrence_id := case when occurrence = 0 then p_id else 'event-' || extensions.gen_random_uuid()::text end;
    occurrence_start := schedule[occurrence + 1];
    occurrence_end := case when p_ends_at is null then null
      else occurrence_start + (p_ends_at - p_starts_at) end;
    occurrence_code := case when nullif(p_check_in_code, '') is null then null
      when occurrence = 0 and nullif(p_check_in_code, '') is not null then p_check_in_code
      else 'SG-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(6), 'hex')) end;
  insert into public.member_events (
    id, title, starts_at, location, summary, check_in_code, order_index,
    chapter_id, is_public, is_public_across_agencies, event_kind, event_date, ends_at, series_id, recurrence_rule)
  values (
    occurrence_id, pg_catalog.btrim(p_title), occurrence_start, pg_catalog.btrim(p_location),
    pg_catalog.btrim(p_summary), occurrence_code,
    coalesce((select pg_catalog.max(order_index) + 1 from public.member_events where chapter_id = caller_chapter), 1),
    caller_chapter, p_is_public, p_is_public_across_agencies, p_kind, p_event_date, occurrence_end, series, repeat_rule);

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'create_event', pg_catalog.jsonb_build_object(
    'eventId', occurrence_id, 'title', pg_catalog.btrim(p_title),
    'chapterId', caller_chapter,
    'isPublic', p_is_public,
    'isPublicAcrossAgencies', p_is_public_across_agencies));

  if occurrence = 0 then
  -- #16791: the first people at once, which in an ordinary chapter is everybody; event-notices-tick tells the rest.
  perform private.announce_new_event(occurrence_id, caller);

  end if;

  -- A reused id continues the version its hidden creation left, so an
  -- editor opened on that event can never save into this one.
  update public.member_events e set version = held.next_version
  from (select pg_catalog.max((h.event_row ->> 'version')::integer) + 1 as next_version
    from private.learning_held_member_events h where h.event_id = occurrence_id) held
  where e.id = occurrence_id and held.next_version is not null;
  -- A series is one action: its first occurrence is the parent entry.
  learning_entry := private.learning_event_journal('event_create', occurrence_id, null, learning_parent);
  if occurrence = 0 then learning_parent := learning_entry; end if;

  ids := ids || pg_catalog.jsonb_build_array(occurrence_id);
  end loop;
  return pg_catalog.jsonb_build_object('id', p_id, 'created', true, 'occurrenceIds', ids);
end;
end;
$function$;

-- By a name of its own, so that a save which waits while this file is undone is refused and not saved with nobody told.
create function private.announce_new_event(p_event_id text, p_actor uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.start_notice('event', p_event_id, 'created', p_actor);
end;
$function$;
revoke all on function private.announce_new_event(text, uuid) from public, anon, authenticated, service_role;

-- The gate first: a sender has it before it touches this table.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
alter table private.notice_sends drop constraint notice_sends_notice_check;
alter table private.notice_sends add constraint notice_sends_notice_check
  check (notice in ('created', 'cancelled', 'restored', 'rescheduled', 'reminder', 'results', 'pre_event', 'published'));

notify pgrst, 'reload schema';

commit;

-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 5: appointments,
-- workload, case reminders, meeting folders and quiet hours on the zone they
-- belong to. Placeholder stamp; renamed to the real one when the part lands.
--
-- A person has no zone of their own (PLAN 3.2 item 5): the new
-- private.person_time_zone(user) is their unit's in their home chapter, else
-- that chapter's, else their one organization's. A zone the person already
-- chose (quiet hours, a booking schedule, workload reminders) is kept; what
-- defaulted to New York now defaults to theirs.
--
-- 1. Appointments. A steward's blackout dates are read on their schedule's
--    zone (else their own); the slot search's "not before yesterday" floor on
--    the member's own day; a new schedule with no zone named takes the
--    steward's own zone. The UTC searches a day either side in booking,
--    rescheduling and reassignment stay as they are: an outer range a day
--    wider than any zone, which the slot engine narrows.
-- 2. Workload. A log's "today" and its worked-on check are the person's day;
--    the chapter's quarter and its weekly trend weeks are the chapter's (the
--    weeks were the session's, UTC on the hosted projects). A reminder's
--    default zone is the person's, and the reminder zone check takes any zone
--    the server knows instead of ten.
-- 3. Case reminders. A repeat keeps its wall-clock time on its owner's zone,
--    and daily and weekly repeats now step on that clock too.
-- 4. A meeting's Drive folder is named by its date on its chapter's zone.
-- 5. Quiet hours. member_profiles.quiet_hours_timezone may now be empty,
--    meaning the person's own zone; a new profile starts empty. Every
--    existing profile keeps the zone it holds (PLAN 3.6). Quiet hours, the
--    event email and the zone check read the person's zone when it is empty.
--
-- Column defaults that stay: member_appointment_schedules.timezone and
-- member_workload_logs.logged_on (every writer passes them),
-- workload_reminder_preferences.timezone (its one writer passes it), and the
-- generated member_events.sort_at (a sort key that puts a date-only event at
-- the start of its UTC date; changing it rewrites the table for an order
-- within one day).
--
-- While features.governance.group_time_zones is held every zone read here
-- answers New York's, so nothing anyone sees changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Every body below is replaced from the definition Main holds; refuse a
-- database where one has changed since.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_fire_due_reminders(integer)'::regprocedure)
     is distinct from 'f70b6908282f1a6fb259193134825f3f' then
    raise exception 'unreviewed predecessor: private.casework_fire_due_reminders(integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.casework_reminder_next_occurrence(timestamp with time zone,text,timestamp with time zone)'::regprocedure)
     is distinct from '7cbe351035cf64fed9a6d45cb2d72900' then
    raise exception 'unreviewed predecessor: private.casework_reminder_next_occurrence(timestamp with time zone,text,timestamp with time zone)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.drive_meeting_folder_name(text,timestamp with time zone,text)'::regprocedure)
     is distinct from '7af3aa9dcabcfde88ba1dd9a4858eeab' then
    raise exception 'unreviewed predecessor: private.drive_meeting_folder_name(text,timestamp with time zone,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.group_time_zones_payload(uuid)'::regprocedure)
     is distinct from '59238c7a104b313ce0eaa5cb30464700' then
    raise exception 'unreviewed predecessor: private.group_time_zones_payload(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.learning_casework_stable(text,jsonb)'::regprocedure)
     is distinct from 'a452104e017bba400288dac3e593b189' then
    raise exception 'unreviewed predecessor: private.learning_casework_stable(text,jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.learning_undo_casework(text,jsonb)'::regprocedure)
     is distinct from 'c1649627ac2ad56823fa0bc42d9051dd' then
    raise exception 'unreviewed predecessor: private.learning_undo_casework(text,jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.member_focus_blocks(uuid,text)'::regprocedure)
     is distinct from '5c3efd3be62db47d9ef623ba2e108ef4' then
    raise exception 'unreviewed predecessor: private.member_focus_blocks(uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.next_workload_reminder_at(text,integer,integer,text,timestamp with time zone)'::regprocedure)
     is distinct from 'd2b98e40cf93ad063680066f7003e1ba' then
    raise exception 'unreviewed predecessor: private.next_workload_reminder_at(text,integer,integer,text,timestamp with time zone)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.validate_member_focus_timezone()'::regprocedure)
     is distinct from 'fdc92358600b9a9c3e67de65cd4bbee0' then
    raise exception 'unreviewed predecessor: private.validate_member_focus_timezone()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.validate_workload_values(jsonb,jsonb,text,boolean)'::regprocedure)
     is distinct from 'e3fb99229ef934c69ff6ec1ad8806445' then
    raise exception 'unreviewed predecessor: private.validate_workload_values(jsonb,jsonb,text,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.add_appointment_blackout(date,date)'::regprocedure)
     is distinct from 'd6967b3ba9f0b2ed2458e76849b1c6f7' then
    raise exception 'unreviewed predecessor: public.add_appointment_blackout(date,date)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.casework_set_reminder_status(uuid,text,timestamp with time zone)'::regprocedure)
     is distinct from '99eb36eeeb0cd1da15ef9dfa7c3277d5' then
    raise exception 'unreviewed predecessor: public.casework_set_reminder_status(uuid,text,timestamp with time zone)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.create_my_case_reminder(uuid,text,timestamp with time zone,text)'::regprocedure)
     is distinct from '51600a4480a6ec8521bf434d3d9fe612' then
    raise exception 'unreviewed predecessor: public.create_my_case_reminder(uuid,text,timestamp with time zone,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_appointment_slots(text,integer,date,date,uuid)'::regprocedure)
     is distinct from 'fc3aa5ec8ca42019a6f179efa6803e56' then
    raise exception 'unreviewed predecessor: public.get_appointment_slots(text,integer,date,date,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_event_notification_email(uuid,integer,bigint,text)'::regprocedure)
     is distinct from '35ed74499d983c47595849ec32ff3d9d' then
    raise exception 'unreviewed predecessor: public.get_event_notification_email(uuid,integer,bigint,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_steward_appointments_without_place_legacy()'::regprocedure)
     is distinct from 'cd78721be4ef03dd71c37a56457d2c36' then
    raise exception 'unreviewed predecessor: public.get_steward_appointments_without_place_legacy()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_workload_reminder_preferences()'::regprocedure)
     is distinct from '361ba924c311ac01dffacc78c63f74d7' then
    raise exception 'unreviewed predecessor: public.get_workload_reminder_preferences()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_appointment_schedule(text,integer,integer,integer,integer,boolean)'::regprocedure)
     is distinct from 'e6102290d0a3e0505c9042633390a57f' then
    raise exception 'unreviewed predecessor: public.set_appointment_schedule(text,integer,integer,integer,integer,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_appointment_windows(jsonb)'::regprocedure)
     is distinct from 'b19a42a98af9a5a287821d4cafe61c50' then
    raise exception 'unreviewed predecessor: public.set_appointment_windows(jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.submit_workload_log(integer,integer,integer,integer,integer,integer,integer,integer,integer,text,integer,boolean,boolean,integer,text,text,boolean,boolean,text,jsonb)'::regprocedure)
     is distinct from '8dbd669408bf6fff7efd1ffed73cc008' then
    raise exception 'unreviewed predecessor: public.submit_workload_log(integer,integer,integer,integer,integer,integer,integer,integer,integer,text,integer,boolean,boolean,integer,text,text,boolean,boolean,text,jsonb)' using errcode = '55000';
  end if;
end
$preflight$;

-- A person's zone (PLAN 3.2 item 5): a person has none of their own and takes
-- their unit's in their home chapter, else that chapter's, else their single
-- organization's. A person in several units of the home chapter takes the
-- chapter's; one with no home chapter and not exactly one organization takes
-- the zone a record with no group keeps (private.record_time_zone).
create or replace function private.person_time_zone(p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  home_chapter text;
  home_organization uuid;
  home_unit uuid;
begin
  select p.chapter_id, c.organization_id into home_chapter, home_organization
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships m on m.user_id = p.id and m.chapter_id = c.id and m.status = 'active'
    join public.organization_memberships o on o.user_id = p.id and o.organization_id = c.organization_id and o.status = 'active'
   where p.id = p_user_id;
  if home_chapter is not null then
    -- private.chapter_unit_has_member also counts an active member with no
    -- unit row in this chapter as a member of its default unit.
    select min(u.id::text)::uuid into home_unit
      from private.chapter_units u
     where u.organization_id = home_organization and u.chapter_id = home_chapter
       and private.chapter_unit_has_member(u.id, home_chapter, p_user_id)
    having pg_catalog.count(*) = 1;
    return private.record_time_zone(home_organization, home_chapter, home_unit);
  end if;
  select min(m.organization_id::text)::uuid into home_organization
    from public.organization_memberships m
   where m.user_id = p_user_id and m.status = 'active'
  having pg_catalog.count(*) = 1;
  return private.record_time_zone(home_organization, null, null);
end;
$function$;
revoke all on function private.person_time_zone(uuid) from public, anon, authenticated, service_role;
comment on function private.person_time_zone(uuid) is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 5: the zone of the lowest group a person belongs to (their unit in their home chapter, the home chapter, or their one organization), New York while the switch is held.';

-- A repeating case reminder keeps its wall-clock time on its owner's zone:
-- the next occurrence takes the zone (the firing loop passes the owner's), and
-- daily and weekly repeats step on that clock too, so a reminder set for 9 AM
-- stays at 9 AM across a daylight change (PLAN 3.5). A local time a change
-- skips fires at the next valid moment and one it repeats fires once, as
-- Postgres reads a wall time. Keep the old function for organizations that
-- have not released group time zones.
alter table public.casework_reminders
  add column recurrence_anchor_at timestamp with time zone,
  add column recurrence_time_zone text,
  add constraint casework_reminders_complete_recurrence_anchor
    check ((recurrence_anchor_at is null) = (recurrence_time_zone is null));

comment on column public.casework_reminders.recurrence_anchor_at is
  'The first scheduled instant for a repeating reminder. A delivery or snooze must not move the wall-clock anchor.';
comment on column public.casework_reminders.recurrence_time_zone is
  'The effective group time zone when the recurrence was created or first ran after release.';

-- An undo fingerprint stored before these columns existed has neither key.
-- A reminder that has no recurrence anchor leaves both out, so its state reads
-- as it did and an unchanged reminder can still be undone; a set anchor is
-- part of the state.
create or replace function private.learning_casework_stable(p_table text, p_row jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_row is null then null
    when p_table = 'casework_reminders' then p_row - array['updated_at', 'last_fired_at']::text[]
      - (case when p_row ->> 'recurrence_anchor_at' is null and p_row ->> 'recurrence_time_zone' is null
           then array['recurrence_anchor_at', 'recurrence_time_zone'] else array[]::text[] end)
    when p_table = 'casework_deadlines' then p_row - array['updated_at', 'reminder_sent_at', 'reminder_disposition', 'time_zone']::text[]
    else p_row - 'updated_at'
  end;
$function$;
revoke all on function private.learning_casework_stable(text, jsonb) from public, anon, authenticated, service_role;

create function private.casework_reminder_next_group_occurrence(
  p_remind_at timestamp with time zone, p_recurrence text, p_now timestamp with time zone, p_time_zone text)
returns timestamp with time zone
language plpgsql
stable
set search_path = ''
as $function$
declare
  v_zone text := p_time_zone;
  v_step interval;
  v_count bigint;
  v_next timestamptz;
  v_local timestamp;
begin
  -- #8876, #9446: count and step on the owner's calendar and wall clock. On
  -- the UTC calendar an evening reminder belonged to the next day and month,
  -- so it recurred a day late; stepping by elapsed hours moved its local time
  -- an hour at each daylight change.
  if v_zone is null then
    raise exception 'a repeating reminder needs the zone it repeats on' using errcode = '22004';
  end if;
  v_local := p_remind_at at time zone v_zone;
  if p_recurrence = 'monthly' then
    v_step := interval '1 month';
    v_count := greatest(1, (
      (pg_catalog.date_part('year', p_now at time zone v_zone) - pg_catalog.date_part('year', v_local)) * 12
      + pg_catalog.date_part('month', p_now at time zone v_zone) - pg_catalog.date_part('month', v_local)
    )::bigint);
  elsif p_recurrence in ('daily', 'weekly') then
    v_step := case p_recurrence when 'daily' then interval '1 day' else interval '7 days' end;
    v_count := greatest(1, pg_catalog.floor(
      pg_catalog.date_part('epoch', p_now - p_remind_at) / pg_catalog.date_part('epoch', v_step)
    )::bigint);
  else
    return null;
  end if;
  while v_count > 1 and (v_local + v_step * (v_count - 1)) at time zone v_zone > p_now loop
    v_count := v_count - 1;
  end loop;
  v_next := (v_local + v_step * v_count) at time zone v_zone;
  while v_next <= p_now loop
    v_count := v_count + 1;
    v_next := (v_local + v_step * v_count) at time zone v_zone;
  end loop;
  return v_next;
end;
$function$;
revoke all on function private.casework_reminder_next_group_occurrence(timestamp with time zone, text, timestamp with time zone, text)
  from public, anon, authenticated, service_role;

-- public.add_appointment_blackout
CREATE OR REPLACE FUNCTION public.add_appointment_blackout(p_start_date date, p_end_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  saved public.member_appointment_blackouts%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date
     or p_end_date < (select private.local_day(coalesce((select s.timezone from public.member_appointment_schedules s where s.steward_id = caller), private.person_time_zone(caller)))) or p_end_date - p_start_date > 370 then
    raise exception 'blackout dates are out of range' using errcode = '22023';
  end if;
  if (select pg_catalog.count(*) from public.member_appointment_blackouts b
      where b.steward_id = caller and b.end_date >= (select private.local_day(coalesce((select s.timezone from public.member_appointment_schedules s where s.steward_id = caller), private.person_time_zone(caller))))) >= 60 then
    raise exception 'too many blackout spans' using errcode = '22023';
  end if;

  insert into public.member_appointment_blackouts (steward_id, start_date, end_date)
  values (caller, p_start_date, p_end_date)
  returning * into saved;

  return pg_catalog.jsonb_build_object(
    'id', saved.id, 'startDate', saved.start_date, 'endDate', saved.end_date);
end;
end;
$function$;

-- public.get_steward_appointments_without_place_legacy
CREATE OR REPLACE FUNCTION public.get_steward_appointments_without_place_legacy()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'schedule', (
      select pg_catalog.jsonb_build_object(
        'timezone', s.timezone,
        'minNoticeMinutes', s.min_notice_minutes,
        'bufferBeforeMinutes', s.buffer_before_minutes,
        'bufferAfterMinutes', s.buffer_after_minutes,
        'maxPerDay', s.max_per_day,
        'accepting', s.accepting)
      from public.member_appointment_schedules s where s.steward_id = caller),
    'windows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', w.id, 'weekday', w.weekday,
        'startMinute', w.start_minute, 'endMinute', w.end_minute)
        order by w.weekday, w.start_minute)
      from public.member_appointment_windows w where w.steward_id = caller), '[]'::jsonb),
    'blackouts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', b.id, 'startDate', b.start_date, 'endDate', b.end_date)
        order by b.start_date)
      from public.member_appointment_blackouts b
      where b.steward_id = caller and b.end_date >= (select private.local_day(coalesce((select s.timezone from public.member_appointment_schedules s where s.steward_id = caller), private.person_time_zone(caller))))), '[]'::jsonb),
    'connections', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'provider', c.provider, 'status', c.status) order by c.provider)
      from public.member_calendar_connections c where c.steward_id = caller), '[]'::jsonb),
    'upcoming', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id,
        'memberName', coalesce(p.full_name, 'Member'),
        'type', a.appointment_type,
        'durationMinutes', a.duration_minutes,
        'startsAt', a.starts_at,
        'endsAt', a.ends_at,
        'status', a.status,
        'reasonCategory', a.reason_category,
        'routedVia', a.routed_via) order by a.starts_at, a.id)
      from (
        -- ALL still-confirmed rows, including ended-but-unmarked ones (sol
        -- review HIGH): the desk's completed/no-show buttons unlock on rows
        -- whose end has passed, so an ended row filtered out here would make
        -- outcome marking unreachable in live data. The 30-day floor bounds
        -- the unmarked backlog. One pager page (50): list_steward_appointments
        -- walks the rest, and upcomingTotal below discloses the cut.
        select * from public.member_appointments a0
        where a0.steward_id = caller
      and private.chapter_staff_member_allowed(a0.chapter_id, a0.user_id, array['steward']) and a0.status = 'confirmed'
          and a0.starts_at > now() - interval '30 days'
        order by a0.starts_at, a0.id limit 50
      ) a
      left join public.member_profiles p on p.id = a.user_id), '[]'::jsonb),
    'upcomingTotal', (
      select pg_catalog.count(*) from public.member_appointments a
      where a.steward_id = caller
      and private.chapter_staff_member_allowed(a.chapter_id, a.user_id, array['steward']) and a.status = 'confirmed'
        and a.starts_at > now() - interval '30 days'),
    'recent', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id,
        'memberName', coalesce(p.full_name, 'Member'),
        'type', a.appointment_type,
        'durationMinutes', a.duration_minutes,
        'startsAt', a.starts_at,
        'status', a.status) order by a.starts_at desc, a.id desc)
      from (
        -- Settled rows only; ended-but-unmarked confirmed rows stay in
        -- 'upcoming' where the outcome buttons live. One pager page (20).
        select * from public.member_appointments a0
        where a0.steward_id = caller
      and private.chapter_staff_member_allowed(a0.chapter_id, a0.user_id, array['steward'])
          and a0.status in ('completed', 'no_show', 'cancelled')
          and a0.starts_at > now() - interval '30 days'
        order by a0.starts_at desc, a0.id desc limit 20
      ) a
      left join public.member_profiles p on p.id = a.user_id), '[]'::jsonb),
    'recentTotal', (
      select pg_catalog.count(*) from public.member_appointments a
      where a.steward_id = caller
      and private.chapter_staff_member_allowed(a.chapter_id, a.user_id, array['steward'])
        and a.status in ('completed', 'no_show', 'cancelled')
        and a.starts_at > now() - interval '30 days'),
    'stats', pg_catalog.jsonb_build_object(
      'noShows30d', (
        select pg_catalog.count(*) from public.member_appointments a
        where a.steward_id = caller
      and private.chapter_staff_member_allowed(a.chapter_id, a.user_id, array['steward']) and a.status = 'no_show'
          and a.starts_at > now() - interval '30 days'),
      'completed30d', (
        select pg_catalog.count(*) from public.member_appointments a
        where a.steward_id = caller
      and private.chapter_staff_member_allowed(a.chapter_id, a.user_id, array['steward']) and a.status = 'completed'
          and a.starts_at > now() - interval '30 days')));
end
$function$;

-- public.get_appointment_slots
CREATE OR REPLACE FUNCTION public.get_appointment_slots(p_type text, p_duration integer, p_from date, p_to date, p_steward uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.assert_appointment_shape(p_type, p_duration);
  -- One day of slack under "today" (sol review MEDIUM): the client sends the
  -- date on the member's own zone, which can sit a day behind another zone's
  -- date (#8568, #9446). The min-notice filter inside the
  -- slot engine still refuses any instant in the past, so the slack cannot
  -- surface a bookable past slot.
  if p_from is null or p_to is null or p_from < (select private.local_day(private.person_time_zone((select auth.uid())))) - 1
     or p_to < p_from or p_to > p_from + 31 then
    raise exception 'date span must start today or later and cover at most 31 days'
      using errcode = '22023';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '22023';
  end if;

  if p_steward is not null and not exists (
    select 1 from private.appointment_stewards_for_chapter(caller_chapter) e
    where e.steward_id = p_steward
  ) then
    raise exception 'steward unavailable' using errcode = '22023';
  end if;

  return pg_catalog.jsonb_build_object('slots', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'startsAt', s.slot_start,
      'stewardCount', s.steward_count) order by s.slot_start)
    from (
      select f.slot_start, pg_catalog.count(distinct e.steward_id) as steward_count
      from private.appointment_stewards_for_chapter(caller_chapter) e
      cross join lateral private.appointment_slots_for(e.steward_id, p_duration, p_from, p_to) f
      where (p_steward is null or e.steward_id = p_steward)
        -- A member's own live bookings block the grid too: the member-side
        -- exclusion constraint would refuse the insert anyway, so the UI must
        -- not offer an instant the server is certain to bounce.
        and not exists (
          select 1 from public.member_appointments own
          where own.user_id = caller and own.status = 'confirmed'
            and tstzrange(own.starts_at, own.ends_at)
                && tstzrange(f.slot_start, f.slot_end))
      group by f.slot_start
      order by f.slot_start
      limit 750
    ) s
  ), '[]'::jsonb));
end
$function$;

-- public.set_appointment_schedule
CREATE OR REPLACE FUNCTION public.set_appointment_schedule(p_timezone text DEFAULT NULL::text, p_min_notice_minutes integer DEFAULT NULL::integer, p_buffer_before_minutes integer DEFAULT NULL::integer, p_buffer_after_minutes integer DEFAULT NULL::integer, p_max_per_day integer DEFAULT NULL::integer, p_accepting boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  tz text;
  saved public.member_appointment_schedules%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;

  tz := coalesce(p_timezone,
    (select s.timezone from public.member_appointment_schedules s where s.steward_id = caller),
    case when not private.group_time_zones_released(private.current_member_organization())
      then (select p.quiet_hours_timezone from public.member_profiles p where p.id = caller) end,
    private.person_time_zone(caller));
  if not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = tz) then
    raise exception 'unknown timezone' using errcode = '22023';
  end if;
  if p_min_notice_minutes is not null and (p_min_notice_minutes < 0 or p_min_notice_minutes > 20160) then
    raise exception 'minimum notice must be between 0 minutes and 14 days' using errcode = '22023';
  end if;
  if p_buffer_before_minutes is not null and (p_buffer_before_minutes < 0 or p_buffer_before_minutes > 120) then
    raise exception 'buffers must be between 0 and 120 minutes' using errcode = '22023';
  end if;
  if p_buffer_after_minutes is not null and (p_buffer_after_minutes < 0 or p_buffer_after_minutes > 120) then
    raise exception 'buffers must be between 0 and 120 minutes' using errcode = '22023';
  end if;
  if p_max_per_day is not null and (p_max_per_day < 1 or p_max_per_day > 24) then
    raise exception 'daily cap must be between 1 and 24' using errcode = '22023';
  end if;

  insert into public.member_appointment_schedules as s (
    steward_id, timezone, min_notice_minutes, buffer_before_minutes,
    buffer_after_minutes, max_per_day, accepting
  ) values (
    caller, tz, coalesce(p_min_notice_minutes, 240),
    coalesce(p_buffer_before_minutes, 10), coalesce(p_buffer_after_minutes, 10),
    coalesce(p_max_per_day, 6), coalesce(p_accepting, true)
  )
  on conflict (steward_id) do update set
    timezone = tz,
    min_notice_minutes = coalesce(p_min_notice_minutes, s.min_notice_minutes),
    buffer_before_minutes = coalesce(p_buffer_before_minutes, s.buffer_before_minutes),
    buffer_after_minutes = coalesce(p_buffer_after_minutes, s.buffer_after_minutes),
    max_per_day = coalesce(p_max_per_day, s.max_per_day),
    accepting = coalesce(p_accepting, s.accepting),
    updated_at = now()
  returning * into saved;

  return pg_catalog.jsonb_build_object(
    'timezone', saved.timezone,
    'minNoticeMinutes', saved.min_notice_minutes,
    'bufferBeforeMinutes', saved.buffer_before_minutes,
    'bufferAfterMinutes', saved.buffer_after_minutes,
    'maxPerDay', saved.max_per_day,
    'accepting', saved.accepting);
end;
end;
$function$;

-- public.set_appointment_windows
CREATE OR REPLACE FUNCTION public.set_appointment_windows(p_windows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  n integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_windows is null or pg_catalog.jsonb_typeof(p_windows) <> 'array' then
    raise exception 'windows must be a list' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_windows) > 28 then
    raise exception 'at most 28 weekly windows' using errcode = '22023';
  end if;
  if not exists (select 1 from public.member_appointment_schedules s where s.steward_id = caller) then
    -- First save from a fresh steward: give them the default schedule so the
    -- windows have something to hang off.
    insert into public.member_appointment_schedules (steward_id, timezone)
    values (caller, coalesce(
      case when not private.group_time_zones_released(private.current_member_organization())
        then (select p.quiet_hours_timezone from public.member_profiles p where p.id = caller) end,
      private.person_time_zone(caller)));
  end if;

  drop table if exists pg_temp._incoming_windows;
  create temp table _incoming_windows on commit drop as
  select (w.value ->> 'weekday')::int as weekday,
         (w.value ->> 'startMinute')::int as start_minute,
         (w.value ->> 'endMinute')::int as end_minute
  from pg_catalog.jsonb_array_elements(p_windows) w;

  if exists (
    select 1 from _incoming_windows i
    where i.weekday is null or i.weekday not between 0 and 6
       or i.start_minute is null or i.start_minute not between 0 and 1425
       or i.end_minute is null or i.end_minute not between 15 and 1440
       or i.end_minute - i.start_minute < 20
  ) then
    raise exception 'each window needs a weekday and an end at least 20 minutes after its start'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from _incoming_windows a
    join _incoming_windows b
      on a.weekday = b.weekday
     and (a.start_minute, a.end_minute) <> (b.start_minute, b.end_minute)
     and a.start_minute < b.end_minute and b.start_minute < a.end_minute
  ) or exists (
    select 1 from _incoming_windows a
    group by a.weekday, a.start_minute, a.end_minute
    having pg_catalog.count(*) > 1
  ) then
    raise exception 'windows on the same day must not overlap' using errcode = '22023';
  end if;

  delete from public.member_appointment_windows where steward_id = caller;
  insert into public.member_appointment_windows (steward_id, weekday, start_minute, end_minute)
  select caller, i.weekday, i.start_minute, i.end_minute from _incoming_windows i;
  get diagnostics n = row_count;

  return pg_catalog.jsonb_build_object('count', n);
end;
end;
$function$;

-- public.submit_workload_log
CREATE OR REPLACE FUNCTION public.submit_workload_log(p_priority integer, p_pending integer, p_unread_docs integer, p_todos integer, p_referrals integer, p_ce_activities integer, p_assistance_requests integer, p_aged_cases integer, p_weekly_assigned integer, p_employment text, p_pt_hours integer, p_on_plan boolean, p_ot_worked boolean, p_ot_hours integer, p_leave_type text, p_leave_timing text, p_no_intake boolean, p_half_day boolean, p_note text, p_sub_details jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  -- The per-account submission limit resets on the caller's day.
  today date := private.local_day(private.person_time_zone(caller));
  today_count integer;
  new_id uuid;
  rcode text;
  attempts integer := 0;
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  emp text := coalesce(p_employment, 'full_time');
  lt text := nullif(p_leave_type, '');
  rule_points integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if emp not in ('full_time', 'part_time') then
    raise exception 'invalid employment' using errcode = '22023';
  end if;
  if lt is not null and lt not in ('sick_leave','annual_leave','lwop','fmla','admin_leave','comp_time') then
    raise exception 'invalid leave type' using errcode = '22023';
  end if;
  if clean_note is not null and pg_catalog.char_length(clean_note) > 4000 then
    raise exception 'note too long' using errcode = '22023';
  end if;
  if p_sub_details is not null and pg_catalog.length(p_sub_details::text) > 4000 then
    raise exception 'sub_details too large' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-workload-' || caller::text, 509));
  select pg_catalog.count(*) into today_count from public.member_workload_logs
    where user_id = caller and logged_on = today;
  if today_count >= 3 then
    raise exception 'daily workload log limit reached (3 per day)' using errcode = '22023', detail = 'workload_daily_limit';
  end if;

  loop
    attempts := attempts + 1;
    rcode := private.workload_receipt_code();
    begin
      insert into public.member_workload_logs (
        user_id, priority, pending, unread_docs, todos, referrals, ce_activities,
        assistance_requests, aged_cases, weekly_assigned, employment, pt_hours,
        on_plan, ot_worked, ot_hours, leave_type, leave_timing, no_intake, half_day,
        note, sub_details, receipt_code, logged_on)
      values (
        caller,
        least(greatest(coalesce(p_priority, 0), 0), 300),
        least(greatest(coalesce(p_pending, 0), 0), 300),
        least(greatest(coalesce(p_unread_docs, 0), 0), 300),
        least(greatest(coalesce(p_todos, 0), 0), 300),
        least(greatest(coalesce(p_referrals, 0), 0), 300),
        least(greatest(coalesce(p_ce_activities, 0), 0), 300),
        least(greatest(coalesce(p_assistance_requests, 0), 0), 300),
        least(greatest(coalesce(p_aged_cases, 0), 0), 300),
        least(greatest(coalesce(p_weekly_assigned, 15), 0), 300),
        emp,
        case when emp = 'part_time' then least(greatest(coalesce(p_pt_hours, 24), 0), 80) else null end,
        coalesce(p_on_plan, false), coalesce(p_ot_worked, false),
        case when coalesce(p_ot_worked, false) then least(greatest(coalesce(p_ot_hours, 0), 1), 99) else 0 end,
        lt, case when lt is not null then coalesce(nullif(p_leave_timing, ''), 'unplanned') else null end,
        coalesce(p_no_intake, false), coalesce(p_half_day, false), clean_note,
        coalesce(p_sub_details, '{}'::jsonb), rcode, today)
      returning id into new_id;
      exit;
    exception when unique_violation then
      if attempts >= 3 then
        raise exception 'could not issue receipt, retry' using errcode = '40001';
      end if;
    end;
  end loop;

  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, 'workload-' || new_id::text, 'workload')
  on conflict (user_id, action_key) do nothing;
  perform private.notify_workload_event(caller, 'receipt', rcode);
  select points into rule_points
  from private.reward_point_rules_for(private.reward_organization_for_member(caller))
  where action_kind = 'workload';
  return pg_catalog.jsonb_build_object(
    'id', new_id, 'receiptCode', rcode,
    'remainingToday', 3 - (today_count + 1),
    'awardedPoints', coalesce(rule_points, 0));
end;
end;
$function$;

-- private.validate_workload_values
CREATE OR REPLACE FUNCTION private.validate_workload_values(p_definition jsonb, p_values jsonb, p_status text, p_legacy boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  field jsonb;
  value jsonb;
  number_value numeric;
  key text;
begin
  if p_values is null or pg_catalog.jsonb_typeof(p_values) <> 'object' or pg_catalog.octet_length(p_values::text) > (case when p_legacy then 24000 else 3500 end)
     or p_status is null or not (p_definition -> 'statuses' ? p_status) then
    raise exception 'invalid workload values or status' using errcode = '22023';
  end if;
  for key in select pg_catalog.jsonb_object_keys(p_values) loop
    if not exists (select 1 from pg_catalog.jsonb_array_elements(p_definition -> 'fields') f(value)
      where f.value ->> 'key' = key and (f.value ->> 'visible')::boolean and not (f.value ->> 'retired')::boolean) then
      raise exception 'unknown or retired workload field' using errcode = '22023';
    end if;
  end loop;
  -- Validate unknown keys before cleaning optional blanks. Return one canonical
  -- payload for every writer, fixed-column projection, snapshot and export.
  select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}'::jsonb) into p_values
  from pg_catalog.jsonb_each(p_values) e where e.value <> 'null'::jsonb and e.value <> '""'::jsonb;
  if p_values -> 'otWorked' = 'false'::jsonb and not (p_values ? 'otHours')
     and exists (select 1 from pg_catalog.jsonb_array_elements(p_definition -> 'fields') f(value)
       where f.value ->> 'key' = 'otHours' and (f.value ->> 'visible')::boolean and not (f.value ->> 'retired')::boolean) then
    p_values := p_values || '{"otHours":0}'::jsonb;
  end if;
  if pg_catalog.octet_length(p_values::text) > (case when p_legacy then 24000 else 3500 end) then
    raise exception 'invalid workload values or status' using errcode = '22023';
  end if;
  for field in select f.value from pg_catalog.jsonb_array_elements(p_definition -> 'fields') f(value)
    where (f.value ->> 'visible')::boolean and not (f.value ->> 'retired')::boolean loop
    key := field ->> 'key'; value := p_values -> key;
    if value is null or value = 'null'::jsonb or value = '""'::jsonb then
      if (field ->> 'required')::boolean then raise exception 'required workload field missing' using errcode = '22023'; end if;
      continue;
    end if;
    if field ->> 'type' = 'number' then
      if pg_catalog.jsonb_typeof(value) <> 'number' then raise exception 'invalid workload number' using errcode = '22023'; end if;
      number_value := (value #>> '{}')::numeric;
      if number_value < 0 or number_value > 1000000
         or (key = any(array['priority','pending','unread_docs','todos','referrals','ce_activities','assistance_requests','aged_cases','weeklyAssigned']) and (number_value > 300 or number_value <> pg_catalog.trunc(number_value)))
         or (key = 'ptHours' and (number_value > 80 or number_value <> pg_catalog.trunc(number_value)))
         or (key = 'otHours' and (number_value > 99 or number_value <> pg_catalog.trunc(number_value)))
         or (key = 'hoursWorked' and (number_value > 24 or number_value * 4 <> pg_catalog.trunc(number_value * 4))) then
        raise exception 'workload number out of range' using errcode = '22023';
      end if;
    elsif field ->> 'type' = 'boolean' and pg_catalog.jsonb_typeof(value) <> 'boolean' then
      raise exception 'invalid workload boolean' using errcode = '22023';
    elsif field ->> 'type' = 'text' and (pg_catalog.jsonb_typeof(value) <> 'string' or pg_catalog.length(value #>> '{}') > (case when p_legacy and key = 'note' then 4000 else 500 end)) then
      raise exception 'invalid workload text' using errcode = '22023';
    elsif field ->> 'type' = 'select' and (pg_catalog.jsonb_typeof(value) <> 'string' or not (field -> 'options' ? (value #>> '{}'))) then
      raise exception 'invalid workload selection' using errcode = '22023';
    elsif field ->> 'type' = 'date' then
      if pg_catalog.jsonb_typeof(value) <> 'string' or (value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid workload date' using errcode = '22023'; end if;
      begin
        if ((value #>> '{}')::date)::text <> (value #>> '{}') or (key = 'workedOn' and (value #>> '{}')::date > private.local_day(private.person_time_zone((select auth.uid())))) then raise exception 'invalid workload date' using errcode = '22023'; end if;
      exception when datetime_field_overflow or invalid_datetime_format then raise exception 'invalid workload date' using errcode = '22023'; end;
    end if;
  end loop;
  if ((p_values ->> 'otWorked')::boolean and coalesce((p_values ->> 'otHours')::numeric, 0) <= 0)
     or ((p_values ->> 'otWorked')::boolean = false and (p_values ->> 'otHours')::numeric > 0)
     or (p_values ->> 'employment' = 'part_time' and p_values ->> 'ptHours' is null)
     or (p_values ->> 'leaveType' is not null and p_values ->> 'leaveTiming' is null) then
    raise exception 'workload dependent answer missing or contradictory' using errcode = '22023';
  end if;
  return p_values;
end;
$function$;

-- public.get_workload_reminder_preferences
CREATE OR REPLACE FUNCTION public.get_workload_reminder_preferences()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  pref private.workload_reminder_preferences;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into pref from private.workload_reminder_preferences where user_id = caller;
  if not found then
    return pg_catalog.jsonb_build_object(
      'enabled', false, 'cadence', 'weekly', 'weekday', 1,
      'localHour', 9, 'timezone', private.person_time_zone(caller),
      'nextDueAt', null, 'lastSentAt', null);
  end if;

  return pg_catalog.jsonb_build_object(
    'enabled', pref.enabled, 'cadence', pref.cadence, 'weekday', pref.weekday,
    'localHour', pref.local_hour, 'timezone', pref.timezone,
    'nextDueAt', pref.next_due_at, 'lastSentAt', pref.last_sent_at);
end;
$function$;

-- private.next_workload_reminder_at
CREATE OR REPLACE FUNCTION private.next_workload_reminder_at(p_cadence text, p_weekday integer, p_local_hour integer, p_timezone text, p_after timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  candidate date;
  candidate_at timestamptz;
begin
  if p_cadence is null or p_weekday is null or p_local_hour is null or p_timezone is null
     or p_cadence not in ('weekday_daily', 'weekly', 'biweekly', 'monthly', 'quarterly')
     or p_weekday not between 1 and 7
     or p_local_hour not between 0 and 23
     or p_timezone is null or not private.time_zone_region_known(p_timezone) then
    raise exception 'invalid workload reminder schedule' using errcode = '22023';
  end if;

  for candidate in
    select candidate_day::date
    from pg_catalog.generate_series(
      (p_after at time zone p_timezone)::date,
      (p_after at time zone p_timezone)::date + 400,
      interval '1 day'
    ) as days(candidate_day)
    where case p_cadence
      when 'weekday_daily' then extract(isodow from candidate_day) between 1 and 5
      when 'weekly' then extract(isodow from candidate_day) = p_weekday
      when 'biweekly' then extract(isodow from candidate_day) = p_weekday
        and (pg_catalog.floor(extract(epoch from pg_catalog.date_trunc('week', candidate_day)) / 604800)::bigint % 2) = 0
      when 'monthly' then extract(isodow from candidate_day) = p_weekday
        and extract(day from candidate_day) <= 7
      when 'quarterly' then extract(isodow from candidate_day) = p_weekday
        and extract(month from candidate_day) in (1, 4, 7, 10)
        and extract(day from candidate_day) <= 7
      else false
    end
    order by candidate_day
  loop
    candidate_at := (candidate + pg_catalog.make_interval(hours => p_local_hour)) at time zone p_timezone;
    if candidate_at > p_after then return candidate_at; end if;
  end loop;

  raise exception 'could not calculate workload reminder' using errcode = '22023';
end;
$function$;

-- private.drive_meeting_folder_name
CREATE OR REPLACE FUNCTION private.drive_meeting_folder_name(p_title text, p_starts_at timestamp with time zone, p_event_id text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select 'Meeting ' || pg_catalog.to_char(p_starts_at at time zone private.record_time_zone(null, (select e.chapter_id from public.member_events e where e.id = p_event_id), null), 'YYYY-MM-DD')
    || ' · ' || pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_title, ''), '[[:cntrl:]/\\]+', ' ', 'g')), 80)
    || ' · ' || pg_catalog.left(pg_catalog.md5(coalesce(p_event_id, '')), 6);
$function$;

-- private.group_time_zones_payload
CREATE OR REPLACE FUNCTION private.group_time_zones_payload(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'released', true,
    'personTimeZone', private.person_time_zone((select auth.uid())),
    'organization', pg_catalog.jsonb_build_object(
      'timeZone', o.time_zone,
      'confirmed', o.time_zone_confirmed_at is not null,
      'confirmedAt', o.time_zone_confirmed_at,
      'canChange', private.has_organization_role(o.id, array['admin'])),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'chapterId', c.id,
          'name', c.name,
          'ownTimeZone', c.time_zone,
          'timeZone', coalesce(c.time_zone, o.time_zone),
          'canChange', private.has_organization_role(o.id, array['admin']) or private.chapter_unit_manageable(c.id))
        order by c.order_index, c.name, c.id)
        from public.chapters c
       where c.organization_id = o.id), '[]'::jsonb),
    'units', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'unitId', u.id,
          'chapterId', u.chapter_id,
          'name', u.name,
          'ownTimeZone', u.time_zone,
          'timeZone', coalesce(u.time_zone, c.time_zone, o.time_zone))
        order by c.order_index, c.name, pg_catalog.lower(u.name), u.id)
        from private.chapter_units u
        join public.chapters c on c.id = u.chapter_id and c.organization_id = o.id
       where u.organization_id = o.id), '[]'::jsonb))
    from public.organizations o
   where o.id = p_organization_id;
$function$;

-- private.member_focus_blocks
CREATE OR REPLACE FUNCTION private.member_focus_blocks(p_user_id uuid, p_kind text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  profile record;
  local_time time;
  in_quiet_hours boolean := false;
  urgent boolean := false;
begin
  select p.dnd_enabled, p.quiet_hours_start, p.quiet_hours_end,
         p.quiet_hours_timezone, p.urgent_notifications_enabled
    into profile
  from public.member_profiles p where p.id = p_user_id;
  if not found then
    return false;
  end if;
  urgent := p_kind in ('deadlines', 'cases')
    and coalesce(profile.urgent_notifications_enabled, true);
  if profile.quiet_hours_start is not null and profile.quiet_hours_end is not null
     and profile.quiet_hours_start <> profile.quiet_hours_end then
    begin
      local_time := (pg_catalog.now() at time zone coalesce(profile.quiet_hours_timezone, private.person_time_zone(p_user_id)))::time;
      in_quiet_hours := case when profile.quiet_hours_start < profile.quiet_hours_end
        then local_time >= profile.quiet_hours_start and local_time < profile.quiet_hours_end
        else local_time >= profile.quiet_hours_start or local_time < profile.quiet_hours_end end;
    exception
      when invalid_parameter_value then
        -- Fail open for delivery if a legacy/corrupt timezone somehow exists.
        -- member_profiles_validate_focus_timezone prevents new invalid values.
        in_quiet_hours := false;
    end;
  end if;
  return (coalesce(profile.dnd_enabled, false) or in_quiet_hours) and not urgent;
end
$function$;

-- private.validate_member_focus_timezone
CREATE OR REPLACE FUNCTION private.validate_member_focus_timezone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- No zone of their own: the person's group's (private.person_time_zone).
  if new.quiet_hours_timezone is null then
    return new;
  end if;
  if exists (
    select 1
    from private.iana_timezone_names zone
    where zone.name = new.quiet_hours_timezone
  ) then
    return new;
  end if;
  if not exists (
    select 1
    from pg_catalog.pg_timezone_names timezone
    where timezone.name = new.quiet_hours_timezone
  ) then
    raise exception 'Unknown IANA timezone: %', new.quiet_hours_timezone
      using errcode = '22023';
  end if;
  return new;
end;
$function$;

-- public.get_event_notification_email
CREATE OR REPLACE FUNCTION public.get_event_notification_email(p_delivery_id uuid, p_attempt integer, p_lease_epoch bigint, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  notice public.member_notifications%rowtype;
  source private.member_notification_event_sources%rowtype;
  ev public.member_events%rowtype;
  recipient_lang text;
  recipient_zone text;
  binding jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  -- Follow the canonical graph-before-row lock order for the private snapshot
  -- update. This also serializes its first presentation with account deletion.
  perform private.lock_case_graph(array[(select user_id from public.member_notification_deliveries
    where id = p_delivery_id)], array[]::uuid[]);
  select notification.* into notice
    from public.member_notification_deliveries delivery
    join public.member_notifications notification on notification.id = delivery.notification_id
      and notification.user_id = delivery.user_id and notification.kind = 'events'
    join public.member_profiles profile on profile.id = delivery.user_id
    join auth.users recipient on recipient.id = delivery.user_id
    join private.notification_controls controls on controls.id and controls.outbound_enabled
    where delivery.id = p_delivery_id and delivery.channel = 'email' and delivery.status = 'sending'
      and p_attempt > 0 and delivery.attempts = p_attempt
      and p_lease_epoch > 0 and delivery.delivery_lease_epoch = p_lease_epoch
      and delivery.updated_at > pg_catalog.statement_timestamp() - interval '15 minutes'
      and delivery.created_at >= pg_catalog.statement_timestamp() - interval '48 hours'
      and recipient.email = p_email and recipient.email_confirmed_at is not null
      and recipient.deleted_at is null
      and (recipient.banned_until is null or recipient.banned_until <= pg_catalog.statement_timestamp())
      and (profile.notification_prefs -> 'events') is distinct from 'false'::jsonb
      and not private.member_focus_blocks(delivery.user_id, 'events');
  if not found then return pg_catalog.jsonb_build_object('status', 'refused'); end if;
  select case when profile.language = 'es' then 'es' else 'en' end,
         coalesce(profile.quiet_hours_timezone, private.person_time_zone(profile.id))
    into recipient_lang, recipient_zone
    from public.member_profiles profile where profile.id = notice.user_id;
  binding := pg_catalog.jsonb_build_object('deliveryId', p_delivery_id, 'attempt', p_attempt,
    'leaseEpoch', p_lease_epoch, 'email', p_email, 'lang', recipient_lang);
  select * into source from private.member_notification_event_sources
    where notification_id = notice.id for update;
  if not found then
    return binding || pg_catalog.jsonb_build_object('status', 'generic');
  end if;
  if source.user_id is distinct from notice.user_id
    or notice.copy_key is distinct from 'event.' || source.source_event_change then
    return pg_catalog.jsonb_build_object('status', 'refused');
  end if;
  select event.* into ev from public.member_events event
    join public.chapters chapter on chapter.id = event.chapter_id
    where event.id = source.source_event_id
      and event.created_at = source.source_event_created_at
      and event.chapter_id = source.source_event_chapter_id
      and chapter.organization_id = source.source_event_organization_id
      and private.member_can_access_event_scope_for_user(notice.user_id,
        event.chapter_id, event.is_public, event.is_public_across_agencies)
      and pg_catalog.isfinite(event.starts_at)
      and pg_catalog.char_length(event.title) between 3 and 120
      and event.title !~ '[[:cntrl:]]'
      -- Do not send a superseded cancellation or a live-event notice after cancellation.
      and (event.cancelled_at is not null) = (source.source_event_change = 'cancelled');
  if not found then return pg_catalog.jsonb_build_object('status', 'refused'); end if;
  -- Freeze the first authorized presentation, not live event or preference
  -- values on every retry. The delivery-only provider key must keep its copy
  -- even after an ambiguous acceptance followed by a title/date/locale edit.
  -- Every earlier access, lease, account and cancellation check still runs.
  if source.email_projection is null then
    if recipient_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names
      where name = recipient_zone) then
      return pg_catalog.jsonb_build_object('status', 'refused');
    end if;
    source.email_projection := pg_catalog.jsonb_build_object('title', ev.title,
      'startsAt', ev.starts_at, 'change', source.source_event_change,
      'lang', recipient_lang, 'timeZone', recipient_zone, 'email', p_email);
    update private.member_notification_event_sources set email_projection = source.email_projection
      where notification_id = notice.id and email_projection is null;
  end if;
  -- A newly confirmed address must not reuse another address's provider key.
  if source.email_projection ->> 'email' is distinct from p_email then
    return pg_catalog.jsonb_build_object('status', 'refused');
  end if;
  return binding || source.email_projection || pg_catalog.jsonb_build_object('status', 'authorized');
end;
end;
$function$;

-- public.create_my_case_reminder
CREATE OR REPLACE FUNCTION public.create_my_case_reminder(p_case_id uuid, p_title text, p_remind_at timestamp with time zone, p_recurrence text DEFAULT 'none'::text)
 RETURNS public.casework_reminders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  case_row public.member_cases%rowtype;
  inserted public.casework_reminders%rowtype;
  v_repeat_on_group_clock boolean;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select c.* into case_row from public.member_cases c where c.id = p_case_id and c.learning_undone_at is null;
  if case_row.id is null or not private.casework_can_read(case_row.id)
     or not private.casework_scope_matches(case_row.id, case_row.organization_id, case_row.chapter_id) then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  v_repeat_on_group_clock := coalesce(p_recurrence, 'none') <> 'none'
    and private.group_time_zones_released(case_row.organization_id);
  insert into public.casework_reminders (case_id, organization_id, chapter_id, owner_user_id, title, remind_at, recurrence,
    recurrence_anchor_at, recurrence_time_zone)
  values (case_row.id, case_row.organization_id, case_row.chapter_id, caller, pg_catalog.btrim(coalesce(p_title, '')),
    p_remind_at, coalesce(p_recurrence, 'none'),
    case when v_repeat_on_group_clock then p_remind_at end,
    case when v_repeat_on_group_clock then private.person_time_zone(caller) end)
  returning * into inserted;
  perform private.learning_casework_journal('casework_reminder_create', case_row.id);
  return inserted;
end;
end;
$function$;

-- public.casework_set_reminder_status
CREATE OR REPLACE FUNCTION public.casework_set_reminder_status(p_reminder_id uuid, p_action text, p_remind_at timestamp with time zone)
 RETURNS public.casework_reminders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare v_row public.casework_reminders%rowtype;
begin
  perform private.casework_require_mfa();
  if p_action not in ('scheduled','snoozed','completed','dismissed') then raise exception 'invalid reminder action' using errcode = '22023'; end if;
  select * into strict v_row from public.casework_reminders where id = p_reminder_id and owner_user_id = (select auth.uid()) for update;
  if p_action = 'snoozed' and p_remind_at is null then raise exception 'snooze time required' using errcode = '22023'; end if;
  update public.casework_reminders set status = p_action,
    remind_at = case when p_action = 'snoozed' then p_remind_at else remind_at end,
    recurrence_anchor_at = case when p_action = 'snoozed' and recurrence <> 'none'
      and private.group_time_zones_released(v_row.organization_id)
      then coalesce(recurrence_anchor_at, v_row.remind_at) else recurrence_anchor_at end,
    recurrence_time_zone = case when p_action = 'snoozed' and recurrence <> 'none'
      and private.group_time_zones_released(v_row.organization_id)
      then coalesce(recurrence_time_zone, private.person_time_zone(v_row.owner_user_id)) else recurrence_time_zone end,
    completed_at = case when p_action in ('completed','dismissed') then pg_catalog.now() else null end,
    updated_at = pg_catalog.now()
  where id = v_row.id returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()), 'reminder_changed', 'reminder', v_row.id, pg_catalog.jsonb_build_object('status', p_action));
  perform private.learning_casework_journal('casework_reminder_status', v_row.case_id);
  return v_row;
end;
end;
$function$;

-- private.learning_undo_casework
CREATE OR REPLACE FUNCTION private.learning_undo_casework(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  t text := pg_catalog.substr(p_entry ->> 'target_table', 8);
  target text := p_entry ->> 'target_id';
  v private.casework_record_versions%rowtype;
  v_row jsonb;
begin
  select r.* into v from private.casework_record_versions r where r.id = (p_entry ->> 'before_ref')::bigint;
  v_row := coalesce(v.new_row, v.old_row);
  if p_mode = 'lock' then
    case t
      when 'casework_step_transitions' then perform 1 from public.casework_step_transitions x where x.id::text = target for update;
      when 'casework_deadlines' then perform 1 from public.casework_deadlines x where x.id::text = target for update;
      when 'casework_deadline_extensions' then perform 1 from public.casework_deadline_extensions x where x.id::text = target for update;
      when 'casework_checklists' then perform 1 from public.casework_checklists x where x.id::text = target for update;
      when 'casework_checklist_items' then perform 1 from public.casework_checklist_items x where x.id::text = target for update;
      when 'casework_reminders' then perform 1 from public.casework_reminders x where x.id::text = target for update;
      when 'casework_intake_drafts' then perform 1 from public.casework_intake_drafts x where x.id::text = target for update;
      when 'casework_strength_analyses' then perform 1 from public.casework_strength_analyses x where x.id::text = target for update;
      else null;
    end case;
    return null;
  elsif p_mode = 'state' then
    return private.learning_casework_row_state(t, target);
  elsif p_mode = 'before' then
    return case when v.old_row is null then null else private.learning_casework_stable(t, v.old_row) end;
  elsif p_mode = 'check' then
    if v.id is null or v.record_table is distinct from t or v.record_id is distinct from target then
      raise exception 'this practice action can no longer be undone' using errcode = '55000';
    end if;
    -- Today's rule of the writer that made the change, per table and
    -- operation: a reminder is its owner's while they can still read the
    -- case; a draft is its writer's while they still hold the drafting role
    -- (and the case it names is in scope); an extension request is its
    -- requester's while they may still request one (the case's member or
    -- staff who can work on it); every other workflow change (steps,
    -- deadlines, decisions, checklists, scores) needs staff who can work on
    -- the case today.
    if not private.mfa_satisfied() or not coalesce(case
         when t = 'casework_reminders' then
           (v_row ->> 'owner_user_id')::uuid = caller and private.casework_can_read((v_row ->> 'case_id')::uuid)
         when t = 'casework_intake_drafts' then
           v.actor = caller
           and private.member_has_chapter_staff_grant(v_row ->> 'chapter_id', array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
           and (v_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v_row ->> 'chapter_id', (v_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
           and (v.old_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.old_row ->> 'chapter_id', (v.old_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
           and (v_row ->> 'case_id' is null or private.casework_staff_can_access((v_row ->> 'case_id')::uuid))
           and (v.old_row ->> 'case_id' is null or private.casework_staff_can_access((v.old_row ->> 'case_id')::uuid))
           and (v_row ->> 'case_id' is null or private.casework_scope_matches((v_row ->> 'case_id')::uuid,
             (v_row ->> 'organization_id')::uuid, v_row ->> 'chapter_id'))
         when v.case_id is null then false
         when t = 'casework_deadline_extensions' and v.op = 'INSERT' then
           v.actor = caller and private.casework_can_read(v.case_id)
           and (private.casework_member_owns(v.case_id) or private.casework_staff_can_access(v.case_id))
         else private.casework_staff_can_access(v.case_id)
       end, false) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Taking away a deadline someone asked to extend would detach the request.
    if v.op = 'INSERT' and t = 'casework_deadlines'
       and exists (select 1 from public.casework_deadline_extensions e where e.deadline_id::text = target) then
      raise exception 'this has changed since your practice action' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if v.op = 'INSERT' then
    if t = 'casework_step_transitions' then
      perform private.learning_reverse_transition((v.new_row ->> 'case_id')::uuid, v.new_row ->> 'to_step', v.new_row ->> 'from_step');
    else
      case t
        when 'casework_deadlines' then delete from public.casework_deadlines x where x.id::text = target;
        when 'casework_deadline_extensions' then delete from public.casework_deadline_extensions x where x.id::text = target;
        when 'casework_checklists' then delete from public.casework_checklists x where x.id::text = target;
        when 'casework_checklist_items' then delete from public.casework_checklist_items x where x.id::text = target;
        when 'casework_reminders' then delete from public.casework_reminders x where x.id::text = target;
        when 'casework_intake_drafts' then delete from public.casework_intake_drafts x where x.id::text = target;
        when 'casework_strength_analyses' then delete from public.casework_strength_analyses x where x.id::text = target;
        else null;
      end case;
    end if;
  elsif v.op = 'UPDATE' then
    case t
        when 'casework_step_transitions' then update public.casework_step_transitions x set (case_id, organization_id, chapter_id, from_step, to_step, outcome, transitioned_by, idempotency_key, created_at, procedure_transaction_id) =
          (select r.case_id, r.organization_id, r.chapter_id, r.from_step, r.to_step, r.outcome, r.transitioned_by, r.idempotency_key, r.created_at, r.procedure_transaction_id from pg_catalog.jsonb_populate_record(null::public.casework_step_transitions, v.old_row) r)
          where x.id::text = target;
        when 'casework_deadlines' then
          perform private.restore_case_deadline_zone('casework_deadlines', target::uuid, v.old_row);
          update public.casework_deadlines x set (case_id, organization_id, chapter_id, kind, label, due_at, status, reminder_at, created_by, created_at, updated_at) =
          (select r.case_id, r.organization_id, r.chapter_id, r.kind, r.label, r.due_at, r.status, r.reminder_at, r.created_by, r.created_at, r.updated_at from pg_catalog.jsonb_populate_record(null::public.casework_deadlines, v.old_row) r)
          where x.id::text = target;
          -- An unused restore never outlives its statement.
          perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
        when 'casework_deadline_extensions' then update public.casework_deadline_extensions x set (deadline_id, organization_id, requested_by, previous_due_at, requested_due_at, reason, status, decided_by, decided_at, decision_note, idempotency_key, created_at) =
          (select r.deadline_id, r.organization_id, r.requested_by, r.previous_due_at, r.requested_due_at, r.reason, r.status, r.decided_by, r.decided_at, r.decision_note, r.idempotency_key, r.created_at from pg_catalog.jsonb_populate_record(null::public.casework_deadline_extensions, v.old_row) r)
          where x.id::text = target;
        when 'casework_checklists' then update public.casework_checklists x set (case_id, organization_id, chapter_id, template_id, step, title, created_by, created_at, completed_at) =
          (select r.case_id, r.organization_id, r.chapter_id, r.template_id, r.step, r.title, r.created_by, r.created_at, r.completed_at from pg_catalog.jsonb_populate_record(null::public.casework_checklists, v.old_row) r)
          where x.id::text = target;
        when 'casework_checklist_items' then update public.casework_checklist_items x set (checklist_id, organization_id, label, position, required, completed_at, completed_by) =
          (select r.checklist_id, r.organization_id, r.label, r.position, r.required, r.completed_at, r.completed_by from pg_catalog.jsonb_populate_record(null::public.casework_checklist_items, v.old_row) r)
          where x.id::text = target;
        when 'casework_reminders' then update public.casework_reminders x set (case_id, organization_id, chapter_id, owner_user_id, title, remind_at, recurrence, status, completed_at, created_at, updated_at, recurrence_anchor_at, recurrence_time_zone) =
          (select r.case_id, r.organization_id, r.chapter_id, r.owner_user_id, r.title, r.remind_at, r.recurrence, r.status, r.completed_at, r.created_at, r.updated_at, r.recurrence_anchor_at, r.recurrence_time_zone from pg_catalog.jsonb_populate_record(null::public.casework_reminders, v.old_row) r)
          where x.id::text = target;
        when 'casework_intake_drafts' then update public.casework_intake_drafts x set (organization_id, chapter_id, owner_user_id, member_user_id, case_id, payload, revision, created_at, updated_at) =
          (select r.organization_id, r.chapter_id, r.owner_user_id, r.member_user_id, r.case_id, r.payload, r.revision, r.created_at, r.updated_at from pg_catalog.jsonb_populate_record(null::public.casework_intake_drafts, v.old_row) r)
          where x.id::text = target;
        when 'casework_strength_analyses' then update public.casework_strength_analyses x set (case_id, organization_id, chapter_id, analyzed_by, inputs, score, band, recommendations, idempotency_key, created_at) =
          (select r.case_id, r.organization_id, r.chapter_id, r.analyzed_by, r.inputs, r.score, r.band, r.recommendations, r.idempotency_key, r.created_at from pg_catalog.jsonb_populate_record(null::public.casework_strength_analyses, v.old_row) r)
          where x.id::text = target;
      else null;
    end case;
  else
    case t
        when 'casework_step_transitions' then insert into public.casework_step_transitions select * from pg_catalog.jsonb_populate_record(null::public.casework_step_transitions, v.old_row);
        when 'casework_deadlines' then
          perform private.restore_case_deadline_zone('casework_deadlines', target::uuid, v.old_row);
          insert into public.casework_deadlines select * from pg_catalog.jsonb_populate_record(null::public.casework_deadlines, v.old_row);
          perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
        when 'casework_deadline_extensions' then insert into public.casework_deadline_extensions select * from pg_catalog.jsonb_populate_record(null::public.casework_deadline_extensions, v.old_row);
        when 'casework_checklists' then insert into public.casework_checklists select * from pg_catalog.jsonb_populate_record(null::public.casework_checklists, v.old_row);
        when 'casework_checklist_items' then insert into public.casework_checklist_items select * from pg_catalog.jsonb_populate_record(null::public.casework_checklist_items, v.old_row);
        when 'casework_reminders' then insert into public.casework_reminders select * from pg_catalog.jsonb_populate_record(null::public.casework_reminders, v.old_row);
        when 'casework_intake_drafts' then insert into public.casework_intake_drafts select * from pg_catalog.jsonb_populate_record(null::public.casework_intake_drafts, v.old_row);
        when 'casework_strength_analyses' then insert into public.casework_strength_analyses select * from pg_catalog.jsonb_populate_record(null::public.casework_strength_analyses, v.old_row);
      else null;
    end case;
  end if;
  return null;
end;
end;
$function$;

-- private.casework_fire_due_reminders
CREATE OR REPLACE FUNCTION private.casework_fire_due_reminders(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reminder public.casework_reminders%rowtype;
  v_now timestamptz;
  v_count integer;
  v_repeat_on_group_clock boolean;
  v_anchor timestamptz;
  v_zone text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_now := pg_catalog.now();
  v_count := 0;
  for v_reminder in
    select r.* from public.casework_reminders r
    where r.status in ('scheduled', 'snoozed')
      and r.remind_at <= v_now
      and (r.last_fired_at is null or r.last_fired_at < r.remind_at)
      and r.created_at >= (select e.delivers_from from private.casework_reminder_delivery_epoch e)
    order by r.remind_at, r.id
    for update of r skip locked
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
  loop
    if private.casework_reminder_owner_can_read(v_reminder.owner_user_id, v_reminder.case_id) then
      perform private.notify_member(v_reminder.owner_user_id, 'casework.reminder.due', '{}'::jsonb, 'cases');
      v_count := v_count + 1;
    end if;
    if v_reminder.recurrence = 'none' then
      update public.casework_reminders
        set last_fired_at = v_now, updated_at = v_now
        where id = v_reminder.id;
    else
      v_repeat_on_group_clock := private.group_time_zones_released(v_reminder.organization_id);
      if v_repeat_on_group_clock then
        v_anchor := coalesce(v_reminder.recurrence_anchor_at, v_reminder.remind_at);
        v_zone := coalesce(
          (select n.name from pg_catalog.pg_timezone_names n where n.name = v_reminder.recurrence_time_zone),
          private.person_time_zone(v_reminder.owner_user_id),
          private.record_time_zone(v_reminder.organization_id, v_reminder.chapter_id, null));
        v_repeat_on_group_clock := v_zone is not null;
      end if;
      update public.casework_reminders
        set last_fired_at = v_now,
          remind_at = case when v_repeat_on_group_clock
            then case when v_anchor > v_now then v_anchor else
              private.casework_reminder_next_group_occurrence(v_anchor, v_reminder.recurrence, v_now, v_zone) end
            else private.casework_reminder_next_occurrence(v_reminder.remind_at, v_reminder.recurrence, v_now) end,
          recurrence_anchor_at = case when v_repeat_on_group_clock then v_anchor else recurrence_anchor_at end,
          recurrence_time_zone = case when v_repeat_on_group_clock then v_zone else recurrence_time_zone end,
          status = 'scheduled',
          updated_at = v_now
        where id = v_reminder.id;
    end if;
  end loop;
  return v_count;
end;
$function$;

-- A workload reminder may be set on any zone the server knows, as a group's
-- zone may (private.time_zone_region_known), not only ten.
alter table private.workload_reminder_preferences
  drop constraint workload_reminder_preferences_timezone_check;
alter table private.workload_reminder_preferences
  add constraint workload_reminder_preferences_timezone_check check (private.time_zone_region_known(timezone));

-- Quiet hours: an empty zone is the person's own (private.person_time_zone).
-- A new profile starts empty; every existing profile keeps the zone it holds.
alter table public.member_profiles alter column quiet_hours_timezone drop default;
alter table public.member_profiles alter column quiet_hours_timezone drop not null;
comment on column public.member_profiles.quiet_hours_timezone is
  'The zone quiet hours are read on. Empty means the person''s own zone, their group''s (private.person_time_zone; REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122); a zone the person chose is kept.';

-- Reviewed call-graph change (account lifecycle inventory): the restated
-- functions keep their receipts, refreshed to the new definitions, and the new
-- person-zone helper and reminder step take their own (a no-op for a function
-- not on the reviewed surface).
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name in ('public', 'private')
   and pg_catalog.split_part(s.object_name, '(', 1) in ('person_time_zone', 'group_time_zones_payload', 'casework_reminder_next_group_occurrence',
     'add_appointment_blackout', 'get_steward_appointments_without_place_legacy', 'get_appointment_slots',
     'set_appointment_schedule', 'set_appointment_windows',
     'submit_workload_log', 'validate_workload_values',
     'get_workload_reminder_preferences', 'next_workload_reminder_at', 'drive_meeting_folder_name',
     'validate_member_focus_timezone', 'get_event_notification_email', 'member_focus_blocks',
     'casework_fire_due_reminders', 'create_my_case_reminder', 'casework_set_reminder_status', 'learning_undo_casework')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
-- Grants restated as they stand (create or replace kept them).
revoke all on function public.add_appointment_blackout(date, date) from public, anon, authenticated;
grant execute on function public.add_appointment_blackout(date, date) to authenticated;
revoke all on function public.get_appointment_slots(text, integer, date, date, uuid) from public, anon, authenticated;
grant execute on function public.get_appointment_slots(text, integer, date, date, uuid) to authenticated;
revoke all on function public.set_appointment_schedule(text, integer, integer, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.set_appointment_schedule(text, integer, integer, integer, integer, boolean) to authenticated;
revoke all on function public.set_appointment_windows(jsonb) from public, anon, authenticated;
grant execute on function public.set_appointment_windows(jsonb) to authenticated;
revoke all on function public.get_workload_reminder_preferences() from public, anon, authenticated;
grant execute on function public.get_workload_reminder_preferences() to authenticated;

commit;

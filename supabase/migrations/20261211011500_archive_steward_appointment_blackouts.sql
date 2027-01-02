-- #11120: keep blocked date ranges recoverable by the steward who made them.
begin;

set local lock_timeout = '5s';

alter table public.member_appointment_blackouts add column archived_at timestamptz;
create index member_appointment_blackouts_archive_idx on public.member_appointment_blackouts
  (steward_id, archived_at desc, id desc) where archived_at is not null;

alter policy member_appointment_blackouts_select_own on public.member_appointment_blackouts
  using ((select auth.uid()) = steward_id and archived_at is null);
comment on policy member_appointment_blackouts_select_own on public.member_appointment_blackouts is
  'Only the steward may read their active ranges directly; the archive requires the steward archive RPC.';

-- The slot engine reads the booking schedule's zone. Use the same zone for
-- presentation and mutations; an unscheduled steward uses their own zone,
-- exactly as add_appointment_blackout and the steward desk read it since
-- 20261205190813 (quiet hours and person zones).
create function private.current_appointment_booking_zone()
returns text language sql stable set search_path = ''
as $function$
  select coalesce(
    (select s.timezone from public.member_appointment_schedules s where s.steward_id = (select auth.uid())),
    private.person_time_zone((select auth.uid()))
  );
$function$;
revoke all on function private.current_appointment_booking_zone() from public, anon, authenticated, service_role;

-- Exclude archived ranges without changing the slot engine's clock.
CREATE OR REPLACE FUNCTION private.appointment_slots_for(p_steward uuid, p_duration integer, p_from date, p_to date)
 RETURNS TABLE(slot_start timestamp with time zone, slot_end timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with sched as (
    select s.steward_id, s.timezone, s.min_notice_minutes,
           s.buffer_before_minutes, s.buffer_after_minutes, s.max_per_day, s.starts_on
    from public.member_appointment_schedules s
    where s.steward_id = p_steward and s.accepting
  ),
  candidate as (
    select
      ((d.slot_date::timestamp + pg_catalog.make_interval(mins => gs.m))
         at time zone sc.timezone) as slot_start,
      d.slot_date,
      gs.m as slot_minute,
      sc.steward_id, sc.timezone, sc.min_notice_minutes,
      sc.buffer_before_minutes, sc.buffer_after_minutes, sc.max_per_day
    from sched sc
    join public.member_appointment_windows w on w.steward_id = sc.steward_id
    join lateral (
      select gd::date as slot_date
      from pg_catalog.generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') gd
    ) d on pg_catalog.date_part('dow', d.slot_date)::int = w.weekday
      -- REQ-UNIONGROUND-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
      -- booking hours that start on a later date offer no earlier slot.
      and (sc.starts_on is null or d.slot_date >= sc.starts_on)
    cross join lateral pg_catalog.generate_series(
      w.start_minute::int, w.end_minute::int - p_duration, 15) gs(m)
  )
  select c.slot_start,
         c.slot_start + pg_catalog.make_interval(mins => p_duration) as slot_end
  from candidate c
  where c.slot_start >= now() + pg_catalog.make_interval(mins => c.min_notice_minutes)
    -- DST spring-forward guard (sol review HIGH): a wall time that does not
    -- exist on this date (02:30 on the jump day) normalizes forward when
    -- converted, landing OUTSIDE the declared window. A real wall time
    -- round-trips exactly; a normalized one does not — so demand the
    -- round-trip.
    and (c.slot_start at time zone c.timezone)
        = (c.slot_date::timestamp + pg_catalog.make_interval(mins => c.slot_minute))
    and not exists (
      select 1 from public.member_appointment_blackouts b
      where b.steward_id = c.steward_id and b.archived_at is null
        and c.slot_date between b.start_date and b.end_date)
    and not exists (
      select 1 from public.member_appointments a
      where a.steward_id = c.steward_id and a.status = 'confirmed'
        and tstzrange(
              a.starts_at - pg_catalog.make_interval(mins => c.buffer_before_minutes),
              a.ends_at + pg_catalog.make_interval(mins => c.buffer_after_minutes))
            && tstzrange(c.slot_start,
                         c.slot_start + pg_catalog.make_interval(mins => p_duration)))
    and not exists (
      select 1 from public.member_calendar_busy z
      where z.steward_id = c.steward_id
        and tstzrange(z.starts_at, z.ends_at)
            && tstzrange(c.slot_start,
                         c.slot_start + pg_catalog.make_interval(mins => p_duration)))
    and (
      select pg_catalog.count(*) from public.member_appointments a2
      where a2.steward_id = c.steward_id and a2.status = 'confirmed'
        and (a2.starts_at at time zone c.timezone)::date = c.slot_date
    ) < c.max_per_day
  order by 1
$function$;

CREATE OR REPLACE FUNCTION public.get_steward_appointments_without_place_legacy()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  blackout_day date;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  blackout_day := private.local_day(private.current_appointment_booking_zone());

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
      where b.steward_id = caller and b.archived_at is null and b.end_date >= blackout_day), '[]'::jsonb),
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
  blackout_day date;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member_appointments:' || caller::text, 0));
  blackout_day := private.local_day(private.current_appointment_booking_zone());
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date
     or p_end_date < blackout_day or p_end_date - p_start_date > 370 then
    raise exception 'blackout dates are out of range' using errcode = '22023';
  end if;
  if (select pg_catalog.count(*) from public.member_appointment_blackouts b
      where b.steward_id = caller and b.archived_at is null and b.end_date >= blackout_day) >= 60 then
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

create function public.archive_appointment_blackout(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  caller uuid;
  changed uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member_appointments:' || caller::text, 0));
  update public.member_appointment_blackouts b
  set archived_at = coalesce(b.archived_at, pg_catalog.now())
  where b.id = p_id and b.steward_id = caller
  returning b.id into changed;
  if not found then
    raise exception 'blackout unavailable' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object('id', changed, 'archived', true);
end;
$function$;

-- A stale web build still gets its old receipt, without destroying the row.
create or replace function public.remove_appointment_blackout(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (select auth.uid()) is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward authentication required' using errcode = '42501';
  end if;
  perform public.archive_appointment_blackout(p_id);
  return pg_catalog.jsonb_build_object('id', p_id, 'removed', true);
end;
$function$;

create function public.list_archived_appointment_blackouts(
  p_before timestamptz default null, p_before_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward authentication required' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  return (
    with page as materialized (
      select b.id, b.start_date, b.end_date, b.archived_at
      from public.member_appointment_blackouts b
      where b.steward_id = caller and b.archived_at is not null
        and (p_before is null or (b.archived_at, b.id) < (p_before, p_before_id))
      order by b.archived_at desc, b.id desc limit 26
    ), visible as (
      select * from page order by archived_at desc, id desc limit 25
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', v.id, 'startDate', v.start_date, 'endDate', v.end_date) order by v.archived_at desc, v.id desc)
        from visible v), '[]'::jsonb),
      'next', case when (select pg_catalog.count(*) from page) > 25 then (
        select pg_catalog.jsonb_build_object('archivedAt', v.archived_at, 'id', v.id)
        from visible v order by v.archived_at, v.id limit 1
      ) end
    )
  );
end;
$function$;

create function public.restore_appointment_blackout(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  caller uuid;
  item public.member_appointment_blackouts%rowtype;
  zone text;
  today date;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward authentication required' using errcode = '42501';
  end if;
  -- Same per-steward lock as booking, rescheduling and reassignment.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member_appointments:' || caller::text, 0));
  select * into item from public.member_appointment_blackouts b
  where b.id = p_id and b.steward_id = caller for update;
  if not found then
    raise exception 'blackout unavailable' using errcode = '22023';
  end if;
  if item.archived_at is null then
    return pg_catalog.jsonb_build_object('id', p_id, 'restored', true);
  end if;
  zone := private.current_appointment_booking_zone();
  today := private.local_day(zone);
  if item.end_date < today then
    raise exception 'cannot restore past blocked dates' using errcode = '22008';
  end if;
  if (select pg_catalog.count(*) from public.member_appointment_blackouts b
      where b.steward_id = caller and b.archived_at is null and b.end_date >= today) >= 60 then
    raise exception 'too many blackout spans' using errcode = '54000';
  end if;
  if exists (
    select 1 from public.member_appointments a
    where a.steward_id = caller and a.status = 'confirmed' and a.ends_at > pg_catalog.now()
      and a.starts_at < private.local_day_start(zone, item.end_date + 1)
      and a.ends_at > private.local_day_start(zone, item.start_date)
  ) then
    raise exception 'a confirmed appointment already uses the archived dates' using errcode = '23P01';
  end if;
  update public.member_appointment_blackouts b set archived_at = null
  where b.id = p_id and b.steward_id = caller;
  return pg_catalog.jsonb_build_object('id', p_id, 'restored', true);
end;
$function$;

revoke all on function public.archive_appointment_blackout(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_appointment_blackouts(timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_appointment_blackout(uuid) from public, anon, authenticated, service_role;
grant execute on function public.archive_appointment_blackout(uuid) to authenticated;
grant execute on function public.list_archived_appointment_blackouts(timestamptz, uuid) to authenticated;
grant execute on function public.restore_appointment_blackout(uuid) to authenticated;

commit;

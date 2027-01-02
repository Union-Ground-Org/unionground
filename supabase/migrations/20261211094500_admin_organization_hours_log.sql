-- Migration stamp assigned by the maintainers: 20261211094500.
-- REQ-UNIONGROUND-ADMIN-ORGANIZATION-WORK-HOURS-LOG-20261209 (#13641), the database and
-- website part.
--
-- The owner asked on December 9, 2026 for the people he adds to the Union Ground admin
-- organization (the one organization with kind 'platform') to log their work hours, with
-- the hours collected by the system and shown in his admin dashboard. His picks of
-- December 10: a Start and Stop timer, with
-- hours typed by hand for a day the timer missed; the person corrects their own entry at
-- any time and every change is kept in a history he can see; his dashboard shows weekly
-- totals per person, each person's entries on a tap, and a download for the week; the
-- website first, the phone apps in a second pull request.
--
-- These are the person's own self-recorded hours. Nothing here is payroll, wages or proof
-- of employment, and nothing names a union: the admin organization stays outside union
-- discovery, directories, analytics and exports (tenancy contract, "Internal platform
-- organization"). Only the person and a stepped-up platform operator read them.
--
-- private.platform_work_sessions: one row per entry. A timer entry has a start and, once
-- stopped, an end (at most one running timer per person); a typed entry has a day and its
-- minutes. A removed entry keeps its row with removed_at set, so the history stays whole.
-- private.platform_work_session_changes: every start, stop, typed entry, correction and
-- removal, with the entry before and after.
--
-- Functions, each for an active member of the active admin organization with MFA:
--   get_my_work_hours(week)            the person's running timer, today's and the week's
--                                      minutes and the week's entries (a person who is
--                                      not in the admin organization gets member false);
--   start_my_work_timer(note)          starts the timer, or answers the one running;
--   stop_my_work_timer(entry)          stops it now;
--   add_my_work_hours(day, minutes, request, note)
--                                      types hours for a day up to today; a repeat of the
--                                      same request key answers with the entry it made;
--   correct_my_work_timer(entry, revision, start, end)
--   correct_my_typed_hours(entry, revision, day, minutes)
--   remove_my_work_entry(entry, revision)
-- and for a platform operator with an MFA step-up only (the sign-in accounts read's
-- check, private.platform_setting_release_caller):
--   get_operator_platform_work_hours(week)
--                                      each person's minutes in a week, their entries and
--                                      the history of every change.
-- Days and weeks (Monday to Sunday) are counted in the admin organization's time zone
-- (private.group_time_zone), each starting at the first instant of its calendar date
-- (private.local_day_start). A membership of the admin organization that stops being
-- active stops that person's running timer (private.platform_work_close_on_membership_end).
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.platform_work_sessions (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entered_as text not null constraint platform_work_sessions_entered_as check (entered_as in ('timer', 'typed')),
  work_day date not null,
  started_at timestamptz,
  ended_at timestamptz,
  typed_minutes integer,
  note text constraint platform_work_sessions_note check (
    note is null or (pg_catalog.char_length(note) between 1 and 500 and note !~ '[[:cntrl:]]')),
  removed_at timestamptz,
  -- The key of one typed-hours submission (#13984 round 1): a repeat of it answers with
  -- the entry it made instead of adding the hours again.
  request_id uuid,
  revision integer not null default 1,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint platform_work_sessions_shape check (
    (entered_as = 'timer' and started_at is not null and typed_minutes is null
      and (ended_at is null or ended_at > started_at))
    or (entered_as = 'typed' and started_at is null and ended_at is null
      and typed_minutes between 1 and 1440)),
  constraint platform_work_sessions_request check (request_id is null or entered_as = 'typed')
);
create unique index platform_work_sessions_one_running on private.platform_work_sessions(user_id)
  where entered_as = 'timer' and ended_at is null and removed_at is null;
create unique index platform_work_sessions_request_once on private.platform_work_sessions(user_id, request_id)
  where request_id is not null;
create index platform_work_sessions_user_day_idx on private.platform_work_sessions(user_id, work_day);
create index platform_work_sessions_org_day_idx on private.platform_work_sessions(organization_id, work_day);
alter table private.platform_work_sessions enable row level security;
alter table private.platform_work_sessions force row level security;
revoke all on table private.platform_work_sessions from public, anon, authenticated, service_role;
comment on table private.platform_work_sessions is
  '#13641: the hours a person in the Union Ground admin organization logged for themselves, one row per timer or typed entry. Self-recorded; not payroll. Written only through the hours log functions; read by the person and a stepped-up platform operator.';

create table private.platform_work_session_changes (
  id uuid primary key default extensions.gen_random_uuid(),
  session_id uuid not null references private.platform_work_sessions(id) on delete cascade,
  change text not null constraint platform_work_session_changes_change check (
    change in ('started', 'stopped', 'typed', 'corrected', 'removed')),
  before jsonb,
  after jsonb not null,
  changed_at timestamptz not null default pg_catalog.now()
);
create index platform_work_session_changes_session_idx on private.platform_work_session_changes(session_id, changed_at);
alter table private.platform_work_session_changes enable row level security;
alter table private.platform_work_session_changes force row level security;
revoke all on table private.platform_work_session_changes from public, anon, authenticated, service_role;
comment on table private.platform_work_session_changes is
  '#13641: every start, stop, typed entry, correction and removal of an hours log entry, with the entry before and after. Read by the person''s operator in the hours panel.';

create trigger a00_case_graph_lock before insert or update or delete on private.platform_work_sessions
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.platform_work_sessions
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.platform_work_session_changes
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.platform_work_session_changes
for each row execute function private.lock_case_graph_row_keys('', '');

-- The admin organization the caller is an active member of, or null.
create function private.platform_work_organization(p_user uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select o.id
  from public.organizations o
  join public.organization_memberships m on m.organization_id = o.id
  where o.kind = 'platform' and o.status = 'active'
    and m.user_id = p_user and m.status = 'active' and m.revoked_at is null
  order by o.created_at, o.id
  limit 1;
$function$;
revoke all on function private.platform_work_organization(uuid) from public, anon, authenticated, service_role;

-- A writer's caller: signed in, MFA, a full session, and an active member of the admin
-- organization. Returns that organization.
create function private.platform_work_writer()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
begin
  if (select auth.uid()) is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.platform_work_organization((select auth.uid()));
  if org is null then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  return org;
end;
$function$;
revoke all on function private.platform_work_writer() from public, anon, authenticated, service_role;

-- One entry as the reads and the history give it.
create function private.platform_work_entry(p_row private.platform_work_sessions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'id', p_row.id,
    'enteredAs', p_row.entered_as,
    'workDay', p_row.work_day,
    'startedAt', p_row.started_at,
    'endedAt', p_row.ended_at,
    'minutes', case
      when p_row.entered_as = 'typed' then p_row.typed_minutes
      else pg_catalog.floor(pg_catalog.date_part('epoch', coalesce(p_row.ended_at, pg_catalog.now()) - p_row.started_at) / 60)::integer
    end,
    'note', p_row.note,
    'removedAt', p_row.removed_at,
    'revision', p_row.revision);
$function$;
revoke all on function private.platform_work_entry(private.platform_work_sessions) from public, anon, authenticated, service_role;

-- A person's minutes in [p_from, p_to): timer entries clipped to the window (a running
-- timer counts up to now) and typed entries whose day falls in [p_day_from, p_day_to).
create function private.platform_work_minutes(p_user uuid, p_org uuid, p_from timestamptz, p_to timestamptz, p_day_from date, p_day_to date)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select (coalesce((
      select pg_catalog.floor(pg_catalog.sum(greatest(0::numeric, pg_catalog.date_part('epoch',
        least(coalesce(s.ended_at, pg_catalog.now()), p_to) - greatest(s.started_at, p_from))::numeric)) / 60)
      from private.platform_work_sessions s
      where s.user_id = p_user and s.organization_id = p_org and s.entered_as = 'timer' and s.removed_at is null
        and s.started_at < p_to and coalesce(s.ended_at, pg_catalog.now()) > p_from), 0)
    + coalesce((
      select pg_catalog.sum(s.typed_minutes)
      from private.platform_work_sessions s
      where s.user_id = p_user and s.organization_id = p_org and s.entered_as = 'typed' and s.removed_at is null
        and s.work_day >= p_day_from and s.work_day < p_day_to), 0))::integer;
$function$;
revoke all on function private.platform_work_minutes(uuid, uuid, timestamptz, timestamptz, date, date) from public, anon, authenticated, service_role;

-- The organization's zone, today, and the Monday-to-Sunday week that holds a day (this
-- week when null), with the matching instants. Each boundary is the first instant of its
-- date, so a midnight that repeats counts from its first occurrence.
create function private.platform_work_window(p_org uuid, p_day date default null)
returns table (time_zone text, today date, week_start date, day_from timestamptz, day_to timestamptz,
  week_from timestamptz, week_to timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  zone text := private.group_time_zone(p_org, null, null);
  local_today date;
  monday date;
begin
  local_today := (pg_catalog.now() at time zone zone)::date;
  monday := pg_catalog.date_trunc('week', coalesce(p_day, local_today)::timestamp)::date;
  return query select zone, local_today, monday,
    private.local_day_start(zone, local_today), private.local_day_start(zone, local_today + 1),
    private.local_day_start(zone, monday), private.local_day_start(zone, monday + 7);
end;
$function$;
revoke all on function private.platform_work_window(uuid, date) from public, anon, authenticated, service_role;

-- What the person's own hours card reads for a week.
create function private.platform_work_summary(p_user uuid, p_org uuid, p_week date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  w record;
  running private.platform_work_sessions%rowtype;
begin
  select * into w from private.platform_work_window(p_org, p_week);
  select * into running from private.platform_work_sessions s
  where s.user_id = p_user and s.entered_as = 'timer' and s.ended_at is null and s.removed_at is null;
  return pg_catalog.jsonb_build_object(
    'member', true,
    'timeZone', w.time_zone,
    'today', w.today,
    'weekStart', w.week_start,
    'running', case when running.id is null then null else private.platform_work_entry(running) end,
    'todayMinutes', private.platform_work_minutes(p_user, p_org, w.day_from, w.day_to, w.today, w.today + 1),
    'weekMinutes', private.platform_work_minutes(p_user, p_org, w.week_from, w.week_to, w.week_start, w.week_start + 7),
    'entries', coalesce((select pg_catalog.jsonb_agg(private.platform_work_entry(s)
        || pg_catalog.jsonb_build_object('edited', exists (
          select 1 from private.platform_work_session_changes c where c.session_id = s.id and c.change = 'corrected'))
        order by coalesce(s.started_at, s.work_day::timestamp at time zone w.time_zone) desc, s.id)
      from private.platform_work_sessions s
      where s.user_id = p_user and s.organization_id = p_org and s.removed_at is null
        and ((s.entered_as = 'typed' and s.work_day >= w.week_start and s.work_day < w.week_start + 7)
          or (s.entered_as = 'timer' and s.started_at < w.week_to and coalesce(s.ended_at, pg_catalog.now()) > w.week_from))),
      '[]'::jsonb));
end;
$function$;
revoke all on function private.platform_work_summary(uuid, uuid, date) from public, anon, authenticated, service_role;

-- A note as stored: trimmed, null when empty; 22023 when too long or holding control
-- characters.
create function private.platform_work_note(p_note text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  clean text := nullif(pg_catalog.btrim(p_note), '');
begin
  if clean is not null and (pg_catalog.char_length(clean) > 500 or clean ~ '[[:cntrl:]]') then
    raise exception 'note invalid' using errcode = '22023';
  end if;
  return clean;
end;
$function$;
revoke all on function private.platform_work_note(text) from public, anon, authenticated, service_role;

-- No two timer entries of a person overlap.
create function private.platform_work_overlaps(p_user uuid, p_session uuid, p_from timestamptz, p_to timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (select 1 from private.platform_work_sessions other
    where other.user_id = p_user and other.id is distinct from p_session
      and other.entered_as = 'timer' and other.removed_at is null
      and other.started_at < coalesce(p_to, 'infinity'::timestamptz)
      and coalesce(other.ended_at, pg_catalog.now()) > p_from);
$function$;
revoke all on function private.platform_work_overlaps(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- #13984 round 1: a person whose admin organization membership stops being active can no
-- longer stop their own timer, so the membership's end stops it, kept in the history as a
-- stop. An account being deleted takes its hours log with it, so nothing is stopped then.
create function private.platform_work_close_on_membership_end()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  row_before private.platform_work_sessions%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  if old.status is distinct from 'active' or old.revoked_at is not null then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.status = 'active' and new.revoked_at is null
     and new.organization_id = old.organization_id and new.user_id = old.user_id then
    return null;
  end if;
  if not exists (select 1 from public.organizations o where o.id = old.organization_id and o.kind = 'platform')
     or not exists (select 1 from auth.users u where u.id = old.user_id) then
    return null;
  end if;
  select * into row_before from private.platform_work_sessions s
  where s.user_id = old.user_id and s.organization_id = old.organization_id
    and s.entered_as = 'timer' and s.ended_at is null and s.removed_at is null
  for update;
  if found then
    update private.platform_work_sessions
    set ended_at = greatest(pg_catalog.now(), started_at + interval '1 second'),
        revision = revision + 1, updated_at = pg_catalog.now()
    where id = row_before.id;
    insert into private.platform_work_session_changes (session_id, change, before, after)
    select s.id, 'stopped', private.platform_work_entry(row_before), private.platform_work_entry(s)
    from private.platform_work_sessions s where s.id = row_before.id;
  end if;
  return null;
end;
$function$;
revoke all on function private.platform_work_close_on_membership_end() from public, anon, authenticated, service_role;
create trigger platform_work_close_on_membership_end after update or delete on public.organization_memberships
for each row execute function private.platform_work_close_on_membership_end();

create function public.get_my_work_hours(p_week_start date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- Whether the caller is in the admin organization is their own fact; anyone else
  -- learns only that the hours log is not theirs.
  org := private.platform_work_organization(caller);
  if org is null then
    return pg_catalog.jsonb_build_object('member', false);
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  return private.platform_work_summary(caller, org, p_week_start);
end;
$function$;

create function public.start_my_work_timer(p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  clean_note text;
  created uuid;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  org := private.platform_work_writer();
  clean_note := private.platform_work_note(p_note);
  if not exists (select 1 from private.platform_work_sessions s
      where s.user_id = caller and s.entered_as = 'timer' and s.ended_at is null and s.removed_at is null) then
    if private.platform_work_overlaps(caller, null, pg_catalog.now(), null) then
      raise exception 'hours overlap another entry' using errcode = '22023';
    end if;
    insert into private.platform_work_sessions (user_id, organization_id, entered_as, work_day, started_at, note)
    values (caller, org, 'timer',
      (pg_catalog.now() at time zone private.group_time_zone(org, null, null))::date, pg_catalog.now(), clean_note)
    returning id into created;
    insert into private.platform_work_session_changes (session_id, change, before, after)
    select s.id, 'started', null, private.platform_work_entry(s)
    from private.platform_work_sessions s where s.id = created;
  end if;
  return private.platform_work_summary(caller, org, null);
end;
end;
$function$;

create function public.stop_my_work_timer(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  row_before private.platform_work_sessions%rowtype;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  org := private.platform_work_writer();
  select * into row_before from private.platform_work_sessions s
  where s.id = p_session_id and s.user_id = caller and s.organization_id = org and s.removed_at is null
  for update;
  if not found or row_before.entered_as <> 'timer' then
    raise exception 'hours entry not found' using errcode = 'P0002';
  end if;
  if row_before.ended_at is null then
    update private.platform_work_sessions
    set ended_at = greatest(pg_catalog.now(), started_at + interval '1 second'),
        revision = revision + 1, updated_at = pg_catalog.now()
    where id = row_before.id;
    insert into private.platform_work_session_changes (session_id, change, before, after)
    select s.id, 'stopped', private.platform_work_entry(row_before), private.platform_work_entry(s)
    from private.platform_work_sessions s where s.id = row_before.id;
  end if;
  return private.platform_work_summary(caller, org, null);
end;
end;
$function$;

create function public.add_my_work_hours(p_work_day date, p_minutes integer, p_request_id uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  clean_note text;
  created uuid;
  earlier private.platform_work_sessions%rowtype;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  org := private.platform_work_writer();
  if p_request_id is null then
    raise exception 'a request key is required' using errcode = '22023';
  end if;
  -- A repeat of a submission that already went through answers with what it made.
  select * into earlier from private.platform_work_sessions s
  where s.user_id = caller and s.request_id = p_request_id;
  if found then
    return private.platform_work_summary(caller, org, earlier.work_day);
  end if;
  if p_work_day is null or p_work_day < date '2026-01-01'
     or p_work_day > (pg_catalog.now() at time zone private.group_time_zone(org, null, null))::date then
    raise exception 'the day must be today or earlier' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes not between 1 and 1440 then
    raise exception 'minutes must be from 1 to 1440' using errcode = '22023';
  end if;
  clean_note := private.platform_work_note(p_note);
  insert into private.platform_work_sessions (user_id, organization_id, entered_as, work_day, typed_minutes, note, request_id)
  values (caller, org, 'typed', p_work_day, p_minutes, clean_note, p_request_id)
  returning id into created;
  insert into private.platform_work_session_changes (session_id, change, before, after)
  select s.id, 'typed', null, private.platform_work_entry(s)
  from private.platform_work_sessions s where s.id = created;
  return private.platform_work_summary(caller, org, p_work_day);
end;
end;
$function$;

create function public.correct_my_work_timer(p_session_id uuid, p_expected_revision integer, p_started_at timestamptz, p_ended_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  row_before private.platform_work_sessions%rowtype;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  org := private.platform_work_writer();
  select * into row_before from private.platform_work_sessions s
  where s.id = p_session_id and s.user_id = caller and s.organization_id = org and s.removed_at is null
  for update;
  if not found or row_before.entered_as <> 'timer' then
    raise exception 'hours entry not found' using errcode = 'P0002';
  end if;
  if p_expected_revision is distinct from row_before.revision then
    raise exception 'hours entry changed' using errcode = 'PT409';
  end if;
  -- A running timer keeps running: only its start can change.
  if p_started_at is null or p_started_at < timestamptz '2026-01-01 00:00:00+00' or p_started_at > pg_catalog.now()
     or (row_before.ended_at is null and p_ended_at is not null)
     or (row_before.ended_at is not null and (p_ended_at is null or p_ended_at <= p_started_at or p_ended_at > pg_catalog.now()))
     or coalesce(p_ended_at, pg_catalog.now()) - p_started_at > interval '24 hours' then
    raise exception 'the start must come before the end, neither in the future, at most 24 hours apart' using errcode = '22023';
  end if;
  if private.platform_work_overlaps(caller, row_before.id, p_started_at, p_ended_at) then
    raise exception 'hours overlap another entry' using errcode = '22023';
  end if;
  if p_started_at is distinct from row_before.started_at or p_ended_at is distinct from row_before.ended_at then
    update private.platform_work_sessions
    set started_at = p_started_at, ended_at = p_ended_at,
        work_day = (p_started_at at time zone private.group_time_zone(org, null, null))::date,
        revision = revision + 1, updated_at = pg_catalog.now()
    where id = row_before.id;
    insert into private.platform_work_session_changes (session_id, change, before, after)
    select s.id, 'corrected', private.platform_work_entry(row_before), private.platform_work_entry(s)
    from private.platform_work_sessions s where s.id = row_before.id;
  end if;
  return private.platform_work_summary(caller, org, (p_started_at at time zone private.group_time_zone(org, null, null))::date);
end;
end;
$function$;

create function public.correct_my_typed_hours(p_session_id uuid, p_expected_revision integer, p_work_day date, p_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  row_before private.platform_work_sessions%rowtype;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  org := private.platform_work_writer();
  select * into row_before from private.platform_work_sessions s
  where s.id = p_session_id and s.user_id = caller and s.organization_id = org and s.removed_at is null
  for update;
  if not found or row_before.entered_as <> 'typed' then
    raise exception 'hours entry not found' using errcode = 'P0002';
  end if;
  if p_expected_revision is distinct from row_before.revision then
    raise exception 'hours entry changed' using errcode = 'PT409';
  end if;
  if p_work_day is null or p_work_day < date '2026-01-01'
     or p_work_day > (pg_catalog.now() at time zone private.group_time_zone(org, null, null))::date then
    raise exception 'the day must be today or earlier' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes not between 1 and 1440 then
    raise exception 'minutes must be from 1 to 1440' using errcode = '22023';
  end if;
  if p_work_day is distinct from row_before.work_day or p_minutes is distinct from row_before.typed_minutes then
    update private.platform_work_sessions
    set work_day = p_work_day, typed_minutes = p_minutes, revision = revision + 1, updated_at = pg_catalog.now()
    where id = row_before.id;
    insert into private.platform_work_session_changes (session_id, change, before, after)
    select s.id, 'corrected', private.platform_work_entry(row_before), private.platform_work_entry(s)
    from private.platform_work_sessions s where s.id = row_before.id;
  end if;
  return private.platform_work_summary(caller, org, p_work_day);
end;
end;
$function$;

create function public.remove_my_work_entry(p_session_id uuid, p_expected_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  row_before private.platform_work_sessions%rowtype;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'admin organization member required' using errcode = '42501';
  end if;
  org := private.platform_work_writer();
  select * into row_before from private.platform_work_sessions s
  where s.id = p_session_id and s.user_id = caller and s.organization_id = org and s.removed_at is null
  for update;
  if not found then
    raise exception 'hours entry not found' using errcode = 'P0002';
  end if;
  if p_expected_revision is distinct from row_before.revision then
    raise exception 'hours entry changed' using errcode = 'PT409';
  end if;
  -- A running timer is stopped as it is removed, so no running entry is left behind.
  update private.platform_work_sessions
  set removed_at = pg_catalog.now(),
      ended_at = case when entered_as = 'timer' and ended_at is null
        then greatest(pg_catalog.now(), started_at + interval '1 second') else ended_at end,
      revision = revision + 1, updated_at = pg_catalog.now()
  where id = row_before.id;
  insert into private.platform_work_session_changes (session_id, change, before, after)
  select s.id, 'removed', private.platform_work_entry(row_before), private.platform_work_entry(s)
  from private.platform_work_sessions s where s.id = row_before.id;
  return private.platform_work_summary(caller, org, row_before.work_day);
end;
end;
$function$;

create function public.get_operator_platform_work_hours(p_week_start date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
  w record;
begin
  -- A browser session only: the owner route has the command line.
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  select o.id into org from public.organizations o where o.kind = 'platform' order by o.created_at, o.id limit 1;
  if org is null then
    return pg_catalog.jsonb_build_object('organization', false, 'people', '[]'::jsonb);
  end if;
  select * into w from private.platform_work_window(org, p_week_start);
  return pg_catalog.jsonb_build_object(
    'organization', true,
    'now', pg_catalog.now(),
    'timeZone', w.time_zone,
    'today', w.today,
    'weekStart', w.week_start,
    'people', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'userId', p.user_id,
          'name', nullif(pg_catalog.btrim(coalesce(mp.full_name, '')), ''),
          'member', p.member,
          'minutes', private.platform_work_minutes(p.user_id, org, w.week_from, w.week_to, w.week_start, w.week_start + 7),
          'entries', coalesce((select pg_catalog.jsonb_agg(private.platform_work_entry(s)
              order by coalesce(s.started_at, s.work_day::timestamp at time zone w.time_zone), s.id)
            from private.platform_work_sessions s
            where s.user_id = p.user_id and s.organization_id = org
              and ((s.entered_as = 'typed' and s.work_day >= w.week_start and s.work_day < w.week_start + 7)
                or (s.entered_as = 'timer' and s.started_at < w.week_to and coalesce(s.ended_at, pg_catalog.now()) > w.week_from))),
            '[]'::jsonb),
          'changes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'entryId', c.session_id, 'change', c.change, 'before', c.before, 'after', c.after, 'changedAt', c.changed_at)
              order by c.changed_at, c.id)
            from private.platform_work_session_changes c
            join private.platform_work_sessions s on s.id = c.session_id
            where s.user_id = p.user_id and s.organization_id = org
              and ((s.entered_as = 'typed' and s.work_day >= w.week_start and s.work_day < w.week_start + 7)
                or (s.entered_as = 'timer' and s.started_at < w.week_to and coalesce(s.ended_at, pg_catalog.now()) > w.week_from))),
            '[]'::jsonb))
        order by nullif(pg_catalog.btrim(coalesce(mp.full_name, '')), '') nulls last, p.user_id)
      from (
        select people.user_id, bool_or(people.member) as member
        from (
          select m.user_id, true as member
          from public.organization_memberships m
          where m.organization_id = org and m.status = 'active' and m.revoked_at is null
          union all
          select s.user_id, false
          from private.platform_work_sessions s
          where s.organization_id = org
            and ((s.entered_as = 'typed' and s.work_day >= w.week_start and s.work_day < w.week_start + 7)
              or (s.entered_as = 'timer' and s.started_at < w.week_to and coalesce(s.ended_at, pg_catalog.now()) > w.week_from))
        ) people
        group by people.user_id
      ) p
      left join public.member_profiles mp on mp.id = p.user_id), '[]'::jsonb));
end;
$function$;

revoke all on function public.get_my_work_hours(date) from public, anon, authenticated, service_role;
revoke all on function public.start_my_work_timer(text) from public, anon, authenticated, service_role;
revoke all on function public.stop_my_work_timer(uuid) from public, anon, authenticated, service_role;
revoke all on function public.add_my_work_hours(date, integer, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.correct_my_work_timer(uuid, integer, timestamptz, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.correct_my_typed_hours(uuid, integer, date, integer) from public, anon, authenticated, service_role;
revoke all on function public.remove_my_work_entry(uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_operator_platform_work_hours(date) from public, anon, authenticated, service_role;
grant execute on function public.get_my_work_hours(date) to authenticated;
grant execute on function public.start_my_work_timer(text) to authenticated;
grant execute on function public.stop_my_work_timer(uuid) to authenticated;
grant execute on function public.add_my_work_hours(date, integer, uuid, text) to authenticated;
grant execute on function public.correct_my_work_timer(uuid, integer, timestamptz, timestamptz) to authenticated;
grant execute on function public.correct_my_typed_hours(uuid, integer, date, integer) to authenticated;
grant execute on function public.remove_my_work_entry(uuid, integer) to authenticated;
grant execute on function public.get_operator_platform_work_hours(date) to authenticated;

comment on function public.get_my_work_hours(date) is
  '#13641: for an active member of the Union Ground admin organization with MFA, their running timer, today''s and a week''s minutes and that week''s entries; anyone else signed in gets member false.';
comment on function public.start_my_work_timer(text) is
  '#13641: starts the caller''s hours timer, or answers the one running. Admin organization members only.';
comment on function public.stop_my_work_timer(uuid) is
  '#13641: stops the caller''s running hours timer now.';
comment on function public.add_my_work_hours(date, integer, uuid, text) is
  '#13641: types hours (1 to 1440 minutes) for a day from 2026-01-01 to today, for a day the timer missed; a repeat of the same request key answers with the entry it made.';
comment on function public.correct_my_work_timer(uuid, integer, timestamptz, timestamptz) is
  '#13641: corrects the start and end of one of the caller''s timer entries at its revision; kept in the history.';
comment on function public.correct_my_typed_hours(uuid, integer, date, integer) is
  '#13641: corrects the day and minutes of one of the caller''s typed entries at its revision; kept in the history.';
comment on function public.remove_my_work_entry(uuid, integer) is
  '#13641: removes one of the caller''s entries at its revision; the row stays with its history and leaves the totals.';
comment on function public.get_operator_platform_work_hours(date) is
  '#13641: platform operator (MFA step-up) only: each admin organization member''s self-recorded minutes in a Monday-to-Sunday week of the organization''s time zone, their entries and the history of every change. Everyone else, the owner route included, 42501.';

-- The data-rights inventory. A person's hours are their own record; they read every
-- entry in their hours log.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'platform_work_sessions', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'A person''s own hours log entries in the Union Ground admin organization (times, typed minutes, optional note). The person reads every one of them in their hours log (get_my_work_hours).',
  'Hours log removed with the account.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'private'
    and s.table_name in ('platform_work_sessions', 'platform_work_session_changes')
    and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (s.kind = 'trigger' and s.schema_name = 'public' and s.table_name = 'organization_memberships'
    and s.object_name = 'platform_work_close_on_membership_end')
  or (s.kind = 'function' and s.schema_name = 'private'
    and pg_catalog.split_part(s.object_name, '(', 1) in ('platform_work_close_on_membership_end', 'platform_work_entry'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;

-- REQ-UNIONGROUND-STEWARD-RELEASE-TIME-TRACKER-20261208 (#13177), the database part.
-- Release time is the paid time a steward is let off their job for union duties.
-- The owner chose a real tracker for it on Dec 8, 2026 (pick 8) and answered its
-- questions that evening: the
-- members and stewards of the steward's own chapter see a steward's release time,
-- and no one outside it; a cap from the contract and a report per pay period are
-- each an option in the organization's Settings; the employer never sees any of
-- it through Union Ground (nothing here is shared outside the organization).
--
-- 1. Two organization switches, created held with no date (release_at 'infinity')
--    so nothing shows until the website and both apps ship and the release
--    calendar releases them (docs/contracts/staged-feature-releases.md):
--    features.release_time.tracker (on by default once released) and
--    features.release_time.period_report (the report per pay period, off by
--    default).
-- 2. private.release_time_pay_periods: an organization's pay periods, dated
--    (weekly or every two weeks from a start date, twice a month, or monthly;
--    twice a month until one is set). A change takes effect from the day it is
--    made: periods before it keep the definition they had, and the period it
--    falls in ends that day. private.release_time_policies holds the optional cap
--    in minutes per pay period. Both are written only by an administrator through
--    set_release_time_policy, which records the change in the organization's
--    configuration audit. Not settings keys: only boolean settings can be held,
--    and these must stay invisible until release.
-- 3. private.release_time_sessions: one row per timer session, with its chapter,
--    optional unit or worksite and optional note. A steward has at most one
--    running session. A session keeps its chapter if its unit moves to another
--    chapter, and loses only the unit link if its unit is archived (#12411:
--    a restore brings back the unit alone). private.release_time_session_edits
--    keeps every change to a session's end time.
-- 4. Functions:
--      start_my_release_time(unit, note)   starts the steward's timer, or answers
--                                          the one already running;
--      stop_my_release_time(session)       stops it now; a steward can always stop
--                                          and correct their own sessions, even
--                                          after the switch goes off or their
--                                          Steward hat ends;
--      correct_my_release_time_end(session, end, revision)
--                                          fixes a forgotten Stop: a new end
--                                          after the start, not in the future,
--                                          overlapping none of the steward's
--                                          other sessions; the change is audited;
--      get_my_release_time()               the running session, today's and this
--                                          pay period's minutes, the cap and its
--                                          warning, and this period's sessions;
--                                          off the tracker, still the caller's
--                                          own running session, so it can be
--                                          stopped;
--      list_my_release_time(before, limit) every one of the caller's own
--                                          sessions, any period or chapter,
--                                          newest first;
--      get_chapter_release_time(period)    for the members and stewards of the
--                                          caller's chapter: each steward's
--                                          minutes in a pay period of that
--                                          chapter (an earlier period only when
--                                          the report option is on);
--      get_release_time_policy() / set_release_time_policy(...)
--                                          the administrator's pay period and cap.
--    Days and pay periods are counted in the group's time zone
--    (private.group_time_zone), New York's until group zones are released.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.release_time.tracker', 'boolean', 'Steward release time tracker',
   'Stewards can start and stop a release-time timer and keep a log of their release time. The members and stewards of a steward''s chapter see that steward''s release time; no one outside the chapter does.',
   'true', null, null, null, 1530, 'casework', true, true, 'infinity'),
  ('features.release_time.period_report', 'boolean', 'Release time report per pay period',
   'The members and stewards of a chapter can look back at each steward''s release time in earlier pay periods, not only the current one.',
   'false', null, null, null, 1531, 'casework', false, true, 'infinity');

create table private.release_time_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  cap_minutes integer constraint release_time_policies_cap check (cap_minutes is null or cap_minutes between 1 and 525600),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table private.release_time_policies enable row level security;
alter table private.release_time_policies force row level security;
revoke all on table private.release_time_policies from public, anon, authenticated, service_role;
comment on table private.release_time_policies is
  '#13177: an organization''s optional release-time cap per pay period, written only through set_release_time_policy. No row means no cap.';

create table private.release_time_pay_periods (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  effective_from date not null,
  pay_period text not null
    constraint release_time_pay_periods_kind check (pay_period in ('weekly', 'biweekly', 'semimonthly', 'monthly')),
  period_anchor date,
  primary key (organization_id, effective_from),
  constraint release_time_pay_periods_anchor check ((pay_period in ('weekly', 'biweekly')) = (period_anchor is not null))
);
alter table private.release_time_pay_periods enable row level security;
alter table private.release_time_pay_periods force row level security;
revoke all on table private.release_time_pay_periods from public, anon, authenticated, service_role;
comment on table private.release_time_pay_periods is
  '#13177: an organization''s release-time pay periods, each from the day it took effect until the next. Written only through set_release_time_policy. No row means twice a month.';

create table private.release_time_sessions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null,
  chapter_id text not null,
  steward_id uuid not null references auth.users(id) on delete cascade,
  unit_id uuid,
  started_at timestamptz not null,
  ended_at timestamptz,
  note text constraint release_time_sessions_note check (
    note is null or (pg_catalog.char_length(note) between 1 and 500 and note !~ '[[:cntrl:]]')),
  revision integer not null default 1,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint release_time_sessions_order check (ended_at is null or ended_at > started_at),
  constraint release_time_sessions_chapter_fkey foreign key (organization_id, chapter_id)
    references public.chapters(organization_id, id) on update cascade on delete cascade,
  constraint release_time_sessions_unit_fkey foreign key (unit_id)
    references private.chapter_units(id) on delete set null
);
create unique index release_time_sessions_one_running on private.release_time_sessions(steward_id) where ended_at is null;
create index release_time_sessions_chapter_idx on private.release_time_sessions(organization_id, chapter_id, started_at);
create index release_time_sessions_steward_idx on private.release_time_sessions(steward_id, started_at);
create index release_time_sessions_unit_idx on private.release_time_sessions(unit_id) where unit_id is not null;
alter table private.release_time_sessions enable row level security;
alter table private.release_time_sessions force row level security;
revoke all on table private.release_time_sessions from public, anon, authenticated, service_role;
comment on table private.release_time_sessions is
  '#13177: one row per steward release-time session (start, end, chapter, optional unit and note). At most one running session per steward. Written only through start_my_release_time, stop_my_release_time and correct_my_release_time_end.';

create table private.release_time_session_edits (
  id uuid primary key default extensions.gen_random_uuid(),
  session_id uuid not null references private.release_time_sessions(id) on delete cascade,
  previous_ended_at timestamptz,
  new_ended_at timestamptz not null,
  edited_at timestamptz not null default pg_catalog.now()
);
create index release_time_session_edits_session_idx on private.release_time_session_edits(session_id, edited_at);
alter table private.release_time_session_edits enable row level security;
alter table private.release_time_session_edits force row level security;
revoke all on table private.release_time_session_edits from public, anon, authenticated, service_role;
comment on table private.release_time_session_edits is
  '#13177: every change a steward made to the end time of their own release-time session (the audit history of a corrected Stop).';

create trigger a00_case_graph_lock before insert or update or delete on private.release_time_policies
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.release_time_policies
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.release_time_pay_periods
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.release_time_pay_periods
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.release_time_sessions
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.release_time_sessions
for each row execute function private.lock_case_graph_row_keys('{steward_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.release_time_session_edits
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.release_time_session_edits
for each row execute function private.lock_case_graph_row_keys('', '');

-- The pay period that holds a day: [period_start, period_end).
create function private.release_time_period(p_pay_period text, p_anchor date, p_day date)
returns table (period_start date, period_end date)
language sql
immutable
set search_path = ''
as $function$
  select case p_pay_period
      when 'weekly' then p_day - (((p_day - p_anchor) % 7 + 7) % 7)
      when 'biweekly' then p_day - (((p_day - p_anchor) % 14 + 14) % 14)
      when 'monthly' then pg_catalog.date_trunc('month', p_day::timestamp)::date
      else case when pg_catalog.date_part('day', p_day) <= 15
        then pg_catalog.date_trunc('month', p_day::timestamp)::date
        else pg_catalog.date_trunc('month', p_day::timestamp)::date + 15 end
    end,
    case p_pay_period
      when 'weekly' then p_day - (((p_day - p_anchor) % 7 + 7) % 7) + 7
      when 'biweekly' then p_day - (((p_day - p_anchor) % 14 + 14) % 14) + 14
      when 'monthly' then (pg_catalog.date_trunc('month', p_day::timestamp) + interval '1 month')::date
      else case when pg_catalog.date_part('day', p_day) <= 15
        then pg_catalog.date_trunc('month', p_day::timestamp)::date + 15
        else (pg_catalog.date_trunc('month', p_day::timestamp) + interval '1 month')::date end
    end;
$function$;
revoke all on function private.release_time_period(text, date, date) from public, anon, authenticated, service_role;

-- The minutes of a steward's sessions in one chapter that fall inside [p_from, p_to);
-- a running session counts up to now.
create function private.release_time_minutes(p_steward uuid, p_chapter text, p_from timestamptz, p_to timestamptz)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.floor(pg_catalog.sum(greatest(0::numeric, pg_catalog.date_part('epoch',
      least(coalesce(s.ended_at, pg_catalog.now()), p_to) - greatest(s.started_at, p_from))::numeric)) / 60), 0)::integer
  from private.release_time_sessions s
  where s.steward_id = p_steward and s.chapter_id = p_chapter
    and s.started_at < p_to and coalesce(s.ended_at, pg_catalog.now()) > p_from;
$function$;
revoke all on function private.release_time_minutes(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- A chapter's time zone, today, and the pay period that holds a day (today when null),
-- with the matching instants. The period follows the pay-period definition in effect
-- on that day, cut at the day that definition took effect and the day the next one did.
create function private.release_time_window(p_organization_id uuid, p_chapter text, p_day date default null)
returns table (time_zone text, today date, period_start date, period_end date,
  day_from timestamptz, day_to timestamptz, period_from timestamptz, period_to timestamptz,
  pay_period text, period_anchor date, cap_minutes integer)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  zone text := private.group_time_zone(p_organization_id, p_chapter, null);
  local_today date;
  target date;
  grid record;
  next_from date;
  cap integer;
  period record;
begin
  local_today := private.local_day(zone, pg_catalog.now());
  target := coalesce(p_day, local_today);
  select coalesce(g.pay_period, 'semimonthly') as pay_period, g.period_anchor, g.effective_from into grid
  from (select 1) one
  left join lateral (select * from private.release_time_pay_periods x
    where x.organization_id = p_organization_id and x.effective_from <= target
    order by x.effective_from desc limit 1) g on true;
  select min(x.effective_from) into next_from from private.release_time_pay_periods x
  where x.organization_id = p_organization_id and x.effective_from > target;
  select p.cap_minutes into cap from private.release_time_policies p where p.organization_id = p_organization_id;
  select greatest(r.period_start, coalesce(grid.effective_from, r.period_start)) as period_start,
    least(r.period_end, coalesce(next_from, r.period_end)) as period_end into period
  from private.release_time_period(grid.pay_period, grid.period_anchor, target) r;
  return query select zone, local_today, period.period_start, period.period_end,
    private.local_day_start(zone, local_today), private.local_day_start(zone, local_today + 1),
    private.local_day_start(zone, period.period_start), private.local_day_start(zone, period.period_end),
    grid.pay_period, grid.period_anchor, cap;
end;
$function$;
revoke all on function private.release_time_window(uuid, text, date) from public, anon, authenticated, service_role;

-- What the steward's own Home card and log read.
create function private.release_time_summary(p_steward uuid, p_organization_id uuid, p_chapter text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  w record;
  running private.release_time_sessions%rowtype;
  today_minutes integer;
  period_minutes integer;
  personal_unit uuid;
  personal_zone text;
  personal_today date;
begin
  select * into w from private.release_time_window(p_organization_id, p_chapter, null);
  -- The personal day follows the member's lowest-level group in this chapter.
  -- Multiple units fall back to the chapter, matching person_time_zone's rule.
  select min(u.id::text)::uuid into personal_unit
  from private.chapter_units u
  where u.organization_id = p_organization_id and u.chapter_id = p_chapter
    and private.chapter_unit_has_member(u.id, p_chapter, p_steward)
  having pg_catalog.count(*) = 1;
  personal_zone := private.group_time_zone(p_organization_id, p_chapter, personal_unit);
  personal_today := private.local_day(personal_zone, pg_catalog.now());
  select * into running from private.release_time_sessions s where s.steward_id = p_steward and s.ended_at is null;
  today_minutes := private.release_time_minutes(p_steward, p_chapter,
    private.local_day_start(personal_zone, personal_today), private.local_day_start(personal_zone, personal_today + 1));
  period_minutes := private.release_time_minutes(p_steward, p_chapter, w.period_from, w.period_to);
  return pg_catalog.jsonb_build_object(
    'enabled', true,
    'timeZone', personal_zone,
    'today', personal_today,
    'periodTimeZone', w.time_zone,
    'running', case when running.id is null then null else pg_catalog.jsonb_build_object(
      'id', running.id, 'chapterId', running.chapter_id, 'unitId', running.unit_id, 'note', running.note,
      'startedAt', running.started_at, 'revision', running.revision) end,
    'todayMinutes', today_minutes,
    'periodMinutes', period_minutes,
    'period', pg_catalog.jsonb_build_object('kind', w.pay_period, 'start', w.period_start, 'end', w.period_end - 1),
    'capMinutes', w.cap_minutes,
    'capNear', w.cap_minutes is not null and period_minutes * 10 >= w.cap_minutes * 9,
    'capReached', w.cap_minutes is not null and period_minutes >= w.cap_minutes,
    'sessions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'unitId', s.unit_id, 'unitName', u.name, 'note', s.note,
        'startedAt', s.started_at, 'endedAt', s.ended_at, 'revision', s.revision,
        'edited', exists (select 1 from private.release_time_session_edits e where e.session_id = s.id))
        order by s.started_at desc)
      from (select * from private.release_time_sessions s
        where s.steward_id = p_steward and s.chapter_id = p_chapter
          and s.started_at < w.period_to and coalesce(s.ended_at, pg_catalog.now()) > w.period_from
        order by s.started_at desc limit 100) s
      left join private.chapter_units u on u.id = s.unit_id), '[]'::jsonb));
end;
$function$;
revoke all on function private.release_time_summary(uuid, uuid, text) from public, anon, authenticated, service_role;

-- Any Steward of the chapter, at any scope: a chapter-wide Steward, or one whose
-- Steward hat in the chapter is narrowed to a unit or committee. Release time is
-- the steward's own, so the scope of their casework does not limit it.
create function private.release_time_steward_in_chapter(p_chapter text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and (
    private.member_has_chapter_role(p_chapter, array['steward'])
    or exists (
      select 1
      from public.member_role_chapters rc
      join public.chapters c on c.id = rc.chapter_id and c.organization_id = private.current_member_organization()
      join public.member_chapter_memberships m on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
      join public.organization_memberships om on om.user_id = rc.user_id and om.organization_id = c.organization_id and om.status = 'active'
      where rc.user_id = (select auth.uid()) and rc.role = 'steward' and rc.chapter_id = p_chapter
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid()))))
    or exists (
      select 1
      from private.organization_steward_unit_assignments a
      join public.organization_role_grants g on g.organization_id = a.organization_id
        and g.user_id = a.user_id and g.role = a.role
      join public.chapters c on c.id = a.chapter_id and c.organization_id = a.organization_id
      join private.chapter_units u on u.id = a.unit_id and u.chapter_id = c.id and u.organization_id = c.organization_id
      join public.member_chapter_memberships m on m.user_id = a.user_id and m.chapter_id = c.id and m.status = 'active'
      join public.organization_memberships om on om.user_id = a.user_id and om.organization_id = c.organization_id and om.status = 'active'
      where a.user_id = (select auth.uid()) and a.role = 'steward' and a.chapter_id = p_chapter
        and a.organization_id = private.current_member_organization()
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))));
$function$;
revoke all on function private.release_time_steward_in_chapter(text) from public, anon, authenticated, service_role;

create function public.start_my_release_time(p_unit_id uuid default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  chapter text;
  clean_note text;
  start_at timestamptz;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  if org is null or chapter is null or not private.organization_feature_enabled(org, 'features.release_time.tracker') then
    raise exception 'release time tracker off' using errcode = '42501';
  end if;
  if not private.release_time_steward_in_chapter(chapter)
    or (private.staff_mfa_required(org) and not private.has_second_factor(caller)) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_unit_id is not null and not exists (
    select 1 from private.chapter_units u where u.id = p_unit_id and u.chapter_id = chapter and u.organization_id = org) then
    raise exception 'unit outside chapter' using errcode = '22023';
  end if;
  clean_note := nullif(pg_catalog.btrim(p_note), '');
  if clean_note is not null and (pg_catalog.char_length(clean_note) > 500 or clean_note ~ '[[:cntrl:]]') then
    raise exception 'release time note invalid' using errcode = '22023';
  end if;
  if not exists (select 1 from private.release_time_sessions s where s.steward_id = caller and s.ended_at is null) then
    start_at := pg_catalog.clock_timestamp();
    if exists (select 1 from private.release_time_sessions s where s.steward_id = caller and s.ended_at > start_at) then
      raise exception 'a previous release time session ends in the future' using errcode = 'PT409';
    end if;
    insert into private.release_time_sessions (organization_id, chapter_id, steward_id, unit_id, started_at, note)
    values (org, chapter, caller, p_unit_id, start_at, clean_note);
  end if;
  return private.release_time_summary(caller, org, chapter);
end;
end;
$function$;

create function public.stop_my_release_time(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  session_row private.release_time_sessions%rowtype;
  stop_at timestamptz;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  select * into session_row from private.release_time_sessions s
  where s.id = p_session_id and s.steward_id = caller
  for update;
  if not found then
    raise exception 'release time session not found' using errcode = 'P0002';
  end if;
  if session_row.ended_at is null then
    stop_at := pg_catalog.clock_timestamp();
    if stop_at <= session_row.started_at then
      raise exception 'release time end must be after the start' using errcode = '22023';
    end if;
    update private.release_time_sessions
    set ended_at = stop_at,
        revision = revision + 1, updated_at = pg_catalog.now()
    where id = session_row.id;
  end if;
  return private.release_time_summary(caller, session_row.organization_id, session_row.chapter_id);
end;
end;
$function$;

create function public.correct_my_release_time_end(p_session_id uuid, p_ended_at timestamptz, p_expected_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  session_row private.release_time_sessions%rowtype;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  select * into session_row from private.release_time_sessions s
  where s.id = p_session_id and s.steward_id = caller
  for update;
  if not found then
    raise exception 'release time session not found' using errcode = 'P0002';
  end if;
  if p_expected_revision is distinct from session_row.revision then
    raise exception 'release time session changed' using errcode = 'PT409';
  end if;
  if p_ended_at is null or p_ended_at <= session_row.started_at or p_ended_at > pg_catalog.now() then
    raise exception 'release time end must be after the start and not in the future' using errcode = '22023';
  end if;
  if exists (select 1 from private.release_time_sessions other
    where other.steward_id = caller and other.id <> session_row.id
      and other.started_at < p_ended_at and coalesce(other.ended_at, pg_catalog.now()) > session_row.started_at) then
    raise exception 'release time session overlaps another' using errcode = '22023';
  end if;
  if p_ended_at is distinct from session_row.ended_at then
    insert into private.release_time_session_edits (session_id, previous_ended_at, new_ended_at)
    values (session_row.id, session_row.ended_at, p_ended_at);
    update private.release_time_sessions
    set ended_at = p_ended_at, revision = revision + 1, updated_at = pg_catalog.now()
    where id = session_row.id;
  end if;
  return private.release_time_summary(caller, session_row.organization_id, session_row.chapter_id);
end;
end;
$function$;

create function public.get_my_release_time()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  chapter text;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  if org is null or chapter is null or not private.organization_feature_enabled(org, 'features.release_time.tracker')
    or not private.release_time_steward_in_chapter(chapter) then
    -- Off the tracker (switch off, hat ended, another chapter), a timer the
    -- caller left running is still theirs to stop.
    return pg_catalog.jsonb_build_object('enabled', false, 'running', (
      select pg_catalog.jsonb_build_object('id', s.id, 'chapterId', s.chapter_id, 'unitId', s.unit_id, 'note', s.note,
        'startedAt', s.started_at, 'revision', s.revision)
      from private.release_time_sessions s where s.steward_id = caller and s.ended_at is null));
  end if;
  return private.release_time_summary(caller, org, chapter);
end;
$function$;

-- Every one of the caller's own sessions, in any period or chapter, newest first,
-- whatever the switch or their hat: their own work record.
create function public.list_my_release_time(p_before timestamptz default null, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  return (
    with page as (
      select s.* from private.release_time_sessions s
      where s.steward_id = caller and (p_before is null or s.started_at < p_before)
      order by s.started_at desc, s.id
      limit page_limit + 1
    )
    select pg_catalog.jsonb_build_object(
      'sessions', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', page.id, 'chapterId', page.chapter_id, 'unitId', page.unit_id, 'unitName', u.name, 'note', page.note,
          'startedAt', page.started_at, 'endedAt', page.ended_at, 'revision', page.revision,
          'edited', exists (select 1 from private.release_time_session_edits e where e.session_id = page.id))
        order by page.started_at desc, page.id) filter (where page.rn <= page_limit), '[]'::jsonb),
      'hasMore', pg_catalog.count(*) > page_limit)
    from (select page.*, pg_catalog.row_number() over (order by page.started_at desc, page.id) rn from page) page
    left join private.chapter_units u on u.id = page.unit_id);
end;
$function$;

create function public.get_chapter_release_time(p_period_start date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  chapter text;
  w record;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  if org is null or chapter is null or not private.organization_feature_enabled(org, 'features.release_time.tracker') then
    return pg_catalog.jsonb_build_object('enabled', false);
  end if;
  -- The members and stewards of the chapter, and no one outside it.
  if not exists (select 1 from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = org
      join public.organization_memberships om on om.user_id = m.user_id and om.organization_id = org and om.status = 'active'
      where m.user_id = caller and m.chapter_id = chapter and m.status = 'active') then
    raise exception 'chapter membership required' using errcode = '42501';
  end if;
  select * into w from private.release_time_window(org, chapter, p_period_start);
  if p_period_start is not null and p_period_start <> w.period_start then
    raise exception 'not the start of a pay period' using errcode = '22023';
  end if;
  if p_period_start is not null and p_period_start >= (select x.period_end from private.release_time_window(org, chapter, null) x) then
    raise exception 'pay period has not started' using errcode = '22023';
  end if;
  if p_period_start is not null and p_period_start <> (select x.period_start from private.release_time_window(org, chapter, null) x)
    and not private.organization_feature_enabled(org, 'features.release_time.period_report') then
    raise exception 'release time report off' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object(
    'enabled', true,
    'reportEnabled', private.organization_feature_enabled(org, 'features.release_time.period_report'),
    'timeZone', w.time_zone,
    'period', pg_catalog.jsonb_build_object('kind', w.pay_period, 'start', w.period_start, 'end', w.period_end - 1),
    'capMinutes', w.cap_minutes,
    'stewards', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'stewardId', t.steward_id, 'name', p.full_name,
        'minutes', private.release_time_minutes(t.steward_id, chapter, w.period_from, w.period_to),
        'running', exists (select 1 from private.release_time_sessions r
          where r.steward_id = t.steward_id and r.chapter_id = chapter and r.ended_at is null))
        order by p.full_name nulls last, t.steward_id)
      from (select distinct s.steward_id from private.release_time_sessions s
        where s.organization_id = org and s.chapter_id = chapter
          and s.started_at < w.period_to and coalesce(s.ended_at, pg_catalog.now()) > w.period_from) t
      left join public.member_profiles p on p.id = t.steward_id), '[]'::jsonb));
end;
$function$;

create function public.get_release_time_policy()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.current_mobile_staff_organization();
  cap integer;
  grid record;
begin
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.release_time.tracker') then
    return pg_catalog.jsonb_build_object('enabled', false);
  end if;
  select p.cap_minutes into cap from private.release_time_policies p where p.organization_id = org;
  select x.pay_period, x.period_anchor, x.effective_from into grid from private.release_time_pay_periods x
  where x.organization_id = org and x.effective_from <= (pg_catalog.now() at time zone private.group_time_zone(org, null, null))::date
  order by x.effective_from desc limit 1;
  return pg_catalog.jsonb_build_object('enabled', true,
    'payPeriod', coalesce(grid.pay_period, 'semimonthly'), 'periodAnchor', grid.period_anchor,
    'effectiveFrom', grid.effective_from, 'capMinutes', cap);
end;
$function$;

create function public.set_release_time_policy(p_pay_period text, p_period_anchor date default null, p_cap_minutes integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  today date;
  previous_cap integer;
  previous_grid record;
begin
  if caller is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.release_time.tracker') then
    raise exception 'release time tracker off' using errcode = '42501';
  end if;
  if p_pay_period is null or p_pay_period not in ('weekly', 'biweekly', 'semimonthly', 'monthly')
    or ((p_pay_period in ('weekly', 'biweekly')) <> (p_period_anchor is not null))
    or (p_cap_minutes is not null and p_cap_minutes not between 1 and 525600) then
    raise exception 'release time policy invalid' using errcode = '22023';
  end if;
  today := (pg_catalog.now() at time zone private.group_time_zone(org, null, null))::date;
  select p.cap_minutes into previous_cap from private.release_time_policies p where p.organization_id = org for update;
  select coalesce(g.pay_period, 'semimonthly') as pay_period, g.period_anchor into previous_grid
  from (select 1) one
  left join lateral (select * from private.release_time_pay_periods x
    where x.organization_id = org and x.effective_from <= today order by x.effective_from desc limit 1) g on true;
  insert into private.release_time_policies (organization_id, cap_minutes, updated_at)
  values (org, p_cap_minutes, pg_catalog.now())
  on conflict (organization_id) do update set cap_minutes = excluded.cap_minutes, updated_at = excluded.updated_at;
  -- A new pay period takes effect today; earlier periods keep the definition they had.
  if (previous_grid.pay_period, previous_grid.period_anchor) is distinct from (p_pay_period, p_period_anchor) then
    delete from private.release_time_pay_periods x where x.organization_id = org and x.effective_from > today;
    insert into private.release_time_pay_periods (organization_id, effective_from, pay_period, period_anchor)
    values (org, today, p_pay_period, p_period_anchor)
    on conflict (organization_id, effective_from) do update
      set pay_period = excluded.pay_period, period_anchor = excluded.period_anchor;
  end if;
  insert into public.organization_configuration_audit
    (organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
  values (org, caller, 'setting_updated', 'release_time.policy',
    pg_catalog.jsonb_build_object('payPeriod', previous_grid.pay_period, 'periodAnchor', previous_grid.period_anchor,
      'capMinutes', previous_cap),
    pg_catalog.jsonb_build_object('payPeriod', p_pay_period, 'periodAnchor', p_period_anchor, 'capMinutes', p_cap_minutes,
      'effectiveFrom', today),
    pg_catalog.now());
  return pg_catalog.jsonb_build_object('enabled', true, 'payPeriod', p_pay_period, 'periodAnchor', p_period_anchor,
    'effectiveFrom', today, 'capMinutes', p_cap_minutes);
end;
end;
$function$;

revoke all on function public.start_my_release_time(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.stop_my_release_time(uuid) from public, anon, authenticated, service_role;
revoke all on function public.correct_my_release_time_end(uuid, timestamptz, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_release_time() from public, anon, authenticated, service_role;
revoke all on function public.list_my_release_time(timestamptz, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_chapter_release_time(date) from public, anon, authenticated, service_role;
revoke all on function public.get_release_time_policy() from public, anon, authenticated, service_role;
revoke all on function public.set_release_time_policy(text, date, integer) from public, anon, authenticated, service_role;
grant execute on function public.start_my_release_time(uuid, text) to authenticated;
grant execute on function public.stop_my_release_time(uuid) to authenticated;
grant execute on function public.correct_my_release_time_end(uuid, timestamptz, integer) to authenticated;
grant execute on function public.get_my_release_time() to authenticated;
grant execute on function public.list_my_release_time(timestamptz, integer) to authenticated;
grant execute on function public.get_chapter_release_time(date) to authenticated;
grant execute on function public.get_release_time_policy() to authenticated;
grant execute on function public.set_release_time_policy(text, date, integer) to authenticated;

comment on function public.start_my_release_time(uuid, text) is
  '#13177: starts the calling steward''s release-time timer in their selected chapter (optional unit or worksite and note), or answers the one already running.';
comment on function public.stop_my_release_time(uuid) is
  '#13177: stops the calling steward''s own running release-time session now, whatever the switch or their hat.';
comment on function public.list_my_release_time(timestamptz, integer) is
  '#13177: every one of the caller''s own release-time sessions, in any period or chapter, newest first, a page at a time.';
comment on function public.correct_my_release_time_end(uuid, timestamptz, integer) is
  '#13177: fixes the end time of the calling steward''s own session (after its start, not in the future, overlapping no other session); kept in private.release_time_session_edits.';
comment on function public.get_my_release_time() is
  '#13177: the calling steward''s running session, today''s and this pay period''s minutes, the cap and its warning, and this period''s sessions; off the tracker, the caller''s own running session only.';
comment on function public.get_chapter_release_time(date) is
  '#13177: for the members and stewards of the caller''s chapter, each steward''s release-time minutes in a pay period of that chapter; an earlier period only with the report option on.';
comment on function public.get_release_time_policy() is
  '#13177: the administrator''s release-time pay period and cap.';
comment on function public.set_release_time_policy(text, date, integer) is
  '#13177: sets the organization''s optional cap per pay period, and its pay period from today (earlier periods keep theirs), recorded in the configuration audit.';

-- The data-rights inventory. A steward's release time is their own work record;
-- the steward reads every session through list_my_release_time.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'release_time_sessions', 'steward_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'A steward''s own release-time sessions (times, unit, optional note). The steward reads every one of them, in any period or chapter, through list_my_release_time; the data export does not yet include them (tooling ledger 1382).',
  'Release time removed with the account.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'trigger' and s.schema_name = 'private'
  and s.table_name in ('release_time_policies', 'release_time_pay_periods', 'release_time_sessions', 'release_time_session_edits')
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $guard$
begin
  if (select pg_catalog.count(*) from public.platform_setting_definitions
      where key in ('features.release_time.tracker', 'features.release_time.period_report') and release_at = 'infinity') <> 2 then
    raise exception 'expected both release time switches held' using errcode = '55000';
  end if;
end;
$guard$;

-- #13908 (stamp 014500) leaves the hosted default EXECUTE grant in place.
-- Stamp 020000 closes it to match the existing authenticated-only contract.
revoke execute on function public.list_member_accommodation_history(uuid) from service_role;

commit;

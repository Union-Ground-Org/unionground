begin;
-- Part 1 of 4 of the former single file 20261216010000_task_history_and_service_updates.sql,
-- which was never applied: it exceeded the hosted apply route's time limit as one transaction.
-- Sections 1, 2, 3, 4, 5, 6, 7, 8, statements unchanged. Parts apply in stamp order; roll back in reverse.
set local search_path = pg_catalog;
-- One atomic apply. The catalog, per-function guards and local settings
-- follow the source sections. Locks are transaction-scoped, not section-scoped.
-- The two organization_job_runs indexes must be prebuilt outside this file.
-- Roll back only before activation and after draining writers.

do $settings$
begin
  perform pg_catalog.set_config('batch_20261216.lock_timeout', pg_catalog.current_setting('lock_timeout'), true);
  perform pg_catalog.set_config('batch_20261216.statement_timeout', pg_catalog.current_setting('statement_timeout'), true);
  perform pg_catalog.set_config('batch_20261216.quote_all_identifiers', pg_catalog.current_setting('quote_all_identifiers'), true);
end;
$settings$;

-- Take the same transaction lock used by the reward and message sections
-- before locking any application table. Otherwise a task writer holding the
-- graph lock could block on our activity CHECK while we wait for that writer.
set local lock_timeout = '3s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: private_release_time_recovery | #13177 | forward source 589f1c33f0d3fa7daa07e917de394f50236b90c5
-- #13177, owner 20261212-1527 2A-4A. Keep recovery in the person's
-- account; Home stays in the current organization. Both switches stay held.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Only Start records the chapter clock. Never reconstruct old clocks from
-- today's chapter, organization, or viewer settings.
alter table private.release_time_sessions add column chapter_zone text;
comment on column private.release_time_sessions.chapter_zone is
  'Chapter time zone at Start. Null when no historical zone was recorded.';
create or replace function private.release_time_summary(p_steward uuid, p_organization_id uuid, p_chapter text)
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
    'recoveryRequired', running.id is not null and running.organization_id <> p_organization_id,
    'running', case when running.id is null or running.organization_id <> p_organization_id then null else pg_catalog.jsonb_build_object(
      'id', running.id, 'chapterZone', running.chapter_zone, 'chapterId', running.chapter_id, 'unitId', running.unit_id, 'note', running.note,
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

create or replace function public.start_my_release_time(p_unit_id uuid default null, p_note text default null)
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
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'full sign-in required' using errcode = '42501';
  end if;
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
  if exists (select 1 from private.release_time_sessions s where s.steward_id = caller
    and s.ended_at is null and s.organization_id <> org) then
    raise exception 'stop the previous release time session first' using errcode = 'PT409';
  end if;
  if not exists (select 1 from private.release_time_sessions s where s.steward_id = caller and s.ended_at is null) then
    start_at := pg_catalog.clock_timestamp();
    if exists (select 1 from private.release_time_sessions s where s.steward_id = caller and s.ended_at > start_at) then
      raise exception 'a previous release time session ends in the future' using errcode = 'PT409';
    end if;
    insert into private.release_time_sessions (organization_id, chapter_id, steward_id, unit_id, started_at, note, chapter_zone)
    values (org, chapter, caller, p_unit_id, start_at, clean_note, private.group_time_zone(org, chapter, null));
  end if;
  return private.release_time_summary(caller, org, chapter);
end;
end;
$function$;

create or replace function public.stop_my_release_time(p_session_id uuid)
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
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'full sign-in required' using errcode = '42501';
  end if;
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
  -- Stopping a former assignment does not grant a fresh summary there.
  if session_row.organization_id is distinct from private.current_member_organization()
    or not coalesce(private.release_time_steward_in_chapter(session_row.chapter_id), false) then
    return pg_catalog.jsonb_build_object('enabled', false, 'running', null);
  end if;
  return private.release_time_summary(caller, session_row.organization_id, session_row.chapter_id);
end;
end;
$function$;

create or replace function public.correct_my_release_time_end(p_session_id uuid, p_ended_at timestamptz, p_expected_revision integer)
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
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'full sign-in required' using errcode = '42501';
  end if;
  select * into session_row from private.release_time_sessions s
  where s.id = p_session_id and s.steward_id = caller
  for update;
  if not found then
    raise exception 'release time session not found' using errcode = 'P0002';
  end if;
  if session_row.organization_id is distinct from private.current_member_organization()
    or not coalesce(private.release_time_steward_in_chapter(session_row.chapter_id), false) then
    raise exception 'steward role required' using errcode = '42501';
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

create or replace function public.get_my_release_time()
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
  perform private.member_pin_require_full_session();
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'full sign-in required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  if org is null or chapter is null or not private.organization_feature_enabled(org, 'features.release_time.tracker')
    or not private.release_time_steward_in_chapter(chapter) then
    -- Off the tracker (switch off, hat ended, another chapter), a timer the
    -- caller left running is still theirs to stop.
    return pg_catalog.jsonb_build_object('enabled', false, 'running', (
      select pg_catalog.jsonb_build_object('id', s.id, 'chapterZone', s.chapter_zone, 'chapterId', s.chapter_id, 'unitId', s.unit_id, 'note', s.note,
        'startedAt', s.started_at, 'revision', s.revision)
      from private.release_time_sessions s where s.steward_id = caller and s.ended_at is null and s.organization_id = org));
  end if;
  return private.release_time_summary(caller, org, chapter);
end;
$function$;

create or replace function public.list_my_release_time(p_before timestamptz default null, p_limit integer default 50)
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
  perform private.member_pin_require_full_session();
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'full sign-in required' using errcode = '42501';
  end if;
  return (
    with page as (
      select s.* from private.release_time_sessions s
      where s.steward_id = caller and s.organization_id = private.current_member_organization()
        and (p_before is null or s.started_at < p_before)
      order by s.started_at desc, s.id
      limit page_limit + 1
    )
    select pg_catalog.jsonb_build_object(
      'sessions', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', page.id, 'canCorrect', private.release_time_steward_in_chapter(page.chapter_id), 'chapterZone', page.chapter_zone, 'chapterId', page.chapter_id, 'unitId', page.unit_id, 'unitName', u.name, 'note', page.note,
          'startedAt', page.started_at, 'endedAt', page.ended_at, 'revision', page.revision,
          'edited', exists (select 1 from private.release_time_session_edits e where e.session_id = page.id))
        order by page.started_at desc, page.id) filter (where page.rn <= page_limit), '[]'::jsonb),
      'hasMore', pg_catalog.count(*) > page_limit)
    from (select page.*, pg_catalog.row_number() over (order by page.started_at desc, page.id) rn from page) page
    left join private.chapter_units u on u.id = page.unit_id and u.organization_id = page.organization_id and u.chapter_id = page.chapter_id);
end;
$function$;

-- Select only from organizations with the caller's own records. A chooser read
-- returns no entries. No current membership, staff hat or enabled tracker is
-- needed to recover a private record. Never return a chapter report or policy.
create function public.get_my_release_time_recovery(p_organization_id uuid default null, p_before timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  choices jsonb;
  active jsonb;
  history jsonb;
begin
  if caller is null or not coalesce(private.mfa_satisfied(), false)
    or private.is_shared_demo_persona_user(caller) then
    raise exception 'full sign-in required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_organization_id is null then
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', item.id, 'name', item.name, 'running', item.running)
      order by item.running desc, item.name, item.id) into choices
    from (
      select o.id, o.name, pg_catalog.bool_or(s.ended_at is null) as running
      from private.release_time_sessions s join public.organizations o on o.id = s.organization_id
      where s.steward_id = caller group by o.id, o.name
    ) item;
    return pg_catalog.jsonb_build_object('organizations', coalesce(choices, '[]'::jsonb), 'sessions', '[]'::jsonb);
  end if;
  if not exists (select 1 from private.release_time_sessions s
    where s.steward_id = caller and s.organization_id = p_organization_id) then
    raise exception 'release time not found' using errcode = 'P0002';
  end if;
  select pg_catalog.jsonb_build_object('id', s.id, 'startedAt', s.started_at, 'chapterZone', s.chapter_zone)
    into active from private.release_time_sessions s
    where s.steward_id = caller and s.organization_id = p_organization_id and s.ended_at is null;
  with page as (
    select s.* from private.release_time_sessions s
    where s.steward_id = caller and s.organization_id = p_organization_id
      and (p_before is null or s.started_at < p_before)
    order by s.started_at desc limit 21
  )
  select pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id, 'running', active,
    'sessions', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', page.id, 'chapterId', page.chapter_id, 'chapterZone', page.chapter_zone,
      'unitId', page.unit_id, 'unitName', u.name, 'note', page.note,
      'startedAt', page.started_at, 'endedAt', page.ended_at, 'revision', page.revision,
      'edited', exists (select 1 from private.release_time_session_edits e where e.session_id = page.id))
      order by page.started_at desc) filter (where page.rn <= 20), '[]'::jsonb),
    'hasMore', pg_catalog.count(*) > 20) into history
  from (select page.*, pg_catalog.row_number() over (order by page.started_at desc) rn from page) page
  left join private.chapter_units u on u.id = page.unit_id and u.organization_id = p_organization_id and u.chapter_id = page.chapter_id;
  return history;
end;
$function$;
revoke all on function public.get_my_release_time_recovery(uuid, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.get_my_release_time_recovery(uuid, timestamptz) to authenticated;
comment on function public.get_my_release_time_recovery(uuid, timestamptz) is
  '#13177: authenticated full session only. Own organizations or one organization of private release time, including after membership ends.';

comment on function public.list_my_release_time(timestamptz, integer) is
  '#13177: own sessions in the current organization only; other organizations are separate in Profile.';
update private.account_lifecycle_manifest
set exclusion_reason = 'The person reads their own release-time sessions one organization at a time through get_my_release_time_recovery. Data export pending (ledger 1382).'
where schema_name = 'private' and table_name = 'release_time_sessions';
-- End section: private_release_time_recovery
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: task_field_change_activity | #13580 | forward source 84bc4b8b7b46fb027f0ef6bd16810f91312a455c
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- #13580, owner project decision item 13, pick 1C.
-- Provisional sequence after G10; revalidate predecessor and ordering at admission.
-- Keep the existing case-graph gate and all prior activity semantics. New
-- events identify the field only: no before/after values, text, hashes or
-- checklist contents are copied into activity or notifications. No backfill.
do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.audit_chapter_task_change()'))
      is distinct from 'b88c158e5fe85228a670c90498959535' then
    raise exception 'task field audit predecessor changed';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.notify_chapter_task_watchers()'))
      is distinct from '0b537a2afc43d8147520345541267b22' then
    raise exception 'task watcher predecessor changed';
  end if;
end;
$predecessor$;

alter table public.chapter_task_activity drop constraint chapter_task_activity_action_check;
alter table public.chapter_task_activity add constraint chapter_task_activity_action_check
  check (action in (
    'priority_changed', 'due_date_changed', 'title_changed', 'description_changed',
    'created', 'status_changed', 'assignee_changed', 'type_changed',
    'blocked', 'unblocked', 'board_changed', 'deleted', 'restored',
    'attachment_added', 'attachment_removed', 'attachment_archived', 'attachment_restored',
    'file_added', 'file_removed', 'file_archived',
    'template_flow_changed', 'checkoff_list_created', 'checkoff_list_status_changed',
    'checkoff_entry_changed'
  ));

CREATE OR REPLACE FUNCTION private.audit_chapter_task_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := coalesce(new.updated_by, new.deleted_by, new.created_by, (select auth.uid()));
begin
  if tg_op = 'INSERT' then
    insert into public.chapter_task_activity (
      task_id, chapter_id, actor_id, action, to_value
    ) values (
      new.id, new.chapter_id, actor, 'created', new.status
    );
    return new;
  end if;

  if new.priority is distinct from old.priority then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action)
    values (new.id, new.chapter_id, actor, 'priority_changed');
  end if;
  if new.due_date is distinct from old.due_date then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action)
    values (new.id, new.chapter_id, actor, 'due_date_changed');
  end if;
  if new.title is distinct from old.title then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action)
    values (new.id, new.chapter_id, actor, 'title_changed');
  end if;
  if new.description is distinct from old.description then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action)
    values (new.id, new.chapter_id, actor, 'description_changed');
  end if;

  if new.status is distinct from old.status then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value, to_value)
    values (new.id, new.chapter_id, actor, 'status_changed', old.status, new.status);
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value, to_value)
    values (new.id, new.chapter_id, actor, 'assignee_changed', old.assignee_id::text, new.assignee_id::text);
  end if;
  if new.task_type is distinct from old.task_type then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value, to_value)
    values (new.id, new.chapter_id, actor, 'type_changed', old.task_type, new.task_type);
  end if;
  if new.blocked is distinct from old.blocked then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action)
    values (new.id, new.chapter_id, actor, case when new.blocked then 'blocked' else 'unblocked' end);
  end if;
  if new.workstream is distinct from old.workstream then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value, to_value)
    values (new.id, new.chapter_id, actor, 'board_changed', old.workstream, new.workstream);
  end if;
  if new.deleted_at is distinct from old.deleted_at then
    insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action)
    values (new.id, new.chapter_id, actor, case when new.deleted_at is null then 'restored' else 'deleted' end);
  end if;
  return new;
end;
end;
$function$;

revoke all on function private.audit_chapter_task_change()
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.notify_chapter_task_watchers()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  r record;
  primary_assignee uuid;
begin
  -- A task cannot have watchers at the moment it is created.
  if new.action = 'created' then
    return new;
  end if;

  -- Field history is audit-only. A mixed edit still notifies for its
  -- existing actions, without spending a nudge for each changed field.
  if new.action in ('priority_changed', 'due_date_changed', 'title_changed', 'description_changed') then
    return new;
  end if;

  begin
    if new.action in ('deleted', 'restored') then
      select t.assignee_id into primary_assignee
      from public.chapter_tasks t where t.id = new.task_id;
    end if;

    for r in
      select w.user_id from public.chapter_task_watchers w
      where w.task_id = new.task_id
        and (new.actor_id is null or w.user_id <> new.actor_id)
        and not (new.action = 'assignee_changed'
                 and w.user_id::text in (coalesce(new.from_value, ''), coalesce(new.to_value, '')))
        and not (new.action in ('deleted', 'restored')
                 and primary_assignee is not distinct from w.user_id)
    loop
      perform private.notify_member(r.user_id, 'task.watched', '{}'::jsonb, 'tasks');
    end loop;
  exception
    when query_canceled then
      raise warning 'notify_chapter_task_watchers cancelled for activity %', new.id;
    when others then
      raise warning 'notify_chapter_task_watchers failed for activity %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;

  return new;
end;
end;
$function$;

revoke all on function private.notify_chapter_task_watchers()
  from public, anon, authenticated, service_role;

-- Lifecycle review hashes cover pg_get_functiondef, including attributes;
-- the predecessor and db-contract sourceMd5 separately pin prosrc.
-- Check and record only these two reviewed definitions, never unrelated entries.
do $reviewed_definition$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.audit_chapter_task_change()'))
      is distinct from 'd7e646165235a878a20276acfca7367f' then
    raise exception 'task field audit reviewed definition changed';
  end if;
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.notify_chapter_task_watchers()'))
      is distinct from '344886c7064947e7921a4ef948f5509c' then
    raise exception 'task watcher reviewed definition changed';
  end if;
end;
$reviewed_definition$;

insert into private.account_lifecycle_trigger_review
  (kind, schema_name, table_name, object_name, definition_hash)
values
  ('function', 'private', '', 'audit_chapter_task_change()', 'd7e646165235a878a20276acfca7367f'),
  ('function', 'private', '', 'notify_chapter_task_watchers()', '344886c7064947e7921a4ef948f5509c')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
-- End section: task_field_change_activity
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: keep_missing_spanish_blank_in_campaign_saves | #9520 campaign | forward source 8b9359b43177ffd864ef23f57d65f1fb6624f2ca
-- #9520: keep absent Spanish absent in campaign saves. Provisional stamp.
-- A blank Spanish campaign title or choice is saved blank, never as a copy of
-- the English, so an admin's later English correction is what Spanish readers
-- see. English stays required; typed Spanish keeps its bounds. Every ballot and
-- pulse reader already shows the current English for blank Spanish (website
-- and phones read through the shared English fallback), and the
-- record_translations mirror drops the Spanish row on blank. No stored row is
-- rewritten: Spanish that equals the English may be a real translation.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.save_vote_campaign_draft(text,text,text,text,text,timestamp with time zone,integer,text,text,jsonb)'))
      is distinct from 'f5c82eccd4520613ff3bd01f61a9854c' then
    raise exception 'unreviewed predecessor: public.save_vote_campaign_draft' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.save_vote_campaign_draft(p_kind text, p_campaign_id text, p_scope text, p_title_en text, p_title_es text, p_closes_at timestamp with time zone, p_quorum_target integer, p_body_en text, p_body_es text, p_options jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  target_chapter text;
  campaign_id text := nullif(pg_catalog.btrim(coalesce(p_campaign_id, '')), '');
  created boolean := campaign_id is null;
  option_row record;
  max_picks integer;
  option_limit integer;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  if p_scope = 'union' then
    if not private.can_manage_vote_scope(null) then
      raise exception 'campaign scope unavailable' using errcode = '42501';
    end if;
    target_chapter := null;
  elsif p_scope = 'chapter' and caller_chapter is not null then
    if not private.can_manage_vote_scope(caller_chapter) then
      raise exception 'campaign scope unavailable' using errcode = '42501';
    end if;
    target_chapter := caller_chapter;
  else
    raise exception 'campaign scope unavailable' using errcode = '42501';
  end if;

  if p_kind is null or p_kind not in ('ballot', 'pulse') then
    raise exception 'invalid campaign kind' using errcode = '22023';
  end if;
  -- #9520: English is required; Spanish is optional and a blank one stays
  -- blank (readers show the current English). Typed Spanish must still fit.
  -- The refusal text is unchanged: the website and phones match on it.
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title_en, ''))) not between 3 and 160
     or (pg_catalog.btrim(coalesce(p_title_es, '')) <> ''
         and pg_catalog.char_length(pg_catalog.btrim(p_title_es)) not between 3 and 160)
     or p_title_en ~ '[[:cntrl:]]' or p_title_es ~ '[[:cntrl:]]' then
    raise exception 'both campaign titles are required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_en, ''))) > 1000
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_es, ''))) > 1000 then
    raise exception 'campaign details are too long' using errcode = '22023';
  end if;
  if p_closes_at is null then
    raise exception 'close time is required' using errcode = '22023';
  end if;
  if p_kind = 'ballot' and (p_quorum_target is null or p_quorum_target not between 1 and 1000000) then
    raise exception 'ballot quorum is required' using errcode = '22023';
  end if;
  if p_kind = 'pulse' and p_quorum_target is not null then
    raise exception 'pulses do not use quorum' using errcode = '22023';
  end if;
  -- Older clients send the bare array. They preserve a saved draft's limit.
  if p_kind = 'ballot' and pg_catalog.jsonb_typeof(p_options) = 'object' then
    if pg_catalog.jsonb_typeof(p_options->'maxSelections') is distinct from 'number'
       or coalesce(p_options->>'maxSelections', '') !~ '^[0-9]{1,3}$' then
      raise exception 'invalid ballot selection limit' using errcode = '22023';
    end if;
    max_picks := (p_options->>'maxSelections')::integer;
    p_options := p_options->'options';
  end if;
  option_limit := case when p_kind = 'ballot' then 100 else 20 end;
  if coalesce(pg_catalog.jsonb_typeof(p_options), '') <> 'array' then
    raise exception 'campaigns need between 2 and % options', option_limit using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_options) not between 2 and option_limit then
    raise exception 'campaigns need between 2 and % options', option_limit using errcode = '22023';
  end if;
  if max_picks is not null and max_picks not between 1 and pg_catalog.jsonb_array_length(p_options) then
    raise exception 'invalid ballot selection limit' using errcode = '22023';
  end if;
  for option_row in
    select value, ordinality from pg_catalog.jsonb_array_elements(p_options) with ordinality
  loop
    if pg_catalog.char_length(pg_catalog.btrim(coalesce(option_row.value->>'labelEn', ''))) not between 1 and 160
       or pg_catalog.char_length(pg_catalog.btrim(coalesce(option_row.value->>'labelEs', ''))) > 160
       or (option_row.value->>'labelEn') ~ '[[:cntrl:]]'
       or (option_row.value->>'labelEs') ~ '[[:cntrl:]]' then
      raise exception 'both option labels are required' using errcode = '22023';
    end if;
  end loop;

  if campaign_id is null then
    campaign_id := p_kind || '-' || extensions.gen_random_uuid()::text;
  end if;

  if p_kind = 'ballot' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('member_ballots:order_index'));
    if created then
      insert into public.member_ballots
        (id, title, title_es, body, body_es, closes_at, active, order_index,
         quorum_target, chapter_id, campaign_state, created_by, max_selections)
      values
        (campaign_id, pg_catalog.btrim(p_title_en), pg_catalog.btrim(coalesce(p_title_es, '')),
         pg_catalog.btrim(coalesce(p_body_en, '')), pg_catalog.btrim(coalesce(p_body_es, '')),
         p_closes_at, false, coalesce((select pg_catalog.max(order_index) + 1 from public.member_ballots), 1),
         p_quorum_target, target_chapter, 'draft', caller, coalesce(max_picks, 1));
    else
      update public.member_ballots b
      set title = pg_catalog.btrim(p_title_en), title_es = pg_catalog.btrim(coalesce(p_title_es, '')),
          body = pg_catalog.btrim(coalesce(p_body_en, '')), body_es = pg_catalog.btrim(coalesce(p_body_es, '')),
          closes_at = p_closes_at, quorum_target = p_quorum_target, chapter_id = target_chapter,
          max_selections = coalesce(max_picks, b.max_selections)
      where b.id = campaign_id and b.campaign_state = 'draft' and b.archived_at is null
        and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
      returning b.max_selections into max_picks;
      if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
      if max_picks > pg_catalog.jsonb_array_length(p_options) then
        raise exception 'invalid ballot selection limit' using errcode = '22023';
      end if;
      delete from public.member_ballot_options where ballot_id = campaign_id;
    end if;
    insert into public.member_ballot_options (id, ballot_id, label, label_es, order_index)
    select campaign_id || '-option-' || extensions.gen_random_uuid()::text, campaign_id,
      pg_catalog.btrim(value->>'labelEn'), pg_catalog.btrim(coalesce(value->>'labelEs', '')), ordinality::integer
    from pg_catalog.jsonb_array_elements(p_options) with ordinality;
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('member_surveys:order_index'));
    if created then
      insert into public.member_surveys
        (id, title, title_es, body, body_es, closes_at, active, order_index,
         chapter_id, campaign_state, created_by)
      values
        (campaign_id, pg_catalog.btrim(p_title_en), pg_catalog.btrim(coalesce(p_title_es, '')),
         pg_catalog.btrim(coalesce(p_body_en, '')), pg_catalog.btrim(coalesce(p_body_es, '')),
         p_closes_at, false, coalesce((select pg_catalog.max(order_index) + 1 from public.member_surveys), 1),
         target_chapter, 'draft', caller);
    else
      update public.member_surveys s
      set title = pg_catalog.btrim(p_title_en), title_es = pg_catalog.btrim(coalesce(p_title_es, '')),
          body = pg_catalog.btrim(coalesce(p_body_en, '')), body_es = pg_catalog.btrim(coalesce(p_body_es, '')),
          closes_at = p_closes_at, chapter_id = target_chapter
      where s.id = campaign_id and s.campaign_state = 'draft' and s.archived_at is null
        and private.can_manage_vote_campaign(s.organization_id, s.chapter_id);
      if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
      delete from public.member_survey_options where survey_id = campaign_id;
    end if;
    insert into public.member_survey_options (id, survey_id, label, label_es, order_index)
    select campaign_id || '-option-' || extensions.gen_random_uuid()::text, campaign_id,
      pg_catalog.btrim(value->>'labelEn'), pg_catalog.btrim(coalesce(value->>'labelEs', '')), ordinality::integer
    from pg_catalog.jsonb_array_elements(p_options) with ordinality;
  end if;

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, case when created then 'create_campaign' else 'update_campaign_draft' end,
    pg_catalog.jsonb_build_object('campaignId', campaign_id, 'kind', p_kind,
      'scope', p_scope, 'state', 'draft'));

  return pg_catalog.jsonb_build_object('id', campaign_id, 'kind', p_kind, 'state', 'draft');
end;
end;
$function$;
-- End section: keep_missing_spanish_blank_in_campaign_saves
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: listed_languages_in_sso_and_public_requests | #9520 listed languages | forward source 8b9359b43177ffd864ef23f57d65f1fb6624f2ca
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520): directory
-- (single sign-on) provisioning and the two public request forms keep a
-- language that is on the list, instead of turning every code but Spanish into
-- English. The owner ruled on November 22, 2026 for "languages as a list";
-- English and Spanish remain the only languages that ship, and no language is
-- added here. The columns these writers fill already reference private.languages
-- (20261206104040); only the writers still named the pair.
--
-- Each function is re-emitted from its current definition; the only change is
--   case when <code> = 'es' then 'es' else 'en' end
-- becoming
--   case when private.is_language(<code>) then <code> else 'en' end
-- so English and Spanish behave exactly as before, an unlisted, wrongly cased
-- or null code still becomes English, and every check, privilege, error text
-- and copy choice stays as it was. If a live definition differs from the one
-- reviewed here, the migration stops instead of replacing it.


do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.scim_upsert_user(uuid, uuid, jsonb, text)', 'c72efe4c2b74bf206015403980413ad4'),
    ('public.submit_ask_your_union_request(text, text, text, text, text, text, boolean, text, text, text, text, text)', '3e590639ed7968a80755f2bc8c7b0782'),
    ('public.submit_invite_request(text, text, text, text, text, text, text, text)', 'fe42b6d7d83f6655c6883848ebcfbe93')
  ) as v(signature, source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.source_md5 then
      raise exception 'definition of % differs from the reviewed source; stop', reviewed.signature;
    end if;
  end loop;
end;
$guard$;

-- public.scim_upsert_user: current definition from 20261022061913_scim_conflict_constraint_labels.sql; only the language coercion changes.
create or replace function public.scim_upsert_user(
  p_organization_id uuid,
  p_user_id uuid,
  p_user jsonb,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  user_row public.scim_users%rowtype;
  clean_name text;
  directory_name text;
  invitation jsonb;
  created boolean := false;
  renamed_account boolean := false;
  conflict_constraint text;
begin
  perform private.scim_require_service();
  if p_user is null or pg_catalog.jsonb_typeof(p_user) <> 'object' then
    raise exception 'invalid scim user' using errcode = '22023';
  end if;
  clean_name := pg_catalog.lower(pg_catalog.btrim(coalesce(p_user ->> 'userName', '')));
  directory_name := pg_catalog.lower(pg_catalog.btrim(coalesce(p_user ->> 'directoryUserName', p_user ->> 'userName', '')));
  if directory_name = '' or pg_catalog.char_length(directory_name) > 254 or directory_name ~ '[[:cntrl:]]' then
    raise exception 'invalid directory userName' using errcode = '22023';
  end if;
  -- Serialize both directory-name and canonical-address uniqueness per tenant.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scim-directory-user:' || p_organization_id::text, 509));
  if p_user_id is null then
    if exists (select 1 from public.scim_users u
               where u.organization_id = p_organization_id
                 and (u.user_name = clean_name or u.directory_user_name = directory_name)) then
      return pg_catalog.jsonb_build_object('outcome', 'conflict');
    end if;
    insert into public.scim_users
      (organization_id, user_name, directory_user_name, external_id, given_name, family_name, display_name, active, locale)
    values
      (p_organization_id, clean_name, directory_name, nullif(p_user ->> 'externalId', ''), nullif(p_user ->> 'givenName', ''),
       nullif(p_user ->> 'familyName', ''), nullif(p_user ->> 'displayName', ''),
       coalesce((p_user ->> 'active')::boolean, true),
       case when private.is_language(p_user ->> 'locale') then p_user ->> 'locale' else 'en' end)
    returning * into user_row;
    created := true;
  else
    select * into user_row from public.scim_users u
    where u.id = p_user_id and u.organization_id = p_organization_id
    for update;
    if not found then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    if exists (
      select 1 from public.scim_users u
      where u.organization_id = p_organization_id and u.id <> user_row.id
        and (u.user_name = clean_name or u.directory_user_name = directory_name)) then
      return pg_catalog.jsonb_build_object('outcome', 'conflict');
    end if;
    if user_row.auth_user_id is null then
      perform private.scim_reconcile_user(user_row.id, null);
      select * into user_row from public.scim_users where id = user_row.id;
    end if;
    if clean_name <> user_row.user_name then
      if user_row.provisioning_state = 'invited' then
        -- Nobody accepted yet: the old address's open invitation is withdrawn
        -- and the new address is invited below.
        perform private.scim_revoke_pending_invitations(p_organization_id, user_row.user_name);
      elsif user_row.provisioning_state in ('active', 'reactivation_invited') then
        -- An account already holds the old address. SCIM never rewrites a
        -- sign-in address or invites a second account for the same person:
        -- an admin moves the address (sign-in recovery), after which the next
        -- sync matches the account again.
        renamed_account := true;
      end if;
    end if;
    update public.scim_users
    set provisioning_state = case when renamed_account then 'needs_admin' else provisioning_state end,
        state_reason = case when renamed_account then 'user_name_changed' else state_reason end,
        user_name = clean_name,
        directory_user_name = directory_name,
        external_id = nullif(p_user ->> 'externalId', ''),
        given_name = nullif(p_user ->> 'givenName', ''),
        family_name = nullif(p_user ->> 'familyName', ''),
        display_name = nullif(p_user ->> 'displayName', ''),
        active = coalesce((p_user ->> 'active')::boolean, true),
        locale = case when private.is_language(p_user ->> 'locale') then p_user ->> 'locale' else 'en' end,
        invitation_id = case when clean_name <> user_row.user_name then null else invitation_id end,
        version = version + 1,
        updated_at = pg_catalog.clock_timestamp()
    where id = user_row.id
    returning * into user_row;
  end if;
  invitation := private.scim_reconcile_user(user_row.id, p_token_hash);
  select * into user_row from public.scim_users where id = user_row.id;
  return pg_catalog.jsonb_build_object(
    'outcome', case when created then 'created' else 'updated' end,
    'user', private.scim_user_json(user_row),
    'invitation', invitation);
exception when unique_violation then
  -- Roll back the entire create/update (including reconciliation side effects)
  -- before the old or new endpoint maps this result to SCIM 409 uniqueness.
  -- The outcome stays 'conflict' for every endpoint version; `conflict` names
  -- the constraint so the API reports a binding collision as one.
  get stacked diagnostics conflict_constraint = constraint_name;
  return pg_catalog.jsonb_build_object('outcome', 'conflict', 'conflict',
    case
      when conflict_constraint in ('scim_users_organization_user_name_key', 'scim_users_organization_directory_name_key') then 'userName'
      when conflict_constraint = 'scim_users_organization_auth_user_key' then 'binding'
      else 'other'
    end);
end;
end;
$function$;

-- public.submit_ask_your_union_request: current definition from 20261118183000_ask_your_union_requests.sql; only the language coercion changes.
create or replace function public.submit_ask_your_union_request(
  p_email text,
  p_name text,
  p_union_name text,
  p_union_catalog_key text,
  p_union_contact text,
  p_note text,
  p_share_name boolean,
  p_locale text,
  p_campaign_code text,
  p_website text,
  p_scope_hash text,
  p_email_scope_hash text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  requester_name text := nullif(pg_catalog.btrim(coalesce(p_name, '')), '');
  union_name text := nullif(pg_catalog.btrim(coalesce(p_union_name, '')), '');
  catalog_key text := nullif(pg_catalog.btrim(coalesce(p_union_catalog_key, '')), '');
  contact_line text := nullif(pg_catalog.btrim(coalesce(p_union_contact, '')), '');
  note text := nullif(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(coalesce(p_note, ''), pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10)), pg_catalog.chr(13), pg_catalog.chr(10))), '');
  code text := nullif(pg_catalog.btrim(coalesce(p_campaign_code, '')), '');
  locale_value text := case when private.is_language(p_locale) then p_locale else 'en' end;
  moment timestamptz := clock_timestamp();
  derived_suppression_scope_hash text;
  network_allowed boolean;
  payload_invalid boolean;
  stored boolean := false;
  notify boolean := false;
  union_request_count integer;
  catalog_profile jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;

  -- Honeypot submissions receive the same answer without a row or a limit hit.
  if pg_catalog.btrim(coalesce(p_website, '')) <> '' then
    return pg_catalog.jsonb_build_object('accepted', true, 'stored', false, 'notify', false);
  end if;

  network_allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'network-15m', 20, interval '15 minutes'
  );

  payload_invalid := char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or normalized_email ~ '[[:cntrl:]]'
    or requester_name is null
    or char_length(requester_name) not between 2 and 120
    or requester_name ~ '[[:cntrl:]]'
    or union_name is null
    or char_length(union_name) not between 2 and 160
    or union_name ~ '[[:cntrl:]]'
    or (catalog_key is not null and catalog_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$')
    or (contact_line is not null and (char_length(contact_line) > 300 or contact_line ~ '[[:cntrl:]]'))
    or (note is not null and (char_length(note) > 1000
      or pg_catalog.translate(note, pg_catalog.chr(10), '') ~ '[[:cntrl:]]'))
    or p_share_name is null
    or code is null
    or code !~ '^m-[a-z0-9][a-z0-9-]{0,29}$';

  -- A union picked in the directory must be a live directory entry, and the
  -- name stored for it is the directory's own, never the one the browser
  -- sent: a request cannot attach another name to a real entry, or a key
  -- that names nothing. The public profile read applies the catalog's own
  -- rules (retired and duplicate entries and an inactive release are unknown).
  if network_allowed and not payload_invalid and catalog_key is not null then
    catalog_profile := public.get_union_catalog_profile(catalog_key);
    if (catalog_profile ->> 'found') is distinct from 'true'
       or (catalog_profile #>> '{organization,key}') is distinct from catalog_key then
      payload_invalid := true;
    else
      union_name := nullif(pg_catalog.btrim(pg_catalog.left(
        pg_catalog.btrim(coalesce(catalog_profile #>> '{organization,name}', '')), 160)), '');
      payload_invalid := union_name is null or char_length(union_name) < 2 or union_name ~ '[[:cntrl:]]';
    end if;
  end if;

  if network_allowed and not payload_invalid then
    -- The per-address day cap bounds the team's notifications, not the stored
    -- request: a correction past it still replaces the details on file.
    notify := private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'email-interest-day', 3, interval '1 day'
    );
    derived_suppression_scope_hash := private.public_interest_suppression_scope(normalized_email);
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'public-interest-suppression:' || derived_suppression_scope_hash,
        509
      )
    );

    -- A stopped address stores nothing and learns nothing. A second request
    -- from the same address replaces the stored details and moves it to the
    -- top of the queue. For the same union the operator's status stays; a
    -- repeat that names another union is a new request for that union, so it
    -- goes back to new. The operator's note stays either way.
    if not exists (
      select 1
      from private.public_interest_suppressions as suppression
      where suppression.suppression_scope_hash = derived_suppression_scope_hash
    ) then
      insert into public.public_interest_submissions as on_file (
        email, name, interest, locale, source, organization_name, note,
        campaign_code, union_catalog_key, union_contact, share_name
      ) values (
        normalized_email, requester_name, 'ask_your_union', locale_value, 'ask-your-union',
        union_name, note, code, catalog_key, contact_line, p_share_name
      )
      on conflict (email, interest) do update
        set name = excluded.name,
            organization_name = excluded.organization_name,
            note = excluded.note,
            locale = excluded.locale,
            campaign_code = excluded.campaign_code,
            union_catalog_key = excluded.union_catalog_key,
            union_contact = excluded.union_contact,
            share_name = excluded.share_name,
            status = case when on_file.campaign_code is distinct from excluded.campaign_code
              then 'new' else on_file.status end,
            status_changed_at = case when on_file.campaign_code is distinct from excluded.campaign_code
              then null else on_file.status_changed_at end,
            consent_at = moment,
            last_submitted_at = moment;
      stored := found;

      -- How many members have asked for this union, for the team's
      -- notification only: the browser never receives it.
      if stored then
        select pg_catalog.count(*)::integer
        into union_request_count
        from public.public_interest_submissions as request
        where request.organization_id is null
          and request.source = 'ask-your-union'
          and request.campaign_code = code;
      end if;
    end if;
  end if;

  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'stored', stored,
    'notify', stored and notify,
    'unionRequestCount', union_request_count,
    'unionName', case when stored then union_name end
  );
end;
$$;

-- public.submit_invite_request: current definition from 20261118160000_intake_review_operator_queue.sql; only the language coercion changes.
create or replace function public.submit_invite_request(
  p_email text,
  p_name text,
  p_organization_name text,
  p_note text,
  p_locale text,
  p_website text,
  p_scope_hash text,
  p_email_scope_hash text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  requester_name text := nullif(pg_catalog.btrim(coalesce(p_name, '')), '');
  organization_name text := nullif(pg_catalog.btrim(coalesce(p_organization_name, '')), '');
  note text := nullif(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(coalesce(p_note, ''), pg_catalog.chr(13) || pg_catalog.chr(10), pg_catalog.chr(10)), pg_catalog.chr(13), pg_catalog.chr(10))), '');
  locale_value text := case when private.is_language(p_locale) then p_locale else 'en' end;
  moment timestamptz := clock_timestamp();
  derived_suppression_scope_hash text;
  network_allowed boolean;
  payload_invalid boolean;
  stored boolean := false;
  notify boolean := false;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;

  -- Honeypot submissions receive the same answer without a row or a limit hit.
  if pg_catalog.btrim(coalesce(p_website, '')) <> '' then
    return pg_catalog.jsonb_build_object('accepted', true, 'stored', false, 'notify', false);
  end if;

  network_allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'network-15m', 20, interval '15 minutes'
  );

  payload_invalid := char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or normalized_email ~ '[[:cntrl:]]'
    or requester_name is null
    or char_length(requester_name) not between 2 and 120
    or requester_name ~ '[[:cntrl:]]'
    or organization_name is null
    or char_length(organization_name) not between 2 and 160
    or organization_name ~ '[[:cntrl:]]'
    or (note is not null and (char_length(note) > 1000
      or pg_catalog.translate(note, pg_catalog.chr(10), '') ~ '[[:cntrl:]]'));

  if network_allowed and not payload_invalid then
    -- The per-address day cap bounds the support emails, not the stored
    -- request: a correction past it still replaces the details on file.
    notify := private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'email-interest-day', 3, interval '1 day'
    );
    derived_suppression_scope_hash := private.public_interest_suppression_scope(normalized_email);
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'public-interest-suppression:' || derived_suppression_scope_hash,
        509
      )
    );

    -- A stopped address stores nothing and learns nothing. A second request
    -- from the same address replaces the stored details and moves it to the
    -- top of the queue; the operator's status and note stay.
    if not exists (
      select 1
      from private.public_interest_suppressions as suppression
      where suppression.suppression_scope_hash = derived_suppression_scope_hash
    ) then
      insert into public.public_interest_submissions (
        email, name, interest, locale, source, organization_name, note
      ) values (
        normalized_email, requester_name, 'request_invite', locale_value, 'request-invite',
        organization_name, note
      )
      on conflict (email, interest) do update
        set name = excluded.name,
            organization_name = excluded.organization_name,
            note = excluded.note,
            locale = excluded.locale,
            consent_at = moment,
            last_submitted_at = moment;
      stored := found;
    end if;
  end if;

  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return pg_catalog.jsonb_build_object('accepted', true, 'stored', stored, 'notify', stored and notify);
end;
$$;

revoke all on function public.scim_upsert_user(uuid, uuid, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.scim_upsert_user(uuid, uuid, jsonb, text) to service_role;
revoke all on function public.submit_ask_your_union_request(text, text, text, text, text, text, boolean, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_ask_your_union_request(text, text, text, text, text, text, boolean, text, text, text, text, text)
  to service_role;
revoke all on function public.submit_invite_request(text, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_invite_request(text, text, text, text, text, text, text, text)
  to service_role;
-- End section: listed_languages_in_sso_and_public_requests
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: task_quick_add_support_copy_and_search | #13581 #14158 #13238 | forward source 27222ebd1d55a386c0e4b46ed64c5f3ac2db1539
-- Batch A (Slot 3, placeholder 20261214131500, HELD LOCAL ONLY):
--   1. #13581: public.create_chapter_task_from_message (atomic message-linked task creation)
--   2. #14158 (picks 4aA & 6A): public.get_member_support_workspace(text) + 12 private.notification_copy rows
--   3. #13238: public.search_coordinator_people_candidates(uuid, text) (read-only Coordinator Add picker)
-- Disjoint functions and tables, one atomic transaction, shared 5s/60s lock/statement limits, one inverse rollback.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare
  workspace regprocedure := 'public.get_member_support_workspace(text)'::regprocedure;
begin
  if pg_catalog.to_regprocedure('public.create_chapter_task_from_message(jsonb,text,text,text,uuid)') is not null then
    raise exception 'already exists: public.create_chapter_task_from_message' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('public.search_coordinator_people_candidates(uuid,text)') is not null then
    raise exception 'already exists: public.search_coordinator_people_candidates' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(workspace)) is distinct from 'bceace5b6e3451fe915749bbf7720004' then
    raise exception 'unreviewed predecessor: public.get_member_support_workspace(text)' using errcode = '55000';
  end if;
  -- CREATE OR REPLACE keeps ownership and grants. Refuse unexpected readers.
  if not pg_catalog.has_function_privilege('authenticated', workspace, 'execute')
    or pg_catalog.has_function_privilege('anon', workspace, 'execute')
    or pg_catalog.has_function_privilege('service_role', workspace, 'execute')
    or exists (
      select 1 from pg_catalog.pg_proc p,
        lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where p.oid = workspace and a.grantee <> p.proowner
        and (a.grantee <> 'authenticated'::regrole or a.is_grantable)
    ) then
    raise exception 'unexpected workspace grants' using errcode = '55000';
  end if;
end;
$preflight$;

-- Part 1 (#13581): Preserve the canonical connected creator's source resolution,
-- staff/MFA checks and source lock. Optional task choices and provenance commit
-- together. Neither source contents nor access rights are copied to the task.
create function public.create_chapter_task_from_message(
  p_fields jsonb,
  p_kind text,
  p_id text,
  p_chapter_id text default null,
  p_organization_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  learning_parent uuid;
  caller uuid := (select auth.uid());
  caller_chapter text;
  src jsonb;
  src_id text;
  storage_kind text;
  task_title text;
  attachment_label text;
  task_workstream text;
  task_row public.chapter_tasks%rowtype;
  attachment_row public.chapter_task_attachments%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    perform private.cw_fail('not_authorized', '42501', 'authentication required');
  end if;
  if p_kind is null or p_kind not in ('private_message', 'channel_post') then
    perform private.cw_fail('capability_unavailable', '22023', 'task creation is not offered for this source', 'not_offered');
  end if;

  -- Scope assertions are required for this sheet; they grant no authority.
  if p_chapter_id is null or p_organization_id is null then
    perform private.cw_fail('scope_changed', '22023', 'source scope required');
  end if;
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object'
     or pg_catalog.jsonb_typeof(p_fields -> 'title') is distinct from 'string'
     or pg_catalog.char_length(pg_catalog.btrim(p_fields ->> 'title')) not between 1 and 160
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_fields) k(name)
                where k.name <> all(array['title','status','due_date','assignee_id','workstream']))
     or coalesce(p_fields ->> 'status', 'to_do') not in ('backlog','to_do','in_progress','needs_review','done') then
    raise exception 'invalid task fields' using errcode = '22023';
  end if;

  -- Same serialization the chapter switcher uses, so the caller's chapter is
  -- authorized and used under one lock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));
  select p.chapter_id into caller_chapter from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable');
  end if;
  if not private.member_has_chapter_staff_grant(
       caller_chapter, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    perform private.cw_fail('not_authorized', '42501', 'staff role required', 'staff_grant_required');
  end if;

  src := private.cw_resolve_source(caller, p_kind, p_id);
  if not coalesce((src ->> 'ok')::boolean, false) then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable');
  end if;
  if not private.cw_scope_matches(src, p_chapter_id, p_organization_id) then
    perform private.cw_fail('scope_changed', '22023', 'source scope changed');
  end if;
  -- A task is created in the caller's CURRENT chapter for a source of that same
  -- chapter. A stale reference (the caller switched chapter after opening it)
  -- never lands work in a different chapter than the source belongs to.
  if src ->> 'chapterId' is distinct from caller_chapter then
    perform private.cw_fail('scope_changed', '22023', 'source is not in your current chapter', 'chapter_mismatch');
  end if;
  src_id := src ->> 'id';
  storage_kind := case p_kind when 'private_message' then 'message' else p_kind end;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      caller_chapter || pg_catalog.chr(31) || storage_kind || pg_catalog.chr(31) || src_id, 0));

  select a.* into attachment_row
  from public.chapter_task_attachments a
  where a.chapter_id = caller_chapter and a.source_kind = storage_kind and a.source_id = src_id;
  if found then
    select t.* into task_row from public.chapter_tasks t
    where t.id = attachment_row.task_id and t.deleted_at is null;
    if not found then
      perform private.cw_fail('capability_unavailable', '22023', 'linked task was deleted', 'linked_task_deleted');
    end if;
    return pg_catalog.jsonb_build_object(
      'created', false,
      'task', pg_catalog.to_jsonb(task_row),
      'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
      'taskKey', pg_catalog.lower(task_row.chapter_id) || '-' || task_row.task_number::text,
      'href', '/m/tasks?task=' || task_row.id::text);
  end if;

  if src ->> 'state' = 'removed' then
    perform private.cw_fail('source_unavailable', '22023', 'source unavailable', 'source_removed');
  end if;

  task_title := pg_catalog.btrim(p_fields ->> 'title');
  attachment_label := case p_kind
    when 'private_message' then case when src ->> 'senderKind' = 'member' then 'Authorized member message' else 'Authorized message' end
    when 'channel_post' then 'Authorized channel post'
    else 'Authorized event' end;

  select w.name into task_workstream
  from public.chapter_workstreams w
  where w.chapter_id = caller_chapter and w.archived_at is null
    and (p_fields ->> 'workstream' is null or w.name = p_fields ->> 'workstream')
  order by
    (pg_catalog.lower(pg_catalog.btrim(w.name)) = 'general') desc,
    pg_catalog.lower(pg_catalog.btrim(w.name)), w.name, w.id
  limit 1
  for key share of w;
  if task_workstream is null then
    perform private.cw_fail('capability_unavailable', '22023', 'chapter has no available task workstream', 'no_workstream');
  end if;

  insert into public.chapter_tasks (
    title, description, status, priority, task_type, workstream,
    assignee_id, start_date, due_date, progress, blocked, milestone, order_index
  ) values (
    task_title, '', coalesce(p_fields ->> 'status', 'to_do'), 'medium', 'general', task_workstream,
    (p_fields ->> 'assignee_id')::uuid, null, (p_fields ->> 'due_date')::date, 0, false, false, 0
  ) returning * into task_row;

  insert into public.chapter_task_attachments (
    task_id, chapter_id, label, record_url, created_by, source_kind, source_id
  ) values (
    task_row.id, caller_chapter, attachment_label, src ->> 'href', caller, storage_kind, src_id
  ) returning * into attachment_row;

  insert into public.chapter_task_activity (
    task_id, chapter_id, actor_id, action, to_value
  ) values (
    task_row.id, caller_chapter, caller, 'attachment_added', attachment_row.id::text
  );

  learning_parent := private.learning_task_journal('task_create', task_row.id, null);
  perform private.learning_journal_append('task_link_add', 'public.chapter_task_attachments', attachment_row.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_edge_state('public.chapter_task_attachments', attachment_row.id::text)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'created', true,
    'task', pg_catalog.to_jsonb(task_row),
    'attachment', case when attachment_row.archived_at is null then pg_catalog.to_jsonb(attachment_row) end,
    'taskKey', pg_catalog.lower(task_row.chapter_id) || '-' || task_row.task_number::text,
    'href', '/m/tasks?task=' || task_row.id::text);
end;
end;
$function$;

revoke all on function public.create_chapter_task_from_message(jsonb,text,text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.create_chapter_task_from_message(jsonb,text,text,text,uuid) to authenticated;

-- Part 2 (#14158, picks 4aA and 6A): Member-only copy identity + own HR authorship
-- and 12 future signed-in setback notice translations; no change to stored history.
CREATE OR REPLACE FUNCTION public.get_member_support_workspace(p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  if p_selected_hat is null
     or p_selected_hat not in ('member', 'steward', 'coordinator', 'advisor', 'admin', 'vp') then
    raise exception 'invalid hat' using errcode = '22023';
  end if;

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  -- #13791: the worn hat, not a held role, decides what staff rows leave.
  staff boolean := p_selected_hat <> 'member'
    and (private.has_organization_role(org, array[p_selected_hat])
      or (p_selected_hat = 'steward' and exists (
        select 1 from public.member_role_chapters rc
        join public.chapters c on c.id = rc.chapter_id and c.organization_id = org
        join public.member_chapter_memberships cm
          on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
        where rc.user_id = caller and rc.role = 'steward')
        and (not private.staff_mfa_required(org) or private.has_second_factor(caller))));
  floor_size integer := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25));
begin
  -- The same active roster feeds HR targets and mentorship. Run the full
  -- session, membership and steward-scope predicate once per person in this
  -- snapshot. Include the caller in the check: owning a request lets them
  -- read it, but only actual coverage can make canReview true.
  return (
  with covered as materialized (
    select m.user_id
    from public.organization_memberships m
    where staff and p_selected_hat = 'steward'
      and m.organization_id = org and m.status = 'active'
      and private.member_support_covers_member(org, m.user_id)
  ), readable_requests as materialized (
    select a.id, a.member_user_id, a.request_type, a.description, a.status, a.staff_note,
           a.submitted_at, a.resolved_at, a.updated_at
    from public.member_accommodation_requests a
    where a.organization_id = org
      and ((not staff and a.member_user_id = caller)
        or (staff and p_selected_hat = 'steward' and
          (a.member_user_id = caller or a.member_user_id in (select user_id from covered))))
  )
  select pg_catalog.jsonb_build_object(
    'state', 'ready',
    'organizationId', org,
    'staff', staff,
    'configurationStaff', private.has_organization_role(org, array[p_selected_hat]),
    'supportAccess', pg_catalog.jsonb_build_object(
      'mode', case when not staff then 'member' when p_selected_hat = 'steward' then 'steward' else 'totals' end,
      'hasCoveringSteward', case when not staff then exists (
        select 1 from (
          select g.user_id from public.organization_role_grants g where g.organization_id = org and g.role = 'steward'
          union
          select r.user_id from public.member_role_chapters r
          join public.chapters c on c.id = r.chapter_id and c.organization_id = org
          where r.role = 'steward') candidate
        where private.steward_reader_covers_member(candidate.user_id, caller)) end),
    'supportSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'floor', floor_size,
      'accommodations', (select case when pg_catalog.count(distinct a.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_accommodation_requests a where a.organization_id = org),
      'hrContacts', (select case when pg_catalog.count(distinct h.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_hr_contacts h where h.organization_id = org),
      'emergencyAlerts', (select case when pg_catalog.count(distinct c.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_emergency_checklists c where c.organization_id = org and c.status = 'alerted')) end,
    'emergencyChecklists', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'memberUserId', c.member_user_id,
        'memberLabel', private.member_support_member_label(c.member_user_id),
        'scenario', c.scenario, 'status', c.status,
        'completedSteps', c.completed_steps, 'notes', c.notes,
        'alertedAt', c.alerted_at, 'resolvedAt', c.resolved_at, 'updatedAt', c.updated_at,
        -- #13805: how many people the latest urgent alert notified.
        'stewardsNotified', c.stewards_notified
      ) order by c.updated_at desc)
      from public.member_emergency_checklists c
      where c.organization_id = org
        and ((not staff and c.member_user_id = caller) or (staff and p_selected_hat = 'steward'
          and (c.member_user_id = caller or (c.status = 'alerted' and c.member_user_id in (select user_id from covered)))))
    ), '[]'::jsonb),
    'accommodations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'memberUserId', a.member_user_id,
        'memberLabel', private.member_support_member_label(a.member_user_id),
        'requestType', a.request_type, 'description', a.description,
        'status', a.status, 'staffNote', a.staff_note,
        'canReview', staff and p_selected_hat = 'steward' and a.member_user_id in (select user_id from covered),
        'submittedAt', a.submitted_at, 'resolvedAt', a.resolved_at, 'updatedAt', a.updated_at
      ) order by a.submitted_at desc)
      from readable_requests a
    ), '[]'::jsonb),
    'accommodationSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'total', null, 'open', null, 'approved', null, 'denied', null, 'withdrawn', null) else (
      select pg_catalog.jsonb_build_object(
        'total', pg_catalog.count(*),
        'open', pg_catalog.count(*) filter (where a.status in ('submitted', 'under_review')),
        'approved', pg_catalog.count(*) filter (where a.status = 'approved'),
        'denied', pg_catalog.count(*) filter (where a.status = 'denied'),
        'withdrawn', pg_catalog.count(*) filter (where a.status = 'withdrawn')
      ) from readable_requests a
    ) end,
    'hrDirectory', (
      select pg_catalog.jsonb_build_object(
        'id', d.organization_id, 'name', d.name, 'title', d.title,
        'department', d.department, 'email', d.email, 'phone', d.phone,
        'hours', d.hours, 'notes', d.notes, 'enabled', d.enabled
      ) from public.organization_hr_directory d
      where d.organization_id = org and d.enabled
    ),
    -- #13808: staff learn that a contact exists but is switched off, so a
    -- save from the apps keeps it off; members learn nothing of it.
    'hrDirectoryHidden', private.has_organization_role(org, array[p_selected_hat]) and exists (
      select 1 from public.organization_hr_directory d
      where d.organization_id = org and not d.enabled
    ),
    'hrContacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'memberUserId', h.member_user_id,
        'memberLabel', private.member_support_member_label(h.member_user_id),
        'writtenByMe', p_selected_hat = 'member' and h.organization_id = org
          and h.member_user_id = caller and coalesce(h.actor_user_id = caller, false),
        'channel', h.channel, 'purpose', h.purpose, 'disposition', h.disposition,
        'note', h.note, 'occurredAt', h.occurred_at,
        'followUpOn', h.follow_up_on, 'createdAt', h.created_at
      ) order by h.occurred_at desc)
      from public.member_hr_contacts h
      where h.organization_id = org and ((not staff and h.member_user_id = caller) or (staff and p_selected_hat = 'steward' and
        (h.member_user_id = caller or h.member_user_id in (select user_id from covered))))
    ), '[]'::jsonb),
    'onboardingProgram', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'title', s.title, 'description', s.description,
        'position', s.position, 'active', s.active
      ) order by s.position, s.id)
      from public.organization_onboarding_steps s
      where s.organization_id = org and (s.active or private.has_organization_role(org, array[p_selected_hat]))
    ), '[]'::jsonb),
    'onboardingPlan', (
      select pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id, 'status', p.status,
        'completedStepIds', p.completed_step_ids, 'startedAt', p.started_at,
        'completedAt', p.completed_at,
        'assignedByLabel', private.member_support_member_label(p.assigned_by)
      ) from public.member_onboarding_plans p
      where p.organization_id = org and p.member_user_id = caller
    ),
    'onboardingRoster', case when private.has_organization_role(org, array[p_selected_hat]) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id,
        'memberLabel', private.member_support_member_label(p.member_user_id),
        'status', p.status, 'completedStepIds', p.completed_step_ids,
        'startedAt', p.started_at, 'completedAt', p.completed_at
      ) order by p.updated_at desc)
      from public.member_onboarding_plans p where p.organization_id = org
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mentorshipPairs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'mentorUserId', p.mentor_user_id, 'menteeUserId', p.mentee_user_id,
        'mentorLabel', private.member_support_member_label(p.mentor_user_id),
        'menteeLabel', private.member_support_member_label(p.mentee_user_id),
        'status', p.status, 'startedOn', p.started_on, 'endedOn', p.ended_on,
        'outcome', p.outcome,
        'goals', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', g.id, 'title', g.title, 'completed', g.completed,
          'completedAt', g.completed_at
        ) order by g.created_at) from public.member_mentorship_goals g where g.pair_id = p.id), '[]'::jsonb),
        'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', n.id, 'authorLabel', private.member_support_member_label(n.author_user_id),
          'body', n.body, 'createdAt', n.created_at
        ) order by n.created_at desc) from public.member_mentorship_notes n where n.pair_id = p.id), '[]'::jsonb)
      ) order by p.updated_at desc)
      from public.member_mentorship_pairs p
      where p.organization_id = org
        and ((not staff and (p.mentor_user_id = caller or p.mentee_user_id = caller))
          or (staff and p_selected_hat = 'steward' and
            (p.mentor_user_id = caller or p.mentee_user_id = caller
              or p.mentee_user_id in (select user_id from covered))))
    ), '[]'::jsonb),
    -- #14011 r1: whom this steward may record an HR contact for (the members
    -- they cover); the website picker offers only these and the caller.
    'hrTargets', case when staff and p_selected_hat = 'steward' then coalesce((
      select pg_catalog.jsonb_agg(m.user_id order by m.user_id)
      from covered m where m.user_id <> caller
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mentorshipDirectory', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', m.user_id, 'label', private.member_support_member_label(m.user_id),
        'chapterId', own_chapter.id
      ) order by private.member_support_member_label(m.user_id), m.user_id)
      from public.organization_memberships m
      join public.member_profiles p on p.id = m.user_id
      -- #8368: the selected chapter only when it belongs to this organization.
      left join public.chapters own_chapter
        on own_chapter.id = p.chapter_id and own_chapter.organization_id = org
      where m.organization_id = org and m.status = 'active'
        -- #13948 final r8s1: under the Steward hat the roster is the caller and
        -- the members they cover, whether the steward is chapter-only or holds
        -- an organization grant; a higher held hat keeps the whole roster that
        -- pairing and onboarding setup choose from.
        and (p_selected_hat <> 'steward' or m.user_id = caller
          or m.user_id in (select user_id from covered))
    ), '[]'::jsonb) else '[]'::jsonb end
  ) || case when p_selected_hat = 'member' then pg_catalog.jsonb_build_object(
    'memberCopyAvailable', true,
    'memberUserId', caller,
    'memberDisplayName', (select p.full_name from public.member_profiles p where p.id = caller),
    'organizationName', (select o.name from public.organizations o where o.id = org)
  ) else '{}'::jsonb end);
end;
end;
$function$;

-- Compare and update the exact previous pairs under row locks. A missing or
-- edited translation aborts both changes, including the workspace definition.
do $notices$
declare
  changed integer;
begin
  with previous(key, lang, title, body) as (values
    ('requests.access.declined', 'en', 'Role request not approved',
     'Your request for a staff role in {chapter} was not approved.'),
    ('requests.access.declined', 'es', 'Solicitud de rol no aprobada',
     'Tu solicitud de un rol de personal en {chapter} no fue aprobada.'),
    ('requests.suggestion.declined', 'en', 'Invitation suggestion not approved',
     'Your suggestion to invite {name} to {chapter} was not approved.'),
    ('requests.suggestion.declined', 'es', 'Sugerencia de invitación no aprobada',
     'Tu sugerencia de invitar a {name} a {chapter} no fue aprobada.'),
    ('governance.leadership_claim.rejected', 'en', 'Chapter leadership claim not approved',
     'An organization admin rejected your claim to lead {chapter}.'),
    ('governance.leadership_claim.rejected', 'es', 'Solicitud de liderazgo no aprobada',
     'Un administrador de la organización rechazó tu solicitud para dirigir {chapter}.'),
    ('governance.leadership_claim.lapsed', 'en', 'Chapter leadership claim closed',
     'Your claim to lead {chapter} did not take effect because the chapter no longer qualifies.'),
    ('governance.leadership_claim.lapsed', 'es', 'Solicitud de liderazgo cerrada',
     'Tu solicitud para dirigir {chapter} no entró en vigor porque el capítulo ya no cumple las condiciones.'),
    ('cosign.withdrew', 'en', 'Co-signer withdrew',
     'A co-signer withdrew from your alliance grievance.'),
    ('cosign.withdrew', 'es', 'Una co-firma se retiró',
     'Un co-firmante se retiró de tu queja en alianza.'),
    ('poll.low_participation', 'en', 'Low turnout on a poll',
     'A poll you created closed with low participation. Open the app for details.'),
    ('poll.low_participation', 'es', 'Poca participación en una encuesta',
     'Una encuesta que creaste cerró con poca participación. Abre la app para ver los detalles.')
  ), replacement(key, lang, title, body) as (values
    ('requests.access.declined', 'en', 'Role request not approved',
     'Your request for a staff role in {chapter} was not approved. Check Requests or ask a steward what you can do next.'),
    ('requests.access.declined', 'es', 'Solicitud de rol no aprobada',
     'No se aprobó tu solicitud de un rol de personal en {chapter}. Revisa Solicitudes o pregunta a un delegado qué puedes hacer ahora.'),
    ('requests.suggestion.declined', 'en', 'Invitation suggestion not approved',
     'Your suggestion to invite {name} to {chapter} was not approved. Check Requests or ask a steward what you can do next.'),
    ('requests.suggestion.declined', 'es', 'Sugerencia de invitación no aprobada',
     'No se aprobó tu sugerencia de invitar a {name} a {chapter}. Revisa Solicitudes o pregunta a un delegado qué puedes hacer ahora.'),
    ('governance.leadership_claim.rejected', 'en', 'Chapter leadership claim not approved',
     'An administrator did not approve your request to lead {chapter}. Ask an administrator at your organization about your options.'),
    ('governance.leadership_claim.rejected', 'es', 'Solicitud de liderazgo no aprobada',
     'Un administrador no aprobó tu solicitud para dirigir {chapter}. Pregunta a un administrador de tu organización qué opciones tienes.'),
    ('governance.leadership_claim.lapsed', 'en', 'Chapter leadership claim closed',
     'Your request to lead {chapter} closed because the chapter no longer meets the requirements. Ask an administrator at your organization what changed.'),
    ('governance.leadership_claim.lapsed', 'es', 'Solicitud de liderazgo cerrada',
     'Tu solicitud para dirigir {chapter} se cerró porque el capítulo ya no cumple los requisitos. Pregunta a un administrador de tu organización qué cambió.'),
    ('cosign.withdrew', 'en', 'Co-signer withdrew',
     'Someone withdrew their signature from your alliance grievance. Open Forms and ask a steward to review the next step with you.'),
    ('cosign.withdrew', 'es', 'Una co-firma se retiró',
     'Alguien retiró su firma de tu queja de alianza. Abre Formularios y pide a un delegado que revise contigo el siguiente paso.'),
    ('poll.low_participation', 'en', 'Low turnout on a poll',
     'Your poll closed with low turnout. Ask chapter staff to review participation with you and plan how to reach more people next time.'),
    ('poll.low_participation', 'es', 'Poca participación en una encuesta',
     'Tu encuesta cerró con poca participación. Pide al personal del capítulo que revise contigo la participación y te ayude a llegar a más personas la próxima vez.')
  )
  update private.notification_copy c set body = n.body
  from previous p join replacement n using (key, lang, title)
  where c.key = p.key and c.lang = p.lang and c.title = p.title and c.body = p.body;
  get diagnostics changed = row_count;
  if changed <> 12 then
    raise exception 'expected twelve exact setback notice translations, found %', changed using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_support_workspace(text)'::regprocedure))
    is distinct from '4614f343512dd692cac4b5ccd9df4508' then
    raise exception 'unexpected workspace definition' using errcode = '55000';
  end if;
end;
$notices$;

-- Part 3 (#13238): list-scoped Coordinator Add picker. No search grants Add authority.
create function public.search_coordinator_people_candidates(p_list uuid, p_query text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $function$
declare
  needle text;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  if not private.coordinator_people_list_allowed(p_list) then
    raise exception 'people access refused' using errcode = '42501';
  end if;

  -- Trim the same whitespace as the picker's String.trim(), before folding case.
  needle := pg_catalog.btrim(p_query,
    pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(11) || pg_catalog.chr(12) || pg_catalog.chr(13)
    || pg_catalog.chr(32) || pg_catalog.chr(160) || pg_catalog.chr(5760)
    || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195)
    || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199)
    || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202)
    || pg_catalog.chr(8232) || pg_catalog.chr(8233) || pg_catalog.chr(8239)
    || pg_catalog.chr(8287) || pg_catalog.chr(12288) || pg_catalog.chr(65279));
  if needle is null or pg_catalog.char_length(needle) not between 2 and 100 then
    raise exception 'query must be 2 to 100 characters' using errcode = '22023';
  end if;
  needle := pg_catalog.lower(needle);

  return (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', candidate.id, 'fullName', candidate.full_name, 'chapterName', candidate.chapter_name
    ) order by candidate.full_name, candidate.id), '[]'::jsonb)
    from (
      select p.id, p.full_name, ch.name as chapter_name
      from private.coordinator_people_lists l
      join public.chapters ch on ch.organization_id = l.organization_id and ch.id = l.chapter_id
      join public.organization_memberships om on om.organization_id = l.organization_id and om.status = 'active'
      join public.member_profiles p on p.id = om.user_id
      where l.id = p_list and l.archived_at is null
        -- Literal substring: %, _ and backslash are ordinary input.
        and pg_catalog.strpos(pg_catalog.lower(p.full_name), needle) > 0
        and private.coordinator_people_target_allowed(p_list, p.id)
      order by p.full_name, p.id
      limit 20
    ) candidate
  );
end;
$function$;

revoke all on function public.search_coordinator_people_candidates(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.search_coordinator_people_candidates(uuid, text) to authenticated;

do $postcheck$
declare
  quick_add regprocedure := 'public.create_chapter_task_from_message(jsonb,text,text,text,uuid)'::regprocedure;
  picker regprocedure := 'public.search_coordinator_people_candidates(uuid,text)'::regprocedure;
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(quick_add)) is distinct from '14c41d586fa4a2423f63fc9b6d425886' then
    raise exception 'unexpected quick_add definition' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(picker)) is distinct from '6706cebab56171e58a73341c35ee43ab' then
    raise exception 'unexpected picker definition' using errcode = '55000';
  end if;
  if not pg_catalog.has_function_privilege('authenticated', quick_add, 'execute')
    or pg_catalog.has_function_privilege('anon', quick_add, 'execute')
    or pg_catalog.has_function_privilege('service_role', quick_add, 'execute')
    or exists (
      select 1 from pg_catalog.pg_proc p,
        lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where p.oid = quick_add and a.grantee <> p.proowner
        and (a.grantee <> 'authenticated'::regrole or a.is_grantable)
    ) then
    raise exception 'unexpected quick_add grants' using errcode = '55000';
  end if;
  if not pg_catalog.has_function_privilege('authenticated', picker, 'execute')
    or pg_catalog.has_function_privilege('anon', picker, 'execute')
    or pg_catalog.has_function_privilege('service_role', picker, 'execute')
    or exists (
      select 1 from pg_catalog.pg_proc p,
        lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where p.oid = picker and a.grantee <> p.proowner
        and (a.grantee <> 'authenticated'::regrole or a.is_grantable)
    ) then
    raise exception 'unexpected picker grants' using errcode = '55000';
  end if;
end;
$postcheck$;

notify pgrst, 'reload schema';
-- End section: task_quick_add_support_copy_and_search
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: claim_reward_for_organization | #13644 | forward source 51860e1500f38d4d1ca2edf26039ab4338c16121
-- #13644. Consent binds the selected organization and the observed nullable
-- price. Existing callers keep their original signatures and grants.
set local search_path = '';
set local lock_timeout = '3s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $preflight$
declare
  original regprocedure := pg_catalog.to_regprocedure('public.claim_reward(text,text,text,integer)');
  engine regprocedure := pg_catalog.to_regprocedure('public.claim_reward_without_shipping_legacy(text,text)');
begin
  if exists (select 1 from pg_catalog.pg_proc
    where pronamespace in ('private'::regnamespace, 'public'::regnamespace)
      and proname in ('claim_reward_for_organization', 'claim_reward_for_organization_locked'))
    or exists (select 1 from private.account_lifecycle_trigger_review
      where kind = 'function' and schema_name in ('public','private')
        and pg_catalog.split_part(object_name, '(', 1) in
          ('claim_reward_for_organization', 'claim_reward_for_organization_locked')) then
    raise exception 'reward claim name already in use' using errcode = '55000';
  end if;
  if current_user <> 'postgres' or exists (
    select 1 from (values ('auth.users'), ('auth.sessions')) t(rel)
    where not pg_catalog.has_table_privilege(current_user, rel, 'SELECT')
       or not pg_catalog.has_any_column_privilege(current_user, rel, 'UPDATE')
  ) then
    raise exception 'reward claim owner cannot pin Auth rows' using errcode = '42501';
  end if;
  if exists (
    select 1 from (values
      ('private.lock_case_graph(uuid[],uuid[])', '1423ced0cf00bb11f4c25eb9ae465ba6'),
      ('private.current_member_session_id()', 'cb6ca79a34c3a5175a9c97f48534be2b'),
      ('private.mfa_satisfied()', '4a2f3f4b41b3d90496ae2e9e4f38b9f9'),
      ('private.member_pin_require_full_session()', '0ab6fd99ba654dd96891eff02c952b35'),
      ('private.is_shared_demo_persona_user(uuid)', '1bb9e72ba4c6b6eca25151f5789603e3'),
      ('private.reward_items_for(uuid)', 'e92358fe4e512cb887c062e89148e711'),
      ('private.member_tier_in_reward_organization(uuid,uuid)', 'cd44fc7373ec8be5784757f889eae302'),
      ('public.claim_reward_without_shipping_legacy(text,text)', '548bb6548dd6f1c2a1d8fddbcbf94742'),
      ('public.set_reward_item_price(uuid,text,integer)', 'e16ffdcbb7b0e7cc2d88c8cde648adad'),
      ('public.take_free_cosmetic(uuid,text,integer)', '0b10b3094f12e470ffd7c00956d8a754'),
      ('public.switch_my_chapter(text)', '531de99d5694b1818516970e610fef21'),
      ('public.grant_reward(uuid,text,text)', '758c114b4c3f75bfb9e8c60398a6f6e6'),
      ('public.revoke_reward(uuid,text)', '6b4b6fc49a69f9e64bf4be8491c6271f'),
      ('public.set_reward_shipping_address(uuid,text)', '72e6bbdbeafd673773ff6dfd16cf1374'),
      ('public.claim_reward(text,text,text,integer)', 'b24c8558d18ef623d2b22eaa0393e2cd'),
      ('private.reward_item_price_context()', '942c3d0fe5d481a829b23ee984a19372'),
      ('private.free_cosmetic_points(uuid,uuid)', '2fe3bab8e3c12d4a07128e1f8bd40039')
    ) expected(sig, digest)
    left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.sig)
    where pg_catalog.md5(p.prosrc) is distinct from expected.digest or not p.prosecdef
  ) or engine is null or pg_catalog.to_regprocedure('public.claim_reward(text,text)') is not null
     or pg_catalog.to_regprocedure('public.claim_reward(text,text,text)') is not null
     or (select pronargdefaults from pg_catalog.pg_proc where oid = original) is distinct from 3
     or exists (
       select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(api)
       where pg_catalog.has_function_privilege(api, original, 'EXECUTE') is distinct from (api <> 'anon')
          or pg_catalog.has_function_privilege(api, engine, 'EXECUTE')
          or pg_catalog.has_function_privilege(api, 'private.reward_item_price_context()', 'EXECUTE')
          or pg_catalog.has_function_privilege(api, 'private.free_cosmetic_points(uuid,uuid)', 'EXECUTE')
     ) then
    raise exception 'unreviewed reward function or grant' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.pg_get_triggerdef(oid) || ':' || tgenabled::text,
            pg_catalog.chr(10) order by tgname collate "C")) from pg_catalog.pg_trigger
        where tgrelid = 'public.member_reward_grants'::regclass and not tgisinternal)
       is distinct from '5463ea092823a31dab3cfd33abd78ba4'
    or not exists (select 1 from pg_catalog.pg_constraint
      where conrelid = 'public.member_reward_grants'::regclass
        and confrelid = 'private.reward_item_keys'::regclass and convalidated
        and contype = 'f' and confupdtype = 'a' and confdeltype = 'a'
        and conkey = array[(select attnum from pg_catalog.pg_attribute
          where attrelid = 'public.member_reward_grants'::regclass and attname = 'item_key')]
        and confkey = array[(select attnum from pg_catalog.pg_attribute
          where attrelid = 'private.reward_item_keys'::regclass and attname = 'key')])
    or (select pg_catalog.array_agg(pg_catalog.pg_get_indexdef(indexrelid) order by indexrelid::regclass::text collate "C")
        from pg_catalog.pg_index where indrelid = 'public.member_reward_grants'::regclass
          and indisunique and indisvalid and indexrelid in
            ('public.member_reward_grants_legacy_live_uniq'::regclass, 'public.member_reward_grants_owned_live_uniq'::regclass))
       is distinct from array[
         $idx$CREATE UNIQUE INDEX member_reward_grants_legacy_live_uniq ON public.member_reward_grants USING btree (user_id, item_key) WHERE ((organization_id IS NULL) AND (status <> 'revoked'::text))$idx$,
         $idx$CREATE UNIQUE INDEX member_reward_grants_owned_live_uniq ON public.member_reward_grants USING btree (organization_id, user_id, item_key) WHERE ((organization_id IS NOT NULL) AND (status <> 'revoked'::text))$idx$]
    or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed reward constraints or lifecycle triggers' using errcode = '55000';
  end if;
end;
$preflight$;

create function private.claim_reward_for_organization_locked(
  p_expected_organization_id uuid, p_item_key text, p_expected_price integer,
  p_shipping_address text, p_note text
) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(509, 701);
  declare
    caller uuid := auth.uid();
    sid uuid;
    expiry timestamptz;
    chapter text;
    org uuid;
    price integer;
    item public.member_reward_items%rowtype;
    balance jsonb;
    after_debit jsonb;
    available bigint;
    clean_note text := nullif(pg_catalog.btrim(p_note), '');
    address text := nullif(pg_catalog.btrim(p_shipping_address), '');
    receipt public.member_reward_grants%rowtype;
    violated text;
  begin
    if caller is null or p_expected_organization_id is null then
      raise exception 'authentication required' using errcode = '42501';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));
    sid := private.current_member_session_id();
    perform 1 from auth.users u where u.id = caller and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= pg_catalog.clock_timestamp()) for share;
    if not found then raise exception 'authentication required' using errcode = '42501'; end if;
    select s.not_after into expiry from auth.sessions s
      where s.id = sid and s.user_id = caller for share;
    if not found or expiry <= pg_catalog.clock_timestamp() or private.mfa_satisfied() is not true then
      raise exception 'authentication required' using errcode = '42501';
    end if;
    perform private.member_pin_require_full_session();
    if private.is_shared_demo_persona_user(caller) then
      raise exception 'shared demo reward claims are practice only'
        using errcode = '42501', hint = 'shared-demo-practice-only';
    end if;

    -- Separate row locks keep the order independent of the join plan.
    select p.chapter_id into chapter from public.member_profiles p where p.id = caller for share;
    select c.organization_id into org from public.chapters c where c.id = chapter for share;
    if org is distinct from p_expected_organization_id then
      raise exception 'organization changed' using errcode = '42501';
    end if;
    perform 1 from public.organizations o where o.id = org and o.status = 'active' for share;
    if not found then raise exception 'organization changed' using errcode = '42501'; end if;
    perform 1 from public.organization_memberships m where m.organization_id = org and m.user_id = caller
      and m.status = 'active' and m.revoked_at is null for share;
    if not found then raise exception 'organization changed' using errcode = '42501'; end if;
    perform 1 from public.member_chapter_memberships m where m.user_id = caller and m.chapter_id = chapter
      and m.status = 'active' and m.revoked_at is null for share;
    if not found or private.current_member_chapter() is distinct from chapter
       or private.current_member_organization() is distinct from p_expected_organization_id
       or private.reward_item_price_context() is distinct from p_expected_organization_id then
      raise exception 'organization changed' using errcode = '42501';
    end if;
    if nullif(pg_catalog.btrim(p_item_key), '') is null then
      raise exception 'reward not found' using errcode = '22023';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('tier-reward-price:' || org::text || ':' || p_item_key, 509));

    -- The second pass validates the same selection after the item row wait.
    for phase in 1..2 loop
      if private.current_member_session_id() is distinct from sid or expiry <= pg_catalog.clock_timestamp()
         or private.mfa_satisfied() is not true or private.is_shared_demo_persona_user(caller)
         or private.current_member_chapter() is distinct from chapter
         or private.current_member_organization() is distinct from p_expected_organization_id
         or private.reward_item_price_context() is distinct from p_expected_organization_id then
        raise exception 'authentication required' using errcode = '42501';
      end if;
      perform private.member_pin_require_full_session();
      -- Revalidate the two already pinned rows in their original order after each wait.
      perform 1 from public.organization_memberships m where m.organization_id = org and m.user_id = caller
        and m.status = 'active' and m.revoked_at is null for share;
      if not found then raise exception 'organization changed' using errcode = '42501'; end if;
      perform 1 from public.member_chapter_memberships m where m.user_id = caller and m.chapter_id = chapter
        and m.status = 'active' and m.revoked_at is null for share;
      if not found then raise exception 'organization changed' using errcode = '42501'; end if;
      select p.price_points into price from private.reward_item_prices p
        where p.organization_id = org and p.item_key = p_item_key;
      if p_expected_price not between 0 and 1000000 then
        raise exception 'invalid reward price' using errcode = '22023';
      end if;
      if p_expected_price is distinct from price then
        raise exception 'reward price changed' using errcode = '22023';
      end if;
      if phase = 1 then
        select i.* into item from private.reward_items_for(org) i where i.key = p_item_key and i.active;
        if not found then raise exception 'reward not found' using errcode = '22023'; end if;
        perform 1 from public.member_reward_items i
          where i.catalog_id = item.catalog_id and i is not distinct from item for share;
        if not found then raise exception 'reward not found' using errcode = '22023'; end if;
      elsif not exists (select 1 from private.reward_items_for(org) i
        where i.catalog_id = item.catalog_id and i is not distinct from item and i.active) then
        raise exception 'reward not found' using errcode = '22023';
      end if;
    end loop;
    if (private.member_tier_in_reward_organization(caller, org) >= item.min_tier) is not true then
      raise exception 'tier not yet unlocked' using errcode = '22023';
    end if;
    balance := private.free_cosmetic_points(caller, org);
    if pg_catalog.jsonb_typeof(balance -> 'earned') is distinct from 'number'
       or pg_catalog.jsonb_typeof(balance -> 'spent') is distinct from 'number'
       or pg_catalog.jsonb_typeof(balance -> 'available') is distinct from 'number' then
      raise exception 'reward balance unavailable' using errcode = '22023';
    end if;
    available := (balance ->> 'available')::bigint;
    if available < coalesce(price, 0) then
      raise exception 'not enough points' using errcode = '22023',
        detail = pg_catalog.format('needed %s more', coalesce(price, 0) - available);
    end if;
    if pg_catalog.char_length(clean_note) > 500 then
      raise exception 'reward note too long' using errcode = '22023';
    end if;
    if item.fulfillment = 'ship' and (address is null or pg_catalog.char_length(address) not between 10 and 1000) then
      raise exception 'reward shipping address is required' using errcode = '22023';
    elsif item.fulfillment <> 'ship' and address is not null then
      raise exception 'shipping address is not used for this reward' using errcode = '22023';
    end if;
    if expiry <= pg_catalog.clock_timestamp() then
      raise exception 'authentication required' using errcode = '42501';
    end if;

    begin
      insert into public.member_reward_grants (
        organization_id, user_id, item_key, organization_catalog, item_fulfillment,
        item_label_en, item_label_es, status, source, note, shipping_address, points_spent
      ) values (
        org, caller, item.key, item.organization_id is not null, item.fulfillment,
        item.label_en, item.label_es, 'claimed', 'member_claim', clean_note, address, coalesce(price, 0)
      ) returning * into strict receipt;
    exception when unique_violation then
      get stacked diagnostics violated = constraint_name;
      if violated = 'member_reward_grants_owned_live_uniq' then
        raise exception 'already claimed' using errcode = '22023';
      end if;
      raise;
    end;
    if receipt.id is null or receipt.organization_id is distinct from org or receipt.user_id is distinct from caller
       or receipt.item_key is distinct from item.key or receipt.status is distinct from 'claimed'
       or receipt.points_spent is distinct from coalesce(price, 0) or receipt.shipping_address is distinct from address
       or receipt.note is distinct from clean_note then
      raise exception 'reward grant mismatch' using errcode = '55000';
    end if;
    insert into public.member_admin_audit (actor, action, target_user, detail, organization_id)
    values (caller, 'claim_reward', caller,
      pg_catalog.jsonb_build_object('item', item.key, 'grantId', receipt.id), org);
    if not found then raise exception 'reward audit missing' using errcode = '55000'; end if;
    after_debit := private.free_cosmetic_points(caller, org);
    if after_debit is distinct from pg_catalog.jsonb_build_object(
      'earned', balance -> 'earned',
      'spent', (balance ->> 'spent')::bigint + receipt.points_spent,
      'available', available - receipt.points_spent
    ) then
      raise exception 'reward debit mismatch' using errcode = '55000';
    end if;
    return pg_catalog.jsonb_build_object('organizationId', org, 'grantId', receipt.id,
      'status', receipt.status, 'pointsSpent', receipt.points_spent, 'points', after_debit);
  end;
end;
$function$;
revoke all on function private.claim_reward_for_organization_locked(uuid,text,integer,text,text)
  from public, anon, authenticated, service_role;

-- Cap each lock wait, including admission, without extending a client deadline.
create function public.claim_reward_for_organization(
  p_expected_organization_id uuid, p_item_key text, p_expected_price integer,
  p_shipping_address text default null, p_note text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $function$
declare
  prior_timeout text;
  result jsonb;
begin
  prior_timeout := pg_catalog.current_setting('lock_timeout');
  if prior_timeout::interval = interval '0 seconds'
     or prior_timeout::interval > interval '3 seconds' then
    perform pg_catalog.set_config('lock_timeout', '3s', true);
  end if;
  result := private.claim_reward_for_organization_locked(
    p_expected_organization_id, p_item_key, p_expected_price, p_shipping_address, p_note);
  perform pg_catalog.set_config('lock_timeout', prior_timeout, true);
  return result;
end;
$function$;
revoke all on function public.claim_reward_for_organization(uuid,text,integer,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_reward_for_organization(uuid,text,integer,text,text) to authenticated;

do $verify$
declare
  adapter regprocedure := 'public.claim_reward_for_organization(uuid,text,integer,text,text)'::regprocedure;
  writer regprocedure := 'private.claim_reward_for_organization_locked(uuid,text,integer,text,text)'::regprocedure;
begin
  if exists (
    select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(api)
    where pg_catalog.has_function_privilege(api, adapter, 'EXECUTE') is distinct from (api = 'authenticated')
       or pg_catalog.has_function_privilege(api, writer, 'EXECUTE')
  ) or (select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prosrc, 'UTF8'), 'sha256'), 'hex')
        from pg_catalog.pg_proc where oid = adapter)
        is distinct from '5abd0d657a8dab77c0701299bb234eae8ef7ba83200ac36e9dd8a7ff75db3202' then
    raise exception 'unreviewed claim adapter or permissions' using errcode = '55000';
  end if;
  insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
  select s.* from private.account_lifecycle_trigger_surface() s
  join pg_catalog.pg_proc p on p.oid in (adapter, writer)
    and s.schema_name = p.pronamespace::regnamespace::text
    and s.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')'
  where s.kind = 'function' and s.table_name = '';
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed lifecycle drift' using errcode = '55000';
  end if;
end;
$verify$;
notify pgrst, 'reload schema';
-- End section: claim_reward_for_organization
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: admin_onboarding_and_job_alerts | Ledger 1621, 1808–1812 | forward source 0a8602f9245f25c4e25e83989c85f5f241842d5a
-- Combined held database preparation (Batch D / SN4):
--   1. Tooling ledger 1621: public.get_admin_onboarding_step_count() — counts
--      an organization's onboarding steps (switched on or off) for an
--      organization admin or an admin of the caller's own chapter, returning
--      an integer only and no step text.
--   2. Tooling ledgers 1808-1812 (#14225 follow-up): bounds the unfinished-run
--      lookups in public.claim_scheduled_job_alerts(jsonb) with two partial
--      indexes on public.organization_job_runs (effective finish and open
--      in_progress runs), verifies index parent/keys/predicate/validity in SQL
--      before accepting them, and deduplicates confirmed overdue alerts across
--      pre-enrollment starts (ledger 1808) and #14225 upgrade states (ledger
--      1811) without silencing distinct later stall series.
--
-- Combining safety (project decision 20261215-1353):
--   - Disjoint functions: creates public.get_admin_onboarding_step_count() and
--     replaces public.claim_scheduled_job_alerts(jsonb).
--   - Disjoint tables: L1621 reads public.organization_onboarding_steps and
--     public.chapters; L1808-1812 indexes/reads public.organization_job_runs
--     and updates private.scheduled_job_alert_state/reported at runtime.
--   - Compatible locks: single transaction with lock_timeout = '5s' and
--     statement_timeout = '60s'; zero ACCESS EXCLUSIVE table locks.
--
-- LIVE APPLY (Production): before this migration is applied, pre-build both
-- partial indexes concurrently on a direct connection, outside any transaction,
-- each as its own statement, and verify pg_index.indisvalid and indisready for
-- each exact name and definition (drop CONCURRENTLY and rebuild if invalid):
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS organization_job_runs_job_effective_finish_idx
--     ON public.organization_job_runs (job_name, coalesce(finished_at, started_at) DESC)
--     WHERE status IN ('completed', 'failed');
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS organization_job_runs_job_in_progress_idx
--     ON public.organization_job_runs (job_name, started_at ASC)
--     WHERE status = 'in_progress';
-- After the concurrent pre-build the CREATE INDEX IF NOT EXISTS statements
-- below are no-ops on Production and the SQL verification block below refuses
-- any same-name index that is invalid, not ready, on another table, or has
-- different keys or predicate.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;
set local quote_all_identifiers = off;

do $preflight$
begin
  -- Ledger 1621 preflight: function must not exist yet; its helpers must exist.
  if pg_catalog.to_regprocedure('public.get_admin_onboarding_step_count()') is not null then
    raise exception 'public.get_admin_onboarding_step_count() already exists' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.current_mobile_staff_organization()') is null
     or pg_catalog.to_regprocedure('private.current_member_chapter()') is null
     or pg_catalog.to_regprocedure('private.has_organization_role(uuid, text[])') is null
     or pg_catalog.to_regprocedure('private.member_has_chapter_role(text, text[])') is null then
    raise exception 'a helper get_admin_onboarding_step_count needs is missing' using errcode = '55000';
  end if;

  -- Ledgers 1808-1812 preflight: pin 20261211213000's claim_scheduled_job_alerts body.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.claim_scheduled_job_alerts(jsonb)'::pg_catalog.regprocedure)
      is distinct from 'd79383a16cf0bcf0bb352552cd9c5f2f'
  then
    raise exception 'unreviewed predecessor: public.claim_scheduled_job_alerts(jsonb)' using errcode = '55000';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. Ledger 1621: public.get_admin_onboarding_step_count()
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.get_admin_onboarding_step_count()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_mobile_staff_organization();
  caller_chapter text := private.current_member_chapter();
  step_count integer;
begin
  if caller is null or caller_org is null
     or not (private.has_organization_role(caller_org, array['admin'])
       or (caller_chapter is not null
         and exists (select 1 from public.chapters c where c.id = caller_chapter and c.organization_id = caller_org)
         and private.member_has_chapter_role(caller_chapter, array['admin']))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  select pg_catalog.count(*)::integer into step_count
  from public.organization_onboarding_steps s
  where s.organization_id = caller_org;
  return step_count;
end;
$function$;

revoke all on function public.get_admin_onboarding_step_count() from public, anon, service_role;
grant execute on function public.get_admin_onboarding_step_count() to authenticated;
comment on function public.get_admin_onboarding_step_count() is
  'Admin desk launch checklist: how many onboarding steps the caller''s organization has written, switched on or off, for an organization admin or an admin of the caller''s own chapter; no step text leaves (tooling ledger 1621).';

-- ---------------------------------------------------------------------------
-- 2. Ledgers 1808-1812: bounded unfinished-run lookups & overdue dedup
-- ---------------------------------------------------------------------------
create index if not exists organization_job_runs_job_effective_finish_idx
  on public.organization_job_runs (job_name, coalesce(finished_at, started_at) desc)
  where status in ('completed', 'failed');

create index if not exists organization_job_runs_job_in_progress_idx
  on public.organization_job_runs (job_name, started_at asc)
  where status = 'in_progress';

-- Verify both indexes belong to public.organization_job_runs with the exact
-- btree keys, full indoption pairs (ordering + NULLS position), default
-- collation, default operator classes, partial predicate, and valid/ready/live
-- state so IF NOT EXISTS can never silently accept an invalid, stale,
-- differently-ordered (e.g. DESC NULLS LAST) or unrelated index.
do $verify_indexes$
declare
  v_ok boolean;
begin
  select exists (
    select 1
    from pg_catalog.pg_index i
    join pg_catalog.pg_class idx on idx.oid = i.indexrelid
    join pg_catalog.pg_namespace n on n.oid = idx.relnamespace
    join pg_catalog.pg_class tbl on tbl.oid = i.indrelid
    join pg_catalog.pg_namespace tn on tn.oid = tbl.relnamespace
    join pg_catalog.pg_am am on am.oid = idx.relam
    where n.nspname = 'public'
      and idx.relname = 'organization_job_runs_job_effective_finish_idx'
      and tn.nspname = 'public'
      and tbl.relname = 'organization_job_runs'
      and am.amname = 'btree'
      and not i.indisunique
      and i.indisvalid
      and i.indisready
      and i.indislive
      and i.indnatts = 2
      and i.indnkeyatts = 2
      and pg_catalog.pg_get_indexdef(idx.oid, 1, true) = 'job_name'
      and i.indoption[0] = 0
      and i.indcollation[0] = (
        select a.attcollation
        from pg_catalog.pg_attribute a
        where a.attrelid = tbl.oid and a.attname = 'job_name' and not a.attisdropped
      )
      and i.indclass[0] = (
        select oc.oid
        from pg_catalog.pg_opclass oc
        join pg_catalog.pg_namespace ocn on ocn.oid = oc.opcnamespace
        where ocn.nspname = 'pg_catalog'
          and oc.opcmethod = am.oid
          and oc.opcname = 'text_ops'
          and oc.opcintype = 'pg_catalog.text'::pg_catalog.regtype
          and oc.opcdefault
      )
      and pg_catalog.pg_get_indexdef(idx.oid, 2, true) = 'COALESCE(finished_at, started_at)'
      and i.indoption[1] = 3
      and i.indcollation[1] = 0::oid
      and i.indclass[1] = (
        select oc.oid
        from pg_catalog.pg_opclass oc
        join pg_catalog.pg_namespace ocn on ocn.oid = oc.opcnamespace
        where ocn.nspname = 'pg_catalog'
          and oc.opcmethod = am.oid
          and oc.opcname = 'timestamptz_ops'
          and oc.opcintype = 'pg_catalog.timestamptz'::pg_catalog.regtype
          and oc.opcdefault
      )
      and pg_catalog.pg_get_expr(i.indpred, i.indrelid) in (
        'status = ANY (ARRAY[''completed''::text, ''failed''::text])',
        '(status = ANY (ARRAY[''completed''::text, ''failed''::text]))'
      )
  ) into v_ok;
  if not v_ok then
    raise exception 'index public.organization_job_runs_job_effective_finish_idx failed identity or validity check' using errcode = '55000';
  end if;

  select exists (
    select 1
    from pg_catalog.pg_index i
    join pg_catalog.pg_class idx on idx.oid = i.indexrelid
    join pg_catalog.pg_namespace n on n.oid = idx.relnamespace
    join pg_catalog.pg_class tbl on tbl.oid = i.indrelid
    join pg_catalog.pg_namespace tn on tn.oid = tbl.relnamespace
    join pg_catalog.pg_am am on am.oid = idx.relam
    where n.nspname = 'public'
      and idx.relname = 'organization_job_runs_job_in_progress_idx'
      and tn.nspname = 'public'
      and tbl.relname = 'organization_job_runs'
      and am.amname = 'btree'
      and not i.indisunique
      and i.indisvalid
      and i.indisready
      and i.indislive
      and i.indnatts = 2
      and i.indnkeyatts = 2
      and pg_catalog.pg_get_indexdef(idx.oid, 1, true) = 'job_name'
      and i.indoption[0] = 0
      and i.indcollation[0] = (
        select a.attcollation
        from pg_catalog.pg_attribute a
        where a.attrelid = tbl.oid and a.attname = 'job_name' and not a.attisdropped
      )
      and i.indclass[0] = (
        select oc.oid
        from pg_catalog.pg_opclass oc
        join pg_catalog.pg_namespace ocn on ocn.oid = oc.opcnamespace
        where ocn.nspname = 'pg_catalog'
          and oc.opcmethod = am.oid
          and oc.opcname = 'text_ops'
          and oc.opcintype = 'pg_catalog.text'::pg_catalog.regtype
          and oc.opcdefault
      )
      and pg_catalog.pg_get_indexdef(idx.oid, 2, true) = 'started_at'
      and i.indoption[1] = 0
      and i.indcollation[1] = 0::oid
      and i.indclass[1] = (
        select oc.oid
        from pg_catalog.pg_opclass oc
        join pg_catalog.pg_namespace ocn on ocn.oid = oc.opcnamespace
        where ocn.nspname = 'pg_catalog'
          and oc.opcmethod = am.oid
          and oc.opcname = 'timestamptz_ops'
          and oc.opcintype = 'pg_catalog.timestamptz'::pg_catalog.regtype
          and oc.opcdefault
      )
      and pg_catalog.pg_get_expr(i.indpred, i.indrelid) in (
        'status = ''in_progress''::text',
        '(status = ''in_progress''::text)'
      )
  ) into v_ok;
  if not v_ok then
    raise exception 'index public.organization_job_runs_job_in_progress_idx failed identity or validity check' using errcode = '55000';
  end if;
end;
$verify_indexes$;

create or replace function public.claim_scheduled_job_alerts(p_stale_after_seconds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_jobs text[];
  v_opt_in_jobs constant text[] := array[
    'intake-topic-send-dispatch-tick', 'constant-contact-sync-tick',
    'calendar-sync-tick', 'google-activations-tick',
    'engagement-delivery-tick', 'organization-exports-tick',
    'platform-announcements-dispatch-tick', 'private-upload-signature-observer-tick'
  ];
  v_overdue_since timestamptz;
  v_finished_at timestamptz;
  v_first_unfinished timestamptz;
  v_unfinished_since timestamptz;
  v_overdue_reported boolean;
  v_now timestamptz;
  v_job text;
  v_state private.scheduled_job_alert_state;
  v_latest public.organization_job_runs;
  v_stale integer;
  v_window_open boolean;
  v_claim uuid;
  v_kind text;
  v_failures integer;
  v_first timestamptz;
  v_last timestamptz;
  v_alerts jsonb;
  v_expired uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  v_jobs := array['coordinator-people-timeline-archive', 'account-deletion-reconcile-tick', 'analytics-usage-digest', 'appointment-reminders-tick', 'ballot-choices-mix', 'ballot-choices-mix-recent', 'ballot-notices-tick', 'casework-alert-escalation-tick', 'casework-deadline-reminder-tick', 'casework-reminder-delivery-tick', 'casework-retaliation-timing-tick', 'casework-ulp-deadline-tick', 'chapter-leadership-claims-tick', 'deadline-notices-tick', 'dues-reminders-dispatch-tick', 'dues-stripe-reconcile-tick', 'event-checkin-token-retention', 'event-notices-tick', 'integration-webhooks-dispatch-tick', 'issue-intelligence-weekly-digest', 'knowledge-source-health-tick', 'learning-period-end-tick', 'live-poll-schedule-tick', 'member-messaging-dispatch', 'mi1-job-health-sync', 'mesh-agency-usage-aggregate-tick', 'mi1-analytics-receipt-retention', 'mi1-public-rsvp-retention', 'minutes-pre-event-notices-tick', 'notifications-dispatch-tick', 'notifications-expiry-sweep', 'organization-automation-tick', 'organization-claim-retention', 'pulse-weekly-snapshots', 'sso-identity-link-sweep', 'survey-operations-sweep', 'task-files-reconcile-tick', 'task-maintenance-daily', 'union-ground-organization-retention', 'weekly-question-selection-tick', 'workload-reminders-tick'];
  -- Separate checks and a CASE, because SQL does not promise to evaluate OR
  -- left to right: jsonb_each and the numeric cast see only what they accept.
  if p_stale_after_seconds is null or pg_catalog.jsonb_typeof(p_stale_after_seconds) <> 'object' then
    raise exception 'invalid scheduled job alert thresholds' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_each(p_stale_after_seconds) e
    where not (e.key = any (v_jobs) or e.key = any (v_opt_in_jobs))
      or case when pg_catalog.jsonb_typeof(e.value) = 'number' then
           (e.value)::numeric <> pg_catalog.trunc((e.value)::numeric)
           or (e.value)::numeric < 60
           or (e.value)::numeric > 1209600
         else true end
  ) then
    raise exception 'invalid scheduled job alert thresholds' using errcode = '22023';
  end if;

  -- Operator-only cron jobs begin monitoring only at explicit enrollment.
  foreach v_job in array v_opt_in_jobs loop
    if p_stale_after_seconds ? v_job then
      v_jobs := pg_catalog.array_append(v_jobs, v_job);
    end if;
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scheduled-job-alerts', 0));
  v_now := pg_catalog.now();
  v_alerts := '[]'::jsonb;

  insert into private.scheduled_job_alert_state (job_name, watched_since)
  select j.job_name,
         case when j.job_name = any (v_opt_in_jobs) then v_now else v_now - interval '30 minutes' end
  from pg_catalog.unnest(v_jobs) as j(job_name)
  on conflict (job_name) do nothing;

  delete from private.scheduled_job_alert_reported
  where started_at < v_now - interval '2 days';

  -- A claim still unconfirmed after 30 minutes was never known to arrive:
  -- undo it, so the same failure or stall is offered again below.
  for v_expired in
    select s.claim_id from private.scheduled_job_alert_state s
    where s.claim_pending and s.claimed_at <= v_now - interval '30 minutes'
  loop
    perform private.undo_scheduled_job_alert_claim(v_expired);
  end loop;

  foreach v_job in array v_jobs loop
    select * into v_state from private.scheduled_job_alert_state s
    where s.job_name = v_job for update;
    -- A pending claim younger than 30 minutes holds the job until it is
    -- confirmed, released or undone.
    continue when v_state.claim_pending;
    v_latest := null;
    -- A skipped run did not do the job's work (for a cron or minute task:
    -- a lock wait deferred it, ledger 1141), so it is not the job's latest
    -- run: a job that only skips becomes overdue at its stale threshold,
    -- counted from its newest non-skipped run or, with none, its first skip.
    select * into v_latest from public.organization_job_runs r
    where r.job_name = v_job
      and r.status <> 'skipped'
    order by r.started_at desc limit 1;
    v_stale := (p_stale_after_seconds ->> v_job)::integer;
    v_overdue_since := v_latest.started_at;
    if v_latest.id is null and v_job = any (v_opt_in_jobs) then
      v_overdue_since := v_state.watched_since;
    elsif v_latest.id is null then
      -- Only skipped runs: the job is overdue from its first deferral the
      -- monitor watched (#12631 r1g2). A job with no run at all stays quiet.
      select case when pg_catalog.min(r.started_at) is null then null
                  else greatest(pg_catalog.min(r.started_at), v_state.watched_since) end
        into v_overdue_since
      from public.organization_job_runs r
      where r.job_name = v_job
        and r.status = 'skipped';
    end if;
    -- A run still in progress is the newest non-skipped run. If more runs
    -- started after the job last finished one (completed or failed) and none
    -- of them has finished, the clock runs from the first of them, not the
    -- newest: a job that starts every few minutes but never finishes becomes
    -- overdue at its threshold instead of never (#14225). Both reads use
    -- single-row ordered index probes (ledger 1810). A run that finished late
    -- still counts as the job finishing. With no finished run at all, the
    -- clock starts no earlier than watched_since (first-run enrollment).
    v_finished_at := null;
    v_first_unfinished := null;
    v_unfinished_since := null;
    if v_latest.status = 'in_progress' then
      select coalesce(r.finished_at, r.started_at) into v_finished_at
      from public.organization_job_runs r
      where r.job_name = v_job
        and r.status in ('completed', 'failed')
      order by coalesce(r.finished_at, r.started_at) desc
      limit 1;
      if v_finished_at is null then
        select r.started_at into v_first_unfinished
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'in_progress'
        order by r.started_at asc
        limit 1;
      else
        select r.started_at into v_first_unfinished
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'in_progress'
          and r.started_at > v_finished_at
        order by r.started_at asc
        limit 1;
      end if;
      v_unfinished_since := v_first_unfinished;
      if v_finished_at is null then
        v_unfinished_since := greatest(v_unfinished_since, v_state.watched_since);
      end if;
      if v_unfinished_since < v_latest.started_at then
        v_overdue_since := v_unfinished_since;
      else
        v_unfinished_since := null;
      end if;
    end if;
    -- Ledgers 1808 and 1811: an overdue alert already confirmed for any start
    -- inside the current open unfinished series [v_first_unfinished,
    -- v_latest.started_at] covers the same stall across pre-enrollment starts
    -- and #14225 upgrade states; a later completed or failed run advances
    -- v_finished_at (and therefore v_first_unfinished) past every prior alert.
    v_overdue_reported := v_state.overdue_for is not distinct from v_overdue_since
      or (
        v_latest.status = 'in_progress'
        and v_state.overdue_for is not null
        and v_first_unfinished is not null
        and v_state.overdue_for >= v_first_unfinished
        and v_state.overdue_for <= v_latest.started_at
      );
    v_window_open := v_state.alerted_at is null or v_now - v_state.alerted_at >= interval '30 minutes';
    v_claim := extensions.gen_random_uuid();
    v_kind := null;
    v_failures := 0;
    v_first := null;
    v_last := null;

    if v_window_open then
      with fresh as (
        insert into private.scheduled_job_alert_reported (run_row_id, job_name, started_at, claim_id)
        select r.id, r.job_name, r.started_at, v_claim
        from public.organization_job_runs r
        where r.job_name = v_job
          and r.status = 'failed'
          and r.started_at > greatest(v_state.watched_since, v_now - interval '1 day')
          and not exists (
            select 1 from private.scheduled_job_alert_reported p where p.run_row_id = r.id
          )
        returning started_at
      )
      select pg_catalog.count(*)::integer, pg_catalog.min(fresh.started_at), pg_catalog.max(fresh.started_at)
        into v_failures, v_first, v_last
      from fresh;
    end if;

    if v_failures > 0 then
      v_kind := 'failed';
    elsif v_window_open
        and v_stale is not null
        and v_overdue_since is not null
        and v_now - v_overdue_since > pg_catalog.make_interval(secs => v_stale)
        and not v_overdue_reported then
      v_kind := 'overdue';
    elsif v_state.open
        and v_latest.status = 'completed'
        and coalesce(v_latest.finished_at, v_latest.started_at) > v_state.alerted_at
        and not exists (
          select 1 from public.organization_job_runs r
          where r.job_name = v_job
            and r.status = 'failed'
            and r.started_at > greatest(v_state.watched_since, v_now - interval '1 day')
            and not exists (
              select 1 from private.scheduled_job_alert_reported p where p.run_row_id = r.id
            )
        ) then
      v_kind := 'recovered';
    end if;

    if v_kind is not null then
      update private.scheduled_job_alert_state s set
        claim_id = v_claim,
        claim_previous = pg_catalog.to_jsonb(v_state) - 'claim_id' - 'claim_previous' - 'claimed_at' - 'claim_pending',
        claimed_at = v_now,
        claim_pending = true,
        alerted_at = case when v_kind = 'recovered' then s.alerted_at else v_now end,
        alert_kind = case when v_kind = 'recovered' then s.alert_kind else v_kind end,
        overdue_for = case when v_kind = 'overdue' then v_overdue_since else s.overdue_for end,
        open = v_kind <> 'recovered'
      where s.job_name = v_job;
      v_alerts := v_alerts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'claimId', v_claim,
        'jobName', v_job,
        'kind', v_kind,
        'failures', v_failures,
        'firstFailureAt', v_first,
        'lastFailureAt', v_last,
        'lastStartedAt', v_latest.started_at
      ) || case when v_kind = 'overdue' and v_latest.id is null then
        pg_catalog.jsonb_build_object('watchedSince', v_overdue_since)
      when v_kind = 'overdue' and v_unfinished_since is not null then
        pg_catalog.jsonb_build_object('unfinishedSince', v_unfinished_since)
      else '{}'::jsonb end);
    end if;
  end loop;

  return v_alerts;
end;
$function$;

revoke all on function public.claim_scheduled_job_alerts(jsonb) from public, anon, authenticated;
grant execute on function public.claim_scheduled_job_alerts(jsonb) to service_role;
-- End section: admin_onboarding_and_job_alerts
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
  perform pg_catalog.set_config('quote_all_identifiers', pg_catalog.current_setting('batch_20261216.quote_all_identifiers'), true);
end;
$settings$;

-- Section: names_mentorship_and_group_notice_retry | #14279 and ledgers 1714, 1643 | forward source ee20bac9a2aa12d93108b593ea23d744d36860cb
-- #14279 / ledger 1758, ledger 1714 and #9491 / ledger 1643. Apply together.

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $names_and_chapters$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.save_chapter_unit(uuid,text,text,text,integer)'::regprocedure)
      is distinct from '865adacf392cba99708058fd04f4db66' then
    raise exception 'unreviewed predecessor: public.save_chapter_unit(uuid,text,text,text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.create_admin_chapter(text,text,text,integer)'::regprocedure)
      is distinct from 'ccf548c3426de1cc04329328fd8a6551' then
    raise exception 'unreviewed predecessor: public.create_admin_chapter(text,text,text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.update_admin_chapter(text,text,text,integer)'::regprocedure)
      is distinct from 'e51f225e88fa4da88e643708be366421' then
    raise exception 'unreviewed predecessor: public.update_admin_chapter(text,text,text,integer)' using errcode = '55000';
  end if;
end;
$names_and_chapters$;

do $preflight$
begin
  if pg_catalog.to_regprocedure('private.member_support_covers_member(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.member_pin_require_full_session()') is null then
    raise exception 'covering-steward support prerequisites are required' using errcode = '55000';
  end if;
  -- 20261211071500 (#13841): coverage as the support transitions use it.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.member_support_covers_member(uuid,uuid)'::regprocedure)
     is distinct from '1d42437102f7721319142a27c3208176' then
    raise exception 'unreviewed predecessor: private.member_support_covers_member(uuid,uuid)' using errcode = '55000';
  end if;
  -- 20261202154322: the body replaced below.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.transition_member_mentorship_pair(uuid,text,text,uuid)'::regprocedure)
     is distinct from 'c385392b35d8cb7b5b08fdc2c680c52f' then
    raise exception 'unreviewed predecessor: public.transition_member_mentorship_pair(uuid,text,text,uuid)' using errcode = '55000';
  end if;
end
$preflight$;

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.publish_group_notice(uuid,text,text,text,uuid)'::pg_catalog.regprocedure)
      is distinct from '212fad1875d734b13f5305ca67f0c134' then
    raise exception 'unreviewed predecessor: public.publish_group_notice(uuid,text,text,text,uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- BUG-UNIONGROUND-UNIT-AND-CHAPTER-NAMES-ACCEPT-DIRECTION-CONTROLS-AND-BLANK-NAMES-20261213
-- (tooling ledger 1758; project decision project decision, group names, source
-- option 1A).
--
-- Adding or renaming a unit or worksite (public.save_chapter_unit) and adding
-- or renaming a chapter (public.create_admin_chapter,
-- public.update_admin_chapter) checked only length and control characters.
-- A name made of direction controls (U+202E and the isolates), zero-width
-- characters, the Braille blank U+2800 or the Hangul fillers U+3164 and U+FFA0
-- was stored, and every picker, chart and notice audience then showed a blank
-- or reversed name.
--
-- Each function is restated from Main's installed definition (20261030201200
-- and 20261130182514) with one edit: a new name, or a changed name on a
-- rename (checked after the caller's access to that unit or chapter), is
-- folded the way the organization-name rule of 20261017024400 folds it (NFKC,
-- whitespace runs to one space) and refused, SQLSTATE 22023 with the hint
-- name-characters, when the folded name has no letter or number or holds a
-- character from that rule's invisible and format list. The list is copied
-- byte for byte. NFKC folds U+3164 and U+FFA0 to U+1160, which is in the list.
--
-- Unchanged: who may call each function, the locks and their order, the
-- length limits, the stored value (the trimmed name, never the folded one),
-- duplicate checks, the audit rows and the grants. Existing names are not
-- rewritten, and an edit that keeps a unit's or chapter's current name (a
-- region, order, headcount or chapter move) is not refused for that name.
-- restore_chapter_unit brings back an archived unit's own name as before.
-- Names in any script stay accepted, including look-alikes
-- from another alphabet (the pickers treat look-alike siblings separately).
-- Organization structure imports and seeds are not changed.


create or replace function public.save_chapter_unit(
  p_unit_id uuid,
  p_chapter_id text,
  p_name text,
  p_kind text,
  p_headcount integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  org uuid;
  clean_name text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_name, '')), '[[:space:]]+', ' ', 'g');
  clean_kind text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_kind, 'unit')));
  existing private.chapter_units%rowtype;
  folded_name text;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.chapter_units_context();
  if org is null or not private.chapter_unit_manageable(p_chapter_id) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) not between 1 and 120 or clean_name ~ '[[:cntrl:]<>]'
     or clean_kind not in ('unit', 'worksite')
     or (p_headcount is not null and p_headcount not between 0 and 1000000) then
    raise exception 'invalid unit' using errcode = '22023';
  end if;
  if p_unit_id is null then
    -- Ledger 1758: a new or changed name
    -- follows the organization-name rule of 20261017024400. After the NFKC
    -- fold it needs a letter or number and holds no invisible or
    -- direction-control character. The stored name stays the one cleaned
    -- above, never the folded one; an unchanged existing name is not checked.
    folded_name := pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.normalize(clean_name, 'NFKC'), '[[:space:]]+', ' ', 'g'));
    if folded_name !~ '[[:alnum:]]'
       or folded_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]' then
      raise exception 'invalid unit name' using errcode = '22023', hint = 'name-characters';
    end if;
    insert into private.chapter_units (organization_id, chapter_id, name, kind, headcount)
    values (org, p_chapter_id, clean_name, clean_kind, p_headcount);
  else
    select * into existing from private.chapter_units u
    where u.id = p_unit_id and u.organization_id = org
    for update;
    -- A unit moves only between chapters the caller manages.
    if existing.id is null or not private.chapter_unit_manageable(existing.chapter_id) then
      raise exception 'unit not found' using errcode = 'P0002';
    end if;
    -- Ledger 1758: a new or changed name
    -- follows the organization-name rule of 20261017024400. After the NFKC
    -- fold it needs a letter or number and holds no invisible or
    -- direction-control character. The stored name stays the one cleaned
    -- above, never the folded one; an unchanged existing name is not checked.
    if clean_name is distinct from existing.name then
      folded_name := pg_catalog.btrim(pg_catalog.regexp_replace(
        pg_catalog.normalize(clean_name, 'NFKC'), '[[:space:]]+', ' ', 'g'));
      if folded_name !~ '[[:alnum:]]'
         or folded_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]' then
        raise exception 'invalid unit name' using errcode = '22023', hint = 'name-characters';
      end if;
    end if;
    update private.chapter_units
    set chapter_id = p_chapter_id, name = clean_name, kind = clean_kind,
        headcount = p_headcount, updated_at = pg_catalog.now()
    where id = existing.id;
  end if;
  return private.chapter_unit_rows(org);
exception
  when unique_violation then
    raise exception 'unit name already used in this chapter' using errcode = '23505';
end;
end;
$function$;


CREATE OR REPLACE FUNCTION public.create_admin_chapter(p_id text, p_name text, p_region text DEFAULT NULL::text, p_order_index integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- #9687: the creator's profile may be written below; take the message
  -- lifecycle lock in the order every membership writer takes it.
  perform private.lock_message_lifecycle();
declare
  caller uuid := (select auth.uid());
  org_id uuid := private.current_mobile_staff_organization();
  locked_org uuid;
  clean_id text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_id, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  clean_region text := nullif(pg_catalog.btrim(coalesce(p_region, '')), '');
  clean_order integer;
  folded_name text;
begin
  if caller is null
     or org_id is null
     or not private.has_organization_role(org_id, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  if clean_id !~ '^[a-z0-9][a-z0-9-]{0,31}$'
     or pg_catalog.char_length(clean_name) < 2
     or pg_catalog.char_length(clean_name) > 120
     or clean_name ~ '[[:cntrl:]]'
     or (clean_region is not null and (pg_catalog.char_length(clean_region) > 120 or clean_region ~ '[[:cntrl:]]'))
     or (p_order_index is not null and (p_order_index < 1 or p_order_index > 10000)) then
    raise exception 'invalid chapter' using errcode = '22023';
  end if;
  -- Ledger 1758: a new or changed name
  -- follows the organization-name rule of 20261017024400. After the NFKC
  -- fold it needs a letter or number and holds no invisible or
  -- direction-control character. The stored name stays the one cleaned
  -- above, never the folded one; an unchanged existing name is not checked.
  folded_name := pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(clean_name, 'NFKC'), '[[:space:]]+', ' ', 'g'));
  if folded_name !~ '[[:alnum:]]'
     or folded_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]' then
    raise exception 'invalid chapter name' using errcode = '22023', hint = 'name-characters';
  end if;

  locked_org := org_id;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || locked_org::text, 509));

  -- Re-resolve tenant and authority after the shared organization lock. A
  -- queued create cannot survive an intervening admin revocation or chapter
  -- switch.
  org_id := private.current_mobile_staff_organization();
  if org_id is distinct from locked_org
     or not private.has_organization_role(locked_org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('chapters:admin'));
  if exists (select 1 from public.chapters c where c.id = clean_id) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.chapters c
    where c.organization_id = org_id
      and (pg_catalog.lower(c.name) = pg_catalog.lower(clean_name) or c.slug = clean_id)
  ) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;
  clean_order := coalesce(
    p_order_index,
    (select coalesce(pg_catalog.max(c.order_index), 0) + 1 from public.chapters c where c.organization_id = org_id)
  );

  insert into public.chapters (id, name, region, is_default, order_index, organization_id, slug)
  values (clean_id, clean_name, clean_region, false, clean_order, org_id, clean_id);
  -- The creator joins the chapter they made, so they can invite into it and
  -- run it under the 20261004010000 rule.
  insert into public.member_chapter_memberships (user_id, chapter_id, status)
  values (caller, clean_id, 'active')
  on conflict (user_id, chapter_id) do update
    set status = 'active', revoked_at = null;
  -- #9687: as grant_member_chapter_membership does, a creator whose profile
  -- names no chapter now has this one selected, so the chapter-scoped pages
  -- work for them at once.
  update public.member_profiles
  set chapter_id = clean_id
  where id = caller and chapter_id is null;
  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'create_chapter', pg_catalog.jsonb_build_object(
    'chapterId', clean_id, 'fields', pg_catalog.jsonb_build_array('name', 'region', 'orderIndex'),
    'creatorMembership', true));

  return pg_catalog.jsonb_build_object(
    'id', clean_id, 'name', clean_name, 'region', clean_region,
    'isDefault', false, 'orderIndex', clean_order, 'created', true);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_admin_chapter(p_chapter_id text, p_name text, p_region text DEFAULT NULL::text, p_order_index integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  org_id uuid := private.current_mobile_staff_organization();
  org_admin boolean;
  chapter_row record;
  clean_name text := pg_catalog.btrim(coalesce(p_name, ''));
  clean_region text := nullif(pg_catalog.btrim(coalesce(p_region, '')), '');
  clean_order integer := p_order_index;
  changed text[] := '{}'::text[];
  folded_name text;
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) < 2
     or pg_catalog.char_length(clean_name) > 120
     or clean_name ~ '[[:cntrl:]]'
     or (clean_region is not null and (pg_catalog.char_length(clean_region) > 120 or clean_region ~ '[[:cntrl:]]'))
     or clean_order is null or clean_order < 1 or clean_order > 10000 then
    raise exception 'invalid chapter' using errcode = '22023';
  end if;

  org_admin := private.has_organization_role(org_id, array['admin']);
  select c.* into chapter_row
  from public.chapters c
  where c.id = p_chapter_id and c.organization_id = org_id
    and (org_admin or (c.id = private.current_member_chapter()
      and private.member_has_chapter_role(c.id, array['admin'])))
  for update of c;
  if not found then
    raise exception 'chapter unavailable' using errcode = '22023';
  end if;
  -- Ledger 1758: a new or changed name
  -- follows the organization-name rule of 20261017024400. After the NFKC
  -- fold it needs a letter or number and holds no invisible or
  -- direction-control character. The stored name stays the one cleaned
  -- above, never the folded one; an unchanged existing name is not checked.
  if clean_name is distinct from chapter_row.name then
    folded_name := pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.normalize(clean_name, 'NFKC'), '[[:space:]]+', ' ', 'g'));
    if folded_name !~ '[[:alnum:]]'
       or folded_name ~ '[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]' then
      raise exception 'invalid chapter name' using errcode = '22023', hint = 'name-characters';
    end if;
  end if;
  if not org_admin and (
       clean_region is distinct from chapter_row.region
       or clean_order is distinct from chapter_row.order_index
     ) then
    raise exception 'organization admin required for chapter structure' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.chapters c
    where c.organization_id = org_id
      and c.id <> p_chapter_id
      and pg_catalog.lower(c.name) = pg_catalog.lower(clean_name)
  ) then
    raise exception 'chapter already exists' using errcode = '23505';
  end if;
  if clean_name is distinct from chapter_row.name then changed := pg_catalog.array_append(changed, 'name'); end if;
  if clean_region is distinct from chapter_row.region then changed := pg_catalog.array_append(changed, 'region'); end if;
  if clean_order is distinct from chapter_row.order_index then changed := pg_catalog.array_append(changed, 'orderIndex'); end if;

  if pg_catalog.cardinality(changed) > 0 then
    update public.chapters
    set name = clean_name, region = clean_region, order_index = clean_order
    where id = p_chapter_id;
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'update_chapter', pg_catalog.jsonb_build_object(
      'chapterId', p_chapter_id, 'fields', pg_catalog.to_jsonb(changed)));
  end if;

  return pg_catalog.jsonb_build_object(
    'id', p_chapter_id, 'name', clean_name, 'region', clean_region,
    'isDefault', chapter_row.is_default, 'orderIndex', clean_order,
    'updated', pg_catalog.cardinality(changed) > 0);
end;
end;
end;
$function$;

-- the maintainers ledger 1714, owner choice 2B (Sun Dec 13, 2026, 1:03 PM ET):
-- a steward who currently covers the mentee may also complete or cancel an
-- active mentorship pairing, including a chapter-only steward with no
-- organization grant. Before this, only organization support staff
-- (private.member_support_is_staff) could close a pairing, so a pairing whose
-- mentee only a chapter steward covers stayed open and blocked a new pairing
-- of the same two people.
--
-- What changes: one added branch in public.transition_member_mentorship_pair
-- for a caller who is NOT organization support staff. It admits only
-- 'completed' or 'cancelled', only on an active pair in the selected
-- organization, only when private.member_support_covers_member holds for the
-- mentee at the moment of the write (selected organization, the mentee's
-- active membership, current chapter, unit, committee or group steward
-- coverage through private.steward_reader_covers_member, and the staff second
-- factor in this session), never for the mentee themself, and only in a full
-- session. Coverage is checked again inside the UPDATE, so a role or
-- coverage removed before the write refuses it.
--
-- What does not change: the organization-staff branch is byte-for-byte the
-- same (any organization support grant still transitions any pair in the
-- organization, as C1392 proved; that mismatch with the screens is recorded
-- separately and is not widened or narrowed here). Mentor and mentee gain no
-- close right from taking part in the pairing. No read, policy, total or
-- grant changes.

CREATE OR REPLACE FUNCTION public.transition_member_mentorship_pair(p_pair_id uuid, p_status text, p_outcome text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); row_out record;
  caller uuid := (select auth.uid()); mentee uuid; prior_event record;
begin
  if not private.member_support_is_staff(org) then
    perform private.member_pin_require_full_session();
    -- Ledger 1714 (owner choice 2B): a steward who covers the mentee now may
    -- complete or cancel; reopening stays with organization staff. A caller
    -- without coverage learns nothing about which pairs exist.
    if p_status is null or p_status not in ('completed', 'cancelled') then
      raise exception 'staff role and MFA required' using errcode = '42501';
    end if;
    select p.mentee_user_id into mentee from public.member_mentorship_pairs p
    where p.id = p_pair_id and p.organization_id = org;
    if mentee is null or mentee = caller or not private.member_support_covers_member(org, mentee) then
      raise exception 'staff role and MFA required' using errcode = '42501';
    end if;
    if pg_catalog.char_length(coalesce(p_outcome, '')) > 2000 then raise exception 'invalid mentorship transition' using errcode = '22023'; end if;
    -- A retry of this steward's own earlier close of this pair (a lost
    -- response) answers the pair as it stands and changes nothing.
    select e.actor_user_id, e.organization_id, e.entity_type, e.entity_id, e.event_type into prior_event
    from public.member_support_events e where e.id = p_idempotency_key;
    if found then
      if prior_event.actor_user_id is distinct from caller
        or prior_event.organization_id is distinct from org
        or prior_event.entity_type is distinct from 'mentorship_pair'
        or prior_event.entity_id is distinct from p_pair_id
        or prior_event.event_type is distinct from 'transitioned' then
        raise exception 'idempotency key already used' using errcode = '22023';
      end if;
      select p.id, p.status, p.ended_on into row_out from public.member_mentorship_pairs p
      where p.id = p_pair_id and p.organization_id = org;
      return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'endedOn', row_out.ended_on);
    end if;
    -- Coverage is decided again at the write, with the row locked.
    update public.member_mentorship_pairs p set
      status = p_status, outcome = coalesce(p_outcome, ''),
      ended_on = (select private.local_day(private.record_time_zone(org, null, null))),
      updated_at = pg_catalog.now()
    where p.id = p_pair_id and p.organization_id = org and p.status = 'active'
      and p.mentee_user_id = mentee and p.mentee_user_id <> caller
      and private.member_support_covers_member(org, p.mentee_user_id)
    returning p.id, p.mentee_user_id, p.status, p.ended_on into row_out;
    if row_out.id is null then raise exception 'mentorship pairing is not open' using errcode = '22023'; end if;
    perform private.member_support_record_event(p_idempotency_key, org, row_out.mentee_user_id, 'mentorship_pair', row_out.id, 'transitioned');
    -- The shared writer ignores conflicts. If a competing event won the key
    -- after the replay check, roll back this close together with its outcome.
    if not exists (select 1 from public.member_support_events e
      where e.id = p_idempotency_key and e.actor_user_id = caller and e.organization_id = org
        and e.member_user_id = mentee and e.entity_type = 'mentorship_pair'
        and e.entity_id = p_pair_id and e.event_type = 'transitioned') then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'endedOn', row_out.ended_on);
  end if;
  if p_status not in ('active', 'completed', 'cancelled') or pg_catalog.char_length(coalesce(p_outcome, '')) > 2000 then raise exception 'invalid mentorship transition' using errcode = '22023'; end if;
  update public.member_mentorship_pairs set
    status = p_status, outcome = coalesce(p_outcome, ''),
    ended_on = case when p_status = 'active' then null else (select private.local_day(private.record_time_zone(org, null, null))) end,
    updated_at = pg_catalog.now()
  where id = p_pair_id and organization_id = org
  returning id, mentee_user_id, status, ended_on into row_out;
  if row_out.id is null then raise exception 'mentorship pair not found' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, row_out.mentee_user_id, 'mentorship_pair', row_out.id, 'transitioned');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'endedOn', row_out.ended_on);
end;
end;
$function$;

comment on function public.transition_member_mentorship_pair(uuid, text, text, uuid) is
  'Ledger 1714 (owner choice 2B, Dec 13, 2026): organization support staff transition any pair in the selected organization; a steward who currently covers the mentee (private.member_support_covers_member, checked at the write) may only complete or cancel an active pair, never their own as mentee. Participation alone grants no close.';

-- Reviewed call-graph change (account lifecycle inventory): the restated
-- function and the helpers its new branch reaches keep receipts refreshed to
-- their current definitions (a no-op for one not on the reviewed surface).
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name in ('public', 'private')
   and pg_catalog.split_part(s.object_name, '(', 1) in ('transition_member_mentorship_pair',
     'member_support_covers_member', 'member_pin_require_full_session')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

-- Grants restated as they stand (create or replace kept them): signed-in callers only.
revoke all on function public.transition_member_mentorship_pair(uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.transition_member_mentorship_pair(uuid, text, text, uuid) to authenticated;

-- Tooling ledger 1643: retries identify caller inputs, independent of a group's current ancestry.
-- Follows 20261211104500 (#13978, on Main; frozen head 418bf8af0effa27b71843613f482905054881696).

-- Normalize only the exact six-field receipts emitted by the original group publisher.
-- Preserve the stable group and normalized words, the key, result, timestamps and every other operation.
update private.mi1_w2_operation_receipt_rows receipt
set request_payload = receipt.request_payload - 'chapter' - 'scope'
where receipt.operation = 'publish_notice'
  and pg_catalog.jsonb_typeof(receipt.request_payload) = 'object'
  and receipt.request_payload ?& array['group','title','body','locale','chapter','scope']
  and pg_catalog.jsonb_typeof(receipt.request_payload -> 'group') = 'string'
  and case when pg_catalog.jsonb_typeof(receipt.request_payload) = 'object' then
    (receipt.request_payload - array['group','title','body','locale','chapter','scope']) = '{}'::jsonb
    else false end;

create or replace function public.publish_group_notice(p_group uuid, p_title text, p_body text, p_locale text default 'en'::text, p_idempotency_key uuid default null::uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  publisher_chapter text := private.current_member_chapter();
  group_chapter text;
  notice_chapter text;
  clean_scope text;
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  clean_locale text := coalesce(nullif(pg_catalog.btrim(coalesce(p_locale, '')), ''), 'en');
  recent integer;
  new_id text;
  next_index integer;
  attempts integer := 0;
  sender_label text;
  request_payload jsonb;
  replayed jsonb;
  published jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'group notice access required' using errcode = '42501';
  end if;
  if publisher_org is null or publisher_chapter is null or not exists (
    select 1 from public.chapters c where c.id = publisher_chapter and c.organization_id = publisher_org
  ) then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if p_group is null or not private.notice_group_publisher_allows(publisher_org, p_group) then
    raise exception 'group notice access required' using errcode = '42501';
  end if;
  group_chapter := private.organization_group_chapter(publisher_org, p_group);
  clean_scope := case when group_chapter is null then 'organization' else 'chapter' end;
  notice_chapter := coalesce(group_chapter, publisher_chapter);
  sender_label := case
    when private.has_organization_role(publisher_org, array['steward']) then 'Chapter steward'
    else 'Union officers'
  end;

  if clean_title = '' or pg_catalog.char_length(clean_title) > 120 then
    raise exception 'title must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if clean_title ~ '[[:cntrl:]]' then
    raise exception 'title contains unsupported control characters' using errcode = '22023';
  end if;
  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'body must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'body contains unsupported control characters' using errcode = '22023';
  end if;
  if not private.is_language(clean_locale) then
    raise exception 'locale must be en or es' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-broadcast-publish:' || caller::text, 509));

  if p_idempotency_key is not null then
    request_payload := pg_catalog.jsonb_build_object('title', clean_title, 'body', clean_body,
      'locale', clean_locale, 'group', p_group);
    replayed := private.member_operations_replay(publisher_org, 'publish_notice', p_idempotency_key, request_payload);
    if replayed is not null then
      return replayed;
    end if;
  end if;

  select count(*) into recent
  from public.member_broadcasts
  where created_by = caller
    and published_at >= now() - interval '24 hours';
  if recent >= 5 then
    raise exception 'broadcast limit reached: 5 per steward per day' using errcode = '54000';
  end if;

  loop
    begin
      new_id := 'bc-' || extensions.gen_random_uuid();
      select coalesce(min(order_index), 1) - 1 into next_index from public.member_broadcasts;
      insert into public.member_broadcasts (
        id, sender, title, body, published_at, order_index, created_by, locale,
        organization_id, chapter_id, audience_scope, access_group_id
      )
      values (
        new_id, sender_label, clean_title, clean_body, now(), next_index, caller, clean_locale,
        publisher_org, notice_chapter, clean_scope, p_group
      );
      exit;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 3 then
        raise;
      end if;
    end;
  end loop;

  published := pg_catalog.jsonb_build_object('broadcastId', new_id);
  if p_idempotency_key is not null then
    perform private.member_operations_store_receipt(publisher_org, 'publish_notice', p_idempotency_key, request_payload, published);
  end if;
  return published;
end;
end;
$function$;

-- CREATE OR REPLACE preserves the owner and grants; restate the reviewed ACL so no role gains execute.
revoke all on function public.publish_group_notice(uuid, text, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.publish_group_notice(uuid, text, text, text, uuid) to authenticated;

notify pgrst, 'reload schema';
-- End section: names_mentorship_and_group_notice_retry
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

commit;

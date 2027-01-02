-- Rollback for supabase/migrations/20261221067246_event_poll_and_minutes_notices_in_portions.sql (#16097, #16077 line 2).
--
-- Not a migration: it is never applied by the migration line. It puts all
-- former functions and the job back. For which union the email and push of the
-- last days counted is lost; the notices, emails and pushes themselves stay. It refuses while a notice is on its way or
-- a person was passed over, because the former functions would not go on there.
-- Undo this file before 20261221067209, 20261221067208, 20261221067147, 20261221067103,
-- 20261221067087, 20261221067071 and 20261221067050: the undo of the last one
-- drops private.notify_event_audience, which this change calls, and PostgreSQL gives no warning.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('public.cancel_member_event(text, text)', '098e2cfbdc5638887656121d91243952'),
    ('public.restore_member_event(text)', '9b5190fa9e204db07c6e25f63de9bbe5'),
    ('public.update_member_event(text, text, timestamp with time zone, text, text, text, boolean, boolean, integer)', '730d22e3a510a25d0cf56a1b05ea4ae4'),
    ('public.update_member_event_model(text, text, timestamp with time zone, text, text, text, boolean, boolean, jsonb, integer)', '81881ac5048f39411b6a99621e605193'),
    ('private.learning_undo_event(text, jsonb)', '235ebe3a6bc3696ac3c53681768f0fc6'),
    ('private.event_notice_sweep()', '2662546de0733e87b41a90d8e8aeecc5'),
    ('private.engagement_follow_up_sweep(integer)', '3e8a9f92b9e52cbab14018c25a8a8ae2'),
    ('private.dispatch_minutes_pre_event_notices(integer)', '9352998626a015af3fbed2979440ca58'),
    ('public.save_scoped_institutional_record(uuid, text, text, text, timestamp with time zone, text, text, boolean, text, integer, jsonb, uuid, uuid, text, uuid)', '8cb03509e2fd30ed04759665765f44d7'),
    ('public.save_minutes_pre_event_notice(uuid, text, text, integer, jsonb)', 'e4ae2f4e03a6c2b89657e1e8f1e3dcab'),
    ('public.delete_member_event(text)', 'ac14090c80afb547479259396d754581'),
    ('private.dispatch_due_member_messaging(integer)', 'e64242b28550a18baeb237fed686a1cc'),
    ('private.enqueue_notification_deliveries()', '33878b41883d2e04556dedd43bf30433'),
    ('private.notify_event_audience(text,text,uuid[])', '6e8f19c8ef062b9fbcea0a7036ce547d'),
    ('private.case_deadline_notice_sweep(integer)', '9e2dcc5f086681322aa857d5413fc4de'),
    ('private.staff_deadline_notice_sweep(integer)', '211cf02a0184360c85823796eab2d68a'),
    ('private.casework_fire_due_reminders(integer)', 'd03978bae6aca02113df49bbcd40f2e9'),
    ('private.casework_flag_escalations(integer)', '790f5a6b1c966b9dc9a255ea152b4296'),
    ('private.casework_sweep_deadline_reminders(integer)', '0b8148d8733b22dc88dc180dba17cac4'),
    ('private.casework_sweep_ulp_deadlines(integer)', '92d3c85d987924b125f01a9a7d21a3c8'),
    ('private.casework_detect_retaliation_timing(uuid,text,integer)', '019ad6406f7ef3177a247bb622bd8d38'),
    ('private.appointment_reminder_sweep()', 'bdb89811951b1e2de22f5a45e5537baf'),
    ('private.dispatch_due_here_reminders(integer)', '8111b98c0dff33275aad8bb884a9608c'),
    ('private.notify_chapter_task_watchers()', '6db01247f2bdd9be172ab986bedf720a'),
    ('private.dispatch_due_workflow_reminders(integer)', '047b42a3b860247b122d746889c608e6'),
    ('private.notify_member_event(uuid,text,text)', '26cc121744a7d8e55aad22ac862712df'),
    ('public.dispatch_dues_reminder_attempt(uuid,integer,integer,text,text)', 'fd9c5c8886d16f0fdbf97fbc3d10bf9a')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'not the definition this migration installed: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

-- No run may start between this look and the end of the tables.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.notice_sends, private.notice_misses in access exclusive mode;
do $on_its_way$
begin
  if exists (select 1 from private.notice_sends) or exists (select 1 from private.notice_misses) then
    raise exception 'a notice is on its way or a person was passed over; let event-notices-tick finish it first' using errcode = '55000';
  end if;
end;
$on_its_way$;

do $job$
declare job_id bigint;
begin
  if pg_catalog.to_regnamespace('cron') is null then return; end if;
  select jobid into job_id from cron.job where jobname = 'event-notices-tick';
  if job_id is not null then
    perform cron.alter_job(job_id, schedule := '5-50/15 * * * *', command := ' select private.event_notice_sweep(); ');
  end if;
end;
$job$;

create or replace function public.cancel_member_event(p_id text, p_reason text default NULL::text)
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
  clean_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  m record;
  learning_before jsonb;
begin
  if caller is null or not private.member_can_manage_events() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;
  if clean_reason is not null
     and (pg_catalog.char_length(clean_reason) > 300 or clean_reason ~ '[[:cntrl:]]') then
    raise exception 'invalid cancellation reason' using errcode = '22023';
  end if;

  select * into ev from public.member_events
  where id = p_id and chapter_id = caller_chapter
  for update;
  if not found then
    raise exception 'unknown event' using errcode = '22023';
  end if;
  if ev.cancelled_at is not null then
    return pg_catalog.jsonb_build_object('id', p_id, 'cancelled', true, 'changed', false);
  end if;

  learning_before := private.learning_event_state(p_id);
  update public.member_events
  set cancelled_at = now(), cancelled_reason = clean_reason, version = version + 1
  where id = p_id and chapter_id = caller_chapter;
  perform private.learning_event_journal('event_cancel', p_id, learning_before);

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'cancel_event', pg_catalog.jsonb_build_object(
    'eventId', p_id, 'title', ev.title, 'chapterId', caller_chapter,
    'reason', coalesce(clean_reason, '')));

  begin
    for m in
      select rv.user_id from public.member_event_rsvps rv
      where rv.event_id = p_id and rv.status = 'going' and rv.user_id <> caller
    loop
      perform private.notify_member_event(m.user_id, p_id, 'cancelled');
    end loop;
  exception
    when others then
      raise warning 'event.cancelled notify failed for %: % (%)', p_id, sqlerrm, sqlstate;
  end;

  return pg_catalog.jsonb_build_object('id', p_id, 'cancelled', true, 'changed', true);
end;
end;
$function$
;

create or replace function public.restore_member_event(p_id text)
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
  m record;
  learning_before jsonb;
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
  if ev.cancelled_at is null then
    return pg_catalog.jsonb_build_object('id', p_id, 'cancelled', false, 'changed', false);
  end if;

  learning_before := private.learning_event_state(p_id);
  update public.member_events
  set cancelled_at = null, cancelled_reason = null, version = version + 1
  where id = p_id and chapter_id = caller_chapter;
  perform private.learning_event_journal('event_restore', p_id, learning_before);

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'restore_event', pg_catalog.jsonb_build_object(
    'eventId', p_id, 'title', ev.title, 'chapterId', caller_chapter));

  begin
    for m in
      select rv.user_id from public.member_event_rsvps rv
      where rv.event_id = p_id and rv.status = 'going' and rv.user_id <> caller
    loop
      perform private.notify_member_event(m.user_id, p_id, 'restored');
    end loop;
  exception
    when others then
      raise warning 'event.restored notify failed for %: % (%)', p_id, sqlerrm, sqlstate;
  end;

  return pg_catalog.jsonb_build_object('id', p_id, 'cancelled', false, 'changed', true);
end;
end;
$function$
;

create or replace function public.update_member_event(p_id text, p_title text default NULL::text, p_starts_at timestamp with time zone default NULL::timestamp with time zone, p_location text default NULL::text, p_summary text default NULL::text, p_check_in_code text default NULL::text, p_is_public boolean default NULL::boolean, p_is_public_across_agencies boolean default NULL::boolean, p_expected_version integer default null)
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
  changed text[];
  m record;
  learning_before jsonb;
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

  -- A stale edit, for example one that waited behind an undo, is refused
  -- instead of reapplying what the undo took back.
  if p_expected_version is not null and ev.version is distinct from p_expected_version then
    raise exception 'this event changed; reload it before saving'
      using errcode = 'PT409', detail = 'event_changed';
  end if;
  learning_before := private.learning_event_state(p_id);

  if p_title is not null and (pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 3 and 120 or p_title ~ '[[:cntrl:]]') then
    raise exception 'invalid title' using errcode = '22023';
  end if;
  if p_location is not null and (pg_catalog.char_length(pg_catalog.btrim(p_location)) not between 1 and 120 or p_location ~ '[[:cntrl:]]') then
    raise exception 'invalid location' using errcode = '22023';
  end if;
  if p_summary is not null and (pg_catalog.char_length(pg_catalog.btrim(p_summary)) not between 1 and 500 or p_summary ~ '[[:cntrl:]]') then
    raise exception 'invalid summary' using errcode = '22023';
  end if;
  -- NULL keeps the current code; the empty string removes it.
  if p_check_in_code is not null and p_check_in_code <> '' and p_check_in_code !~ '^SG-[0-9A-Z]{3,12}$' then
    raise exception 'invalid check-in code' using errcode = '22023';
  end if;

  changed := pg_catalog.array_remove(array[
    case when p_title is not null and pg_catalog.btrim(p_title) is distinct from ev.title then 'title' end,
    case when p_starts_at is not null and p_starts_at is distinct from ev.starts_at then 'starts_at' end,
    case when p_location is not null and pg_catalog.btrim(p_location) is distinct from ev.location then 'location' end,
    case when p_summary is not null and pg_catalog.btrim(p_summary) is distinct from ev.summary then 'summary' end,
    case when p_check_in_code is not null and nullif(p_check_in_code, '') is distinct from ev.check_in_code then 'check_in_code' end,
    case when p_is_public is not null and p_is_public is distinct from ev.is_public then 'is_public' end,
    case when p_is_public_across_agencies is not null and p_is_public_across_agencies is distinct from ev.is_public_across_agencies then 'is_public_across_agencies' end
  ], null);

  if pg_catalog.cardinality(changed) > 0 then
    update public.member_events set
      title = coalesce(pg_catalog.btrim(p_title), title),
      starts_at = coalesce(p_starts_at, starts_at),
      location = coalesce(pg_catalog.btrim(p_location), location),
      summary = coalesce(pg_catalog.btrim(p_summary), summary),
      check_in_code = case when p_check_in_code is null then check_in_code else nullif(p_check_in_code, '') end,
      is_public = coalesce(p_is_public, is_public),
      is_public_across_agencies = coalesce(p_is_public_across_agencies, is_public_across_agencies),
      version = version + 1
    where id = p_id and chapter_id = caller_chapter;

    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'update_event', pg_catalog.jsonb_build_object(
      'eventId', p_id, 'title', ev.title, 'chapterId', caller_chapter,
      'fields', pg_catalog.to_jsonb(changed),
      'isPublic', coalesce(p_is_public, ev.is_public),
      'isPublicAcrossAgencies', coalesce(p_is_public_across_agencies, ev.is_public_across_agencies)));

    if 'starts_at' = any(changed) then
      update public.member_events set reminder_notice_sent_at = null
      where id = p_id and chapter_id = caller_chapter;
      begin
        for m in
          -- #16077: private.notify_member_event decides who may still attend.
          select rv.user_id
          from public.member_event_rsvps rv
          where rv.event_id = p_id and rv.status = 'going' and rv.user_id <> caller
        loop
          perform private.notify_member_event(m.user_id, p_id, 'rescheduled');
        end loop;
      exception
        when others then
          raise warning 'event.rescheduled notify failed for %: % (%)', p_id, sqlerrm, sqlstate;
      end;
    end if;
    perform private.learning_event_journal('event_edit', p_id, learning_before);
  end if;

  -- The version a retry or the next edit sends back.
  return pg_catalog.jsonb_build_object('id', p_id, 'updated', pg_catalog.cardinality(changed) > 0,
    'version', (select e.version from public.member_events e where e.id = p_id));
end;
end;
$function$;

create or replace function public.update_member_event_model(p_id text, p_title text default NULL::text, p_starts_at timestamp with time zone default NULL::timestamp with time zone, p_location text default NULL::text, p_summary text default NULL::text, p_check_in_code text default NULL::text, p_is_public boolean default NULL::boolean, p_is_public_across_agencies boolean default NULL::boolean, p_schedule jsonb default NULL::jsonb, p_expected_version integer default null)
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
  changed text[];
  m record;
  next_kind text;
  next_start timestamptz;
  next_date date;
  next_end timestamptz;
  next_code text;
  learning_before jsonb;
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

  -- A stale edit, for example one that waited behind an undo, is refused
  -- instead of reapplying what the undo took back.
  if p_expected_version is not null and ev.version is distinct from p_expected_version then
    raise exception 'this event changed; reload it before saving'
      using errcode = 'PT409', detail = 'event_changed';
  end if;
  learning_before := private.learning_event_state(p_id);

  -- NULL schedule preserves exact stored seconds and an omitted end time.
  -- A present schedule is a full replacement; JSON null clears the end.
  if p_schedule is not null and (pg_catalog.jsonb_typeof(p_schedule) <> 'object'
     or not (p_schedule ?& array['kind', 'startsAt', 'eventDate', 'endsAt'])) then
    raise exception 'invalid event schedule' using errcode = '22023';
  end if;
  next_kind := case when p_schedule is null then ev.event_kind else p_schedule ->> 'kind' end;
  next_start := case when p_schedule is null then coalesce(p_starts_at, ev.starts_at) else (p_schedule ->> 'startsAt')::timestamptz end;
  next_date := case when p_schedule is null then ev.event_date else (p_schedule ->> 'eventDate')::date end;
  next_end := case when p_schedule is null then ev.ends_at else (p_schedule ->> 'endsAt')::timestamptz end;
  next_code := case when p_check_in_code is null then ev.check_in_code else nullif(p_check_in_code, '') end;
  if next_kind is null or next_kind not in ('meeting', 'deadline', 'date_only')
     or (next_kind = 'meeting' and (next_start is null or next_date is not null))
     or (next_kind <> 'meeting' and (next_date is null or next_start is not null or next_end is not null or next_code is not null))
     or (next_end is not null and next_end <= next_start) then
    raise exception 'invalid event schedule' using errcode = '22023';
  end if;
  -- Do not turn attendance already recorded for a meeting into a deadline.
  if next_kind <> 'meeting' and ev.event_kind = 'meeting' and (
    exists (select 1 from public.member_event_rsvps where event_id = p_id)
    or exists (select 1 from public.member_event_checkins where event_id = p_id)
  ) then
    raise exception 'event has attendance; keep its meeting type' using errcode = '22023';
  end if;

  if p_title is not null and (pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 3 and 120 or p_title ~ '[[:cntrl:]]') then
    raise exception 'invalid title' using errcode = '22023';
  end if;
  if p_location is not null and (pg_catalog.char_length(pg_catalog.btrim(p_location)) not between 1 and 120 or p_location ~ '[[:cntrl:]]') then
    raise exception 'invalid location' using errcode = '22023';
  end if;
  if p_summary is not null and (pg_catalog.char_length(pg_catalog.btrim(p_summary)) not between 1 and 500 or p_summary ~ '[[:cntrl:]]') then
    raise exception 'invalid summary' using errcode = '22023';
  end if;
  if nullif(p_check_in_code, '') is not null and p_check_in_code !~ '^SG-[0-9A-Z]{3,12}$' then
    raise exception 'invalid check-in code' using errcode = '22023';
  end if;

  changed := pg_catalog.array_remove(array[
    case when p_title is not null and pg_catalog.btrim(p_title) is distinct from ev.title then 'title' end,
    case when next_start is distinct from ev.starts_at then 'starts_at' end,
    case when next_kind is distinct from ev.event_kind then 'event_kind' end,
    case when next_date is distinct from ev.event_date then 'event_date' end,
    case when next_end is distinct from ev.ends_at then 'ends_at' end,
    case when p_location is not null and pg_catalog.btrim(p_location) is distinct from ev.location then 'location' end,
    case when p_summary is not null and pg_catalog.btrim(p_summary) is distinct from ev.summary then 'summary' end,
    case when next_code is distinct from ev.check_in_code then 'check_in_code' end,
    case when p_is_public is not null and p_is_public is distinct from ev.is_public then 'is_public' end,
    case when p_is_public_across_agencies is not null and p_is_public_across_agencies is distinct from ev.is_public_across_agencies then 'is_public_across_agencies' end
  ], null);

  if pg_catalog.cardinality(changed) > 0 then
    update public.member_events set
      title = coalesce(pg_catalog.btrim(p_title), title),
      starts_at = next_start, event_kind = next_kind, event_date = next_date, ends_at = next_end,
      location = coalesce(pg_catalog.btrim(p_location), location),
      summary = coalesce(pg_catalog.btrim(p_summary), summary),
      check_in_code = next_code,
      is_public = coalesce(p_is_public, is_public),
      is_public_across_agencies = coalesce(p_is_public_across_agencies, is_public_across_agencies),
      version = version + 1
    where id = p_id and chapter_id = caller_chapter;

    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'update_event', pg_catalog.jsonb_build_object(
      'eventId', p_id, 'title', ev.title, 'chapterId', caller_chapter,
      'fields', pg_catalog.to_jsonb(changed),
      'isPublic', coalesce(p_is_public, ev.is_public),
      'isPublicAcrossAgencies', coalesce(p_is_public_across_agencies, ev.is_public_across_agencies)));

    if changed && array['starts_at', 'ends_at', 'event_date', 'event_kind'] then
      delete from private.member_event_checkin_tokens where event_id = p_id and consumed_at is null;
      update public.member_events set reminder_notice_sent_at = null
      where id = p_id and chapter_id = caller_chapter;
      begin
        for m in
          -- #16077: private.notify_member_event decides who may still attend.
          select rv.user_id
          from public.member_event_rsvps rv
          where rv.event_id = p_id and rv.status = 'going' and rv.user_id <> caller
        loop
          perform private.notify_member_event(m.user_id, p_id, 'rescheduled');
        end loop;
      exception
        when others then
          raise warning 'event.rescheduled notify failed for %: % (%)', p_id, sqlerrm, sqlstate;
      end;
    end if;
    perform private.learning_event_journal('event_edit', p_id, learning_before);
  end if;

  -- The version a retry or the next edit sends back.
  return pg_catalog.jsonb_build_object('id', p_id, 'updated', pg_catalog.cardinality(changed) > 0,
    'version', (select e.version from public.member_events e where e.id = p_id));
end;
end;
$function$;

create or replace function private.learning_undo_event(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target text := p_entry ->> 'target_id';
  kind text := p_entry ->> 'action_kind';
  entry uuid := (p_entry ->> 'id')::uuid;
  image jsonb := p_entry -> 'before_image';
  ev public.member_events%rowtype;
  held private.learning_held_member_events%rowtype;
  restored public.member_events%rowtype;
  chapter text;
  fields text[];
  m record;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_events e where e.id = target for update;
    perform 1 from private.learning_held_member_events h where h.event_id = target order by h.entry_id for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_event_state(target);
  elsif p_mode = 'before' then
    if kind = 'event_create' then return '{"live": false}'::jsonb; end if;
    return image;
  end if;

  select e.* into ev from public.member_events e where e.id = target;
  if kind = 'event_delete' then
    select h.* into held from private.learning_held_member_events h where h.entry_id = entry;
  end if;
  -- A later step in the same undo may have taken the event away for now.
  chapter := coalesce(ev.chapter_id, held.event_row ->> 'chapter_id', (
    select h.event_row ->> 'chapter_id' from private.learning_held_member_events h
    where h.event_id = target order by h.held_at desc limit 1));

  if p_mode = 'check' then
    -- Today's rule for changing an event: event staff of its own chapter.
    if chapter is null or not private.member_can_manage_events()
       or private.current_member_chapter() is distinct from chapter then
      raise exception 'you can no longer change this event' using errcode = '42501';
    end if;
    if kind = 'event_delete' and (held.entry_id is null or ev.id is not null) then
      raise exception 'this event can no longer be put back' using errcode = '55000';
    end if;
    -- The rule an ordinary edit keeps: attendance recorded for a meeting is
    -- never turned into a deadline, counting answers a later practised
    -- delete of yours is holding.
    if kind in ('event_edit', 'event_cancel', 'event_restore') and image ->> 'event_kind' <> 'meeting'
       and coalesce(nullif(p_entry -> 'projected_state', 'null'::jsonb) ->> 'event_kind', ev.event_kind) = 'meeting'
       and (exists (select 1 from public.member_event_rsvps r where r.event_id = target)
         or exists (select 1 from private.learning_held_member_event_rsvps r where r.event_id = target)
         or exists (select 1 from public.member_event_checkins k where k.event_id = target)) then
      raise exception 'event has attendance; keep its meeting type' using errcode = '22023';
    end if;
    -- A creation is hidden only while it is still yours alone, counting
    -- what a later practised delete of yours is holding.
    if kind = 'event_create' and (
      exists (select 1 from public.member_event_rsvps r where r.event_id = target and r.user_id <> caller)
      or exists (select 1 from private.learning_held_member_event_rsvps r where r.event_id = target and r.user_id <> caller)
      or exists (select 1 from public.member_event_checkins k where k.event_id = target)
      or exists (select 1 from private.member_event_contact_opt_ins o where o.event_id = target and o.user_id <> caller)
      or exists (select 1 from private.learning_held_member_event_contact_opt_ins o where o.event_id = target and o.user_id <> caller)
      or exists (select 1 from private.member_event_contact_links l where l.event_id = target)
      or exists (select 1 from private.learning_held_member_event_contact_links l where l.event_id = target)) then
      raise exception 'people have already answered this event; cancel it instead' using errcode = '55000';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if kind = 'event_create' then
    perform private.learning_event_hold(entry, target);
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'delete_event', pg_catalog.jsonb_build_object(
      'eventId', target, 'title', ev.title, 'chapterId', ev.chapter_id,
      'startsAt', ev.starts_at, 'learningUndo', true));
    delete from public.member_events e where e.id = target;
    return null;
  end if;

  if kind = 'event_delete' then
    -- Same order lock every event creation takes, so the place is free.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_events:order_index:' || chapter, 509));
    insert into public.member_events (
      id, title, starts_at, location, summary, check_in_code, order_index, created_at,
      reminder_notice_sent_at, cancelled_at, cancelled_reason, chapter_id, is_public,
      is_public_across_agencies, organizer_id, agenda, ends_at, event_kind, event_date,
      series_id, rsvp_open, quorum_count, version, recurrence_rule)
    select r.id, r.title, r.starts_at, r.location, r.summary, r.check_in_code,
      case when exists (select 1 from public.member_events o where o.chapter_id = r.chapter_id and o.order_index = r.order_index)
        then coalesce((select pg_catalog.max(o.order_index) + 1 from public.member_events o where o.chapter_id = r.chapter_id), 1)
        else r.order_index end,
      r.created_at, r.reminder_notice_sent_at, r.cancelled_at, r.cancelled_reason, r.chapter_id, r.is_public,
      r.is_public_across_agencies, held.organizer_id, r.agenda, r.ends_at, r.event_kind, r.event_date,
      -- RSVP collection stays open until the held answers are back.
      r.series_id, true, r.quorum_count, r.version + 1, r.recurrence_rule
    from pg_catalog.jsonb_populate_record(null::public.member_events, held.event_row) r
    returning * into restored;
    insert into public.member_event_rsvps (event_id, user_id, status, created_at, updated_at)
    select r.event_id, r.user_id, r.status, r.created_at, r.updated_at
    from private.learning_held_member_event_rsvps r where r.entry_id = entry;
    insert into private.member_event_contact_opt_ins (event_id, user_id, organizer_id, opted_in_at)
    select o.event_id, o.user_id, o.organizer_id, o.opted_in_at
    from private.learning_held_member_event_contact_opt_ins o where o.entry_id = entry;
    insert into private.member_event_contact_links (message_id, event_id, organizer_id, participant_id, sender_role, created_at)
    select l.message_id, l.event_id, l.organizer_id, l.participant_id, l.sender_role, l.created_at
    from private.learning_held_member_event_contact_links l where l.entry_id = entry;
    insert into private.meeting_minutes_event_notices (
      record_id, organization_id, chapter_id, event_id, audience, hours_before, status, outcome,
      recipient_count, failed_count, processed_at, created_at, updated_at)
    select n.record_id, n.organization_id, n.chapter_id, n.event_id, n.audience, n.hours_before, n.status, n.outcome,
      n.recipient_count, n.failed_count, n.processed_at, n.created_at, n.updated_at
    from private.learning_held_meeting_minutes_event_notices h
    cross join lateral pg_catalog.jsonb_populate_record(null::private.meeting_minutes_event_notices, h.notice_row) n
    where h.entry_id = entry;
    if not coalesce((held.event_row ->> 'rsvp_open')::boolean, true) then
      update public.member_events e set rsvp_open = false where e.id = target;
    end if;
    delete from private.learning_held_member_events h where h.entry_id = entry;
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'restore_event', pg_catalog.jsonb_build_object(
      'eventId', target, 'title', restored.title, 'chapterId', restored.chapter_id,
      'deleted', true, 'learningUndo', true));
    return null;
  end if;

  -- An edit, cancel or restore: write the earlier columns back.
  fields := pg_catalog.array_remove(array[
    case when ev.title is distinct from image ->> 'title' then 'title' end,
    case when ev.starts_at is distinct from (image ->> 'starts_at')::timestamptz then 'starts_at' end,
    case when ev.ends_at is distinct from (image ->> 'ends_at')::timestamptz then 'ends_at' end,
    case when ev.event_kind is distinct from image ->> 'event_kind' then 'event_kind' end,
    case when ev.event_date is distinct from (image ->> 'event_date')::date then 'event_date' end,
    case when ev.location is distinct from image ->> 'location' then 'location' end,
    case when ev.summary is distinct from image ->> 'summary' then 'summary' end,
    case when ev.is_public is distinct from (image ->> 'is_public')::boolean then 'is_public' end,
    case when ev.is_public_across_agencies is distinct from (image ->> 'is_public_across_agencies')::boolean then 'is_public_across_agencies' end,
    case when ev.organizer_id is distinct from (image ->> 'organizer_id')::uuid then 'organizer' end,
    case when ev.agenda is distinct from image ->> 'agenda' then 'agenda' end,
    case when ev.rsvp_open is distinct from (image ->> 'rsvp_open')::boolean then 'rsvp_open' end,
    case when ev.quorum_count is distinct from (image ->> 'quorum_count')::integer then 'quorum' end,
    case when ev.check_in_code is not null and image ->> 'event_kind' <> 'meeting' then 'check_in_code' end
  ], null);
  update public.member_events e
  set title = image ->> 'title',
      starts_at = (image ->> 'starts_at')::timestamptz,
      ends_at = (image ->> 'ends_at')::timestamptz,
      event_kind = image ->> 'event_kind',
      event_date = (image ->> 'event_date')::date,
      location = image ->> 'location',
      summary = image ->> 'summary',
      is_public = (image ->> 'is_public')::boolean,
      is_public_across_agencies = (image ->> 'is_public_across_agencies')::boolean,
      organizer_id = (image ->> 'organizer_id')::uuid,
      agenda = image ->> 'agenda',
      rsvp_open = (image ->> 'rsvp_open')::boolean,
      quorum_count = (image ->> 'quorum_count')::integer,
      cancelled_at = (image ->> 'cancelled_at')::timestamptz,
      cancelled_reason = image ->> 'cancelled_reason',
      -- A deadline or reminder carries no check-in code.
      check_in_code = case when image ->> 'event_kind' = 'meeting' then e.check_in_code end,
      version = e.version + 1
  where e.id = target
  returning e.* into restored;

  if fields && array['starts_at', 'ends_at', 'event_date', 'event_kind'] then
    delete from private.member_event_checkin_tokens where event_id = target and consumed_at is null;
    update public.member_events set reminder_notice_sent_at = null where id = target;
  end if;
  -- Consent was given to the organizer shown at the time, as when the
  -- organizer changes by hand.
  if 'organizer' = any(fields) then
    delete from private.member_event_contact_opt_ins where event_id = target;
  end if;

  if ev.cancelled_at is not null and restored.cancelled_at is null then
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'restore_event', pg_catalog.jsonb_build_object(
      'eventId', target, 'title', restored.title, 'chapterId', restored.chapter_id, 'learningUndo', true));
  elsif ev.cancelled_at is null and restored.cancelled_at is not null then
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'cancel_event', pg_catalog.jsonb_build_object(
      'eventId', target, 'title', restored.title, 'chapterId', restored.chapter_id,
      'reason', coalesce(restored.cancelled_reason, ''), 'learningUndo', true));
  end if;
  if pg_catalog.cardinality(fields) > 0 then
    insert into public.member_admin_audit (actor, action, detail)
    values (caller, 'update_event', pg_catalog.jsonb_build_object(
      'eventId', target, 'title', ev.title, 'chapterId', restored.chapter_id,
      'fields', pg_catalog.to_jsonb(fields),
      'isPublic', restored.is_public,
      'isPublicAcrossAgencies', restored.is_public_across_agencies,
      'learningUndo', true));
  end if;

  -- The people going hear what an ordinary change would tell them; what
  -- they were already told stays told.
  begin
    for m in
      select rv.user_id,
        case
          when ev.cancelled_at is not null and restored.cancelled_at is null then 'restored'
          when ev.cancelled_at is null and restored.cancelled_at is not null then 'cancelled'
          else 'rescheduled'
        end as notice
      -- #16077: private.notify_member_event decides who may still attend.
      from public.member_event_rsvps rv
      where rv.event_id = target and rv.status = 'going' and rv.user_id <> caller
        and ((ev.cancelled_at is null) is distinct from (restored.cancelled_at is null)
          or (restored.cancelled_at is null and fields && array['starts_at', 'ends_at', 'event_date', 'event_kind']))
    loop
      perform private.notify_member_event(m.user_id, target, m.notice);
    end loop;
  exception
    when others then
      raise warning 'event undo notify failed for %: % (%)', target, sqlerrm, sqlstate;
  end;
  return null;
end;
end;
$function$;

create or replace function private.event_notice_sweep()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  r record;
  m record;
begin
  for r in
    select e.id from public.member_events e
    where e.reminder_notice_sent_at is null
      and e.cancelled_at is null
      and e.starts_at > now()
      and e.starts_at <= now() + interval '24 hours'
    for update skip locked
  loop
    update public.member_events set reminder_notice_sent_at = now() where id = r.id;
    for m in
      -- #16047: private.notify_member_event decides who may still attend.
      select rv.user_id
      from public.member_event_rsvps rv
      where rv.event_id = r.id and rv.status = 'going'
    loop
      perform private.notify_member_event(m.user_id, r.id, 'reminder');
    end loop;
  end loop;
  -- REQ-UG-EVENT-AND-POLL-FOLLOW-UPS-20261001 (20261003032000): event
  -- draft announcements and closed-poll follow-ups ride this tick. A fault
  -- there never undoes the reminders above.
  begin
    perform private.engagement_follow_up_sweep(100);
  exception
    when query_canceled then
      raise;
    when others then
      raise warning 'engagement_follow_up_sweep failed: % (%)', sqlerrm, sqlstate;
  end;
end;
end;
$function$;

create or replace function private.engagement_follow_up_sweep(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid follow-up limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  since timestamptz;
  ev record;
  poll record;
  voter uuid;
  voters integer;
  notified integer;
  threshold integer;
  drafts integer := 0;
  polls integer := 0;
  location_line text;
  event_zone text;
begin
  select s.installed_at into since from private.automation_follow_up_state s where s.singleton;
  if since is null then
    return pg_catalog.jsonb_build_object('drafts', 0, 'polls', 0);
  end if;

  -- New event -> one draft announcement for the event chapter's stewards.
  for ev in
    select e.id, e.title, e.starts_at, e.location, e.chapter_id, ch.organization_id
    from public.member_events e
    join public.chapters ch on ch.id = e.chapter_id
    join public.organizations o on o.id = ch.organization_id and o.status = 'active'
    where e.cancelled_at is null
      and e.created_at >= since
      and e.created_at >= pg_catalog.now() - interval '1 day'
      and e.starts_at > pg_catalog.now()
      and not exists (
        select 1 from private.engagement_follow_ups f
        where f.source_kind = 'event' and f.source_id = e.id and f.kind = 'announcement_draft'
      )
      and private.organization_feature_enabled(ch.organization_id, 'features.automation.event_announcement_drafts')
    order by e.created_at, e.id
    limit p_limit
  loop
    event_zone := private.group_time_zone(ev.organization_id, ev.chapter_id);
    location_line := case when pg_catalog.btrim(coalesce(ev.location, '')) <> ''
      then pg_catalog.chr(10) || 'Location: ' || pg_catalog.btrim(ev.location) else '' end;
    insert into private.engagement_follow_ups (
      organization_id, chapter_id, source_kind, source_id, kind, state, title, body
    ) values (
      ev.organization_id, ev.chapter_id, 'event', ev.id, 'announcement_draft', 'draft',
      pg_catalog.left('Upcoming: ' || pg_catalog.btrim(ev.title), 120),
      pg_catalog.left(pg_catalog.btrim(ev.title) || pg_catalog.chr(10) || pg_catalog.chr(10)
        || 'Starts: ' || pg_catalog.to_char(ev.starts_at at time zone event_zone, 'Mon FMDD, YYYY, FMHH12:MI AM')
        || ' (' || event_zone || ')'
        || location_line || pg_catalog.chr(10) || pg_catalog.chr(10)
        || 'RSVP in the app under Events.', 4000)
    ) on conflict (source_kind, source_id, kind) do nothing;
    if found then drafts := drafts + 1; end if;
  end loop;

  -- Closed live poll -> results notice to voters, low-participation alert to
  -- its creator.
  for poll in
    select p.id, p.organization_id, p.chapter_id, p.created_by, p.results_visibility
    from public.organization_live_polls p
    join public.organizations o on o.id = p.organization_id and o.status = 'active'
    where p.state = 'closed'
      and p.closed_at >= since
      and p.closed_at >= pg_catalog.now() - interval '7 days'
      and not exists (
        select 1 from private.engagement_follow_ups f
        where f.source_kind = 'live_poll' and f.source_id = p.id::text and f.kind = 'poll_results_notice'
      )
    order by p.closed_at, p.id
    limit p_limit
  loop
    select pg_catalog.count(distinct v.voter_user_id) into voters
    from public.organization_live_poll_votes v
    where v.poll_id = poll.id and v.organization_id = poll.organization_id;

    notified := 0;
    if poll.results_visibility <> 'staff_only'
       and private.organization_feature_enabled(poll.organization_id, 'features.automation.poll_results_notice') then
      for voter in
        select distinct v.voter_user_id
        from public.organization_live_poll_votes v
        join public.organization_memberships m
          on m.organization_id = v.organization_id and m.user_id = v.voter_user_id
         and m.status = 'active' and m.revoked_at is null
        where v.poll_id = poll.id and v.organization_id = poll.organization_id
      loop
        perform private.notify_member(voter, 'poll.results', '{}'::jsonb, 'votes');
        notified := notified + 1;
      end loop;
    end if;
    insert into private.engagement_follow_ups (organization_id, chapter_id, source_kind, source_id, kind, state, recipients)
    values (poll.organization_id, poll.chapter_id, 'live_poll', poll.id::text, 'poll_results_notice',
      case when notified > 0 then 'sent' else 'skipped' end, notified)
    on conflict (source_kind, source_id, kind) do nothing;

    threshold := private.organization_limit(poll.organization_id, 'limits.automation.poll_low_participation_threshold');
    notified := 0;
    if voters < threshold
       and poll.created_by is not null
       and private.organization_feature_enabled(poll.organization_id, 'features.automation.poll_low_participation_alert')
       and exists (
         select 1 from public.organization_memberships m
         where m.organization_id = poll.organization_id and m.user_id = poll.created_by
           and m.status = 'active' and m.revoked_at is null
       )
       and (
         exists (
           select 1 from public.organization_role_grants g
           where g.organization_id = poll.organization_id and g.user_id = poll.created_by
             and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
         )
         or exists (
           select 1 from public.member_role_chapters r
           join public.chapters ch on ch.id = r.chapter_id and ch.organization_id = poll.organization_id
           join public.member_chapter_memberships cm
             on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
           where r.user_id = poll.created_by
             and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
         )
       ) then
      perform private.notify_member(poll.created_by, 'poll.low_participation', '{}'::jsonb, 'general');
      notified := 1;
    end if;
    insert into private.engagement_follow_ups (organization_id, chapter_id, source_kind, source_id, kind, state, recipients)
    values (poll.organization_id, poll.chapter_id, 'live_poll', poll.id::text, 'poll_low_participation_alert',
      case when notified > 0 then 'sent' else 'skipped' end, notified)
    on conflict (source_kind, source_id, kind) do nothing;
    polls := polls + 1;
  end loop;

  return pg_catalog.jsonb_build_object('drafts', drafts, 'polls', polls);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.dispatch_minutes_pre_event_notices(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  notice record;
  recipient record;
  processed integer := 0;
  sent integer;
  failed integer;
  reason text;
begin
  for notice in
    select n.record_id, n.organization_id, n.chapter_id, n.audience,
      e.title as event_title, e.starts_at, e.cancelled_at,
      r.title as record_title, r.lifecycle_status, r.visibility, r.archived_at,
      r.access_unit_id, r.access_committee_id,
      private.organization_feature_enabled(n.organization_id, 'features.automation.minutes_pre_event_notice') as enabled
    from private.meeting_minutes_event_notices n
    join public.member_events e on e.id = n.event_id
    join public.chapter_records r on r.id = n.record_id
    where n.status = 'scheduled'
      and (
        e.cancelled_at is not null
        or e.starts_at <= pg_catalog.now()
        or e.starts_at - pg_catalog.make_interval(hours => coalesce(
          n.hours_before,
          private.organization_limit(n.organization_id, 'limits.automation.minutes_pre_event_hours')
        )) <= pg_catalog.now()
      )
    order by e.starts_at, n.record_id
    limit greatest(1, least(coalesce(p_limit, 200), 1000))
    for update of n,r skip locked
  loop
    reason := case
      when notice.cancelled_at is not null then 'event_cancelled'
      when notice.archived_at is not null or notice.lifecycle_status = 'archived' then 'record_archived'
      when notice.starts_at <= pg_catalog.now() and notice.lifecycle_status <> 'published' then 'record_not_published'
      when notice.starts_at <= pg_catalog.now() then 'event_started'
      when notice.audience = 'all_members' and notice.visibility <> 'chapter' then 'record_staff_only'
    end;
    if reason is null and (not notice.enabled or notice.lifecycle_status <> 'published') then
      continue;
    end if;
    if reason is not null then
      update private.meeting_minutes_event_notices
        set status = 'expired', outcome = reason, processed_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where record_id = notice.record_id;
      processed := processed + 1;
      continue;
    end if;

    sent := 0;
    failed := 0;
    for recipient in
      select cm.user_id
      from public.member_chapter_memberships cm
      join public.organization_memberships om
        on om.user_id = cm.user_id
       and om.organization_id = notice.organization_id
       and om.status = 'active'
      where cm.chapter_id = notice.chapter_id
        and cm.status = 'active'
        and private.chapter_scope_recipient_allowed(notice.chapter_id,notice.access_unit_id,notice.access_committee_id,cm.user_id)
        and (notice.audience = 'all_members'
             or private.actor_has_chapter_staff_role(cm.user_id, notice.chapter_id))
    loop
      begin
        perform private.notify_member(
          recipient.user_id,
          'institutional.minutes.pre_event',
          pg_catalog.jsonb_build_object('record', notice.record_title, 'event', notice.event_title),
          'events'
        );
        sent := sent + 1;
      exception when others then
        failed := failed + 1;
      end;
    end loop;

    update private.meeting_minutes_event_notices
      set status = 'sent',
          outcome = case when sent + failed = 0 then 'no_audience' else 'delivered' end,
          recipient_count = sent,
          failed_count = failed,
          processed_at = pg_catalog.now(),
          updated_at = pg_catalog.now()
      where record_id = notice.record_id;
    processed := processed + 1;
  end loop;
  return processed;
end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.save_scoped_institutional_record(p_record_id uuid, p_record_type text, p_title text, p_body text, p_occurred_at timestamp with time zone, p_visibility text DEFAULT 'chapter'::text, p_action text DEFAULT 'save'::text, p_pinned boolean DEFAULT false, p_gap_note text DEFAULT NULL::text, p_expected_version integer DEFAULT NULL::integer, p_attendance jsonb DEFAULT '[]'::jsonb, p_access_unit_id uuid DEFAULT NULL::uuid, p_access_committee_id uuid DEFAULT NULL::uuid, p_expected_chapter text DEFAULT NULL::text, p_expected_organization uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare
  ctx record;
  target public.chapter_records%rowtype;
  next_status text;
  next_version integer;
  attendee jsonb;
  recipient record;
  delivered integer := 0;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:'||private.current_member_organization()::text,509));
  select * into ctx from private.institutional_context(false);
  if (p_expected_chapter is not null and p_expected_chapter is distinct from ctx.chapter_id)
    or (p_expected_organization is not null and p_expected_organization is distinct from ctx.organization_id) then
    raise exception 'chapter context changed' using errcode='42501';
  end if;
  if not private.chapter_record_manageable(ctx.chapter_id,p_access_unit_id,p_access_committee_id)
    or (p_access_unit_id is not null and p_access_committee_id is not null)
    or (p_access_unit_id is not null and not exists(select 1 from private.chapter_units where id=p_access_unit_id and chapter_id=ctx.chapter_id))
    or (p_access_committee_id is not null and not exists(select 1 from private.chapter_committees where id=p_access_committee_id and chapter_id=ctx.chapter_id)) then
    raise exception 'record outside access scope' using errcode='42501';
  end if;
  if p_record_type = 'member_contact' and not (private.member_has_chapter_role(ctx.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(ctx.chapter_id, array['steward','coordinator','advisor','admin','vp']))
    and not private.chapter_member_contact_container_allowed(ctx.chapter_id, p_access_unit_id, p_access_committee_id) then
    raise exception 'contact access required' using errcode='42501';
  end if;
  if p_record_type in ('management_contact','member_contact') and not private.can_read_chapter_contact_record(ctx.chapter_id) then raise exception 'contact access required' using errcode='42501'; end if;
  if p_record_type not in ('minutes','decision','milestone','management_contact','member_contact')
     or p_visibility not in ('chapter','staff')
     or p_action not in ('save','publish','archive')
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 200
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body, ''))) not between 1 and 20000
     or p_occurred_at is null
     or pg_catalog.char_length(coalesce(p_gap_note, '')) > 1000
     or pg_catalog.jsonb_typeof(coalesce(p_attendance, '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_array_length(coalesce(p_attendance, '[]'::jsonb)) > 1000 then
    raise exception 'invalid institutional record' using errcode = '22023';
  end if;

  next_status := case p_action when 'publish' then 'published' when 'archive' then 'archived' else 'draft' end;
  if p_record_id is null then
    insert into public.chapter_records (
      chapter_id, record_type, title, body, occurred_at, created_by,
      lifecycle_status, visibility, version, published_at, updated_at, pinned_at, gap_note, archived_at, access_unit_id, access_committee_id
    ) values (
      ctx.chapter_id, p_record_type, pg_catalog.btrim(p_title), pg_catalog.btrim(p_body), p_occurred_at, ctx.caller_id,
      next_status, p_visibility, 1,
      case when next_status = 'published' then pg_catalog.now() end,
      pg_catalog.now(), case when p_pinned then pg_catalog.now() end, nullif(pg_catalog.btrim(p_gap_note), ''),
      case when next_status = 'archived' then pg_catalog.now() end, p_access_unit_id, p_access_committee_id
    ) returning * into target;
  else
    select * into target from public.chapter_records r
    where r.id = p_record_id and r.chapter_id = ctx.chapter_id
      and private.chapter_record_manageable(r.chapter_id,r.access_unit_id,r.access_committee_id)
      and (r.record_type <> 'member_contact' or private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp'])
        or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp'])
        or private.chapter_member_contact_container_allowed(r.chapter_id,r.access_unit_id,r.access_committee_id))
      and (r.record_type not in ('management_contact','member_contact') or private.can_read_chapter_contact_record(r.chapter_id))
    for update;
    if target.id is null then raise exception 'record not found' using errcode = 'P0002'; end if;
    if not private.chapter_record_manageable(target.chapter_id,target.access_unit_id,target.access_committee_id)
      or (target.record_type = 'member_contact' and not (private.member_has_chapter_role(ctx.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(ctx.chapter_id, array['steward','coordinator','advisor','admin','vp']))
      and not private.chapter_member_contact_container_allowed(target.chapter_id, target.access_unit_id, target.access_committee_id))
      or (target.record_type in ('management_contact','member_contact') and not private.can_read_chapter_contact_record(ctx.chapter_id)) then
      raise exception 'record outside access scope' using errcode='42501';
    end if;
    if p_expected_version is null or target.version <> p_expected_version then
      raise exception 'record changed; reload before saving' using errcode = 'PT409';
    end if;
    next_version := target.version + 1;
    update public.chapter_records r set
      access_unit_id=p_access_unit_id, access_committee_id=p_access_committee_id,
      record_type = p_record_type,
      title = pg_catalog.btrim(p_title),
      body = pg_catalog.btrim(p_body),
      occurred_at = p_occurred_at,
      lifecycle_status = next_status,
      visibility = p_visibility,
      version = next_version,
      published_at = case when next_status = 'published' then pg_catalog.now() else r.published_at end,
      updated_at = pg_catalog.now(),
      pinned_at = case when p_pinned then coalesce(r.pinned_at, pg_catalog.now()) end,
      gap_note = nullif(pg_catalog.btrim(p_gap_note), ''),
      archived_at = case when next_status = 'archived' then pg_catalog.now() end
    where r.id = target.id
    returning * into target;
  end if;

  insert into public.chapter_record_versions (
    record_id, chapter_id, version, record_type, title, body, occurred_at,
    lifecycle_status, visibility, gap_note, changed_by,
    access_unit_id, access_committee_id, access_scope_captured
  ) values (
    target.id, target.chapter_id, target.version, target.record_type, target.title, target.body,
    target.occurred_at, target.lifecycle_status, target.visibility, target.gap_note, ctx.caller_id,
    target.access_unit_id, target.access_committee_id, true
  );

  delete from public.meeting_attendance where record_id = target.id
    and private.chapter_records_member_allowed(ctx.chapter_id, user_id);
  if target.record_type = 'minutes' then
    for attendee in select value from pg_catalog.jsonb_array_elements(p_attendance)
    loop
      if attendee->>'status' not in ('present','absent','excused','guest') or not exists (
        select 1 from public.member_chapter_memberships cm
        where cm.chapter_id = ctx.chapter_id and cm.user_id = (attendee->>'userId')::uuid and cm.status = 'active'
          and private.chapter_scope_member_allowed(ctx.chapter_id,p_access_unit_id,p_access_committee_id,cm.user_id)
          and private.chapter_records_member_allowed(ctx.chapter_id, cm.user_id)
      ) then raise exception 'invalid meeting attendance' using errcode = '22023'; end if;
      insert into public.meeting_attendance (record_id, chapter_id, user_id, attendance_status, recorded_by)
      values (target.id, ctx.chapter_id, (attendee->>'userId')::uuid, attendee->>'status', ctx.caller_id);
    end loop;

    if p_action = 'publish' and target.visibility = 'chapter' then
      for recipient in
        select cm.user_id from public.member_chapter_memberships cm
        join public.organization_memberships om on om.user_id = cm.user_id and om.organization_id = ctx.organization_id and om.status = 'active'
        where cm.chapter_id = ctx.chapter_id and cm.status = 'active'
          and private.chapter_scope_member_allowed(ctx.chapter_id,p_access_unit_id,p_access_committee_id,cm.user_id)
      loop
        begin
          perform private.notify_member(recipient.user_id, 'institutional.minutes.published', pg_catalog.jsonb_build_object('title', target.title), 'general');
          insert into public.meeting_minutes_dispatches (record_id, chapter_id, version, recipient_id, status, delivered_at)
          values (target.id, ctx.chapter_id, target.version, recipient.user_id, 'delivered', pg_catalog.now());
          delivered := delivered + 1;
        exception when others then
          insert into public.meeting_minutes_dispatches (record_id, chapter_id, version, recipient_id, status, error_code)
          values (target.id, ctx.chapter_id, target.version, recipient.user_id, 'failed', 'notification-write-failed');
        end;
      end loop;
    end if;
  end if;

  return pg_catalog.to_jsonb(target) || pg_catalog.jsonb_build_object('delivered', delivered);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_minutes_pre_event_notice(p_record_id uuid, p_event_id text, p_audience text, p_hours_before integer DEFAULT NULL::integer, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  ctx record;
  target public.chapter_records%rowtype;
  meeting public.member_events%rowtype;
  existing private.meeting_minutes_event_notices%rowtype;
  saved private.meeting_minutes_event_notices%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if not private.organization_feature_enabled(ctx.organization_id, 'features.automation.minutes_pre_event_notice') then
    raise exception 'pre-meeting notices are turned off for this organization' using errcode = '42501';
  end if;
  if p_audience is null or p_audience not in ('all_members', 'stewards_only')
     or (p_hours_before is not null and p_hours_before not between 1 and 336) then
    raise exception 'invalid pre-meeting notice' using errcode = '22023';
  end if;

  select * into target from public.chapter_records r
  where r.id = p_record_id and r.chapter_id = ctx.chapter_id
    and private.chapter_record_manageable(r.chapter_id,r.access_unit_id,r.access_committee_id)
  for update;
  if target.id is null or target.record_type <> 'minutes' or target.archived_at is not null then
    raise exception 'minutes record not found' using errcode = 'P0002';
  end if;
  -- Members can only open a chapter-visible record, so a staff-only record can
  -- only be announced to staff.
  if p_audience = 'all_members' and target.visibility <> 'chapter' then
    raise exception 'a staff-only record can only be announced to stewards' using errcode = '22023';
  end if;

  select * into meeting from public.member_events e
  where e.id = p_event_id and e.chapter_id = ctx.chapter_id;
  if meeting.id is null or meeting.cancelled_at is not null or meeting.starts_at <= pg_catalog.now() then
    raise exception 'upcoming meeting not found' using errcode = 'P0002';
  end if;

  select * into existing from private.meeting_minutes_event_notices n
  where n.record_id = target.id
  for update;
  if existing.record_id is not null and existing.status = 'sent' and existing.event_id = meeting.id then
    raise exception 'this notice was already sent for that meeting' using errcode = '22023';
  end if;

  -- No notice yet: every expected value is null.
  perform private.assert_saw_current(existing,p_expected,array['event_id','audience','hours_before','status'],
    pg_catalog.jsonb_build_object('event_id',meeting.id,'audience',p_audience,'hours_before',p_hours_before,'status','scheduled'),
    p_audience='all_members' and existing.audience='stewards_only' and existing.status='scheduled');

  insert into private.meeting_minutes_event_notices (
    record_id, organization_id, chapter_id, event_id, audience, hours_before
  ) values (
    target.id, ctx.organization_id, ctx.chapter_id, meeting.id, p_audience, p_hours_before
  )
  on conflict (record_id) do update set
    event_id = excluded.event_id,
    audience = excluded.audience,
    hours_before = excluded.hours_before,
    status = 'scheduled',
    outcome = null,
    recipient_count = 0,
    failed_count = 0,
    processed_at = null,
    updated_at = pg_catalog.now()
  returning * into saved;

  return private.minutes_pre_event_notice_json(saved);
end;
end;
$function$
;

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

create or replace function private.dispatch_due_member_messaging(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  job record;
  reminder record;
  sender_name text;
  new_message_id uuid;
  sent_count integer := 0;
  reminder_count integer := 0;
  failed_count integer := 0;
begin
  perform private.lock_message_lifecycle();
  if p_limit not between 1 and 500 then raise exception 'invalid dispatch limit' using errcode = '22023'; end if;

  for job in
    select scheduled.* from public.member_scheduled_messages scheduled
    where scheduled.status = 'pending' and scheduled.scheduled_for <= now()
    order by scheduled.scheduled_for, scheduled.id
    limit p_limit
    for update skip locked
  loop
    if not private.can_actor_send_private_message(job.actor_id, job.conversation_id, job.sender_kind)
       or not exists (select 1 from public.member_profiles recipient where recipient.id = job.recipient_id)
       or not exists (
         select 1 from public.member_conversations conversation
         where conversation.id = job.conversation_id and conversation.user_id = job.recipient_id
       ) then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'authorization-revoked',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      failed_count := failed_count + 1;
      continue;
    end if;
    -- A member's scheduled message into a Chapter steward conversation that
    -- nobody could read fails instead of being stored as sent.
    if job.sender_kind = 'member'
       and exists (
         select 1 from public.member_conversations conversation
         where conversation.id = job.conversation_id and conversation.steward_user_id is null
       )
       and not private.conversation_steward_reader_exists(job.conversation_id) then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'authorization-revoked',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      -- The inbox lists only pending schedules, so tell the member it was not sent.
      insert into public.member_notifications(user_id, title, body, kind)
      values (job.actor_id, 'Scheduled message not sent',
        'Your chapter has no steward assigned yet, so a message you scheduled was not sent. To reach someone now, contact your chapter''s officers, such as the chapter President or Admin.',
        'messages');
      failed_count := failed_count + 1;
      continue;
    end if;
    begin
      if job.sender_kind = 'member' then
        select coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'Member') into sender_name
        from public.member_profiles profile where profile.id = job.actor_id;
      else
        sender_name := 'Chapter steward';
      end if;
      insert into public.member_messages(
        conversation_id, user_id, sender_kind, sender_name, body, scheduled_message_id)
      values (
        job.conversation_id, job.recipient_id, job.sender_kind, sender_name, job.body, job.id)
      on conflict (scheduled_message_id) do nothing
      returning id into new_message_id;
      if new_message_id is null then
        select id into new_message_id from public.member_messages where scheduled_message_id = job.id;
      end if;
      if job.sender_kind = 'member' then
        insert into public.member_action_log(user_id, action_key, action_kind)
        values (job.actor_id, 'message-' || new_message_id::text, 'message')
        on conflict (user_id, action_key) do nothing;
      end if;
      update public.member_conversations set updated_at = now() where id = job.conversation_id;
      update public.member_scheduled_messages
      set status = 'sent', sent_message_id = new_message_id, failure_reason = null,
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      sent_count := sent_count + 1;
    exception when others then
      update public.member_scheduled_messages
      set status = 'failed', failure_reason = 'dispatch-error',
          dispatched_at = now(), attempts = attempts + 1
      where id = job.id;
      failed_count := failed_count + 1;
    end;
  end loop;

  for reminder in
    select pending.* from public.member_message_reminders pending
    where pending.status = 'pending' and pending.remind_at <= now()
    order by pending.remind_at, pending.id
    limit p_limit
    for update skip locked
  loop
    if not private.can_read_message_source(reminder.owner_id, reminder.source_kind,
      reminder.private_message_id, reminder.channel_post_id, reminder.task_message_id) then
      update public.member_message_reminders
      set status = 'failed', delivered_at = now() where id = reminder.id;
      failed_count := failed_count + 1;
      continue;
    end if;
    insert into public.member_notifications(user_id, title, body, kind, message_reminder_id)
    values (reminder.owner_id, 'Message reminder', 'Open Messages to review your reminder.', 'general', reminder.id)
    on conflict (message_reminder_id) do nothing;
    update public.member_message_reminders
    set status = 'delivered', delivered_at = now() where id = reminder.id;
    reminder_count := reminder_count + 1;
  end loop;

  return pg_catalog.jsonb_build_object(
    'sent', sent_count, 'reminders', reminder_count, 'failed', failed_count);
end;
end;
end;
$function$;

create or replace function private.enqueue_notification_deliveries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- private.notify_event_audience sends the email and push of its own rows.
  if new.kind = 'events' and pg_catalog.current_setting('private.event_audience_notice', true)
      = pg_catalog.pg_current_xact_id()::text then return new; end if;

declare
  prefs jsonb;
  pref_value jsonb;
  delivery_kind text := case when new.kind = 'general' then private.general_notice_outbound_topic(new.copy_key) else new.kind end;
  outbound_on boolean;
  recent_hour integer;
  recent_day integer;
  recent_week integer := 0;
  org_today integer;
  limit_reason text;
  transactional_receipt boolean := new.kind = 'workload' and new.workload_event = 'receipt';
  notification_org uuid;
  max_per_recipient_hour integer;
  max_per_recipient_day integer;
  max_per_recipient_week integer;
  max_org_day integer;
  rate_locks integer;
  -- When this notice goes out: now, or a deadline alert's next free time.
  send_at timestamptz := pg_catalog.now();
begin
  -- Only a receipt created/locked by this very transaction can suppress task
  -- transport. A caller-set GUC alone, an old receipt, or another backend's
  -- pending receipt grants nothing. In-app notifications and audit still run.
  if new.kind='tasks' and exists(
    select 1 from public.organization_automation_effects e
    join public.organization_automation_runs r on r.id=e.run_id and r.organization_id=e.organization_id and r.status='in_progress'
    join public.organization_automation_definitions d on d.id=e.definition_id and d.schema_version=2
    where e.id::text=current_setting('app.automation_task_receipt',true)
    and e.status='pending' and e.mutation_xid=pg_current_xact_id()
    and e.action_kind in ('create_standard_task','assign_task','raise_task_priority')
    and (d.version=r.definition_version or e.rollback_target is not null)
  ) then return new; end if;
  if delivery_kind is null or delivery_kind not in (
    'deadlines', 'cases', 'forms', 'votes', 'events', 'tasks',
    'appointments', 'workload', 'dues', 'messages'
  ) then
    return new;
  end if;
  if exists (
    select 1 from private.member_stress_ledger l
    where l.user_id = new.user_id
  ) then
    return new;
  end if;
  begin
    select controls.outbound_enabled into outbound_on
    from private.notification_controls controls where controls.id;
    if not coalesce(outbound_on, false) then return new; end if;
    select p.notification_prefs into prefs
    from public.member_profiles p where p.id = new.user_id;
    pref_value := prefs -> delivery_kind;
    -- The recipient's active primary chapter is the durable tenant for this
    -- legacy notification row, which itself has no organization_id column.
    select c.organization_id into notification_org
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships cm
      on cm.chapter_id = c.id and cm.user_id = p.id and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p.id and om.status = 'active'
    where p.id = new.user_id;
    if new.kind = 'general' and new.copy_key in ('member_qa.official_reply','digital_action.published') then
      notification_org := new.organization_id;
    end if;
    max_per_recipient_hour := private.organization_limit(notification_org, 'limits.notifications.member_hourly');
    max_per_recipient_day := private.organization_limit(notification_org, 'limits.notifications.member_daily');
    max_per_recipient_week := private.organization_limit(notification_org, 'limits.notifications.member_weekly_nudges');
    max_org_day := private.organization_limit(notification_org, 'limits.notifications.organization_daily');
    if pref_value = 'false'::jsonb then return new; end if;

    -- One lock for each recipient filled the lock table at about 6,000
    -- recipients, and then nobody was told. Every sender already holds the
    -- exclusive case-graph lock taken above until it commits, so after 256
    -- recipients (the budget of private.lock_case_graph_row_keys) no more are taken.
    rate_locks := coalesce(nullif(pg_catalog.current_setting('private.notification_rate_locks', true), '')::integer, 0);
    if rate_locks < 256 then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('member_notification_rate:' || new.user_id::text, 0)
      );
      perform pg_catalog.set_config('private.notification_rate_locks', (rate_locks + 1)::text, true);
    end if;
    -- Deadline alerts count only against each other (private.deadline_alert_slot).
    select pg_catalog.count(*) into recent_hour
    from public.member_notification_deliveries d
    left join public.member_notifications n2 on n2.id = d.notification_id
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '1 hour'
      and not private.is_deadline_alert(n2.kind, n2.copy_key);
    select pg_catalog.count(*) into recent_day
    from public.member_notification_deliveries d
    left join public.member_notifications n2 on n2.id = d.notification_id
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '24 hours'
      and not private.is_deadline_alert(n2.kind, n2.copy_key);
    if delivery_kind not in ('deadlines', 'cases') and not transactional_receipt then
      select pg_catalog.count(*) into recent_week
      from public.member_notification_deliveries d
      join public.member_notifications n2 on n2.id = d.notification_id
      where d.user_id = new.user_id
        and d.channel = 'email'
        and d.status <> 'skipped'
        and d.created_at > pg_catalog.now() - interval '7 days'
        and coalesce(case when n2.kind = 'general' then private.general_notice_outbound_topic(n2.copy_key) end, n2.kind)
          not in ('deadlines', 'cases')
        and not (
          n2.kind = 'workload' and n2.workload_event = 'receipt'
      );
    end if;
    -- Serialize the organization total across counter shards. Every enqueue
    -- takes the member lock first, then this tenant lock, in the same order.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'organization_notification_rate:' || coalesce(notification_org::text, 'legacy'), 0
      )
    );
    select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
    from private.notification_outbound_counters c
    -- The operator's bucket, read and written on one day.
    where c.day = (select private.eastern_day()) and notification_org is null; -- fixed-zone: the platform's own cap for mail with no organization is the operator's (contract, platform operator screens)
    if notification_org is not null then
      select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
      from private.organization_notification_outbound_counters c
      -- An organization's bucket is its own day, read and written alike (#9446).
      where c.organization_id = notification_org and c.day = (select private.local_day(private.record_time_zone(notification_org, null, null)));
    end if;
    if private.is_deadline_alert(new.kind, new.copy_key) then
      -- No limit of other notices and no daily total of the organization holds
      -- a deadline alert back. Past its own bound it waits for a free time.
      send_at := private.deadline_alert_slot(new.user_id,
        nullif(pg_catalog.current_setting('private.deadline_alert_until', true), '')::timestamptz,
        notification_org, coalesce(new.copy_key, new.kind));
    elsif recent_hour >= max_per_recipient_hour then
      limit_reason := 'rate limited: recipient hour';
    elsif recent_day >= max_per_recipient_day then
      limit_reason := 'rate limited: recipient day';
    elsif delivery_kind not in ('deadlines', 'cases') and not transactional_receipt
      and recent_week >= max_per_recipient_week then
      limit_reason := 'rate limited: weekly nudge cap';
    elsif org_today >= max_org_day then
      limit_reason := 'rate limited: org day';
    end if;
    if limit_reason is not null then
      insert into public.member_notification_deliveries (
        notification_id, user_id, channel, status, last_error
      ) values (
        new.id, new.user_id, case when new.kind = 'general' and new.copy_key in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published') then 'push' else 'email' end, 'skipped', limit_reason
      ) on conflict (notification_id, channel) do nothing;
      return new;
    end if;
    if notification_org is null then
      insert into private.notification_outbound_counters (day, shard, enqueued)
      -- The operator's bucket, read and written on one day.
      values ((select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1) -- fixed-zone: the platform's own cap for mail with no organization is the operator's (contract, platform operator screens)
      on conflict (day, shard) do update
        set enqueued = private.notification_outbound_counters.enqueued + 1;
    else
      insert into private.organization_notification_outbound_counters
        (organization_id, day, shard, enqueued)
      -- An organization's bucket is its own day, read and written alike (#9446).
      values (notification_org, (select private.local_day(private.record_time_zone(notification_org, null, null))), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (organization_id, day, shard) do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + 1;
    end if;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel, created_at, next_attempt_at
    )
    select new.id, new.user_id, 'email', send_at, send_at
    where not (new.kind = 'general' and coalesce(new.copy_key, '') in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published'))
    on conflict (notification_id, channel) do nothing;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel, created_at, next_attempt_at
    )
    select new.id, new.user_id, 'push', send_at, send_at
    where exists (
      select 1 from public.member_push_subscriptions s
      where s.user_id = new.user_id
    ) or exists (
      select 1 from public.member_native_push_installations i
      where i.user_id = new.user_id
    )
    on conflict (notification_id, channel) do nothing;
  exception
    when query_canceled then
      raise warning 'enqueue_notification_deliveries cancelled for notification %', new.id;
    when others then
      raise warning 'enqueue_notification_deliveries failed for notification %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;
  return new;
end;
end;
$function$;

create or replace function private.notify_event_audience(p_event_id text, p_change text, p_recipients uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ev public.member_events%rowtype;
  org uuid;
  english private.notification_copy%rowtype;
  spanish private.notification_copy%rowtype;
  told_users uuid[];
  told_notices uuid[];
  send_day date;
  hourly integer;
  daily integer;
  weekly integer;
  organization_daily integer;
  sent_today integer;
  sent integer;
begin
  if p_change is null or p_change not in ('created', 'rescheduled', 'cancelled', 'restored', 'reminder')
    or coalesce(pg_catalog.cardinality(p_recipients), 0) = 0 then return; end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  select * into ev from public.member_events where id = p_event_id;
  if not found then return; end if;
  select chapter.organization_id into org from public.chapters chapter where chapter.id = ev.chapter_id;
  if org is null then return; end if;

  -- Only people who may open the event: by the rule of
  -- private.member_can_access_event_scope_for_user, asked of every active
  -- membership and not only of the chapter a person has open (#16077).
  told_users := array(
    select distinct held.user_id
    from pg_catalog.unnest(p_recipients) recipient(id)
    join public.member_chapter_memberships held on held.user_id = recipient.id and held.status = 'active'
    join public.chapters home on home.id = held.chapter_id and home.organization_id = org
    join public.organizations organization on organization.id = org and organization.status = 'active'
    join public.organization_memberships membership on membership.organization_id = org
      and membership.user_id = held.user_id and membership.status = 'active'
    join public.chapters event_chapter on event_chapter.id = ev.chapter_id
    where (home.id = event_chapter.id
        or coalesce(ev.is_public_across_agencies, false)
        or (coalesce(ev.is_public, false) and event_chapter.region is not null and event_chapter.region = home.region))
      and not exists (select 1 from private.member_stress_ledger ledger where ledger.user_id = held.user_id));
  if pg_catalog.cardinality(told_users) = 0 then return; end if;

  select * into english from private.notification_copy where key = 'event.' || p_change and lang = 'en';
  select * into spanish from private.notification_copy where key = 'event.' || p_change and lang = 'es';
  if spanish.key is null then spanish := english; end if;
  if spanish.key is null or (english.key is null and exists (
      select 1 from public.member_profiles profile
      where profile.id = any (told_users) and profile.language is distinct from 'es')) then
    raise exception 'event notification copy unavailable' using errcode = '55000';
  end if;

  -- While this mark stands, the trigger on public.member_notifications leaves
  -- the email and push of these rows to the second half of this function.
  perform pg_catalog.set_config('private.event_audience_notice', pg_catalog.pg_current_xact_id()::text, true);
  with added as (
    insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id)
    select profile.id,
      case when profile.language = 'es' then spanish.title else english.title end,
      case when profile.language = 'es' then spanish.body else english.body end,
      'events', 'event.' || p_change, private.current_member_chapter()
    from public.member_profiles profile
    where profile.id in (select pg_catalog.unnest(told_users))
    returning id, user_id
  ), noted as (
    insert into private.member_notification_event_sources (notification_id, user_id,
      source_event_id, source_event_chapter_id, source_event_organization_id, source_event_created_at, source_event_change)
    select added.id, added.user_id, ev.id, ev.chapter_id, org, ev.created_at, p_change
    from added
    returning notification_id, user_id
  )
  select pg_catalog.array_agg(noted.user_id), pg_catalog.array_agg(noted.notification_id)
    into told_users, told_notices
  from noted;
  perform pg_catalog.set_config('private.event_audience_notice', '', true);

  -- Email and push: the rules of private.enqueue_notification_deliveries for
  -- an event, for everybody at once. A failure here never undoes the notices.
  begin
    if not coalesce((select controls.outbound_enabled from private.notification_controls controls where controls.id), false) then
      return;
    end if;
    hourly := private.organization_limit(org, 'limits.notifications.member_hourly');
    daily := private.organization_limit(org, 'limits.notifications.member_daily');
    weekly := private.organization_limit(org, 'limits.notifications.member_weekly_nudges');
    organization_daily := private.organization_limit(org, 'limits.notifications.organization_daily');
    -- No lock for each member: every sender holds the exclusive case-graph lock
    -- taken above until it commits, so no other sender can count or add rows now.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('organization_notification_rate:' || org::text, 0));
    -- The organization's own day, as in private.enqueue_notification_deliveries (#9446).
    send_day := private.local_day(private.record_time_zone(org, null, null));
    select coalesce(pg_catalog.sum(counter.enqueued), 0) into sent_today
    from private.organization_notification_outbound_counters counter
    where counter.organization_id = org and counter.day = send_day;

    with told as (
      select person.user_id, person.notification_id
      from rows from (pg_catalog.unnest(told_users), pg_catalog.unnest(told_notices)) person(user_id, notification_id)
      join public.member_profiles profile on profile.id = person.user_id
      where (profile.notification_prefs -> 'events') is distinct from 'false'::jsonb
    ), recent as (
      select delivery.user_id,
        -- Deadline alerts have a limit of their own and use up nobody else's room.
        pg_catalog.count(*) filter (where delivery.created_at > pg_catalog.now() - interval '1 hour'
          and not private.is_deadline_alert(notice.kind, notice.copy_key)) as in_hour,
        pg_catalog.count(*) filter (where delivery.created_at > pg_catalog.now() - interval '24 hours'
          and not private.is_deadline_alert(notice.kind, notice.copy_key)) as in_day,
        pg_catalog.count(*) filter (where delivery.channel = 'email' and delivery.status <> 'skipped'
          and notice.id is not null
          and coalesce(case when notice.kind = 'general' then private.general_notice_outbound_topic(notice.copy_key) end, notice.kind)
            not in ('deadlines', 'cases')
          and not (notice.kind = 'workload' and notice.workload_event = 'receipt')) as in_week
      from public.member_notification_deliveries delivery
      left join public.member_notifications notice on notice.id = delivery.notification_id
      where delivery.user_id in (select told.user_id from told)
        and delivery.created_at > pg_catalog.now() - interval '7 days'
      group by delivery.user_id
    ), judged as (
      select told.user_id, told.notification_id,
        case
          when coalesce(recent.in_hour, 0) >= hourly then 'rate limited: recipient hour'
          when coalesce(recent.in_day, 0) >= daily then 'rate limited: recipient day'
          when coalesce(recent.in_week, 0) >= weekly then 'rate limited: weekly nudge cap'
        end as reason
      from told
      left join recent on recent.user_id = told.user_id
    ), placed as (
      select judged.user_id, judged.notification_id,
        coalesce(judged.reason, case when sent_today + pg_catalog.row_number()
            over (partition by judged.reason is null order by judged.notification_id) - 1 >= organization_daily
          then 'rate limited: org day' end) as reason
      from judged
    ), mailed as (
      insert into public.member_notification_deliveries (notification_id, user_id, channel, status, last_error)
      select placed.notification_id, placed.user_id, 'email',
        case when placed.reason is null then 'pending' else 'skipped' end, placed.reason
      from placed
      on conflict (notification_id, channel) do nothing
    ), pushed as (
      insert into public.member_notification_deliveries (notification_id, user_id, channel)
      select placed.notification_id, placed.user_id, 'push'
      from placed
      where placed.reason is null
        and (exists (select 1 from public.member_push_subscriptions subscription where subscription.user_id = placed.user_id)
          or exists (select 1 from public.member_native_push_installations installation where installation.user_id = placed.user_id))
      on conflict (notification_id, channel) do nothing
    )
    select pg_catalog.count(*) into sent from placed where placed.reason is null;

    if sent > 0 then
      insert into private.organization_notification_outbound_counters (organization_id, day, shard, enqueued)
      values (org, send_day, (pg_catalog.pg_backend_pid() % 16)::smallint, sent)
      on conflict on constraint organization_notification_outbound_counters_pkey do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + excluded.enqueued;
    end if;
  exception
    when query_canceled then
      raise warning 'event notice deliveries cancelled for %', p_event_id;
    when others then
      raise warning 'event notice deliveries failed for %: % (%)', p_event_id, sqlerrm, sqlstate;
  end;
end;
$function$;

create or replace function private.case_deadline_notice_sweep(p_local_hour integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  r record;
begin
  for r in
    select c.id, c.user_id, (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) as days_left,
      private.local_day_start(c.time_zone, c.deadline + 1) as ends_at
    from public.member_cases c
    where c.status = 'active' and c.learning_undone_at is null
      and c.deadline is not null
      -- An outer range a day wider than any zone keeps the deadline index.
      and c.deadline between (pg_catalog.now() at time zone 'UTC')::date - 1 and (pg_catalog.now() at time zone 'UTC')::date + 8 -- utc-day: outer index bound only, a day wider than any zone
      -- From the job a notice goes in the first quarter hour of its
      -- recipient's own morning, one run a day. A deadline set or changed
      -- after it waits for the next morning.
      and (p_local_hour is null or pg_catalog.date_bin('15 minutes', pg_catalog.now() at time zone private.person_time_zone(c.user_id), timestamp '2000-01-01')::time = pg_catalog.make_time(p_local_hour, 0, 0))
      and (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 0 and 7
      and (
        ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) <= 1 and c.deadline_notice_1_sent_at is null)
        or ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 2 and 3 and c.deadline_notice_3_sent_at is null)
        or ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 4 and 7 and c.deadline_notice_7_sent_at is null)
      )
    for update skip locked
  loop
    if r.days_left <= 1 then
      update public.member_cases
        set deadline_notice_1_sent_at = now(),
            deadline_notice_3_sent_at = coalesce(deadline_notice_3_sent_at, now()),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member_of_deadline(
        r.user_id,
        case when r.days_left <= 0 then 'deadline.case.today' else 'deadline.case.tomorrow' end,
        '{}'::jsonb, r.ends_at);
    elsif r.days_left <= 3 then
      update public.member_cases
        set deadline_notice_3_sent_at = now(),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member_of_deadline(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), r.ends_at);
    else
      update public.member_cases
        set deadline_notice_7_sent_at = now()
        where id = r.id;
      perform private.notify_member_of_deadline(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), r.ends_at);
    end if;
  end loop;
  begin
    perform private.staff_deadline_notice_sweep(p_local_hour);
  exception
    when query_canceled then
      raise;
    when others then
      raise warning 'staff_deadline_notice_sweep failed: % (%)', sqlerrm, sqlstate;
  end;
end;
end;
$function$;

create or replace function private.staff_deadline_notice_sweep(p_local_hour integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline record;
  v_today date;
  v_recipient uuid;
  v_cover uuid;
  v_sent integer;
  v_read integer;
  v_batch_rows integer;
  v_batch_size integer;
  v_max_rows integer;
  v_after_due date;
  v_after_source text;
  v_after_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Only the clean-up of old marks and the outer bound on a case's
  -- deadline read one day for everyone; their margins (a week, two days)
  -- cover every zone's day, which is never more than one day from it.
  v_today := (pg_catalog.now() at time zone 'America/New_York')::date; -- fixed-zone: clean-up horizon and outer index bound only, with margins past any zone's day
  v_sent := 0;
  v_read := 0;
  -- The case-graph lock is held for this transaction, so one run reads at
  -- most v_max_rows due deadlines in keyset batches. Only work that is due
  -- (inside the organization's window and not yet announced at today's
  -- stage) is read; switched-off organizations never enter the scan. Nearer
  -- deadlines come first and the remainder is reached on the next run.
  v_batch_size := 100;
  v_max_rows := 500;
  v_after_due := '-infinity'::date;
  v_after_source := '';
  v_after_id := '00000000-0000-0000-0000-000000000000'::uuid;
  delete from private.staff_deadline_notice_marks mark
   where mark.due_on < v_today - 7;
  loop
    v_batch_rows := 0;
    for v_deadline in
      select candidate.source, candidate.deadline_id, candidate.case_id,
             candidate.organization_id, candidate.owner_id,
             candidate.steward_user_id, candidate.coordinator_user_id,
             candidate.due_on, stage.days, stage.stage,
             coalesce(candidate.due_at, private.local_day_start(candidate.time_zone, candidate.due_on + 1)) as ends_at
        from (
          select 'member_case'::text as source, c.id as deadline_id, c.id as case_id,
                 c.organization_id, c.user_id as owner_id,
                 c.steward_user_id, c.coordinator_user_id, c.deadline as due_on,
                 private.local_day(c.time_zone, pg_catalog.now()) as today, c.time_zone,
                 null::timestamptz as due_at
            from public.member_cases c
           where c.status = 'active'
             -- A constant range keeps the (status, deadline) index (#9678
             -- round 1); the day in the case's own zone decides.
             and c.deadline between v_today - 2 and v_today + 32
             and c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          select 'casework_deadline', d.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, private.local_day(d.time_zone, d.due_at),
                 private.local_day(d.time_zone, pg_catalog.now()), d.time_zone, d.due_at
            from public.casework_deadlines d
            join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id
           where d.status in ('active', 'extended')
             and c.status = 'active'
             -- A wide window on the moment keeps the index; the day in the
             -- deadline's own zone decides.
             and d.due_at >= pg_catalog.now() - interval '2 days'
             and d.due_at < pg_catalog.now() + interval '33 days'
             and private.local_day(d.time_zone, d.due_at) between private.local_day(d.time_zone, pg_catalog.now()) and private.local_day(d.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          -- #14674: an open information request to the employer, due on a day
          -- of its own zone; the same window, stages and notice copy.
          select 'information_request', r.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, r.due_on,
                 private.local_day(r.time_zone, pg_catalog.now()), r.time_zone, null
            from public.casework_information_requests r
            join public.member_cases c on c.id = r.case_id and c.organization_id = r.organization_id
           where r.status = 'open'
             and c.status = 'active'
             -- A constant range keeps the (organization, chapter, status,
             -- due_on) index; the day in the request's own zone decides.
             and r.due_on between v_today - 2 and v_today + 32
             and r.due_on between private.local_day(r.time_zone, pg_catalog.now()) and private.local_day(r.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
        ) candidate
        cross join lateral (
          select candidate.due_on - candidate.today as days,
                 (case
                    when candidate.due_on - candidate.today <= 0 then 3
                    when candidate.due_on - candidate.today = 1 then 2
                    when candidate.due_on - candidate.today <= least(greatest(coalesce(private.organization_limit(
                      candidate.organization_id, 'limits.notifications.steward_deadline_reminder_days'), 3), 1), 30) then 1
                  end)::smallint as stage
        ) stage
       where stage.stage is not null
         -- One mark serves the steward and the coordinator, so from the job a
         -- staff notice waits for the morning on the deadline's own clock.
         and (p_local_hour is null or pg_catalog.date_bin('15 minutes', pg_catalog.now() at time zone candidate.time_zone, timestamp '2000-01-01')::time = pg_catalog.make_time(p_local_hour, 0, 0))
         and (candidate.due_on, candidate.source, candidate.deadline_id)
             > (v_after_due, v_after_source, v_after_id)
         and not exists (
           select 1 from private.staff_deadline_notice_marks mark
            where mark.source = candidate.source
              and mark.deadline_id = candidate.deadline_id
              and mark.due_on = candidate.due_on
              and mark.eastern_day
              and mark.stage >= stage.stage
         )
       order by candidate.due_on, candidate.source, candidate.deadline_id
       limit least(v_batch_size, v_max_rows - v_read)
    loop
      v_batch_rows := v_batch_rows + 1;
      v_read := v_read + 1;
      v_after_due := v_deadline.due_on;
      v_after_source := v_deadline.source;
      v_after_id := v_deadline.deadline_id;
      insert into private.staff_deadline_notice_marks as mark (source, deadline_id, due_on, stage, marked_at, eastern_day)
      values (v_deadline.source, v_deadline.deadline_id, v_deadline.due_on, v_deadline.stage, pg_catalog.clock_timestamp(), true)
      on conflict (source, deadline_id, due_on) do update
        set stage = excluded.stage, marked_at = pg_catalog.clock_timestamp(), eastern_day = true
        where not mark.eastern_day or mark.stage < excluded.stage;
      if not found then
        continue;
      end if;
      v_cover := private.steward_away_deadline_cover(v_deadline.case_id);
      for v_recipient in
        select distinct assignee.user_id
          from (values (coalesce(v_cover,v_deadline.steward_user_id)), (v_deadline.coordinator_user_id)) as assignee(user_id)
         where assignee.user_id is not null
           -- The case owner already gets the member deadline notice.
           and not (v_deadline.source = 'member_case' and assignee.user_id = v_deadline.owner_id)
      loop
        if v_recipient = v_cover or private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
          perform private.notify_member_of_deadline(
            v_recipient,
            case v_deadline.stage when 3 then 'deadline.staff.today' when 2 then 'deadline.staff.tomorrow' else 'deadline.staff.days' end,
            case when v_deadline.stage = 1 then pg_catalog.jsonb_build_object('days', v_deadline.days::text) else '{}'::jsonb end,
            v_deadline.ends_at);
          v_sent := v_sent + 1;
        end if;
      end loop;
    end loop;
    exit when v_batch_rows < v_batch_size or v_read >= v_max_rows;
  end loop;
  return v_sent;
end;
$function$;

create or replace function private.casework_fire_due_reminders(p_limit integer DEFAULT 200)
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
          case
            when v_reminder.recurrence_time_zone is null then null
            when exists (select 1 from private.iana_timezone_names known
                          where known.name = v_reminder.recurrence_time_zone)
              then v_reminder.recurrence_time_zone
            else (select n.name from pg_catalog.pg_timezone_names n where n.name = v_reminder.recurrence_time_zone)
          end,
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

create or replace function private.casework_flag_escalations(p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid escalation limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  flag record;
  recipient uuid;
  changed integer := 0;
begin
  -- Clear every flag whose deadline no longer qualifies (met, extended,
  -- waived, removed, case no longer active, switch off, or out of window).
  delete from private.casework_escalation_flags f
  where not exists (
    select 1
    from public.casework_deadlines d
    join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id and c.status = 'active'
    where d.id = f.deadline_id
      and d.status in ('active', 'missed')
      and (d.due_at < pg_catalog.now()
        or (d.kind <> 'follow_up'
          and d.due_at <= pg_catalog.now() + pg_catalog.make_interval(hours => private.organization_limit(d.organization_id, 'limits.casework.gc_escalation_due_hours'))))
      and private.organization_feature_enabled(d.organization_id, 'features.casework.gc_escalation_flags')
  );

  -- Raise or escalate flags (old gc_flag_escalations: overdue first, then
  -- high/urgent within the window, which today are the contractual kinds).
  insert into private.casework_escalation_flags as f (deadline_id, organization_id, chapter_id, case_id, reason)
  select d.id, d.organization_id, d.chapter_id, d.case_id,
         case when d.due_at < pg_catalog.now() then 'overdue' else 'critical_deadline' end
  from public.casework_deadlines d
  join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id and c.status = 'active'
  join public.organizations o on o.id = d.organization_id and o.status = 'active'
  where d.status in ('active', 'missed')
    and d.due_at <= pg_catalog.now() + interval '336 hours'
    and (d.due_at < pg_catalog.now()
      or (d.kind <> 'follow_up'
        and d.due_at <= pg_catalog.now() + pg_catalog.make_interval(hours => private.organization_limit(d.organization_id, 'limits.casework.gc_escalation_due_hours'))))
    and private.organization_feature_enabled(d.organization_id, 'features.casework.gc_escalation_flags')
    and not exists (
      select 1 from private.casework_escalation_flags existing
      where existing.deadline_id = d.id
        and existing.reason = case when d.due_at < pg_catalog.now() then 'overdue' else 'critical_deadline' end
    )
  order by d.due_at, d.id
  limit p_limit
  on conflict (deadline_id) do update
    set reason = excluded.reason, flagged_at = pg_catalog.now();

  -- Notify once per new or escalated reason.
  for flag in
    select f.*
    from private.casework_escalation_flags f
    where f.notified_reason is distinct from f.reason
    order by f.flagged_at, f.deadline_id
    limit p_limit
    for update of f skip locked
  loop
    if private.organization_feature_enabled(flag.organization_id, 'features.casework.gc_escalation_notify') then
      for recipient in
        select distinct candidate.user_id
        from (
          select c.coordinator_user_id as user_id, 0 as rank
          from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null
          union all
          select g.user_id, 1
          from public.member_role_chapters g
          join public.member_chapter_memberships cm
            on cm.user_id = g.user_id and cm.chapter_id = g.chapter_id and cm.status = 'active'
          where g.chapter_id = flag.chapter_id and g.role = 'coordinator'
            and not exists (select 1 from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null)
          union all
          select g.user_id, 1
          from public.organization_role_grants g
          where g.organization_id = flag.organization_id and g.role = 'coordinator'
            and not exists (select 1 from public.member_cases c where c.id = flag.case_id and c.coordinator_user_id is not null)
        ) candidate
        where private.casework_reminder_owner_can_read(candidate.user_id, flag.case_id)
        order by candidate.user_id
        limit 10
      loop
        perform private.notify_member_of_deadline(recipient,
          case flag.reason when 'overdue' then 'casework.escalation.overdue' else 'casework.escalation.critical' end,
          '{}'::jsonb, (select d.due_at from public.casework_deadlines d where d.id = flag.deadline_id));
      end loop;
    end if;
    update private.casework_escalation_flags
       set notified_reason = flag.reason, notified_at = pg_catalog.now()
     where deadline_id = flag.deadline_id;
    changed := changed + 1;
  end loop;
  return changed;
end;
end;
$function$;

create or replace function private.casework_sweep_deadline_reminders(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entry public.member_evidence_log_entries%rowtype;
  v_notice record;
  v_limit integer;
  v_now timestamptz;
  v_count integer;
  v_deadline public.casework_deadlines%rowtype;
  v_case public.member_cases%rowtype;
  v_recipient uuid;
  v_cover uuid;
  v_sent integer;
  v_disposition text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_now := pg_catalog.now();
  v_count := 0;

  -- 1. reminder_at delivery, once per deadline. A reminder of an organization
  -- that switched reminders off stays pending (it is honored if they are
  -- switched back on while it is fresh) and is recorded suppressed once it
  -- goes stale. Every processed reminder records its disposition, and only a
  -- created notice records reminder_sent_at.
  for v_deadline in
    select d.* from public.casework_deadlines d
    where d.reminder_at is not null
      and d.reminder_disposition is null
      and d.status in ('active', 'extended')
      and d.reminder_at <= v_now
      and (d.reminder_at <= v_now - interval '1 day'
        or private.organization_feature_enabled(d.organization_id, 'features.casework.deadline_reminders'))
    order by d.reminder_at, d.id
    for update of d skip locked
    limit v_limit
  loop
    v_sent := 0;
    if v_deadline.reminder_at <= v_now - interval '1 day' then
      v_disposition := case
        when private.organization_feature_enabled(v_deadline.organization_id, 'features.casework.deadline_reminders')
          then 'expired' else 'suppressed' end;
    elsif v_deadline.due_at <= v_now then
      v_disposition := 'expired';
    else
      select * into v_case from public.member_cases where id = v_deadline.case_id;
      v_cover := private.steward_away_deadline_cover(v_deadline.case_id);
      for v_recipient in
        select distinct u from unnest(array[
          case when v_deadline.created_by is distinct from v_case.steward_user_id then v_deadline.created_by end,
          coalesce(v_cover,v_case.steward_user_id), v_case.coordinator_user_id]) u
        where u is not null
      loop
        if v_recipient = v_cover or private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
          perform private.notify_member(v_recipient, 'casework.deadline.reminder', '{}'::jsonb, 'deadlines');
          v_sent := v_sent + 1;
        end if;
      end loop;
      v_disposition := case when v_sent > 0 then 'sent' else 'no_recipient' end;
    end if;
    v_count := v_count + v_sent;
    update public.casework_deadlines
      set reminder_disposition = v_disposition,
          reminder_sent_at = case when v_disposition = 'sent' then v_now end
      where id = v_deadline.id;
  end loop;

  -- 2. Passed, unmet deadlines become missed, once the organization's grace
  -- hours have run.
  for v_deadline in
    select d.* from public.casework_deadlines d
    where d.status in ('active', 'extended')
      and d.due_at < v_now
      and private.organization_feature_enabled(d.organization_id, 'features.casework.mark_missed_deadlines')
      and d.due_at + pg_catalog.make_interval(hours =>
        private.organization_limit(d.organization_id, 'limits.casework.deadline_missed_grace_hours')) <= v_now
    order by d.due_at, d.id
    for update of d skip locked
    limit v_limit
  loop
    update public.casework_deadlines set status = 'missed', updated_at = v_now where id = v_deadline.id;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, null,
      'deadline_decided', 'deadline', v_deadline.id,
      pg_catalog.jsonb_build_object('decision', 'missed', 'automatic', true, 'kind', v_deadline.kind));
    v_count := v_count + 1;
  end loop;

  -- Standalone entries: automatically track structured wage evidence. Other
  -- evidence gets a topic only from an explicit owner choice, never from text.
  for v_entry in
    select e.* from public.member_evidence_log_entries e
    join public.organizations o on o.id = e.organization_id and o.country = 'US' and o.status = 'active'
    join public.organization_memberships m on m.organization_id = e.organization_id
      and m.user_id = e.user_id and m.status = 'active'
    -- #16047: a member of the entry's organization, whichever chapter they have open.
    where exists (select 1 from public.member_chapter_memberships cm
        join public.chapters c on c.id = cm.chapter_id and c.organization_id = e.organization_id
        where cm.user_id = e.user_id and cm.status = 'active')
      and e.archived_at is null and e.attached_case_id is null
      and e.entry_kind in ('hours', 'pay_offer', 'pay_stub')
      -- An out-of-range date from an older client must not abort the case sweep.
      and private.evidence_filing_day(e) between date '0001-01-01' and date '9999-12-31'
      and not exists (select 1 from private.evidence_filing_reminders r where r.entry_id = e.id)
      and private.organization_feature_enabled(e.organization_id, 'features.rights.pay_and_proof_log')
      and private.organization_feature_enabled(e.organization_id, 'features.cases.wage_claim_deadlines')
    order by e.recorded_at, e.id
    for update of e skip locked limit v_limit
  loop
    perform private.schedule_evidence_filing(v_entry, 'wage',
      private.member_filing_state(v_entry.user_id, v_entry.organization_id, false) ->> 'state');
  end loop;

  for v_notice in
    select r.entry_id, r.due_on, r.reminder_at, e.user_id, e.time_zone
    from private.evidence_filing_reminders r
    join public.member_evidence_log_entries e on e.id = r.entry_id
    join public.organizations o on o.id = e.organization_id and o.country = 'US' and o.status = 'active'
    join public.organization_memberships m on m.organization_id = e.organization_id
      and m.user_id = e.user_id and m.status = 'active'
    where r.processed_at is null and r.reminder_at <= v_now
      and exists (select 1 from public.member_chapter_memberships cm
        join public.chapters c on c.id = cm.chapter_id and c.organization_id = e.organization_id
        where cm.user_id = e.user_id and cm.status = 'active')
      and e.archived_at is null and e.attached_case_id is null
      and private.organization_feature_enabled(e.organization_id, 'features.rights.pay_and_proof_log')
      and private.organization_feature_enabled(e.organization_id, 'features.cases.wage_claim_deadlines')
      and private.organization_feature_enabled(e.organization_id, 'features.casework.deadline_reminders')
    order by r.reminder_at, r.entry_id, r.due_on
    for update of r skip locked limit v_limit
  loop
    if v_notice.reminder_at > v_now - interval '24 hours'
       and (v_notice.due_on + time '17:00') at time zone v_notice.time_zone > v_now then
      perform private.notify_member(v_notice.user_id, 'deadline.private.reminder', '{}'::jsonb, 'deadlines');
      v_count := v_count + 1;
    end if;
    update private.evidence_filing_reminders set processed_at = v_now
      where entry_id = v_notice.entry_id and due_on = v_notice.due_on;
  end loop;

  return v_count;
end;
$function$;

create or replace function private.casework_sweep_ulp_deadlines(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_limit integer;
  v_count integer;
  v_report record;
  v_flag public.casework_retaliation_flags%rowtype;
  v_case public.member_cases%rowtype;
  v_warning integer;
  v_critical integer;
  v_days integer;
  v_level text;
  v_staff uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_count := 0;

  -- 1. A member's retaliation report attached to a case is a flagged incident.
  for v_report in
    select r.id, r.case_id, r.organization_id, r.chapter_id, r.incident_at, c.time_zone
    from public.casework_retaliation_reports r
    -- A report is dated on its case's zone, the zone its flag is set in.
    join public.member_cases c on c.id = r.case_id
    where r.case_id is not null
      and r.status <> 'withdrawn'
      and private.member_case_is_live(r.case_id)
      and not exists (
        select 1 from public.casework_retaliation_flags f
        where f.source = 'member_report' and f.source_id = r.id)
      and private.organization_feature_enabled(r.organization_id, 'features.casework.ulp_deadline')
    order by r.created_at, r.id
    limit v_limit
  loop
    insert into public.casework_retaliation_flags
      (case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days)
    values (v_report.case_id, v_report.organization_id, v_report.chapter_id, 'member_report', v_report.id,
      private.local_day(v_report.time_zone, v_report.incident_at),
      private.organization_limit(v_report.organization_id, 'limits.casework.ulp_window_days'))
    on conflict (case_id, source, source_id) where source_id is not null do nothing
    returning * into v_flag;
    if v_flag.id is not null then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_flag.organization_id, v_flag.chapter_id, v_flag.case_id, null,
        'pattern_detected', 'retaliation_flag', v_flag.id,
        pg_catalog.jsonb_build_object('source', 'member_report', 'ulpWindowDays', v_flag.ulp_window_days));
      v_count := v_count + 1;
    end if;
    v_flag := null;
  end loop;

  -- 2. A withdrawn report withdraws its flag.
  with withdrawn as (
    select f.id from public.casework_retaliation_flags f
    join public.casework_retaliation_reports r on r.id = f.source_id
    where f.source = 'member_report' and r.status = 'withdrawn' and f.status <> 'withdrawn'
    order by f.id
    limit v_limit
    for update of f skip locked
  )
  update public.casework_retaliation_flags f
    set status = 'withdrawn', updated_at = pg_catalog.now()
    from withdrawn w where f.id = w.id;

  -- 3. Warn once at the first threshold and once more at the urgent one.
  for v_flag in
    select f.* from public.casework_retaliation_flags f
    where f.status in ('open', 'confirmed')
      and private.member_case_is_live(f.case_id)
      -- Constant outer bounds keep the deadline index; each flag's own zone decides.
      and f.ulp_deadline >= (pg_catalog.now() at time zone 'UTC')::date - 1 -- utc-day: outer index bound only, a day wider than any zone
      and f.urgent_sent_at is null
      and f.ulp_deadline <= (pg_catalog.now() at time zone 'UTC')::date + 121 -- utc-day: outer index bound only, a day wider than any zone
      and f.ulp_deadline >= private.local_day(f.time_zone)
      and f.ulp_deadline <= private.local_day(f.time_zone) + 120
    order by f.ulp_deadline, f.id
    for update of f skip locked
    limit v_limit
  loop
    if not private.organization_feature_enabled(v_flag.organization_id, 'features.casework.ulp_deadline') then
      continue;
    end if;
    select t.warning_days, t.critical_days into v_warning, v_critical
    from private.casework_ulp_thresholds(v_flag.organization_id) t;
    v_days := v_flag.ulp_deadline - private.local_day(v_flag.time_zone);
    v_level := case
      when v_days <= v_critical then 'urgent'
      when v_days <= v_warning and v_flag.warning_sent_at is null then 'warning'
    end;
    continue when v_level is null;
    select * into v_case from public.member_cases where id = v_flag.case_id and learning_undone_at is null;
    continue when not found;
    perform private.notify_member_of_deadline(v_case.user_id, 'casework.ulp.member_' || v_level, '{}'::jsonb,
      private.local_day_start(v_flag.time_zone, v_flag.ulp_deadline + 1));
    for v_staff in
      select distinct u from unnest(array[v_case.steward_user_id, v_case.coordinator_user_id]) u
      where u is not null and u is distinct from v_case.user_id
    loop
      if private.casework_reminder_owner_can_read(v_staff, v_case.id) then
        perform private.notify_member_of_deadline(v_staff, 'casework.ulp.staff_' || v_level, '{}'::jsonb,
          private.local_day_start(v_flag.time_zone, v_flag.ulp_deadline + 1));
      end if;
    end loop;
    update public.casework_retaliation_flags
      set warning_sent_at = coalesce(warning_sent_at, pg_catalog.now()),
        urgent_sent_at = case when v_level = 'urgent' then pg_catalog.now() else urgent_sent_at end,
        updated_at = pg_catalog.now()
      where id = v_flag.id;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

create or replace function private.casework_detect_retaliation_timing(p_organization_id uuid DEFAULT NULL::uuid, p_chapter_id text DEFAULT NULL::text, p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_limit integer;
  v_count integer;
  v_match record;
  v_flag public.casework_retaliation_flags%rowtype;
  v_case public.member_cases%rowtype;
  v_staff uuid;
  v_notified boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_limit := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_count := 0;
  for v_match in
    with adverse as (
      select * from private.casework_retaliation_adverse_events((pg_catalog.now() at time zone 'UTC')::date - 401) -- utc-day: a day wider than any zone
    ),
    matches as (
      select a.adverse_kind, a.adverse_id, dated.adverse_on, a.severity,
        g.id as case_id, g.organization_id, g.user_id as member_id, g.time_zone,
        dated.protected_on
      from adverse a
      join public.member_cases g
        on g.user_id = a.member_id and g.organization_id = a.organization_id
      -- Both days on the protected case's zone, the zone its new flag is set in.
      cross join lateral (
        select coalesce(a.adverse_typed_on, private.local_day(g.time_zone, a.adverse_at)) as adverse_on,
               private.local_day(g.time_zone, g.created_at) as protected_on
      ) dated
      where g.id is distinct from a.adverse_id
        and (case when a.adverse_kind = 'management_entry' then private.local_day(g.time_zone, a.adverse_at) >= private.local_day(g.time_zone) - 400
             else private.local_day(g.time_zone, a.adverse_at) >= (private.local_day(g.time_zone) - 400) - interval '1 year' end)
        and (a.is_discipline or a.linked_case_id = g.id)
        and (p_organization_id is null or g.organization_id = p_organization_id)
        and (p_chapter_id is null or g.chapter_id = p_chapter_id)
        and dated.adverse_on >= dated.protected_on
        and dated.adverse_on <= dated.protected_on
          + private.organization_limit(g.organization_id, 'limits.casework.retaliation_window_days')
        and private.organization_feature_enabled(g.organization_id, 'features.casework.retaliation_timing_detector')
        and not exists (
          select 1 from public.casework_retaliation_flags f
          where f.case_id = g.id and f.source = 'timing_detector' and f.source_id = a.adverse_id)
    )
    select m.*,
      (select pg_catalog.count(*)::integer from adverse p
        where p.member_id = m.member_id and p.organization_id = m.organization_id and p.is_discipline
          and (case when p.adverse_kind = 'management_entry' then private.local_day(m.time_zone, p.adverse_at) >= private.local_day(m.time_zone) - 400
             else private.local_day(m.time_zone, p.adverse_at) >= (private.local_day(m.time_zone) - 400) - interval '1 year' end)
          and coalesce(p.adverse_typed_on, private.local_day(m.time_zone, p.adverse_at)) < m.protected_on
          and coalesce(p.adverse_typed_on, private.local_day(m.time_zone, p.adverse_at)) >= m.protected_on - pg_catalog.make_interval(months =>
            private.organization_limit(m.organization_id, 'limits.casework.retaliation_prior_discipline_months'))
      ) as prior_count
    from matches m
    order by m.adverse_on, m.case_id, m.adverse_id
    limit v_limit
  loop
    select * into v_case from public.member_cases where id = v_match.case_id;
    continue when not found;
    insert into public.casework_retaliation_flags
      (case_id, organization_id, chapter_id, source, source_id, incident_on, ulp_window_days,
       adverse_kind, protected_activity_on, days_between, confidence, prior_discipline_count)
    values (v_case.id, v_case.organization_id, v_case.chapter_id, 'timing_detector', v_match.adverse_id,
      v_match.adverse_on, private.organization_limit(v_case.organization_id, 'limits.casework.ulp_window_days'),
      v_match.adverse_kind, v_match.protected_on, v_match.adverse_on - v_match.protected_on,
      private.casework_retaliation_confidence(v_match.adverse_on - v_match.protected_on, v_match.severity),
      v_match.prior_count)
    on conflict (case_id, source, source_id) where source_id is not null do nothing
    returning * into v_flag;
    if v_flag.id is null then
      continue;
    end if;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_flag.organization_id, v_flag.chapter_id, v_flag.case_id, null,
      'pattern_detected', 'retaliation_flag', v_flag.id,
      pg_catalog.jsonb_build_object('source', 'timing_detector', 'confidence', v_flag.confidence,
        'adverseKind', v_flag.adverse_kind));
    v_notified := false;
    for v_staff in
      select distinct u from unnest(array[v_case.steward_user_id, v_case.coordinator_user_id]) u
      where u is not null and u is distinct from v_case.user_id
    loop
      if private.casework_reminder_owner_can_read(v_staff, v_case.id) then
        perform private.notify_member(v_staff, 'casework.retaliation.staff_flagged', '{}'::jsonb, 'cases');
        v_notified := true;
      end if;
    end loop;
    if v_notified then
      perform private.notify_member(v_case.user_id, 'casework.retaliation.member_steward_notified', '{}'::jsonb, 'cases');
      update public.casework_retaliation_flags set staff_notified_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = v_flag.id;
    end if;
    v_count := v_count + 1;
    v_flag := null;
  end loop;
  return v_count;
end;
$function$;

create or replace function private.appointment_reminder_sweep()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  r record;
begin
  for r in
    select a.id, a.user_id from public.member_appointments a
    where a.status = 'confirmed' and a.reminder_day_sent_at is null
      and a.starts_at > now() and a.starts_at <= now() + interval '24 hours'
    for update skip locked
  loop
    update public.member_appointments
    set reminder_day_sent_at = now() where id = r.id;
    perform private.notify_member(r.user_id, 'appointment.reminder.day', '{}'::jsonb, 'appointments');
    insert into public.member_appointment_events (appointment_id, actor, action, detail)
    values (r.id, null, 'reminder_sent', pg_catalog.jsonb_build_object('window', '24h'));
  end loop;

  for r in
    select a.id, a.user_id, a.steward_id from public.member_appointments a
    where a.status = 'confirmed' and a.reminder_hour_sent_at is null
      and a.starts_at > now() and a.starts_at <= now() + interval '1 hour'
    for update skip locked
  loop
    update public.member_appointments
    set reminder_hour_sent_at = now() where id = r.id;
    perform private.notify_member(r.user_id, 'appointment.reminder.hour', '{}'::jsonb, 'appointments');
    perform private.notify_member(r.steward_id, 'appointment.reminder.hour.steward', '{}'::jsonb, 'appointments');
    insert into public.member_appointment_events (appointment_id, actor, action, detail)
    values (r.id, null, 'reminder_sent', pg_catalog.jsonb_build_object('window', '1h'));
  end loop;
end;
end;
$function$;

create or replace function private.dispatch_due_here_reminders(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  reminder record;
  target_space uuid;
  space_chapter text;
  org uuid;
  author_name text;
  recipient uuid;
  preference_decision text;
  reached integer;
  suppressed integer;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    for reminder in
      select due.*
      from public.member_message_reminders due
      where due.status = 'scheduled'
        and due.audience = 'here'
        and due.source_kind = 'space'
        and due.remind_at <= pg_catalog.now()
      order by due.remind_at, due.id
      limit p_limit
      for update skip locked
    loop
      begin
        target_space := case
          when reminder.source_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then reminder.source_ref::uuid end;
        select s.chapter_id, c.organization_id into space_chapter, org
        from public.chapter_spaces s
        join public.chapters c on c.id = s.chapter_id
        where s.id = target_space and s.archived_at is null;
        -- The switch and the creator's standing are re-checked at fire time:
        -- a creator who left the channel's staff no longer reaches it.
        if org is null
           or not private.organization_feature_enabled(org, 'features.messaging.remind_here')
           or not private.remind_here_staff_reads_space(reminder.owner_id, target_space) then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;
        -- #16532: the channel takes no post from the creator now. They are told
        -- once, with the channel's name and without the note; its staff hear nothing.
        if private.channel_posting_refusal(reminder.owner_id, target_space) is not null then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          perform private.notify_member(reminder.owner_id, 'reminder.here.not_sent',
            (select pg_catalog.jsonb_build_object('channel', case when author.language = 'es'
                then coalesce(nullif(pg_catalog.btrim(space.name_es), ''), space.name) else space.name end)
              from public.chapter_spaces space
              left join public.member_profiles author on author.id = reminder.owner_id
              where space.id = target_space), 'messages');
          failed_count := failed_count + 1;
          continue;
        end if;

        select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'A steward') into author_name
        from public.member_profiles p where p.id = reminder.owner_id;
        author_name := coalesce(author_name, 'A steward');

        reached := 0;
        suppressed := 0;
        for recipient in
          select candidate.user_id
          from (
            select g.user_id from public.organization_role_grants g
            where g.organization_id = org
              and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            union
            select rc.user_id from public.member_role_chapters rc
            where rc.chapter_id = space_chapter
              and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
          ) candidate
          where private.remind_here_staff_reads_space(candidate.user_id, target_space)
          order by candidate.user_id
          limit 200
        loop
          preference_decision := private.channel_alert_decision(org, target_space, recipient, 'here');
          insert into private.channel_here_reminder_deliveries
            (reminder_id, recipient_id, delivery_status, suppression_reason)
          values (reminder.id, recipient,
            case when preference_decision = 'deliver' then 'delivered' else 'suppressed' end,
            case when preference_decision = 'deliver' then null else preference_decision end)
          on conflict (reminder_id, recipient_id) do nothing;
          if found then
            if preference_decision = 'deliver' then
              perform private.notify_member(
                recipient, 'reminder.here',
                pg_catalog.jsonb_build_object('name', author_name, 'named_account_id', reminder.owner_id), 'messages');
              reached := reached + 1;
            else
              suppressed := suppressed + 1;
            end if;
          end if;
        end loop;

        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;

        insert into public.organization_audit_ledger (
          organization_id, domain, event_type, action, actor_user_id,
          entity_type, entity_id, idempotency_key, metadata
        ) values (
          org, 'messages', 'message.remind_here.delivered', 'send', reminder.owner_id,
          'message', reminder.id::text, extensions.gen_random_uuid(),
          pg_catalog.jsonb_build_object('sourceKind', 'space', 'sourceId', target_space::text,
            'deliveredCount', reached, 'suppressedCount', suppressed)
        );
        delivered_count := delivered_count + 1;
      exception when others then
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'here reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          null;
        end;
      end;
    end loop;
  exception when others then
    raise warning 'here reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
end;
end;
$function$;

create or replace function private.notify_chapter_task_watchers()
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

create or replace function private.dispatch_due_workflow_reminders(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reminder record;
  src jsonb;
  recipient_lang text;
  notice_key text;
  copy_row private.notification_copy%rowtype;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
  successor record;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    perform private.follow_personal_reminder_clocks();
  exception when others then
    raise warning 'personal reminder clocks not followed (%)', sqlstate;
  end;
  begin
    for reminder in
      select pending.*
      from public.member_message_reminders pending
      where pending.status = 'scheduled'
        and pending.source_kind in ('task_item', 'event', 'personal')
        and pending.remind_at <= pg_catalog.now()
      order by pending.remind_at, pending.id
      limit p_limit
      for update skip locked
    loop
      begin
        select case when exists (
          select 1 from public.member_profiles p where p.id = reminder.owner_id and p.language = 'es'
        ) then 'es' else 'en' end into recipient_lang;
        -- REQ-UNIONGROUND-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
        -- a personal reminder has no source to resolve. It is delivered in
        -- the app with its own title and note; a repeating one schedules its
        -- next occurrence as a new row (one notification per reminder row).
        if reminder.source_kind = 'personal' then
          select c.* into strict copy_row from private.notification_copy c
          where c.key = 'workflow.reminder.personal' and c.lang = recipient_lang;
          insert into public.member_notifications (user_id, title, body, kind, message_reminder_id, copy_key)
          values (reminder.owner_id, reminder.title,
                  case when nullif(pg_catalog.btrim(reminder.note), '') is null then copy_row.body else reminder.note end,
                  'general', reminder.id, copy_row.key)
          on conflict (message_reminder_id) do nothing;
          update public.member_message_reminders
          set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          if reminder.repeat_rule in ('daily', 'weekly', 'monthly') then
            select * into strict successor from private.personal_reminder_successor(
              reminder.owner_id, reminder.remind_at, reminder.repeat_rule, reminder.time_zone, reminder.local_anchor, reminder.occurrence);
            insert into public.member_message_reminders
              (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone, local_anchor, occurrence)
            values (reminder.owner_id, 'personal', reminder.title, reminder.note, successor.due_at,
                    'scheduled', reminder.repeat_rule, 'me', successor.zone, successor.anchor, successor.step);
          end if;
          delivered_count := delivered_count + 1;
          continue;
        end if;
        src := private.cw_resolve_source(
          reminder.owner_id, private.cw_reminder_api_kind(reminder.source_kind), reminder.source_ref);
        if not coalesce((src ->> 'ok')::boolean, false) or src ->> 'state' in ('cancelled', 'removed') then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;
        notice_key := case reminder.source_kind when 'task_item' then 'workflow.reminder.task' else 'workflow.reminder.event' end;
        select c.* into strict copy_row from private.notification_copy c
        where c.key = notice_key and c.lang = recipient_lang;
        insert into public.member_notifications (user_id, title, body, kind, message_reminder_id, copy_key)
        values (reminder.owner_id, copy_row.title,
                pg_catalog.replace(copy_row.body, '{title}', src ->> 'title'),
                'general', reminder.id, copy_row.key)
        on conflict (message_reminder_id) do nothing;
        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;
        delivered_count := delivered_count + 1;
      exception when others then
        -- Roll back only this reminder, preserving earlier successes and allowing
        -- later rows to run. Do not put source or notification content in logs.
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'workflow reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          -- A broken status write must not undo another reminder's delivery.
          null;
        end;
      end;
    end loop;
  exception when others then
    -- A delivery fault must never abort the surrounding cron transaction.
    raise warning 'workflow reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
end;
$function$;

create or replace function private.notify_member_event(p_user_id uuid, p_event_id text, p_change text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_user_id is null or p_change is null
    or p_change not in ('created', 'rescheduled', 'cancelled', 'restored', 'reminder') then return; end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  ev public.member_events%rowtype;
  notification_id uuid;
  organization_id uuid;
  recipient_lang text;
  copy_row private.notification_copy%rowtype;
begin
  select * into ev from public.member_events where id = p_event_id;
  if not found or not private.event_open_to_member_in_any_chapter(
      p_user_id, ev.chapter_id, ev.is_public, ev.is_public_across_agencies)
    or exists (select 1 from private.member_stress_ledger where user_id = p_user_id)
    then return; end if;
  select chapter.organization_id into organization_id from public.chapters chapter where chapter.id = ev.chapter_id;
  if organization_id is null then return; end if;
  select case when profile.language = 'es' then 'es' else 'en' end into recipient_lang
    from public.member_profiles profile where profile.id = p_user_id;
  select * into copy_row from private.notification_copy
    where key = 'event.' || p_change and lang = recipient_lang;
  if not found then
    select * into copy_row from private.notification_copy where key = 'event.' || p_change and lang = 'en';
  end if;
  if not found then raise exception 'event notification copy unavailable' using errcode = '55000'; end if;
  -- Same generic in-app copy, stress guard and enqueue trigger as notify_member.
  -- The notification and its private provenance commit together. No public
  -- notification columns or client/realtime projection change.
  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id)
  values (p_user_id, copy_row.title, copy_row.body, 'events', copy_row.key, private.current_member_chapter())
  returning id into notification_id;
  insert into private.member_notification_event_sources (notification_id, user_id,
    source_event_id, source_event_chapter_id, source_event_organization_id, source_event_created_at, source_event_change)
  values (notification_id, p_user_id, ev.id, ev.chapter_id, organization_id, ev.created_at, p_change);
end;
end;
$function$;

create or replace function public.dispatch_dues_reminder_attempt(p_attempt_id uuid, p_expected_attempt_count integer, p_lease_epoch integer, p_outcome text, p_outbound_delivery_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  attempt public.dues_reminder_attempts%rowtype;
  recipient uuid;
  notification uuid;
  delivery_state text;
  delivery_suffix text;
  copy_row private.notification_copy;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delivery_state := p_outcome;
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_outcome not in ('sent', 'deferred', 'failed', 'blocked')
     or p_outbound_delivery_key is not null then
    raise exception 'invalid dues reminder outcome' using errcode = '22023';
  end if;
  select * into attempt
  from public.dues_reminder_attempts row
  where row.id = p_attempt_id
  for update;
  if not found then
    raise exception 'dues reminder attempt not found' using errcode = '22023';
  end if;
  if attempt.state <> 'leased'
     or attempt.lease_epoch <> p_lease_epoch
     or attempt.attempt_count <> p_expected_attempt_count
     or attempt.lease_expires_at <= pg_catalog.now() then
    raise exception 'stale dues reminder lease' using errcode = 'PT409';
  end if;
  -- #11327: an organization that switched dues off sends no reminder, even one
  -- planned before the switch; the attempt ends blocked.
  if p_outcome = 'sent'
     and not private.organization_feature_enabled(attempt.organization_id, 'features.dues.enabled') then
    delivery_state := 'blocked';
  end if;
  select subject.user_id into recipient
  from public.dues_obligations obligation
  join public.dues_member_subjects subject
    on subject.organization_id = obligation.organization_id
   and subject.id = obligation.member_subject_id
  where obligation.organization_id = attempt.organization_id
    and obligation.id = attempt.obligation_id;

  if delivery_state = 'sent' and recipient is not null then
    delivery_suffix := case when attempt.channel = 'email' then 'email' else 'in-app' end;
    insert into public.dues_notification_deliveries (
      organization_id, reminder_attempt_id, channel, delivery_key, state
    ) values (
      attempt.organization_id, attempt.id, attempt.channel,
      'dues-reminder:' || attempt.id::text || ':' || delivery_suffix,
      'queued'
    ) on conflict (organization_id, reminder_attempt_id, channel) do nothing;
    select delivery.notification_id into notification
    from public.dues_notification_deliveries delivery
    where delivery.organization_id = attempt.organization_id
      and delivery.reminder_attempt_id = attempt.id
      and delivery.channel = attempt.channel
    for update;
    if notification is null then
      select * into copy_row
      from private.notification_copy entry
      where entry.key = 'dues.reminder'
        and entry.lang = coalesce(
          (select profile.language from public.member_profiles profile
            where profile.id = recipient), 'en');
      if copy_row.key is null then
        select * into copy_row
        from private.notification_copy entry
        where entry.key = 'dues.reminder' and entry.lang = 'en';
      end if;
      if copy_row.key is null then
        raise exception 'unknown notification copy key: dues.reminder';
      end if;
      insert into public.member_notifications (user_id, title, body, kind)
      values (
        recipient,
        copy_row.title,
        copy_row.body,
        'dues'
      ) returning id into notification;
      update public.dues_notification_deliveries
      set notification_id = notification,
          state = 'sent',
          updated_at = pg_catalog.now()
      where organization_id = attempt.organization_id
        and reminder_attempt_id = attempt.id
        and channel = attempt.channel;
    end if;
  elsif delivery_state = 'sent' then
    delivery_state := 'blocked';
  end if;
  update public.dues_reminder_attempts
  set state = delivery_state,
      lease_owner = null,
      lease_expires_at = null,
      outcome_code = delivery_state,
      updated_at = pg_catalog.now()
  where id = attempt.id;
  return pg_catalog.jsonb_build_object(
    'id', attempt.id,
    'state', delivery_state,
    'notificationId', notification
  );
end;
$function$;

drop function private.start_notice(text, text, text, uuid);
drop function private.send_due_notices(timestamptz);
drop function private.retry_notice_misses(timestamptz);
drop function private.send_notice_portion(uuid, timestamptz, boolean);
drop function private.end_notice_send(private.notice_sends, text);
drop function private.tell_notice(text, text, text, uuid, uuid[], timestamptz);
drop function private.notice_send_people(private.notice_sends, integer);
drop function private.notice_send_list(private.notice_sends);
drop function private.notice_send_state(text, text, text);
drop function private.published_record_version(uuid);
delete from private.account_lifecycle_manifest where schema_name = 'private' and table_name in ('notice_sends', 'notice_misses');
drop table private.notice_misses;
drop table private.notice_sends;
drop index private.member_notification_event_sources_event_idx;
alter table private.member_notification_event_sources drop column told_at;
delete from private.account_lifecycle_trigger_review where schema_name = 'private' and table_name in ('notice_sends', 'notice_misses');

drop function private.notify_member_of_organization_deadline(uuid, uuid, text, jsonb, timestamptz);
drop function private.notify_member_of_organization(uuid, uuid, text, jsonb, text);
drop function private.notice_organization(public.member_notifications);

-- Account deletion compares every function a trigger can reach with a reviewed list.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.unnest(array[
    'private.dispatch_due_member_messaging(integer)',
    'private.enqueue_notification_deliveries()',
    'private.notify_event_audience(text,text,uuid[])',
    'private.case_deadline_notice_sweep(integer)',
    'private.staff_deadline_notice_sweep(integer)',
    'private.casework_fire_due_reminders(integer)',
    'private.casework_flag_escalations(integer)',
    'private.casework_sweep_deadline_reminders(integer)',
    'private.casework_sweep_ulp_deadlines(integer)',
    'private.casework_detect_retaliation_timing(uuid,text,integer)',
    'private.appointment_reminder_sweep()',
    'private.dispatch_due_here_reminders(integer)',
    'private.engagement_follow_up_sweep(integer)',
    'private.notify_chapter_task_watchers()',
    'private.dispatch_due_workflow_reminders(integer)',
    'private.notify_member_event(uuid,text,text)',
    'public.dispatch_dues_reminder_attempt(uuid,integer,integer,text,text)'
  ]) as changed(signature)
  join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(changed.signature)
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
delete from private.account_lifecycle_trigger_review
 where kind = 'function' and schema_name = 'private' and table_name = ''
   and pg_catalog.split_part(object_name, '(', 1) in ('notice_organization', 'notify_member_of_organization', 'notify_member_of_organization_deadline');
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$review$;

alter table public.member_notification_deliveries drop column organization_id;

notify pgrst, 'reload schema';

commit;

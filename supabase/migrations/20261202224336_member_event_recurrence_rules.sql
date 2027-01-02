-- #9506: nth-weekday and bounded repeat rules for chapter meetings.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  old_source text;
  new_source text;
begin
  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer)');
  select pg_catalog.md5(prosrc) into new_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer, date)');
  if not ((old_source is not distinct from 'ba70caf529edfbfe511aebf86548b7d2' and new_source is null)
       or (old_source is null and new_source is not distinct from '6f2e7ca1c85d46001c13fb204730fabf')) then
    raise exception 'public.create_member_event_model has an unexpected definition';
  end if;

  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer)');
  select pg_catalog.md5(prosrc) into new_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer, date)');
  if not ((old_source is not distinct from '773c773ccf51b1fb494e8976bf7dea6a' and new_source is null)
       or (old_source is null and new_source is not distinct from 'd0cfc9384d227ebc762427679bfa87e9')) then
    raise exception 'public.create_member_event_with_rsvp has an unexpected definition';
  end if;

  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.save_member_event_draft(uuid, jsonb)');
  if old_source is null or old_source not in ('e158c2271ed0ac726b65cbcaa8b0314a', '0edc98a5e258e4280bc8ab405dca1d19') then
    raise exception 'public.save_member_event_draft has an unexpected definition';
  end if;

  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('private.learning_undo_event(text, jsonb)');
  if old_source is null or old_source not in ('870a54bda78a13da208be1297f0911d5', '244737f4457320304140274b51900cb0') then
    raise exception 'private.learning_undo_event has an unexpected definition';
  end if;

end;
$guard$;

alter table public.member_events add column if not exists recurrence_rule jsonb;
comment on column public.member_events.recurrence_rule is
  'The original local anchor, zone, cadence and limit of a materialized meeting series. Older events may have no saved rule.';

create or replace function private.member_event_repeat_starts(
  p_start timestamptz, p_zone text, p_frequency text, p_interval integer,
  p_count integer, p_through date
)
returns timestamptz[]
language plpgsql
stable
set search_path = ''
as $function$
declare
  max_occurrences constant integer := 52;
  anchor timestamp;
  candidate timestamp;
  month_start date;
  weekday_offset integer;
  candidate_index integer := 0;
  starts timestamptz[] := array[]::timestamptz[];
begin
  if p_frequency is null or p_frequency not in ('monthly', 'weekly', 'monthly_nth_weekday')
     or p_interval is null or p_interval not between 1 and 52
     or (p_frequency <> 'weekly' and p_interval <> 1)
     or (p_through is null and (p_count is null or p_count not between 1 and max_occurrences))
     or (p_through is not null and (p_count is not null or not pg_catalog.isfinite(p_through)))
     or not pg_catalog.isfinite(p_start) then
    raise exception 'invalid event schedule' using errcode = '22023';
  end if;
  -- Non-repeating dates (including deadlines) do not need a time zone.
  if p_count = 1 and p_frequency = 'monthly' then
    return array[p_start];
  end if;
  if p_start is null or p_zone is null
     or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone) then
    raise exception 'invalid event timezone' using errcode = '22023';
  end if;
  anchor := p_start at time zone p_zone;
  if p_through < anchor::date then
    raise exception 'repeat end date precedes the first meeting' using errcode = '22023';
  end if;

  loop
    case p_frequency
      when 'weekly' then
        candidate := anchor + pg_catalog.make_interval(weeks => candidate_index * p_interval);
      when 'monthly' then
        candidate := anchor + pg_catalog.make_interval(months => candidate_index);
      else
        month_start := (pg_catalog.date_trunc('month', anchor)
          + pg_catalog.make_interval(months => candidate_index))::date;
        exit when month_start > p_through;
        weekday_offset := (7 + extract(isodow from anchor)::integer
          - extract(isodow from month_start)::integer) % 7;
        candidate := (month_start + (weekday_offset + 7 * ((extract(day from anchor)::integer - 1) / 7))) + anchor::time;
        if candidate >= month_start + interval '1 month' then
          candidate_index := candidate_index + 1;
          continue;
        end if;
    end case;
    exit when candidate::date > p_through;
    if pg_catalog.cardinality(starts) = max_occurrences then
      raise exception 'a meeting series can have at most 52 occurrences' using errcode = '22023';
    end if;
    starts := pg_catalog.array_append(starts, case when candidate_index = 0 then p_start
      else candidate at time zone p_zone end);
    exit when pg_catalog.cardinality(starts) = p_count;
    candidate_index := candidate_index + 1;
  end loop;
  return starts;
end;
$function$;

revoke all on function private.member_event_repeat_starts(timestamptz, text, text, integer, integer, date)
  from public, anon, authenticated, service_role;

-- Replace the defaulted signatures together so PostgREST has one candidate.
drop function if exists public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer);
drop function if exists public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer);

CREATE OR REPLACE FUNCTION public.create_member_event_model(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean DEFAULT false, p_is_public_across_agencies boolean DEFAULT false, p_kind text DEFAULT 'meeting'::text, p_event_date date DEFAULT NULL::date, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_occurrences integer DEFAULT 1, p_timezone text DEFAULT 'America/New_York'::text, p_repeat_frequency text DEFAULT 'monthly'::text, p_repeat_interval integer DEFAULT 1, p_repeat_through date DEFAULT NULL) -- fixed-zone: retain the monthly RPC default for older clients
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
  m record;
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
  begin
    for m in
      select recipient.id
      from public.member_profiles recipient
      join public.chapters recipient_chapter on recipient_chapter.id = recipient.chapter_id
      join public.chapters publisher_chapter on publisher_chapter.id = caller_chapter
      join public.organization_memberships recipient_membership
        on recipient_membership.user_id = recipient.id
       and recipient_membership.organization_id = publisher_chapter.organization_id
       and recipient_membership.status = 'active'
      where recipient.id <> caller
        and recipient_chapter.organization_id = publisher_chapter.organization_id
        and (
          recipient.chapter_id = caller_chapter
          or p_is_public_across_agencies
          or (p_is_public and publisher_chapter.region is not null
              and recipient_chapter.region = publisher_chapter.region)
        )
    loop
      perform private.notify_member_event(m.id, occurrence_id, 'created');
    end loop;
  exception
    when others then
      raise warning 'event.created notify failed for %: % (%)', p_id, sqlerrm, sqlstate;
  end;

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

CREATE OR REPLACE FUNCTION public.create_member_event_with_rsvp(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean, p_is_public_across_agencies boolean, p_kind text, p_event_date date, p_ends_at timestamp with time zone, p_occurrences integer, p_timezone text, p_rsvp_open boolean, p_repeat_frequency text DEFAULT 'monthly'::text, p_repeat_interval integer DEFAULT 1, p_repeat_through date DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  created jsonb;
  caller_chapter text;
  occurrence_id text;
  learning_before jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_rsvp_open is null then
    raise exception 'rsvp switch is required' using errcode = '22023';
  end if;
  created := public.create_member_event_model(
    p_id, p_title, p_starts_at, p_location, p_summary, p_check_in_code,
    p_is_public, p_is_public_across_agencies, p_kind, p_event_date, p_ends_at,
    p_occurrences, p_timezone, p_repeat_frequency, p_repeat_interval, p_repeat_through);
  if not p_rsvp_open then
    caller_chapter := private.current_member_chapter();
    for occurrence_id in select pg_catalog.jsonb_array_elements_text(created -> 'occurrenceIds') loop
      learning_before := private.learning_event_state(occurrence_id);
      update public.member_events set rsvp_open = false, version = version + 1
      where chapter_id = caller_chapter and id = occurrence_id;
      perform private.learning_event_journal('event_edit', occurrence_id, learning_before);
    end loop;
    insert into public.member_admin_audit (actor, action, detail)
    values ((select auth.uid()), 'update_event', pg_catalog.jsonb_build_object(
      'eventId', p_id, 'title', pg_catalog.btrim(p_title), 'chapterId', caller_chapter,
      'fields', pg_catalog.jsonb_build_array('rsvp_open'),
      'rsvpOpen', false,
      'isPublic', p_is_public,
      'isPublicAcrossAgencies', p_is_public_across_agencies));
  end if;
  return created || pg_catalog.jsonb_build_object('rsvpOpen', p_rsvp_open);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_member_event_draft(p_draft_id uuid, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_chapter text := private.member_event_draft_chapter();
  saved private.member_event_drafts%rowtype;
begin
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object'
     or pg_catalog.octet_length(p_fields::text) > 8192
     or exists (
       select 1 from pg_catalog.jsonb_each(p_fields) f
       where f.key <> all (array['id', 'title', 'eventKind', 'startsAt', 'endsAt', 'eventDate', 'occurrences', 'repeatFrequency', 'repeatInterval', 'repeatThrough',
                                 'timezone', 'location', 'summary', 'checkInCode', 'isPublic',
                                 'isPublicAcrossAgencies', 'rsvpOpen'])
          or pg_catalog.jsonb_typeof(f.value) not in ('string', 'number', 'boolean', 'null')
          or (pg_catalog.jsonb_typeof(f.value) = 'string' and pg_catalog.char_length(f.value #>> '{}') > 500)
          or (f.key = 'repeatThrough' and pg_catalog.jsonb_typeof(f.value) <> 'null'
              and (pg_catalog.jsonb_typeof(f.value) <> 'string'
                or (f.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
          -- Dates and times are ISO strings, so a reopened draft can be read.
          or (f.key in ('startsAt', 'endsAt', 'eventDate') and pg_catalog.jsonb_typeof(f.value) = 'string'
              and (f.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:?[0-9]{2})?)?$')
     ) then
    raise exception 'invalid event draft' using errcode = '22023';
  end if;
  if pg_catalog.btrim(coalesce(p_fields ->> 'title', '')) = '' then
    raise exception 'an event draft needs a title' using errcode = '22023';
  end if;

  if p_draft_id is null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_event_drafts:' || caller_chapter, 509));
    if (select pg_catalog.count(*) from private.member_event_drafts where chapter_id = caller_chapter) >= 100 then
      raise exception 'too many event drafts' using errcode = '22023';
    end if;
    insert into private.member_event_drafts (chapter_id, fields)
    values (caller_chapter, p_fields)
    returning * into saved;
  else
    update private.member_event_drafts
       set fields = p_fields, updated_at = pg_catalog.now()
     where id = p_draft_id and chapter_id = caller_chapter
    returning * into saved;
    if not found then
      raise exception 'unknown event draft' using errcode = '22023';
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', saved.id, 'fields', saved.fields, 'createdAt', saved.created_at, 'updatedAt', saved.updated_at);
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
      from public.member_event_rsvps rv
      join public.member_profiles recipient on recipient.id = rv.user_id
      join public.chapters recipient_chapter on recipient_chapter.id = recipient.chapter_id
      join public.chapters publisher_chapter on publisher_chapter.id = restored.chapter_id
      where rv.event_id = target and rv.status = 'going' and rv.user_id <> caller
        and ((ev.cancelled_at is null) is distinct from (restored.cancelled_at is null)
          or (restored.cancelled_at is null and fields && array['starts_at', 'ends_at', 'event_date', 'event_kind']))
        and (
          recipient.chapter_id = restored.chapter_id
          or restored.is_public_across_agencies
          or (restored.is_public and publisher_chapter.region is not null
              and recipient_chapter.region = publisher_chapter.region)
        )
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

revoke all on function public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer, date) from public, anon, authenticated, service_role;
grant execute on function public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer, date) to authenticated, service_role;

revoke all on function public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer, date) from public, anon, authenticated, service_role;
grant execute on function public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer, date) to authenticated;

comment on function public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer, date) is
  'Create a finite meeting series and set RSVP collection in the same transaction.';

notify pgrst, 'reload schema';

commit;

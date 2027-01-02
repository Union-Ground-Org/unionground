-- #9506: weekly and every-N-weeks chapter meeting repeats.
-- Based on pg_get_functiondef on the disposable catalog replayed through Main.
-- Existing calls keep their argument names and monthly defaults. Remove the
-- old signatures to keep defaulted calls and PostgREST dispatch unambiguous.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  old_source text;
  new_source text;
begin
  -- Refuse unexpected drift; reapplication is safe only at this definition.
  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text)');
  select pg_catalog.md5(prosrc) into new_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer)');
  if not ((old_source is not distinct from '59c3e915c325580b678f2592d8e32eba' and new_source is null)
       or (old_source is null and new_source is not distinct from 'ba70caf529edfbfe511aebf86548b7d2')) then
    raise exception 'create_member_event_model has an unexpected definition';
  end if;

  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean)');
  select pg_catalog.md5(prosrc) into new_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer)');
  if not ((old_source is not distinct from '6de15cfcbb0b404dd3bf4d24219caaf6' and new_source is null)
       or (old_source is null and new_source is not distinct from '773c773ccf51b1fb494e8976bf7dea6a')) then
    raise exception 'create_member_event_with_rsvp has an unexpected definition';
  end if;

  select pg_catalog.md5(prosrc) into old_source from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.save_member_event_draft(uuid, jsonb)');
  if old_source is null or old_source not in ('6e1af2187664a5572846c1a546db832b', 'e158c2271ed0ac726b65cbcaa8b0314a') then
    raise exception 'save_member_event_draft has an unexpected definition';
  end if;
end;
$guard$;

drop function if exists public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean);
drop function if exists public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text);

CREATE OR REPLACE FUNCTION public.create_member_event_model(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean DEFAULT false, p_is_public_across_agencies boolean DEFAULT false, p_kind text DEFAULT 'meeting'::text, p_event_date date DEFAULT NULL::date, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_occurrences integer DEFAULT 1, p_timezone text DEFAULT 'America/New_York'::text, p_repeat_frequency text DEFAULT 'monthly'::text, p_repeat_interval integer DEFAULT 1) -- fixed-zone: retain the monthly RPC default for older clients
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
  local_start timestamp;
  series uuid := case when p_occurrences > 1 then extensions.gen_random_uuid() end;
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
     or p_occurrences is null or p_occurrences not between 1 and 12
     or p_repeat_frequency is null or p_repeat_frequency not in ('monthly', 'weekly')
     or p_repeat_interval is null or p_repeat_interval not between 1 and 52
     or (p_repeat_frequency = 'monthly' and p_repeat_interval <> 1)
     or (p_kind <> 'meeting' and (p_occurrences > 1 or p_repeat_frequency <> 'monthly')) then
    raise exception 'invalid event schedule' using errcode = '22023';
  end if;
  if p_occurrences > 1 or p_repeat_frequency = 'weekly' then
    if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
      raise exception 'invalid event timezone' using errcode = '22023';
    end if;
    local_start := p_starts_at at time zone p_timezone;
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
  -- Offset the original local clock, so DST and short months never shift the anchor.
  for occurrence in 0..p_occurrences - 1 loop
    occurrence_id := case when occurrence = 0 then p_id else 'event-' || extensions.gen_random_uuid()::text end;
    occurrence_start := case when occurrence = 0 then p_starts_at
      when p_repeat_frequency = 'weekly' then
        (local_start + pg_catalog.make_interval(weeks => occurrence * p_repeat_interval)) at time zone p_timezone
      else (local_start + pg_catalog.make_interval(months => occurrence)) at time zone p_timezone end;
    occurrence_end := case when p_ends_at is null then null
      else occurrence_start + (p_ends_at - p_starts_at) end;
    occurrence_code := case when nullif(p_check_in_code, '') is null then null
      when occurrence = 0 and nullif(p_check_in_code, '') is not null then p_check_in_code
      else 'SG-' || pg_catalog.upper(pg_catalog.encode(extensions.gen_random_bytes(6), 'hex')) end;
  insert into public.member_events (
    id, title, starts_at, location, summary, check_in_code, order_index,
    chapter_id, is_public, is_public_across_agencies, event_kind, event_date, ends_at, series_id)
  values (
    occurrence_id, pg_catalog.btrim(p_title), occurrence_start, pg_catalog.btrim(p_location),
    pg_catalog.btrim(p_summary), occurrence_code,
    coalesce((select pg_catalog.max(order_index) + 1 from public.member_events where chapter_id = caller_chapter), 1),
    caller_chapter, p_is_public, p_is_public_across_agencies, p_kind, p_event_date, occurrence_end, series);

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

CREATE OR REPLACE FUNCTION public.create_member_event_with_rsvp(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean, p_is_public_across_agencies boolean, p_kind text, p_event_date date, p_ends_at timestamp with time zone, p_occurrences integer, p_timezone text, p_rsvp_open boolean, p_repeat_frequency text DEFAULT 'monthly'::text, p_repeat_interval integer DEFAULT 1)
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
    p_occurrences, p_timezone, p_repeat_frequency, p_repeat_interval);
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
       where f.key <> all (array['id', 'title', 'eventKind', 'startsAt', 'endsAt', 'eventDate', 'occurrences', 'repeatFrequency', 'repeatInterval',
                                 'timezone', 'location', 'summary', 'checkInCode', 'isPublic',
                                 'isPublicAcrossAgencies', 'rsvpOpen'])
          or pg_catalog.jsonb_typeof(f.value) not in ('string', 'number', 'boolean', 'null')
          or (pg_catalog.jsonb_typeof(f.value) = 'string' and pg_catalog.char_length(f.value #>> '{}') > 500)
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

revoke all on function public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.create_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, text, integer) to authenticated, service_role;

revoke all on function public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer) to authenticated;

comment on function public.create_member_event_with_rsvp(text, text, timestamptz, text, text, text, boolean, boolean, text, date, timestamptz, integer, text, boolean, text, integer) is
  'create_member_event_model plus the RSVP switch in one transaction, so an event created with collection off is never visible with it on.';

notify pgrst, 'reload schema';

commit;

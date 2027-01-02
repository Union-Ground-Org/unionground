-- BUG-UNIONGROUND-PREPARED-ANNOUNCEMENT-CAN-GO-OUT-TWICE-20261224 (#16067) and
-- BUG-UNIONGROUND-EVENT-NOTICES-AND-AUTOMATIONS-STILL-ASK-THE-OPEN-CHAPTER-20261224 (#16077).
--
-- 1. A prepared announcement goes out once (#16067). Publishing was one call and
--    marking the draft as used another, so two people who pressed Publish at the
--    same moment both sent it. public.publish_announcement_draft holds the
--    draft, sends it through the writer that already serves the chosen audience
--    and marks it, in one transaction. The second person sends nothing and is
--    told who used it and when. public.get_announcement_draft reads one draft
--    by itself; the list shows only the newest 20.
-- 2. Notices and automations for a person of several chapters (#16077). These
--    asked whether the right chapter is the open one and now ask for an active
--    membership, as #16047 does (20261221067147):
--    - a changed time, and an undone cancellation of a learning period, are told
--      to everybody who is going; private.notify_member_event decides who may
--      still attend,
--    - an automation can be saved for a recipient who has another chapter open,
--    - a scheduled automation finds appointments through its approver's active
--      memberships. For a person who is signed in nothing changes.
--
-- Left out, because waiting files replace the same functions: the notice of a
-- new event (public.create_member_event, public.create_member_event_model), the
-- list of people an automation offers (public.mi1_get_automation_scope_options)
-- and the limits of a notice (private.enqueue_notification_deliveries).
--
-- Schema only: no row is read or written, no table is locked, and signatures,
-- owners and grants of the replaced functions stay as they are.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('public.update_member_event(text, text, timestamptz, text, text, text, boolean, boolean, integer)', '77d150d199915d6b9c0b06d0612d78e9'),
    ('public.update_member_event_model(text, text, timestamptz, text, text, text, boolean, boolean, jsonb, integer)', '568369ee6e15b2f245d4aa5056f25ac3'),
    ('private.learning_undo_event(text, jsonb)', '244737f4457320304140274b51900cb0'),
    ('private.automation_v3_source_visible(uuid, uuid, text, text)', '292443645f62cbc2c1eb8f68b3f50358'),
    ('private.automation_v2_validate(uuid, jsonb)', '64ccdcbdb563da826decccb51c309a2e')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'event notice predecessor changed: %', changed using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.event_open_to_member_in_any_chapter(uuid, text, boolean, boolean)') is null then
    raise exception 'event notice predecessor changed: private.notify_member_event still asks for the open chapter' using errcode = '55000';
  end if;
end;
$check$;

create function private.announcement_draft_answer(p_draft_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $function$
  -- Who used a draft stands in the audit entry of the same transaction, so the
  -- two share one time. A deleted account leaves no name.
  select pg_catalog.jsonb_build_object(
    'id', f.id,
    'state', case when f.state = 'draft' and event.id is null then 'event_cancelled' else f.state end,
    'resolvedAt', f.resolved_at,
    'resolvedBy', nullif(pg_catalog.btrim(person.full_name), ''),
    'resolvedByYou', coalesce(used.actor_user_id = (select auth.uid()), false))
  from private.engagement_follow_ups f
  left join public.member_events event on event.id = f.source_id and event.chapter_id = f.chapter_id
    and event.cancelled_at is null
  left join lateral (
    select ledger.actor_user_id from public.organization_audit_ledger ledger
    where ledger.organization_id = f.organization_id and ledger.occurred_at = f.resolved_at
      and ledger.event_type = 'announcement_draft_resolved' and ledger.entity_id = f.id::text
    limit 1
  ) used on true
  left join public.member_profiles person on person.id = used.actor_user_id
  where f.id = p_draft_id and f.kind = 'announcement_draft';
$function$;
revoke all on function private.announcement_draft_answer(uuid) from public, anon, authenticated, service_role;
comment on function private.announcement_draft_answer(uuid) is
  'One prepared announcement: draft, published, dismissed or event_cancelled, with who used it and when. The callers decide who may ask (#16067).';

create function public.get_announcement_draft(p_draft_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  org uuid;
  chapter text;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  if org is null or chapter is null or not (private.chapter_notice_scope_allowed(chapter, null, null) or private.chapter_officer_can(chapter,'notices')) then
    raise exception 'chapter steward role required' using errcode = '42501';
  end if;
  if not exists (select 1 from private.engagement_follow_ups f
    where f.id = p_draft_id and f.organization_id = org and f.chapter_id = chapter and f.kind = 'announcement_draft') then
    raise exception 'draft unavailable' using errcode = '22023';
  end if;
  return private.announcement_draft_answer(p_draft_id);
end;
$function$;
revoke all on function public.get_announcement_draft(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_announcement_draft(uuid) to authenticated;

create function public.publish_announcement_draft(
  p_draft_id uuid, p_title text, p_body text, p_locale text, p_audience_scope text,
  p_chapter text, p_unit uuid, p_committee uuid, p_group uuid,
  p_decision_guide jsonb, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
begin
  -- The same first lock as each writer below.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  org uuid;
  chapter text;
  answer jsonb;
  result jsonb;
begin
  if actor is null or not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  chapter := private.current_member_chapter();
  if org is null or chapter is null or not (private.chapter_notice_scope_allowed(chapter, null, null) or private.chapter_officer_can(chapter,'notices')) then
    raise exception 'chapter steward role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'operation key required' using errcode = '22023';
  end if;
  -- The second of two people waits here until the first one is done.
  perform 1 from private.engagement_follow_ups f
    where f.id = p_draft_id and f.organization_id = org and f.chapter_id = chapter and f.kind = 'announcement_draft'
    for update;
  if not found then
    raise exception 'draft unavailable' using errcode = '22023';
  end if;
  answer := private.announcement_draft_answer(p_draft_id);
  -- A used draft sends nothing. Only the person who published it, pressing
  -- again after a lost answer, goes on: the writer finds the receipt of that
  -- key and gives the first notice back.
  if answer ->> 'state' <> 'draft' and not (
    answer ->> 'state' = 'published' and (answer ->> 'resolvedByYou')::boolean
    and exists (select 1 from private.mi1_w2_operation_receipts receipt
      where receipt.organization_id = org and receipt.operation = 'publish_notice'
        and receipt.idempotency_key = p_idempotency_key)
  ) then
    return pg_catalog.jsonb_build_object('draft', answer);
  end if;

  -- The writer of the chosen audience keeps its own checks, limit and receipt.
  if p_decision_guide is not null then
    result := public.publish_notice_with_decision_guide(p_title, p_body, p_locale, p_audience_scope,
      p_chapter, p_unit, p_committee, p_group, p_decision_guide, p_idempotency_key);
  elsif p_audience_scope = 'group' and p_group is not null and p_unit is null and p_committee is null then
    result := public.publish_group_notice(p_group, p_title, p_body, p_locale, p_idempotency_key);
  elsif p_audience_scope = 'organization' and p_group is null and p_unit is null and p_committee is null then
    result := public.publish_member_broadcast(p_title, p_body, p_locale, 'organization', p_idempotency_key);
  elsif p_audience_scope = 'chapter' and p_chapter is not null and p_group is null then
    result := public.publish_chapter_office_notice(p_chapter, p_title, p_body, p_locale, p_unit, p_committee, p_idempotency_key);
  else
    raise exception 'A valid notice audience is required.' using errcode = '22023';
  end if;

  if answer ->> 'state' = 'draft' then
    update private.engagement_follow_ups f set state = 'published', resolved_at = pg_catalog.now() where f.id = p_draft_id;
    perform private.cr108_record_audit(
      org, 'announcement_draft_resolved', 'update', 'broadcast', p_draft_id::text, actor,
      pg_catalog.jsonb_build_object('status', 'published'), extensions.gen_random_uuid());
  end if;
  return result || pg_catalog.jsonb_build_object('draft', private.announcement_draft_answer(p_draft_id));
end;
end;
$function$;
revoke all on function public.publish_announcement_draft(uuid, text, text, text, text, text, uuid, uuid, uuid, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.publish_announcement_draft(uuid, text, text, text, text, text, uuid, uuid, uuid, jsonb, uuid) to authenticated;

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

create or replace function private.automation_v3_source_visible(p_actor uuid, p_org uuid, p_kind text, p_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.automation_v3_actor_is_author(p_actor, p_org) and exists (
    select 1
    from (
      select t.id::text id, t.chapter_id, 'task'::text kind
      from public.chapter_tasks t where t.deleted_at is null
      union all
      select c.id::text, c.chapter_id, 'case'
      from public.member_cases c
      where c.organization_id = p_org and private.automation_v2_case_visible(p_actor, p_org, c.id)
      union all
      select d.id::text, d.chapter_id, 'casework_deadline'
      from public.casework_deadlines d
      where d.organization_id = p_org and private.automation_v2_case_visible(p_actor, p_org, d.case_id)
      union all
      select c.id::text, c.chapter_id, 'checklist'
      from public.casework_checklists c
      where c.organization_id = p_org and private.automation_v2_case_visible(p_actor, p_org, c.case_id)
      union all
      select a.id::text, a.chapter_id, 'appointment'
      from public.member_appointments a
      where exists (
        select 1 from public.organization_memberships m
        where m.organization_id = p_org and m.user_id = a.user_id and m.status = 'active'
      )
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = p_org and m.user_id = a.steward_id and m.status = 'active'
      )
      -- Keep the V2 selected-chapter supervisor route: broadening the author
      -- class must not let organization staff without appointment supervision
      -- (for example a President) read another member's appointment context.
      -- #16077: a scheduled run has nobody signed in and no open chapter, so
      -- there the approver's active membership counts. A reader keeps the rule.
      and (exists (select 1 from public.member_profiles p where p.id = p_actor and p.chapter_id = a.chapter_id)
        or ((select auth.uid()) is null and exists (
          select 1 from public.member_chapter_memberships cm
          where cm.user_id = p_actor and cm.chapter_id = a.chapter_id and cm.status = 'active')))
      and (
        a.user_id = p_actor
        or (a.steward_id = p_actor and exists (
          select 1 from private.effective_chapter_roles g
          where g.user_id = p_actor and g.chapter_id = a.chapter_id and g.role = 'steward'
        ))
        or exists (
          select 1 from public.organization_role_grants g
          where g.organization_id = p_org and g.user_id = p_actor and g.role in ('coordinator', 'advisor', 'admin')
        )
        or exists (
          select 1 from private.effective_chapter_roles g
          where g.user_id = p_actor and g.chapter_id = a.chapter_id and g.role in ('coordinator', 'advisor', 'admin')
        )
      )
      union all
      select e.id, e.chapter_id, 'event' from public.member_events e
    ) source
    join public.chapters chapter on chapter.id = source.chapter_id and chapter.organization_id = p_org
    where source.kind = p_kind
      and source.id = p_id
      and private.actor_has_chapter_staff_role(p_actor, chapter.id)
  );
$function$;

create or replace function private.automation_v2_validate(p_org uuid,p_spec jsonb) returns void
language plpgsql stable security definer set search_path = '' as $$
declare k text; tr text:=p_spec->>'triggerKind'; ac text:=p_spec->>'actionKind';
 co jsonb:=p_spec->'conditions'; cfg jsonb:=p_spec->'actionConfig'; sk text;
begin
 if jsonb_typeof(p_spec) is distinct from 'object' or p_spec->'schemaVersion' is distinct from '2'::jsonb
 or not (p_spec ?& array['name','triggerKind','thresholdDays','cadence','taskPriority','conditions','actionKind','actionConfig'])
 or exists(select 1 from jsonb_object_keys(p_spec) x where x not in ('schemaVersion','id','expectedVersion','name','triggerKind','thresholdDays','cadence','taskPriority','conditions','actionKind','actionConfig'))
 or jsonb_typeof(co) is distinct from 'object' or jsonb_typeof(cfg) is distinct from 'object'
 or jsonb_typeof(p_spec->'name') is distinct from 'string'
 or jsonb_typeof(p_spec->'triggerKind') is distinct from 'string'
 or jsonb_typeof(p_spec->'cadence') is distinct from 'string'
 or jsonb_typeof(p_spec->'taskPriority') is distinct from 'string'
 or jsonb_typeof(p_spec->'actionKind') is distinct from 'string'
 or jsonb_typeof(p_spec->'thresholdDays') is distinct from 'number'
 or (p_spec->>'thresholdDays') !~ '^[0-9]{1,2}$' or (p_spec->>'thresholdDays')::integer >90
 or length(btrim(p_spec->>'name')) not between 3 and 80 or p_spec->>'name' ~ '[[:cntrl:]]'
 or p_spec->>'cadence' not in ('hourly','daily','weekly') or p_spec->>'taskPriority' not in ('low','medium','high')
 or tr not in ('overdue_task','case_deadline','unassigned_case','task_due','blocked_task','unassigned_task','stale_task','review_task','casework_deadline','incomplete_case_checklist','appointment_upcoming','appointment_followup','event_upcoming','event_followup','stale_member_contact')
 or ac not in ('create_standard_task','assign_task','raise_task_priority','notify_in_app') then
 raise exception 'invalid automation capability contract' using errcode='22023'; end if;
 if p_spec ? 'id' and (jsonb_typeof(p_spec->'id') is distinct from 'string' or p_spec->>'id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') then raise exception 'invalid definition id' using errcode='22023'; end if;
 if p_spec ? 'expectedVersion' and (not p_spec ? 'id' or jsonb_typeof(p_spec->'expectedVersion') is distinct from 'number' or p_spec->>'expectedVersion' !~ '^[1-9][0-9]{0,8}$') then raise exception 'invalid definition version' using errcode='22023'; end if;
 if p_spec ? 'id' and not p_spec ? 'expectedVersion' then raise exception 'definition version required' using errcode='22023'; end if;
 if exists(select 1 from jsonb_each(cfg) x where jsonb_typeof(x.value) is distinct from 'string') then raise exception 'invalid action value type' using errcode='22023'; end if;
 sk:=case when tr in ('case_deadline','unassigned_case','stale_member_contact') then 'case' when tr='casework_deadline' then 'casework_deadline'
 when tr='incomplete_case_checklist' then 'checklist' when tr like 'appointment_%' then 'appointment' when tr like 'event_%' then 'event' else 'task' end;
 if tr in ('unassigned_case','blocked_task','unassigned_task','incomplete_case_checklist') and (p_spec->>'thresholdDays')::integer<>0 then raise exception 'threshold not supported' using errcode='22023'; end if;
 if tr='stale_member_contact' and (p_spec->>'thresholdDays')::integer<1 then raise exception 'threshold not supported' using errcode='22023'; end if;
 if tr='review_task' and co ? 'status' and co->>'status'<>'needs_review' then raise exception 'review status required' using errcode='22023'; end if;
 if co ? 'sourceId' and ((sk='event' and co->>'sourceId' !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$') or (sk<>'event' and co->>'sourceId' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')) then raise exception 'invalid source reference' using errcode='22023'; end if;
 for k in select jsonb_object_keys(co) loop
 if k not in ('chapterId','sourceId','status','deadlineKind','priority','assignment') or jsonb_typeof(co->k)<>'string' or length(co->>k) not between 1 and 200 or co->>k ~ '[[:cntrl:]]' then
 raise exception 'unsupported automation condition' using errcode='22023'; end if; end loop;
 if co ? 'chapterId' and length(co->>'chapterId')>128 then raise exception 'invalid chapter reference' using errcode='22023'; end if;
 if co ? 'priority' and (sk<>'task' or co->>'priority' not in ('low','medium','high')) then raise exception 'invalid task priority condition' using errcode='22023'; end if;
 if co ? 'assignment' and (sk<>'task' or co->>'assignment' not in ('assigned','unassigned') or (tr='unassigned_task' and co->>'assignment'='assigned')) then raise exception 'invalid assignment condition' using errcode='22023'; end if;
 if co ? 'deadlineKind' and (tr<>'casework_deadline' or co->>'deadlineKind' not in ('filing','response','hearing','appeal','follow_up')) then
 raise exception 'unsupported deadline kind' using errcode='22023'; end if;
 if co ? 'status' and not (case sk when 'task' then co->>'status' in ('backlog','to_do','in_progress','needs_review') when 'case' then co->>'status'='active'
 when 'casework_deadline' then co->>'status' in ('active','missed') when 'appointment' then case tr when 'appointment_upcoming' then co->>'status'='confirmed' else co->>'status' in ('completed','no_show') end else false end) then
 raise exception 'unsupported source status' using errcode='22023'; end if;
 if co ? 'chapterId' and not exists(select 1 from public.chapters ch where ch.id=co->>'chapterId' and ch.organization_id=p_org and private.actor_has_chapter_staff_role(auth.uid(),ch.id)) then
 raise exception 'chapter unavailable' using errcode='42501'; end if;
 if co ? 'sourceId' and not private.automation_v2_source_visible(auth.uid(),p_org,case when sk in ('casework_deadline','checklist') then 'case' else sk end,co->>'sourceId') then
 raise exception 'source unavailable' using errcode='42501'; end if;
 if ac in ('assign_task','raise_task_priority') and sk<>'task' then raise exception 'action requires task source' using errcode='22023'; end if;
 if ac='create_standard_task' and cfg<>'{}'::jsonb
 or ac='assign_task' and (not cfg ? 'assigneeId' or cfg-'assigneeId'<>'{}'::jsonb)
 or ac='raise_task_priority' and (not cfg ? 'priority' or cfg-'priority'<>'{}'::jsonb or cfg->>'priority' not in ('medium','high'))
 or ac='notify_in_app' and (not cfg ? 'recipientId' or cfg-'recipientId'<>'{}'::jsonb) then
 raise exception 'invalid action configuration' using errcode='22023'; end if;
 if ac in ('assign_task','notify_in_app') then
 k:=case ac when 'assign_task' then 'assigneeId' else 'recipientId' end;
 if jsonb_typeof(cfg->k)<>'string' or cfg->>k !~ '^[0-9a-fA-F-]{36}$' then raise exception 'invalid recipient' using errcode='22023'; end if;
 -- #16077: a member of the chapter, whichever chapter they have open.
 if not exists(select 1 from public.member_profiles p
 join public.member_chapter_memberships cm on cm.user_id=p.id and cm.status='active' join public.chapters ch on ch.id=cm.chapter_id
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=ch.organization_id and m.status='active'
 where p.id::text=cfg->>k and ch.organization_id=p_org and private.actor_has_chapter_staff_role(p.id,ch.id)
 and (not co ? 'chapterId' or ch.id=co->>'chapterId')) then raise exception 'recipient unavailable' using errcode='42501'; end if;
 end if;
end;
$$;

notify pgrst, 'reload schema';
commit;

-- #15743, rollback: the former bodies word for word, and the new functions
-- dropped. Only the reviewed list of trigger functions is written.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $successor$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.live_group_assignments(uuid,text)', '0e99a25a07f6161668977ccfd1138f08'),
    ('private.group_anchor_chapters(uuid,text)', '0f970ff5ff989c51b75dcd29de146929'),
    ('private.group_anchor_covers(uuid,text,text,uuid)', '4d1fba49038f970869aa2966bbd297b2'),
    ('private.member_can_access_event_scope_for_user(uuid,text,boolean,boolean)', '5d95abf89a979be04f69a68865378223'),
    ('private.intake_owner_roles(uuid,text)', '19b066c7423ad861e91dfa2ee46619b0'),
    ('private.chapter_unit_has_member(uuid,text,uuid)', '5cb53b01ee91ef11835ad33e70453123'),
    ('private.notice_unit_has_member(uuid,text,uuid)', 'c94b32f72e94a97e0d4d701c86227493'),
    ('private.notice_container_allows(uuid,text,uuid,uuid,uuid,uuid)', '3a15bd7ee5c6f14a8d1d8e59e6a74d4b'),
    ('private.member_notice_in_audience(uuid,uuid,text,text)', '95b888e8da5758f2b8b8daf087d3f23a'),
    ('private.staff_actor_can_see_user(uuid,uuid)', '62720db7920a752fe61290dcdcf5e1e4'),
    ('private.chapter_office_role_present(text,text)', 'aac44525a483d6e8ff84564358f04745'),
    ('private.chapter_officer_can(text,text)', '015ab13c78b258b8e96b6d076336333f'),
    ('private.chapter_role_scope_expired(uuid,text,text)', '5e6907ed25894d041ec83f294c281bc2'),
    ('private.case_intake_active(uuid,text)', 'f482f3a82b13f8dd77415de2360aeacc'),
    ('private.steward_intake_chapter_covers(uuid,text)', '2978999b15d626c1ecbb199988f7f5c5'),
    ('private.member_form_scope_and_identity_allowed(public.member_forms)', 'b058121f1bd4b4d102c7cfd5e295f1f0'),
    ('private.intake_owner_in_actor_scope(uuid,uuid,text)', '440a60db9e23b5155a08b7d62c80dd81'),
    ('private.member_draft_shared_to_caller(public.member_forms)', '2ad488603cda6f3398e6031f61258cad'),
    ('private.chapter_case_readable(public.member_cases)', '2a705527293090eeb9eee6f19cabf3d8'),
    ('private.chapter_scoped_role_allows(text,text,uuid,boolean)', '621026eab36d78cd80f343f45819960f'),
    ('private.case_next_deadline(uuid,date,text)', '9b84b7cad6eebc4dfb994eec3c940007'),
    ('private.seniority_staff_can_manage(text)', 'cc8d97cc4bd0cf491d5c4a835106adfa'),
    ('private.steward_intake_report_covers(uuid,uuid,text)', '6d6fc8aef3433d3c20b91d0269cd601f'),
    ('private.chapter_staff_member_allowed(text,uuid,text[])', '193d3b127c93c5c6ba85f5b7031f6f0e'),
    ('private.caller_may_see_member(uuid)', 'bce74ed259c48ac632838f5c2e8f068e'),
    ('private.organization_group_unit(uuid,uuid)', 'db57af8622f5abb3146a2113cbd6f313'),
    ('private.notice_group_has_member(uuid,uuid,uuid)', '8f7f1b2460794fd7472e845ce246b624'),
    ('private.organization_coordination_can_read(uuid)', '76113c557df0efc3fa2929858e2bf24a'),
    ('private.coordinator_people_target_allowed(uuid,uuid)', 'e160e53a4d7343f0b9bda2b19d3d6086'),
    ('private.casework_can_read(uuid)', 'e75b92451013d18ffd783da28078a3fe'),
    ('private.chapter_officer_can_for_scope(text,text,uuid,uuid)', '49739e2fc539b73ebac9a57565c5209f'),
    ('public.list_chapter_seniority(text,date,uuid,integer)', '80505a0483f5c7cd491b1331cf286bdf'),
    ('public.search_chapter_seniority_members(text,text)', 'b1bf080f7623ea8c9a94969377381ed2'),
    ('public.import_chapter_seniority(text,jsonb,boolean)', '0104dd34dbc5ff0755134cadaedb4db9'),
    ('public.list_chapter_bid_windows(text,integer,integer)', '30e9ded0f02adc43c7125fb972b84b7f'),
    ('public.list_chapter_bid_window_bids(uuid,integer,integer)', '7e3d6ef5bec62d7c1c049762a93d7001'),
    ('private.casework_dashboard_open_cases()', '111458749a92a633cfedee5a2a5f425c'),
    ('private.casework_dashboard_next_overdue()', '9c38454f5b2553bb95a1230bcc704b44'),
    ('public.casework_dashboard_deadlines_due_soon()', 'a64b80e9007dfde9facc60b19a7c324a'),
    ('public.casework_dashboard_deadline_cases(text,text,uuid)', 'd7a53118b97cc7ccee95bb7b365cec61'),
    ('public.casework_dashboard_open_case_tiles()', '63b870c4f88e15f62f27b995850206dd'),
    ('public.casework_list_ulp_deadlines(integer)', '8e3de3018dfd06280a220d05fff5582a'),
    ('public.list_share_case_destinations(integer)', '4f29e83aac0cfeef4592098fe67ead59'),
    ('public.list_chapter_task_assignees()', '7138669dd93684eccbe034f0363ce532'),
    ('private.workload_rebalancing(text)', 'fbdc26bcc6a2b1c384ecaa6739a60979'),
    ('private.cw_event_candidate_ok(uuid,text)', 'ff75835db0e160e792e2e03883c53ae6'),
    ('private.chapter_records_member_permissions(text,uuid[])', '071e431482f854f0d5413a1feab65827'),
    ('public.list_intake_triage_owners()', 'c9716378c062c87e57cc509513a10998'),
    ('public.list_steward_open_intake_reports(text,integer)', '2e305834a2cb794ae27575c1b339045c'),
    ('public.list_organization_coordination_records(timestamp with time zone,uuid,integer)', 'fc17ebbbbabe094084040d713721e098'),
    ('public.get_organization_coalition_decisions()', 'e55098a64ccd52a4897b93dea354f79c'),
    ('public.get_organization_coordination_extensions()', '1d386effafd5d3fb83e3a68d900b7137'),
    ('public.get_coordinator_people_page(uuid,jsonb)', '3a455ad1c865e8172f8de66349174e34'),
    ('private.conversation_named_item_payload(text,uuid,text)', '6c60b77f32aff4a1abb4bd1c3c3554d8'),
    ('public.list_chapter_task_template_reviewers()', '1dec65f49b1d16b1cb15c435fab7eda4'),
    ('public.mi1_get_automation_scope_options(text,text,text,integer,integer)', 'd8e77fe31ea9170b951877adb1b8c095'),
    ('private.casework_history_versions(uuid)', '8e7c11d25f7756a104f0013cdb27e050'),
    ('public.casework_case_history(uuid,integer,timestamp with time zone)', '455012e78019438ae61d429c95e76ddd'),
    ('public.list_coordinator_case_audit(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)', 'ae6f2be69b484e820488af5e3d003ffc'),
    ('public.list_member_case_assignment_audit(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)', '61e8b4b63544c6d77b3cd5ca8568d0d9'),
    ('public.list_casework_audit_events(integer,timestamp with time zone,bigint,text,timestamp with time zone,timestamp with time zone,uuid)', 'f0b8dca8013f0c7d764f07f2e6f74ef5'),
    ('private.enqueue_notification_deliveries()', 'eb43e1e2faaf8a9a5619fc81ee09ed7b'),
    ('private.stamp_retention_member_scope()', '73c1f1ec00214e82e459bc28efc91559'),
    ('public.create_member_event(text,text,timestamp with time zone,text,text,text,boolean,boolean)', 'b80a08f782148c884107b65c06589422'),
    ('public.create_member_event_model(text,text,timestamp with time zone,text,text,text,boolean,boolean,text,date,timestamp with time zone,integer,text,text,integer,date)', 'cadb4053f8d38729c0f9a1369646baf5'),
    ('private.engagement_coordinator_only(uuid)', 'd0824af2f4ac3e14d28c1bd323219a62'),
    ('private.organization_is_demo(uuid)', 'b02d190a8060f2ec307872dd6a746359'),
    ('private.user_is_demo_persona(uuid)', '81ae8bf111c6377fbb9b923c097eacf9'),
    ('private.engagement_email_opted_out(uuid,text)', '1f30b0c091c7317e86332a265b0c50ce')
  ) as stored(signature, body_hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature))
        is distinct from reviewed.body_hash then
      raise exception 'unreviewed successor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$successor$;

CREATE OR REPLACE FUNCTION private.engagement_email_opted_out(p_user_id uuid, p_delivery_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- A welcome choice the member never set follows the announcements choice
  -- that governed welcome mail before 20261003031000, so no earlier opt-out
  -- is reversed by the new category.
  select private.engagement_email_category(p_delivery_kind) is null
    or coalesce((
      select case
        when private.engagement_email_category(p_delivery_kind) = 'welcome'
          and not (profile.notification_prefs ? 'welcome')
          then (profile.notification_prefs -> 'announcements') = 'false'::jsonb
        else (profile.notification_prefs -> private.engagement_email_category(p_delivery_kind)) = 'false'::jsonb
      end
        from public.member_profiles profile
       where profile.id = p_user_id
    ), false);
$function$;

CREATE OR REPLACE FUNCTION private.user_is_demo_persona(p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_user_id is not null and exists (
    select 1 from private.demo_personas p where p.user_id = p_user_id);
$function$;

CREATE OR REPLACE FUNCTION private.organization_is_demo(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_organization_id is not null and exists (
    select 1 from private.demo_organization d where d.organization_id = p_organization_id);
$function$;

CREATE OR REPLACE FUNCTION private.engagement_coordinator_only(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and p_organization_id is not null
    and private.has_organization_role(p_organization_id, array['coordinator'])
    and not private.has_organization_role(p_organization_id, array['steward', 'advisor', 'admin', 'vp'])
$function$;

CREATE OR REPLACE FUNCTION public.create_member_event_model(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean DEFAULT false, p_is_public_across_agencies boolean DEFAULT false, p_kind text DEFAULT 'meeting'::text, p_event_date date DEFAULT NULL::date, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_occurrences integer DEFAULT 1, p_timezone text DEFAULT 'America/New_York'::text, p_repeat_frequency text DEFAULT 'monthly'::text, p_repeat_interval integer DEFAULT 1, p_repeat_through date DEFAULT NULL::date)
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

CREATE OR REPLACE FUNCTION public.create_member_event(p_id text, p_title text, p_starts_at timestamp with time zone, p_location text, p_summary text, p_check_in_code text, p_is_public boolean DEFAULT false, p_is_public_across_agencies boolean DEFAULT false)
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
  m record;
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
      perform private.notify_member_event(m.id, p_id, 'created');
    end loop;
  exception
    when others then
      raise warning 'event.created notify failed for %: % (%)', p_id, sqlerrm, sqlstate;
  end;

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

CREATE OR REPLACE FUNCTION private.stamp_retention_member_scope()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scoped_org uuid;
  thread_owner uuid;
begin
  perform private.lock_case_graph(case when tg_op = 'UPDATE' then array[new.user_id, old.user_id] else array[new.user_id] end, array[]::uuid[]);
  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id or new.user_id is distinct from old.user_id then
      raise exception 'retention ownership is immutable' using errcode = '42501';
    end if;
    if tg_table_name = 'member_guide_messages' then
      if new.thread_id is distinct from old.thread_id then
        raise exception 'assistant thread ownership is immutable' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  -- Notification producers must supply their actual source organization.
  -- An unstamped legacy producer remains outside organization purges.
  if tg_table_name = 'member_notifications' then return new; end if;
  if tg_table_name = 'member_guide_messages' then
    select t.organization_id, t.user_id into scoped_org, thread_owner
    from public.member_guide_threads t where t.id = new.thread_id;
    if thread_owner is distinct from new.user_id then
      raise exception 'assistant thread ownership mismatch' using errcode = '42501';
    end if;
    if (select auth.role()) = 'authenticated' and
       (scoped_org is null or scoped_org is distinct from private.member_organization_for(new.user_id)) then
      raise exception 'start a conversation in the selected organization' using errcode = '42501';
    end if;
  else
    scoped_org := private.member_organization_for(new.user_id);
  end if;
  if new.organization_id is not null and new.organization_id is distinct from scoped_org then
    raise exception 'assistant organization mismatch' using errcode = '42501';
  end if;
  new.organization_id := scoped_org;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_notification_deliveries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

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

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_notification_rate:' || new.user_id::text, 0)
    );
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

CREATE OR REPLACE FUNCTION public.list_casework_audit_events(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  if p_kind is not null
     and p_kind <> all (private.casework_audit_event_kinds()) then
    raise exception 'unknown casework audit event kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'casework_audit_events',
          'organizationId', a.organization_id,
          'chapterId', a.chapter_id,
          'kind', a.event_type,
          'caseId', a.case_id,
          'entityId', a.entity_id,
          'actorUserId', a.actor_user_id,
          'createdAt', a.created_at
        ) as item
      from public.casework_audit_events a
      where a.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or a.event_type = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        and (
          private.has_organization_role(a.organization_id, array['admin', 'vp'])
          -- #14655/#14811: an Advisor, and a Coordinator, read audit rows except a
          -- restricted case's they may not open, including one deleted with its
          -- owner's account (case_id null), as casework_audit_events_staff_read does.
          or (
            private.has_organization_role(a.organization_id, array['advisor'])
            and (
              (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text))
              or (a.case_id is not null and not private.member_case_restriction_hides(a.case_id))
            )
          )
          or (
            private.has_organization_role(a.organization_id, array['coordinator'])
            and (
              (a.case_id is null and not private.retained_case_restriction_hides('casework_audit', a.id::text))
              or (
                exists (
                  select 1
                  from public.member_cases c
                  where c.id = a.case_id
                    and private.coordinator_covers_case(c)
                )
                and private.member_case_visible_to_caller(a.case_id)
              )
            )
          )
          or (a.case_id is not null and private.casework_staff_can_read(a.case_id))
        )
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_case_assignment_audit(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  -- The table stores two assignment images and no kind column. The kind is
  -- derived from whether the case gained, changed, or lost its staff, so the
  -- filter never needs the images themselves to reach the caller.
  if p_kind is not null
     and p_kind <> all (array['assigned', 'reassigned', 'unassigned']) then
    raise exception 'unknown case assignment audit kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'member_case_assignment_audit',
          'organizationId', c.organization_id,
          'chapterId', c.chapter_id,
          'kind', derived.kind,
          'caseId', a.case_id,
          'entityId', a.case_id,
          'memberUserId', c.user_id,
          'actorUserId', a.actor_id,
          'createdAt', a.created_at
        ) as item
      from public.member_case_assignment_audit a
      join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c on c.id = a.case_id
      cross join lateral (values (
        case
          when a.after_assignment->>'stewardUserId' is null
               and a.after_assignment->>'coordinatorUserId' is null then 'unassigned'
          when a.before_assignment->>'stewardUserId' is null
               and a.before_assignment->>'coordinatorUserId' is null then 'assigned'
          else 'reassigned'
        end
      )) as derived(kind)
      where c.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or derived.kind = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        -- Exactly the table's SELECT policy (member_case_assignment_audit_select_coordinator)
        -- for rows that have a case; the retained-case clause covers only case-less rows,
        -- which the member_cases join already excludes.
        and private.coordinator_covers_case(c)
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_coordinator_case_audit(p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id bigint DEFAULT NULL::bigint, p_kind text DEFAULT NULL::text, p_since timestamp with time zone DEFAULT NULL::timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone, p_case_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
  clamped integer;
begin
  if p_kind is not null
     and p_kind <> all (array['case_updated', 'note_added', 'contact_logged', 'outcome_recorded',
       'settlement_recorded', 'issue_confirmed']) then
    raise exception 'unknown coordinator case audit kind' using errcode = '22023';
  end if;
  clamped := private.audit_sink_read_bounds(p_limit, p_before, p_before_id is not null, p_since, p_until);

  return coalesce((
    select pg_catalog.jsonb_agg(page.item order by page.created_at desc, page.id desc)
    from (
      select
        a.created_at,
        a.id,
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'source', 'coordinator_case_audit',
          'organizationId', c.organization_id,
          'chapterId', c.chapter_id,
          'kind', a.action,
          'caseId', a.case_id,
          'entityId', a.case_id,
          'memberUserId', a.user_id,
          'actorUserId', a.actor_id,
          'createdAt', a.created_at
        ) as item
      from public.coordinator_case_audit a
      join (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c on c.id = a.case_id
      where c.organization_id = org
        and (p_case_id is null or a.case_id = p_case_id)
        and (p_kind is null or a.action = p_kind)
        and (p_since is null or a.created_at >= p_since)
        and (p_until is null or a.created_at <= p_until)
        and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
        -- Exactly the table's SELECT policy (coordinator_case_audit_select_coordinator).
        and private.coordinator_covers_case_id(a.case_id)
      order by a.created_at desc, a.id desc
      limit clamped
    ) page
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_case_history(p_case_id uuid, p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(event_id text, kind text, at timestamp with time zone, actor_user_id uuid, actor_name text, actor_role text, details jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with events as (
    -- The note author is readable by anyone the row's own RLS already admits.
    -- A note carries its writer in author_user_id (20260925110300); a note
    -- written before that column existed, or by a job with no session, keeps
    -- the case member attribution it always had.
    select 'note:' || n.id event_id, 'note'::text kind, n.created_at at, coalesce(n.author_user_id, n.user_id) actor_user_id,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('body', n.body, 'occurredOn', n.occurred_on)) details
    from public.member_case_updates n where n.case_id = p_case_id
    union all
    select 'transition:' || s.id, 'transition', s.created_at, s.transitioned_by,
      pg_catalog.jsonb_build_object('from_step', s.from_step, 'to_step', s.to_step, 'outcome', s.outcome)
    from public.casework_step_transitions s where s.case_id = p_case_id
    union all
    select 'assignment:' || a.id, 'assignment', a.created_at, a.actor_id,
      pg_catalog.jsonb_build_object('before', a.before_assignment, 'after', a.after_assignment)
    from public.member_case_assignment_audit a where a.case_id = p_case_id
      and private.casework_staff_can_read(p_case_id)
    union all
    select 'coordinator:' || a.id, 'coordinator', a.created_at, a.actor_id,
      pg_catalog.jsonb_build_object('action', a.action, 'before', a.before_value, 'after', a.after_value, 'reason', a.reason)
    from public.coordinator_case_audit a where a.case_id = p_case_id
      and private.casework_staff_can_read(p_case_id)
    union all
    select 'audit:' || a.id, 'audit', a.created_at, a.actor_user_id,
      pg_catalog.jsonb_build_object('action', a.event_type, 'metadata', a.metadata)
    from public.casework_audit_events a where a.case_id = p_case_id
      and private.casework_staff_can_read(p_case_id)
    union all
    select * from private.casework_history_versions(p_case_id)
  ), page as (
    select * from events where private.casework_can_read(p_case_id)
      and (p_before is null or events.at < p_before)
    order by events.at desc
    fetch first (greatest(1, least(coalesce(p_limit, 50), 100))) rows with ties
  -- Attribution is resolved under the CALLER's own visibility and nothing
  -- wider. public.member_profiles answers only for the accounts
  -- private.staff_visible_member_ids (the set-wise public.staff_can_see_user)
  -- already exposes, plus the caller's own row; the assignee labels stamped on
  -- public.member_cases are exactly the two staff names a member may already
  -- read on their own case, which is where the case detail's assignee line
  -- comes from. A member therefore names their own steward, their own
  -- coordinator and themselves, and no other staff account. An actor the
  -- caller may not name carries a role label instead: the uuid is never a
  -- display value.
  ), subject as (
    select c.user_id member_user_id, c.steward_user_id, c.steward_name,
      c.coordinator_user_id, c.coordinator_name
    from public.member_cases c where c.id = p_case_id
  -- A ROLE IS NOT ATTRIBUTION. The subject CTE above stays INVOKER because it
  -- carries the two assignee NAMES; a caller who cannot read the case row gets
  -- no names from it, which is the design. The role label is different: it says
  -- only which of three positions an actor the caller is ALREADY looking at
  -- occupies on this case. Deriving it from the same empty INVOKER read made an
  -- organization advisor see every event as 'staff', including the member's own
  -- note. private.casework_case_actor_roles is the definer helper that answers
  -- it, from the case row the existing definer read boundary already consults,
  -- for exactly the actor ids on this caller's own page and nothing else.
  ), roles as (
    select r.actor_user_id role_user_id, r.actor_role role_label
    from private.casework_case_actor_roles(
      p_case_id,
      -- `fetch first N rows with ties` can return more than the clamped page
      -- size, so the distinct actor list is capped here too. The helper's own
      -- guard is the authority; this keeps the reader provably inside it, and
      -- an id beyond the cap degrades to the historical 'staff' fallback below
      -- instead of raising in the feed.
      (select pg_catalog.array_agg(candidate.actor_user_id) from (
        select distinct page.actor_user_id from page
        where page.actor_user_id is not null limit 100
      ) candidate)
    ) r
  )
  select page.event_id, page.kind, page.at, page.actor_user_id,
    nullif(pg_catalog.btrim(coalesce(
      (select p.full_name from public.member_profiles p where p.id = page.actor_user_id),
      (select s.steward_name from subject s where s.steward_user_id = page.actor_user_id),
      (select s.coordinator_name from subject s where s.coordinator_user_id = page.actor_user_id),
      '')), ''),
    case
      when page.actor_user_id is null then null
      else coalesce((select r.role_label from roles r where r.role_user_id = page.actor_user_id), 'staff')
    end,
    page.details
  from page order by page.at desc, page.event_id desc;
$function$;

CREATE OR REPLACE FUNCTION private.casework_history_versions(p_case_id uuid)
 RETURNS TABLE(event_id text, kind text, at timestamp with time zone, actor_user_id uuid, details jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'version:' || v.id, 'fields'::text, v.at, v.actor,
    pg_catalog.jsonb_build_object('table', v.record_table, 'op', v.op, 'changes', changes.value)
  from private.casework_record_versions v
  cross join lateral (
    select pg_catalog.jsonb_object_agg(k.key, pg_catalog.jsonb_build_object(
      'old', v.old_row -> k.key, 'new', v.new_row -> k.key)) value
    from (select pg_catalog.jsonb_object_keys(coalesce(v.old_row, '{}'::jsonb) || coalesce(v.new_row, '{}'::jsonb)) key) k
    where (v.old_row -> k.key) is distinct from (v.new_row -> k.key)
      and k.key <> all(array['updated_at','encrypted_content','encryption_version','idempotency_key'])
      and (private.casework_staff_can_access(p_case_id)
        or (v.record_table = 'member_cases' and k.key = 'deadline')
        or (v.record_table = 'casework_deadlines' and k.key = any(array['label','kind','due_at','status']))
        or (v.record_table = 'casework_deadline_extensions' and k.key = any(array['previous_due_at','requested_due_at','status','decided_at'])))
  ) changes
  where v.case_id = p_case_id and private.mfa_satisfied()
    and private.casework_can_read(p_case_id) and changes.value is not null
    and (
      v.record_table = any(array['member_cases','casework_deadlines','casework_deadline_extensions'])
      or (private.casework_staff_can_access(p_case_id) and (
        v.record_table = any(array['casework_strength_analyses','casework_checklists','casework_checklist_items',
          'casework_alerts','casework_alert_acknowledgements'])
        or (v.record_table = any(array['casework_management_entries','casework_management_addenda','casework_retaliation_reports'])
          and private.member_has_chapter_staff_grant(v.chapter_id, array['steward','coordinator','advisor','admin','vp']))
        or (v.record_table = any(array['casework_intake_drafts','casework_reminders'])
          and coalesce(v.new_row, v.old_row) ->> 'owner_user_id' = auth.uid()::text
          and (v.record_table <> 'casework_intake_drafts' or (private.member_has_chapter_staff_grant(v.chapter_id, array['steward','coordinator','advisor','admin','vp'])
            and (v.old_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.old_row ->> 'chapter_id', (v.old_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
            and (v.old_row ->> 'case_id' is null or private.casework_staff_can_access((v.old_row ->> 'case_id')::uuid))
            and (v.new_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.new_row ->> 'chapter_id', (v.new_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
            and (v.new_row ->> 'case_id' is null or private.casework_staff_can_access((v.new_row ->> 'case_id')::uuid)))))
        or (v.record_table = 'casework_access_grants' and (
          coalesce(v.new_row, v.old_row) ->> 'grantee_user_id' = auth.uid()::text
          or exists (select 1 from public.member_cases c where c.id = p_case_id
            and (c.steward_user_id = auth.uid() or c.coordinator_user_id = auth.uid()
              or private.has_organization_role(c.organization_id, array['advisor','admin','vp'])))))
        or (v.record_table = 'casework_entity_links'
          and (v.old_row ->> 'target_case_id' is null or private.casework_staff_can_access((v.old_row ->> 'target_case_id')::uuid))
          and (v.new_row ->> 'target_case_id' is null or private.casework_staff_can_access((v.new_row ->> 'target_case_id')::uuid)))
      ))
    );
$function$;

CREATE OR REPLACE FUNCTION public.mi1_get_automation_scope_options(p_source text, p_chapter_id text DEFAULT NULL::text, p_search text DEFAULT ''::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid:=private.automation_v3_require_author(); chapters jsonb; people jsonb; chapter_total integer; people_total integer;
begin
 perform private.automation_v2_page_guard(p_page,p_page_size);
 if p_source is null or p_source not in ('task','case','appointment','event') or p_search is null or length(p_search)>80 then raise exception 'invalid scope filter' using errcode='22023'; end if;
 if p_chapter_id is not null and not exists(select 1 from public.chapters where id=p_chapter_id and organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id)) then raise exception 'chapter unavailable' using errcode='42501'; end if;
 select count(*) into chapter_total from public.chapters where organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id) and position(lower(p_search) in lower(name))>0;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.name) order by x.name,x.id),'[]'::jsonb) into chapters from (select id,name from public.chapters where organization_id=org and private.actor_has_chapter_staff_role(auth.uid(),id) and position(lower(p_search) in lower(name))>0 order by name,id limit p_page_size offset (p_page-1)*p_page_size) x;
 select count(*) into people_total from public.member_profiles p join public.chapters ch on ch.id=p.chapter_id
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=ch.organization_id and m.status='active'
 where ch.organization_id=org and (p_chapter_id is null or ch.id=p_chapter_id) and private.actor_has_chapter_staff_role(auth.uid(),ch.id) and private.actor_has_chapter_staff_role(p.id,ch.id) and position(lower(p_search) in lower(p.full_name))>0;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.full_name) order by x.full_name,x.id),'[]'::jsonb) into people from (
 select p.id,p.full_name from public.member_profiles p join public.chapters ch on ch.id=p.chapter_id
 join public.organization_memberships m on m.user_id=p.id and m.organization_id=ch.organization_id and m.status='active'
 where ch.organization_id=org and (p_chapter_id is null or ch.id=p_chapter_id) and private.actor_has_chapter_staff_role(auth.uid(),ch.id) and private.actor_has_chapter_staff_role(p.id,ch.id) and position(lower(p_search) in lower(p.full_name))>0
 order by p.full_name,p.id limit p_page_size offset (p_page-1)*p_page_size) x;
 return jsonb_build_object('organizationId',org,'chapters',jsonb_build_object('rows',chapters,'total',chapter_total,'page',p_page,'pageSize',p_page_size),'assignees',jsonb_build_object('rows',people,'total',people_total,'page',p_page,'pageSize',p_page_size),'recipients',jsonb_build_object('rows',people,'total',people_total,'page',p_page,'pageSize',p_page_size)); end; $function$;

CREATE OR REPLACE FUNCTION public.list_chapter_task_template_reviewers()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  payload jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select caller_profile.chapter_id
    into caller_chapter
  from public.member_profiles caller_profile
  where caller_profile.id = caller;

  if caller_chapter is null or not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'chapter staff role required' using errcode = '42501';
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('id', eligible.id, 'fullName', eligible.full_name)
    order by pg_catalog.lower(eligible.full_name), eligible.id
  ), '[]'::jsonb)
    into payload
  from (
    select reviewer_profile.id, reviewer_profile.full_name
    from public.member_profiles reviewer_profile
    where reviewer_profile.chapter_id = caller_chapter
      and private.actor_has_chapter_staff_role(reviewer_profile.id, caller_chapter)
  ) eligible;

  return payload;
end;
$function$;

CREATE OR REPLACE FUNCTION private.conversation_named_item_payload(p_kind text, p_id uuid, p_locale text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  payload jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
    or not exists(select 1 from public.organizations o where o.id=org and o.status='active')
    or not exists(select 1 from public.organization_memberships om where om.user_id=caller and om.organization_id=org and om.status='active')
    or not exists(select 1 from public.member_chapter_memberships cm where cm.user_id=caller and cm.chapter_id=chapter and cm.status='active') then return null; end if;
  if p_kind='task' then
    if not private.member_has_chapter_staff_grant(chapter,array['steward','coordinator','advisor','admin','vp']) then return null; end if;
    select jsonb_build_object('kind','task','id',t.id,'title',t.title,'status',t.status,'dueOn',t.due_date,'closedAt',t.deleted_at,'chapterId',t.chapter_id,'timeZone',private.record_time_zone(org,t.chapter_id))
    into payload from public.chapter_tasks t join public.chapters ch on ch.id=t.chapter_id
    where t.id=p_id and t.chapter_id=chapter and ch.organization_id=org;
  elsif p_kind='form' then
    -- Exact permissive form read branches plus the existing restrictive case
    -- identity rule and archived-author rule. The title is the filed version,
    -- never answers, a signature or member content copied into the message.
    select jsonb_build_object('kind','form','id',f.id,
      'title',private.record_translation_text('public.form_templates',pg_catalog.jsonb_build_array(template.key,template.version)::text,'label',p_locale,template.label_en),
      'templateKey',f.template_key,'status',f.status,'dueOn',null,'closedAt',f.archived_at)
    into payload from public.member_forms f
    join public.member_profiles owner_profile on owner_profile.id=f.user_id
    join public.chapters owner_chapter on owner_chapter.id=owner_profile.chapter_id
    join lateral (select ft.key,ft.version,ft.label_en from public.form_templates ft
      where ft.key=f.template_key and ft.version=f.template_version and (ft.is_platform_seed or ft.organization_id=org)
        and (pg_catalog.to_jsonb(f)->>'template_scope' is null
          or coalesce(pg_catalog.to_jsonb(ft)->>'template_scope',ft.organization_id::text,'platform')=pg_catalog.to_jsonb(f)->>'template_scope')
      order by (ft.organization_id is not null) desc limit 1) template on true
    where f.id=p_id and (f.user_id=caller and f.organization_id is null
        or private.item_union(f.user_id,f.organization_id,coalesce(f.submitted_at,f.created_at))=org
        -- #15944: a shared or co-signed draft has no union yet; it stands in the chapter its member has open.
        or f.organization_id is null and f.status in ('draft','returned') and owner_chapter.organization_id=org)
      and (f.user_id=caller
        or f.template_key='alliance_grievance' and public.caller_is_accepted_cosigner(f.id)
        or f.status in ('submitted','in_review') and f.user_id in (select private.steward_item_member_ids())
        or private.member_draft_shared_to_caller(f))
      and private.member_form_scope_and_identity_allowed(f)
      and (f.status<>'archived' or f.user_id=caller);
  end if;
  return payload;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_coordinator_people_page(p_list uuid, p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l private.coordinator_people_lists; people jsonb; counts jsonb; small boolean; total integer;
  floor_size integer; goal jsonb; latest integer; follow_up integer; page_size integer := 50; after_id uuid;
begin
  perform private.lock_case_graph_read();
  perform private.coordinator_people_admit(false);
  select * into l from private.coordinator_people_lists where id=p_list;
  if not found or not private.coordinator_people_list_allowed(p_list) then
    raise exception 'people access refused' using errcode='42501'; end if;
  if p_filters ? 'cursor' and p_filters->>'cursor' is not null then after_id := (p_filters->>'cursor')::uuid; end if;
  floor_size := greatest(25,coalesce(private.organization_limit(l.organization_id,'limits.analytics.anonymity_floor'),25));
  with authorized as materialized(select c.* from private.coordinator_people_current c
    where c.list_id=p_list and private.coordinator_people_target_allowed(p_list,c.member_id)),
  cohorts as (select s.id,count(a.member_id)::integer n from private.coordinator_people_stages s
    left join authorized a on a.stage_id=s.id where s.list_id=p_list group by s.id
    union all select null::uuid,count(*)::integer from authorized where stage_id is null)
  select coalesce(bool_or(n<floor_size),true),coalesce(jsonb_object_agg(coalesce(id::text,'unassigned'),n),'{}'::jsonb)
    into small,counts from cohorts;
  select count(*)::integer,count(*) filter(where case when l.goal_target is null then false else
    c.contact_archived_at is null and c.last_contact_at >= private.local_day_start(l.goal_zone,l.goal_start_on)
    and c.last_contact_at < private.local_day_start(l.goal_zone,l.goal_end_on+1) end)::integer,
    count(*) filter(where c.needs_follow_up)::integer into total,latest,follow_up
    from private.coordinator_people_current c where c.list_id=p_list and private.coordinator_people_target_allowed(p_list,c.member_id);
  if not small and l.goal_target is not null and latest >= floor_size and total-latest >= floor_size then
    goal := jsonb_build_object('completed',latest,'target',l.goal_target);
  elsif l.goal_target is not null then
    goal := jsonb_build_object('hidden',true,'reason','small-group');
  end if;
  select coalesce(jsonb_agg(row.item order by row.member_id),'[]'::jsonb) into people from (
    select c.member_id,private.coordinator_people_person(c)||jsonb_build_object('name',p.full_name,'role',p.role_line,'chapterId',l.chapter_id,
      'chapter',(select ch.name from public.chapters ch where ch.id=l.chapter_id),'timeZone',private.group_time_zone(l.organization_id,l.chapter_id)) item
    from private.coordinator_people_current c join public.member_profiles p on p.id=c.member_id
    where c.list_id=p_list and private.coordinator_people_target_allowed(p_list,c.member_id)
      and (after_id is null or c.member_id>after_id)
      and (nullif(p_filters->>'stage','') is null or c.stage_id=(p_filters->>'stage')::uuid)
      and (not coalesce((p_filters->>'followUp')::boolean,false) or c.needs_follow_up)
      and (nullif(p_filters->>'chapter','') is null or l.chapter_id=p_filters->>'chapter')
    order by c.member_id limit page_size+1) row;
  return jsonb_build_object('people',case when jsonb_array_length(people)>page_size then people-50 else people end,
    'nextCursor',case when jsonb_array_length(people)>page_size then people->49->>'id' end,
    'filterCounts',jsonb_build_object('total',case when not small then total end,
      'stages',case when not small then counts end,'chapters',case when not small then jsonb_build_object(l.chapter_id,total) end,
      'followUp',case when not small and follow_up>=floor_size and total-follow_up>=floor_size then follow_up end),
    'goal',goal,'privacyReason',case when small then 'small-group' end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_coordination_extensions()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  staff boolean;
  merger_staff boolean;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if organization is null then
    return pg_catalog.jsonb_build_object(
      'state', 'empty', 'organizationId', null,
      'directory', '[]'::jsonb, 'permissions', '[]'::jsonb,
      'invitations', '[]'::jsonb, 'badges', '[]'::jsonb,
      'recentActivity', '[]'::jsonb, 'organizationParticipants', '[]'::jsonb,
      'userParticipants', '[]'::jsonb, 'mergeMatches', '[]'::jsonb,
      'mergeJobs', '[]'::jsonb, 'pageAttachments', '[]'::jsonb,
      'mobilizationProgress', '[]'::jsonb
    );
  end if;
  if not private.is_organization_member(organization) then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  staff := private.organization_coordination_is_staff(organization);
  merger_staff := private.has_organization_role(organization, array['admin','vp']);

  insert into public.organization_network_access_events (
    actor_organization_id, subject_organization_id, actor_user_id,
    action, outcome
  )
  select organization, profile.organization_id, caller,
    'directory_viewed', 'allowed'
  from public.organization_network_directory_profiles profile
  where profile.organization_id <> organization
    and private.organization_network_can_discover(profile.organization_id)
  order by profile.organization_id
  limit 100;

  return pg_catalog.jsonb_build_object(
    'state', 'ready', 'organizationId', organization,
    'directory', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', profile.organization_id,
        'displayName', profile.display_name,
        'summary', profile.summary,
        'visibility', profile.visibility,
        'contactMode', profile.contact_mode,
        'parentOrganizationId', profile.parent_organization_id,
        'updatedAt', profile.updated_at
      ) order by profile.display_name, profile.organization_id)
      from public.organization_network_directory_profiles profile
      where private.organization_network_can_discover(profile.organization_id)
    ), '[]'::jsonb),
    'permissions', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', permission.id,
        'networkRecordId', permission.network_record_id,
        'grantorOrganizationId', permission.grantor_organization_id,
        'granteeOrganizationId', permission.grantee_organization_id,
        'capability', permission.capability,
        'status', permission.status,
        'updatedAt', coalesce(permission.revoked_at, permission.granted_at)
      ) order by permission.capability, permission.granted_at desc)
      from public.organization_network_permission_grants permission
      where permission.grantor_organization_id = organization
        or permission.grantee_organization_id = organization
    ), '[]'::jsonb) else '[]'::jsonb end,
    'invitations', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', participant.record_id,
        'title', item.title,
        'kind', item.kind,
        'role', participant.role,
        'invitedAt', participant.created_at
      ) order by participant.created_at desc, participant.id desc)
      from public.organization_coordination_organization_participants participant
      join public.organization_coordination_records item
        on item.id = participant.record_id
      where participant.organization_id = organization
        and participant.status = 'invited'
    ), '[]'::jsonb) else '[]'::jsonb end,
    'badges', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'missionId', badge.mission_id,
        'alias', badge.privacy_alias,
        'badge', badge.badge_key,
        'awardedAt', badge.awarded_at
      ) order by badge.awarded_at desc, badge.badge_key)
      from public.organization_mission_badges badge
      where private.organization_coordination_can_read(badge.mission_id)
    ), '[]'::jsonb),
    'recentActivity', coalesce((
      select pg_catalog.jsonb_agg(activity.item order by activity.created_at desc)
      from (
        select event.created_at,
          pg_catalog.jsonb_build_object(
            'recordId', event.record_id,
            'type', event.event_type,
            'fromStatus', event.from_status,
            'toStatus', event.to_status,
            'pointsDelta', event.points_delta,
            'createdAt', event.created_at
          ) as item
        from public.organization_coordination_events event
        where private.organization_coordination_can_read(event.record_id)
        order by event.created_at desc, event.id desc limit 100
      ) activity
    ), '[]'::jsonb),
    'organizationParticipants', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', participant.record_id,
        'organizationId', participant.organization_id,
        'role', participant.role,
        'status', participant.status,
        'updatedAt', participant.updated_at
      ) order by participant.updated_at desc, participant.id desc)
      from public.organization_coordination_organization_participants participant
      where private.organization_coordination_can_read(participant.record_id)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'userParticipants', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'recordId', participant.record_id,
        'alias', participant.privacy_alias,
        'role', participant.role,
        'status', participant.status,
        'points', participant.points,
        'self', participant.user_id = caller
      ) order by participant.updated_at desc, participant.id desc)
      from public.organization_coordination_user_participants participant
      where private.organization_coordination_can_read(participant.record_id)
        and (staff or participant.user_id = caller)
    ), '[]'::jsonb),
    'mergeMatches', case when merger_staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', review.id, 'planId', review.plan_id,
        'sourceUserId', review.source_user_id,
        'targetUserId', review.target_user_id,
        'decision', review.decision, 'reviewedAt', review.reviewed_at
      ) order by review.created_at, review.id)
      from public.organization_merge_match_reviews review
      where private.organization_coordination_can_read(review.plan_id)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mergeJobs', case when merger_staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', job.id, 'planId', job.plan_id,
        'sourceOrganizationId', job.source_organization_id,
        'targetOrganizationId', job.target_organization_id,
        'status', job.status,
        'approvedMatchCount', job.approved_match_count,
        'requestedAt', job.requested_at,
        'completedAt', job.completed_at
      ) order by job.requested_at desc, job.id desc)
      from public.organization_merge_jobs job
      where job.source_organization_id = organization
        or job.target_organization_id = organization
    ), '[]'::jsonb) else '[]'::jsonb end,
    'pageAttachments', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', attachment.id, 'pageId', attachment.page_id,
        'documentId', attachment.chapter_document_id,
        'label', attachment.label, 'attachedAt', attachment.attached_at
      ) order by attachment.attached_at, attachment.id)
      from public.organization_coordination_page_attachments attachment
      where private.organization_coordination_can_read(attachment.page_id)
    ), '[]'::jsonb),
    'mobilizationProgress', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'campaignId', campaign.id,
        'title', campaign.title,
        'totalOutreach', campaign.total_outreach,
        'reached', campaign.reached,
        'committed', campaign.committed,
        'attended', campaign.attended
      ) order by campaign.title, campaign.id)
      from (
        select record.id, record.title,
          pg_catalog.count(outreach.id)::integer as total_outreach,
          pg_catalog.count(outreach.id) filter (where outreach.disposition = 'reached')::integer as reached,
          pg_catalog.count(outreach.id) filter (where outreach.disposition = 'committed')::integer as committed,
          pg_catalog.count(outreach.id) filter (where outreach.disposition = 'attended')::integer as attended
        from public.organization_coordination_records record
        left join public.organization_coordination_outreach_events outreach
          on outreach.campaign_id = record.id
        where record.organization_id = organization
          and record.kind = 'mobilization_campaign'
        group by record.id, record.title
      ) campaign
    ), '[]'::jsonb) else '[]'::jsonb end
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_organization_coalition_decisions()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_member_organization();
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if organization is null or not private.organization_coordination_is_staff(organization) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', decision.id,
      'campaignId', decision.campaign_id,
      'subjectRecordId', decision.subject_record_id,
      'title', decision.title,
      'rationale', decision.rationale,
      'action', decision.action,
      'status', decision.status,
      'requiredApprovals', decision.required_approvals,
      'approvals', (
        select pg_catalog.count(*)::integer
        from public.organization_coalition_decision_votes vote
        where vote.decision_id = decision.id and vote.vote = 'approve'
      ),
      'rejections', (
        select pg_catalog.count(*)::integer
        from public.organization_coalition_decision_votes vote
        where vote.decision_id = decision.id and vote.vote = 'reject'
      ),
      'myVote', (
        select vote.vote
        from public.organization_coalition_decision_votes vote
        where vote.decision_id = decision.id
          and vote.organization_id = organization
        limit 1
      ),
      'createdAt', decision.created_at,
      'resolvedAt', decision.resolved_at
    ) order by decision.created_at desc, decision.id desc)
    from public.organization_coalition_decisions decision
    where private.organization_coordination_can_read(decision.campaign_id)
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_organization_coordination_records(p_before_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_member_organization();
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  staff boolean;
  payload jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
     or not private.is_organization_member(organization) then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  if not private.organization_is_union(organization) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if (p_before_updated_at is null) <> (p_before_id is null) then
    raise exception 'complete coordination cursor required' using errcode = '22023';
  end if;
  staff := private.organization_coordination_is_staff(organization);

  with candidates as materialized (
    select record.*
    from public.organization_coordination_records record
    where private.organization_coordination_can_read(record.id)
      and (
        p_before_updated_at is null
        or (record.updated_at, record.id) < (p_before_updated_at, p_before_id)
      )
    order by record.updated_at desc, record.id desc
    limit page_limit + 1
  ), page as (
    select * from candidates
    order by updated_at desc, id desc
    limit page_limit
  )
  select pg_catalog.jsonb_build_object(
    'records', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', record.id, 'kind', record.kind,
        'title', record.title, 'summary', record.summary,
        'status', record.status, 'visibility', record.visibility,
        'organizationId', record.organization_id,
        'partnerOrganizationId', record.partner_organization_id,
        'chapterId', record.chapter_id, 'parentId', record.parent_id,
        'config', case when staff or record.visibility <> 'staff'
          then record.config else '{}'::jsonb end,
        'completedByCaller', exists (
          select 1
          from public.organization_coordination_events event
          where event.record_id = record.id
            and event.actor_user_id = caller
            and event.event_type = 'complete_objective'
        ),
        'createdAt', record.created_at, 'updatedAt', record.updated_at
      ) order by record.updated_at desc, record.id desc)
      from page record
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from candidates) > page_limit
      then (select pg_catalog.jsonb_build_object(
        'updatedAt', record.updated_at, 'id', record.id
      ) from page record order by record.updated_at, record.id limit 1)
      else null end
  ) into payload;

  return payload;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_open_intake_reports(p_expected_chapter_id text, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  if auth.uid() is null or not private.mfa_satisfied()
    or private.current_member_chapter() is distinct from p_expected_chapter_id
    or not private.case_intake_active(auth.uid(),p_expected_chapter_id)
    or not ('steward'=any(private.intake_owner_roles(auth.uid(),p_expected_chapter_id))) then
    raise exception 'intake unavailable' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid limit' using errcode='22023'; end if;
  return (with eligible as (
    select r.id,r.category,r.title,r.status,r.created_at,row_number() over(order by r.created_at desc,r.id desc) n
    from public.member_intake_reports r where r.chapter_id=p_expected_chapter_id
      and r.status in ('new','triaged','in_progress') and r.case_id is null and r.task_id is null and r.thread_id is null
      and private.steward_intake_report_covers(auth.uid(),r.reporter_id,r.chapter_id)
    order by r.created_at desc,r.id desc limit p_limit+1
  ) select jsonb_build_object('has_more',count(*)>p_limit,'reports',coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'category',category,'title',title,'status',status,'createdAt',created_at) order by n)
      filter(where n<=p_limit),'[]'::jsonb)) from eligible);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_intake_triage_owners()
 RETURNS TABLE(user_id uuid, full_name text, initials text)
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
  if not public.member_has_role(array['steward', 'coordinator']) then
    raise exception 'intake staff role required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p
  where p.id = caller;

  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '42501';
  end if;

  return query
  -- The intake desk shares only these identity fields for eligible staff of
  -- its own chapter, even when they have another workspace open.
  select p.id, p.full_name, p.initials
  from public.member_chapter_memberships membership
  join public.member_profiles p on p.id = membership.user_id
  where membership.chapter_id = caller_chapter
    and membership.status = 'active' and membership.revoked_at is null
    and pg_catalog.cardinality(private.intake_owner_roles(p.id, caller_chapter)) > 0
    -- #12339: a unit-limited steward sees only eligible staff in their units.
    and private.intake_owner_in_actor_scope(caller, p.id, caller_chapter)
  order by p.full_name, p.id;
end
$function$;

CREATE OR REPLACE FUNCTION private.chapter_records_member_permissions(p_chapter text, p_targets uuid[])
 RETURNS TABLE(user_id uuid, allowed boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with chapter_roles as materialized (
    select r.role,
      (private.member_has_chapter_staff_grant(p_chapter, array[r.role])
        or private.chapter_organization_role_allowed(p_chapter,array[r.role])) as broad
    from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) r(role)
  )
  select p_target as user_id, p_target is not null and (select private.mfa_satisfied())
    and (
      ((p_target is not null
    and (select private.mfa_satisfied())
    and exists (
      select 1 from chapter_roles requested
      -- Keep the chapter gate ahead of the per-target check. Ordinary AND
      -- lets the planner try staff_can_see_user for roles that cannot qualify.
      where case
        when requested.broad or (
          requested.role = 'steward'
          and private.organization_steward_scope_allows((select auth.uid()), p_chapter, p_target)
        ) then public.staff_can_see_user(p_target, requested.role)
        else false
      end
    ))
        and private.unit_staff_member_capability_allows(p_chapter, p_target, 'records'))
      or exists (
        select 1 from private.chapter_role_capabilities capability
        left join private.chapter_role_settings setting
          on setting.chapter_id = p_chapter and setting.role = capability.role
         and setting.capability = capability.capability
        where capability.capability = 'records' and coalesce(setting.enabled, true)
          and private.actor_role_covers_member(
            (select auth.uid()), p_chapter, capability.role, p_target, false)
          -- Coverage that comes only through units whose settings turn
          -- records off for this role does not count (#7667).
          and (not exists (select 1 from private.steward_assignment_scopes((select auth.uid()), p_chapter) scope
                where scope.role = capability.role and scope.unit_id is not null and not scope.legacy_chapter_coverage
                  and not private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records'))
            or exists (select 1 from private.steward_assignment_scopes((select auth.uid()), p_chapter) scope
                where scope.role = capability.role and not scope.legacy_chapter_coverage
                  and ((scope.unit_id is null and exists (select 1 from private.chapter_committees committee
                      join private.chapter_committee_members m on m.committee_id = committee.id and m.chapter_id = committee.chapter_id
                      where committee.id = scope.committee_id and committee.chapter_id = p_chapter and m.user_id = p_target
                        -- Read the committee window on the chapter's calendar.
                        and committee.starts_on <= (select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on >= (select private.chapter_local_day(p_chapter)))))
                    or (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_target)
                      and private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records')))))
      )
    )
  from pg_catalog.unnest(p_targets) targets(p_target);
$function$;

CREATE OR REPLACE FUNCTION private.cw_event_candidate_ok(p_user uuid, p_event_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_user is not null and exists (
    select 1
    from public.member_events e
    where e.id = p_event_id
      and private.actor_has_chapter_staff_role(p_user, e.chapter_id)
      and private.member_can_access_event_scope_for_user(
        p_user, e.chapter_id, e.is_public, e.is_public_across_agencies)
      and exists (
        select 1 from public.member_profiles t
        where t.chapter_id = e.chapter_id and t.id <> p_user
          and private.staff_actor_can_see_user(p_user, t.id)
        limit 1)
  );
$function$;

CREATE OR REPLACE FUNCTION private.workload_rebalancing(p_chapter text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with chapter_scope as materialized (
    select c.organization_id, private.caller_unit_limited_in_chapter(p_chapter) as unit_limited
    from public.chapters c
    where c.id = p_chapter
  ), steward_roster as materialized (
    select distinct p.id as steward_id, p.full_name
    from public.member_profiles p
    cross join chapter_scope
    where p.chapter_id = p_chapter
      -- A steward limited to some units sees itself, the chapter-wide and
      -- organization-wide stewards and the stewards whose unit or committee
      -- scope overlaps its own. An
      -- organization-wide staff grant wins over a unit scope left from before
      -- it was granted.
      and (not chapter_scope.unit_limited
        or p.id = (select auth.uid())
        or exists (
          select 1 from public.organization_role_grants broad
          join public.organization_memberships membership
            on membership.user_id = broad.user_id and membership.organization_id = broad.organization_id
           and membership.status = 'active'
          where broad.user_id = p.id and broad.organization_id = chapter_scope.organization_id
            and broad.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp']))
        -- #9043: a chapter-wide staff grant in this chapter (a role row with no
        -- unit or committee scope for that role, as
        -- private.member_has_chapter_role reads it) wins over a unit steward
        -- scope too.
        or exists (
          select 1 from private.effective_chapter_roles chapter_grant
          join public.member_chapter_memberships chapter_membership
            on chapter_membership.user_id = chapter_grant.user_id
           and chapter_membership.chapter_id = chapter_grant.chapter_id
           and chapter_membership.status = 'active'
          where chapter_grant.user_id = p.id and chapter_grant.chapter_id = p_chapter
            and chapter_grant.role = any(array['steward', 'coordinator', 'advisor', 'admin', 'vp'])
            and not exists (
              select 1 from private.effective_chapter_scopes grant_scope
              where grant_scope.user_id = chapter_grant.user_id
                and grant_scope.chapter_id = chapter_grant.chapter_id
                and grant_scope.role = chapter_grant.role))
        or not exists (
          select 1 from private.effective_chapter_scopes steward_scope
          where steward_scope.user_id = p.id and steward_scope.chapter_id = p_chapter
            and steward_scope.role = 'steward')
        or exists (
          select 1 from private.effective_chapter_scopes steward_scope
          join private.effective_chapter_scopes caller_scope
            on caller_scope.user_id = (select auth.uid()) and caller_scope.chapter_id = p_chapter
           and (steward_scope.unit_id = caller_scope.unit_id or steward_scope.committee_id = caller_scope.committee_id)
          where steward_scope.user_id = p.id and steward_scope.chapter_id = p_chapter
            and steward_scope.role = 'steward'))
      and (
        (
          chapter_scope.organization_id is not null
          and private.organization_member_roles(
            p.id,
            chapter_scope.organization_id,
            p_chapter
          ) ? 'steward'
        )
        or (
          chapter_scope.organization_id is null
          and exists (
            select 1
            from public.member_roles legacy_role
            where legacy_role.user_id = p.id
              and legacy_role.role = 'steward'
              and (legacy_role.chapter_id is null or legacy_role.chapter_id = p_chapter)
          )
        )
      )
    order by p.full_name, p.id
    limit 50
  ), counts as (
    select s.steward_id, s.full_name,
      pg_catalog.count(c.id)::integer as active,
      pg_catalog.count(c.id) filter (
        where c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 6)::integer as due_soon,
      pg_catalog.count(c.id) filter (where c.deadline < private.local_day(c.time_zone, pg_catalog.now()))::integer as overdue
    from steward_roster s
    left join public.member_cases c on c.steward_user_id = s.steward_id
      and c.status = 'active' and c.learning_undone_at is null
      and not private.organization_is_platform(c.organization_id)
      and exists (
        select 1 from public.member_profiles owner
        where owner.id = c.user_id and coalesce(c.chapter_id, owner.chapter_id) = p_chapter)
      -- and counts only the cases of members it may see.
      and (not (select scope.unit_limited from chapter_scope scope) or private.caller_may_see_member(c.user_id))
    group by s.steward_id, s.full_name
  ), mean as (
    select coalesce(pg_catalog.avg(active), 0) as avg_active from counts
  ), ranked_high as (
    select c.*, pg_catalog.row_number() over (order by active desc, overdue desc, steward_id) as rn
    from counts c, mean m where c.active >= pg_catalog.ceil(m.avg_active)::integer + 2
  ), ranked_low as (
    select c.*, pg_catalog.row_number() over (order by active asc, overdue asc, steward_id) as rn
    from counts c, mean m where c.active <= greatest(pg_catalog.floor(m.avg_active)::integer - 1, 0)
  ), suggestions as (
    select h.steward_id as from_id, h.full_name as from_name,
      l.steward_id as to_id, l.full_name as to_name,
      least(greatest((h.active - l.active) / 2, 1), 10)::integer as review_count,
      h.active as from_active, l.active as to_active
    from ranked_high h join ranked_low l using (rn)
    where h.steward_id <> l.steward_id
    order by h.active desc, l.active asc, h.steward_id, l.steward_id
    limit 10
  )
  select pg_catalog.jsonb_build_object(
    'stewards', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', c.steward_id, 'name', c.full_name, 'activeCases', c.active,
      'dueSoon', c.due_soon, 'overdue', c.overdue) order by c.full_name, c.steward_id) from counts c), '[]'::jsonb),
    'suggestions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'fromUserId', s.from_id, 'fromName', s.from_name,
      'toUserId', s.to_id, 'toName', s.to_name,
      'reviewCount', s.review_count, 'fromActiveCases', s.from_active,
      'toActiveCases', s.to_active) order by s.from_active desc, s.from_id) from suggestions s), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_task_assignees()
 RETURNS TABLE(user_id uuid, full_name text, initials text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  unit_limited boolean;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select p.chapter_id
    into caller_chapter
  from public.member_profiles p
  where p.id = caller;

  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '42501';
  end if;

  unit_limited := private.caller_unit_limited_in_chapter(caller_chapter);

  return query
  select p.id, p.full_name, p.initials
  from public.member_profiles p
  where p.chapter_id = caller_chapter
    -- A steward limited to some units lists only the members it may see.
    and (not unit_limited or private.caller_may_see_member(p.id))
  order by p.full_name, p.id;
end
$function$;

CREATE OR REPLACE FUNCTION public.list_share_case_destinations(p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, user_id uuid, reference text, title text, status text, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
declare
  v_actor uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit,100),1),100);
begin
  if v_actor is null then return; end if;
  return query
  with actor_scope as materialized (
    select
      -- mfa_assurance, the RESTRICTIVE policy both case tables carry. It ANDs
      -- over every permissive branch, so it gates the whole `visible` CTE.
      (select private.mfa_satisfied()) as mfa_satisfied,
      -- member_cases_select_steward's second conjunct.
      public.member_has_role(array['steward']) as steward_hat,
      -- public.staff_can_see_user(user_id, 'coordinator') as a set of chapters.
      array(select private.staff_visible_chapter_scope('coordinator')) as coordinator_chapters,
      -- private.has_organization_role(organization_id, array['advisor','admin','vp'])
      -- is false unless organization_id is this organization, so the grant test
      -- is a constant and the per-row test is a column comparison.
      (select private.current_mobile_staff_organization()) as staff_organization,
      coalesce((select private.has_organization_role(
        (select private.current_mobile_staff_organization()),
        array['advisor','admin','vp'])), false) as organization_officer,
      -- private.casework_actor_has_active_grant(id), as the set it tests.
      array(
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = v_actor
          and g.revoked_at is null
      ) as granted_cases
  ),
  staff_visible as (
    select c.id
    from public.member_profiles case_owner
    join (select access_row.* from public.member_cases access_row where (private.chapter_case_readable(access_row))) c on c.user_id = case_owner.id
    where (select s.coordinator_chapters from actor_scope s) <> '{}'::text[]
      and case_owner.chapter_id = any((select s.coordinator_chapters from actor_scope s)::text[])
      and (
        not c.is_restricted or c.coordinator_user_id = v_actor
        or (c.organization_id is not null
          and c.organization_id = (select s.staff_organization from actor_scope s)
          and (select s.organization_officer from actor_scope s))
        or c.id = any((select s.granted_cases from actor_scope s)::uuid[])
      )
  ), visible_ids as (
    select c.id from (select access_row.* from public.member_cases access_row where (private.chapter_case_readable(access_row))) c where private.chapter_case_readable(c)
    union
    select c.id from (select access_row.* from public.member_cases access_row where (private.chapter_case_readable(access_row))) c where c.user_id = v_actor
    union
    select c.id from (select access_row.* from public.member_cases access_row where (private.chapter_case_readable(access_row))) c
      where c.steward_user_id = v_actor and (select s.steward_hat from actor_scope s)
    union
    select s.id from staff_visible s
  )
  select c.id, c.user_id, c.reference, private.case_row_title(c.id), c.status, c.updated_at
  from visible_ids v join (select access_row.* from public.member_cases access_row where (private.chapter_case_readable(access_row))) c on c.id = v.id
  where (select s.mfa_satisfied from actor_scope s)
  order by c.updated_at desc, c.id
  limit v_limit;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_list_ulp_deadlines(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.mi1_require_selected_organization();
begin
  perform private.casework_require_mfa();
  return coalesce((
    select pg_catalog.jsonb_agg(row_data order by deadline, flag_id)
    from (
      select case when f.safety_deadline >= private.local_day(f.time_zone) and f.safety_deadline < f.ulp_deadline
          then f.safety_deadline else f.ulp_deadline end as deadline,
        f.id as flag_id,
        pg_catalog.jsonb_build_object(
          'flagId', f.id,
          'caseId', c.id,
          'timeZone', f.time_zone,
          'reference', c.reference,
          'title', private.case_row_title(c.id),
          'topicShown', private.case_row_topic_shown(c.id),
          'caseType', c.case_type,
          'step', c.step,
          'source', f.source,
          'status', f.status,
          'incidentOn', f.incident_on,
          'ulpDeadline', f.ulp_deadline,
          'daysLeft', f.ulp_deadline - private.local_day(f.time_zone),
          'warningDays', t.warning_days,
          'criticalDays', t.critical_days,
          'protectedActivityCategory', f.protected_activity_category,
          'safetyDeadline', f.safety_deadline,
          'safetyRoute', private.casework_safety_retaliation_route(f.organization_id)) as row_data
      from public.casework_retaliation_flags f
      join public.member_cases c on c.id = f.case_id
      cross join lateral private.casework_ulp_thresholds(f.organization_id) t
      where f.status in ('open', 'confirmed')
        and (c.status <> 'resolved'
          or greatest(f.ulp_deadline, f.safety_deadline) >= private.local_day(f.time_zone))
        and f.organization_id = org
        and private.casework_staff_can_read(f.case_id)
        and private.organization_feature_enabled(f.organization_id, 'features.casework.ulp_deadline')
        -- REQ-UNIONGROUND-SHUT-OFF-AND-LEGAL-THREAT-RESPONSE-20261214 (#14374):
        -- keep both case_type and member_report flags stored so the earliest
        -- clock survives later or withdrawn reports, while emitting one row per
        -- case (the earliest active clock) when both coexist.
        and not (
          f.source = 'case_type'
          and f.safety_deadline is null
          and exists (
            select 1 from public.casework_retaliation_flags m
            where m.case_id = f.case_id
              and m.source = 'member_report'
              and m.status in ('open', 'confirmed')
              and m.ulp_deadline <= f.ulp_deadline
          )
        )
        and not (
          f.source = 'member_report'
          and f.safety_deadline is null
          and exists (
            select 1 from public.casework_retaliation_flags ct
            where ct.case_id = f.case_id
              and ct.source = 'case_type'
              and ct.status in ('open', 'confirmed')
              and ct.ulp_deadline < f.ulp_deadline
          )
        )
      order by case when f.safety_deadline >= private.local_day(f.time_zone) and f.safety_deadline < f.ulp_deadline
          then f.safety_deadline else f.ulp_deadline end, f.id
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) rows
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_dashboard_open_case_tiles()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lookahead integer;
begin
  perform private.casework_dashboard_require_staff();
  lookahead := private.organization_limit(private.current_member_organization(), 'limits.casework.deadline_lookahead_days');

  return (
    with scoped as materialized (
      select * from private.casework_dashboard_open_cases()
    ),
    deadline_inputs as materialized (
      select (detail.case_row).id, (detail.case_row).deadline, (detail.case_row).time_zone
      from scoped
      -- Resolve only this already scoped ID; id is the member_cases primary key.
      cross join lateral (
        select c as case_row
        from public.member_cases c
        where c.id = scoped.case_id
        limit 1
      ) detail
      -- Check the narrower raw visibility before any next-deadline lookup.
      where private.chapter_case_readable(detail.case_row)
    ),
    next_deadlines as materialized (
      select c.id as case_id, next_deadline.due_on, next_deadline.days,
             coalesce(next_deadline.deadline_kind, 'case') as kind
      from deadline_inputs c
      cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
    ),
    steps as (
      select scoped.step_name as step, pg_catalog.count(*) as case_count
      from scoped
      group by scoped.step_name
    ),
    due_soon as (
      select d.days as days_out, pg_catalog.count(*) as deadline_count,
             pg_catalog.count(distinct d.case_id) as case_count
      from next_deadlines d
      where d.days >= 0 and d.days < lookahead
      group by d.days
    ),
    overdue as (
      select d.kind, pg_catalog.count(*) as deadline_count,
             pg_catalog.count(distinct d.case_id) as case_count,
             (pg_catalog.min(d.due_on) + time '12:00') at time zone 'UTC' as oldest_due_at,
             pg_catalog.min(d.due_on) as oldest_due_on
      from next_deadlines d
      where d.days < 0
      group by d.kind
    ),
    assignees as (
      select 'steward'::text as assignee_role, scoped.steward_id as assignee_user_id,
             scoped.steward_label as assignee_name, pg_catalog.count(*) as case_count
      from scoped
      where scoped.steward_id is not null
      group by scoped.steward_id, scoped.steward_label
      union all
      select 'coordinator'::text, scoped.coordinator_id, scoped.coordinator_label, pg_catalog.count(*)
      from scoped
      where scoped.coordinator_id is not null
      group by scoped.coordinator_id, scoped.coordinator_label
      union all
      select 'unassigned'::text, null::uuid, null::text, pg_catalog.count(*)
      from scoped
      where scoped.steward_id is null and scoped.coordinator_id is null
      having pg_catalog.count(*) > 0
    )
    select pg_catalog.jsonb_build_object(
      'by_step', (select coalesce(pg_catalog.jsonb_agg(s order by s.case_count desc, s.step asc), '[]'::jsonb) from steps s),
      'due_soon', (select coalesce(pg_catalog.jsonb_agg(d order by d.days_out), '[]'::jsonb) from due_soon d),
      'overdue', (select coalesce(pg_catalog.jsonb_agg(o order by o.deadline_count desc, o.kind asc), '[]'::jsonb) from overdue o),
      'by_assignee', (select coalesce(pg_catalog.jsonb_agg(a order by a.case_count desc, a.assignee_role asc,
        a.assignee_name asc nulls last), '[]'::jsonb) from assignees a)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_dashboard_deadline_cases(p_bucket text, p_kind text, p_after uuid)
 RETURNS TABLE(case_id uuid, reference text, due_on date, deadline_kind text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lookahead integer;
begin
  perform private.casework_dashboard_require_staff();
  if p_bucket is null or p_bucket not in ('due', 'overdue')
     or (p_kind is not null and (p_bucket <> 'overdue'
       or p_kind not in ('case', 'filing', 'response', 'hearing', 'appeal', 'follow_up', 'procedure'))) then
    raise exception 'invalid dashboard deadline filter' using errcode = '22023';
  end if;
  lookahead := private.organization_limit(private.current_member_organization(), 'limits.casework.deadline_lookahead_days');
  return query
  select c.id, c.reference::text, next_deadline.due_on, coalesce(next_deadline.deadline_kind, 'case')
    from private.casework_dashboard_open_cases() visible
    join public.member_cases c on c.id = visible.case_id
    cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
   where private.chapter_case_readable(c)
     and (p_after is null or c.id > p_after)
     and (
       (p_bucket = 'due' and next_deadline.days >= 0 and next_deadline.days < lookahead)
       or (p_bucket = 'overdue' and next_deadline.days < 0
         and (p_kind is null or coalesce(next_deadline.deadline_kind, 'case') = p_kind))
     )
   order by c.id
   limit 51;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_dashboard_deadlines_due_soon()
 RETURNS TABLE(days_out integer, deadline_count bigint, case_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  lookahead integer;
begin
  perform private.casework_dashboard_require_staff();
  lookahead := private.organization_limit(private.current_member_organization(), 'limits.casework.deadline_lookahead_days');
  return query
  with scoped as (
    select visible.case_id, next_deadline.days
    from private.casework_dashboard_open_cases() visible
    join public.member_cases c
      on c.id = visible.case_id
    cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
    where private.chapter_case_readable(c)
      and next_deadline.days >= 0
      and next_deadline.days < lookahead
  )
  select
    scoped.days as bucket,
    pg_catalog.count(*),
    pg_catalog.count(distinct scoped.case_id)
  from scoped
  group by bucket
  order by bucket;
end;
$function$;

CREATE OR REPLACE FUNCTION private.casework_dashboard_next_overdue()
 RETURNS TABLE(kind text, deadline_count bigint, case_count bigint, oldest_due_on date, oldest_days_overdue integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select
    coalesce(next_deadline.deadline_kind, 'case') as deadline_kind,
    pg_catalog.count(*),
    pg_catalog.count(distinct visible.case_id),
    pg_catalog.min(next_deadline.due_on),
    pg_catalog.max(-next_deadline.days)
  from private.casework_dashboard_open_cases() visible
  join public.member_cases c
    on c.id = visible.case_id
  cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
  where private.chapter_case_readable(c)
    and next_deadline.days < 0
  group by 1
  order by pg_catalog.count(*) desc, 1 asc;
$function$;

CREATE OR REPLACE FUNCTION private.casework_dashboard_open_cases()
 RETURNS TABLE(case_id uuid, step_name text, steward_id uuid, steward_label text, coordinator_id uuid, coordinator_label text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as materialized (
    select auth.uid() as user_id, private.current_member_organization() as organization_id,
           private.current_member_chapter() as chapter_id
  ),
  candidates as materialized (
    -- The two disjoint arms use the chapter key and explicit grant IDs.
    -- Put them before the existing, more expensive per-case read checks.
    select c.id, c.step, c.steward_user_id, c.steward_name, c.coordinator_user_id,
           c.coordinator_name, c.user_id, c.organization_id, false as grant_only
    from caller
    join public.member_cases c on c.organization_id = caller.organization_id
                             and c.chapter_id = caller.chapter_id
    where c.status = 'active'
    union all
    select c.id, c.step, c.steward_user_id, c.steward_name, c.coordinator_user_id,
           c.coordinator_name, c.user_id, c.organization_id, true as grant_only
    from caller
    cross join lateral (
      select distinct g.case_id
      from public.casework_access_grants g
      where g.grantee_user_id = caller.user_id and g.revoked_at is null
    ) grants
    join public.member_cases c on c.id = grants.case_id
    where c.status = 'active'
      and c.organization_id is not null
      and c.chapter_id is not null
      and (c.organization_id = caller.organization_id and c.chapter_id = caller.chapter_id) is not true
  )
  select c.id, c.step, c.steward_user_id, c.steward_name, c.coordinator_user_id, c.coordinator_name
  from candidates c
  where (not c.grant_only or public.staff_can_see_user(c.user_id, 'coordinator'))
    and private.casework_staff_can_read(c.id)
    and not private.organization_is_platform(c.organization_id);
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_bid_window_bids(p_window_id uuid, p_offset integer DEFAULT 0, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  target private.chapter_bid_windows%rowtype;
  cap integer := greatest(1, least(coalesce(p_limit, 100), 500));
  -- No upper bound on the offset: every bid of a window stays reachable
  -- (gate r2s3). nextOffset is computed only below the total, so it cannot
  -- overflow.
  skip integer := greatest(0, coalesce(p_offset, 0));
  total integer;
  page jsonb;
  permitted_member_ids uuid[];
begin
  select * into target from private.chapter_bid_windows w where w.id = p_window_id;
  if not found or not private.seniority_staff_can_manage(target.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(member.user_id),'{}'::uuid[]) into permitted_member_ids
  from (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = target.chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(target.chapter_id)
      and (
        private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(target.chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),target.chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(target.chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(target.chapter_id, array['coordinator'])
) member;

  select pg_catalog.count(*)::integer into total from private.chapter_bid_entries counted where counted.window_id = target.id and counted.user_id = any(permitted_member_ids);

  -- The order and fields of list_chapter_bid_windows' first 500, so page
  -- offset 500 continues exactly where that list stops.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'name', coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member'),
      'choice', b.choice,
      'award', b.award,
      'awardedAt', b.awarded_at,
      'seniorityDate', b.seniority_date,
      'classification', b.classification,
      'awardReason', b.award_reason,
      'postedAward', b.posted_award,
      'correctedAt', b.award_corrected_at,
      'passedOver', private.chapter_bid_passed_over_count(b.id, b.award)
    ) order by b.seniority_date nulls last, b.entry_id nulls last, b.recorded_at, b.id), '[]'::jsonb)
  into page
  from (
    select x.*, entry.seniority_date, entry.classification, entry.id as entry_id
    from private.chapter_bid_entries x
    left join private.chapter_seniority_entries entry on entry.chapter_id = target.chapter_id and entry.user_id = x.user_id and entry.archived_at is null
    where x.window_id = target.id and x.user_id = any(permitted_member_ids)
    order by entry.seniority_date nulls last, entry.id nulls last, x.recorded_at, x.id
    limit cap offset skip
  ) b
  left join public.member_profiles profile on profile.id = b.user_id;

  return pg_catalog.jsonb_build_object(
    'windowId', target.id,
    'total', total,
    'nextOffset', case when skip::bigint + cap < total then skip + cap end,
    'bids', page
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_bid_windows(p_chapter_id text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  cap integer := greatest(1, least(coalesce(p_limit, 20), 50));
  skip integer := greatest(0, least(coalesce(p_offset, 0), 10000));
  total integer;
  result jsonb;
  permitted_member_ids uuid[];
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(member.user_id),'{}'::uuid[]) into permitted_member_ids
  from (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
) member;

  select pg_catalog.count(*)::integer into total from private.chapter_bid_windows w where w.chapter_id = p_chapter_id;

  select pg_catalog.jsonb_build_object(
    'total', total,
    'nextOffset', case when skip + cap < total then skip + cap end,
    'windows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', w.id,
      'subject', w.subject,
      'opensAt', w.opens_at,
      'closesAt', w.closes_at,
      'status', w.status,
      'postedAt', w.posted_at,
      'bidCount', (select pg_catalog.count(*)::integer from private.chapter_bid_entries counted where counted.window_id = w.id and counted.user_id = any(permitted_member_ids)),
      -- The 500 most senior bids beside each bidder's place on the seniority
      -- list (a bidder with no entry sorts last); bidCount says how many there are.
      'bids', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', b.id,
          'userId', b.user_id,
          'name', coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member'),
          'choice', b.choice,
          'award', b.award,
          'awardedAt', b.awarded_at,
          'seniorityDate', b.seniority_date,
          'classification', b.classification,
          'awardReason', b.award_reason,
          'postedAward', b.posted_award,
          'correctedAt', b.award_corrected_at,
          'passedOver', private.chapter_bid_passed_over_count(b.id, b.award)
        ) order by b.seniority_date nulls last, b.entry_id nulls last, b.recorded_at, b.id)
        from (
          select x.*, entry.seniority_date, entry.classification, entry.id as entry_id
          from private.chapter_bid_entries x
          left join private.chapter_seniority_entries entry on entry.chapter_id = w.chapter_id and entry.user_id = x.user_id and entry.archived_at is null
          where x.window_id = w.id and x.user_id = any(permitted_member_ids)
          order by entry.seniority_date nulls last, entry.id nulls last, x.recorded_at, x.id
          limit 500
        ) b
        left join public.member_profiles profile on profile.id = b.user_id
      ), '[]'::jsonb)
    ) order by w.closes_at desc, w.id), '[]'::jsonb)
  ) into result
  from (
    select * from private.chapter_bid_windows page
    where page.chapter_id = p_chapter_id
    order by page.closes_at desc, page.id
    limit cap offset skip
  ) w;
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_chapter_seniority(p_chapter_id text, p_rows jsonb, p_apply boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if p_apply is true and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  result jsonb;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'between 1 and 500 rows are required' using errcode = '22023', detail = 'seniority_import_size';
  end if;

  with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
), source as (
    select item.ordinality::integer as row_number,
      pg_catalog.lower(pg_catalog.btrim(coalesce(item.value ->> 'email', ''))) as email,
      coalesce(item.value ->> 'seniorityDate', '') as raw_date,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'classification', '')), 120), '') as classification,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'tieBreakNote', '')), 300), '') as tie_break_note
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  ), dated as (
    select source.*, private.regional_import_date(source.raw_date, o.regional_date_order) as seniority_date
    from source
    join public.chapters c on c.id = p_chapter_id
    join public.organizations o on o.id = c.organization_id
  ), members as (
    -- Active members of this chapter of its organization, by sign-in email.
    select account.id, pg_catalog.lower(account.email) as email, profile.full_name
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    join auth.users account on account.id = membership.user_id
    join public.member_profiles profile on profile.id = membership.user_id
    where membership.chapter_id = p_chapter_id
      and membership.status = 'active'
      and account.id in (select user_id from permitted_members)
  ), matched as (
    select dated.*, members.id as user_id, members.full_name as name,
      pg_catalog.row_number() over (partition by members.id order by dated.row_number) as copy
    from dated
    left join members on members.email = dated.email and dated.email <> ''
  ), judged as (
    select matched.*,
      case
        when matched.seniority_date is null then 'invalid_date'
        when matched.user_id is null then 'no_member'
        when matched.copy > 1 then 'duplicate'
        when exists (select 1 from private.chapter_seniority_entries entry
          where entry.chapter_id = p_chapter_id and entry.user_id = matched.user_id
            and entry.archived_at is not null) then 'archived'
        else 'ready'
      end as outcome
    from matched
  ), saved as (
    insert into private.chapter_seniority_entries as e
      (organization_id, chapter_id, user_id, seniority_date, classification, tie_break_note)
    select chapter.organization_id, chapter.id, judged.user_id, judged.seniority_date, judged.classification, judged.tie_break_note
    from judged
    join public.chapters chapter on chapter.id = p_chapter_id
    where coalesce(p_apply, false) and judged.outcome = 'ready'
    on conflict (chapter_id, user_id) do update set
      seniority_date = excluded.seniority_date,
      classification = excluded.classification,
      tie_break_note = excluded.tie_break_note,
      updated_at = pg_catalog.now()
    where e.archived_at is null
    returning 1
  )
  select pg_catalog.jsonb_build_object(
    'applied', coalesce(p_apply, false),
    'saved', (select pg_catalog.count(*)::integer from saved),
    'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'row', judged.row_number,
      'outcome', judged.outcome,
      'userId', case when judged.outcome in ('ready', 'duplicate', 'archived') then judged.user_id end,
      'name', case when judged.outcome in ('ready', 'duplicate', 'archived') then judged.name end,
      'seniorityDate', judged.seniority_date,
      'classification', judged.classification
    ) order by judged.row_number) from judged), '[]'::jsonb)
  ) into result;
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_chapter_seniority_members(p_chapter_id text, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  needle text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 80 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  return coalesce((
    with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
)
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', found.user_id, 'name', found.name, 'listed', found.listed) order by found.name, found.user_id)
    from (
      select membership.user_id,
        coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member') as name,
        exists (select 1 from private.chapter_seniority_entries e
          where e.chapter_id = p_chapter_id and e.user_id = membership.user_id and e.archived_at is null) as listed
      from public.member_chapter_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      where membership.chapter_id = p_chapter_id
        and membership.status = 'active'
        and private.seniority_chapter_member(p_chapter_id, membership.user_id)
        and membership.user_id in (select user_id from permitted_members)
        and (needle = '' or pg_catalog.strpos(pg_catalog.lower(coalesce(profile.full_name, '')), needle) > 0)
      order by 2, 1
      limit 25
    ) found
  ), '[]'::jsonb);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_seniority(p_chapter_id text, p_after_date date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
  result jsonb;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_after_date is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;

  with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])

    union
    select retained.user_id from private.chapter_seniority_entries retained
    where retained.chapter_id=p_chapter_id and retained.archived_at is null
      and private.seniority_staff_can_manage(p_chapter_id)
      and (private.member_has_chapter_role(p_chapter_id,array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator']))
), page as materialized (
    select e.*, profile.full_name,
      (select pg_catalog.count(*) from private.chapter_seniority_entries earlier
        where earlier.chapter_id = e.chapter_id and earlier.archived_at is null
          and (earlier.seniority_date, earlier.id) < (e.seniority_date, e.id))::integer + 1 as position
    from private.chapter_seniority_entries e
    left join public.member_profiles profile on profile.id = e.user_id
    where e.chapter_id = p_chapter_id and e.archived_at is null
      and e.user_id in (select user_id from permitted_members)
      and (p_after_date is null or (e.seniority_date, e.id) > (p_after_date, p_after_id))
    order by e.seniority_date, e.id
    limit cap + 1
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id,
        'userId', p.user_id,
        'name', coalesce(nullif(pg_catalog.btrim(coalesce(p.full_name, '')), ''), 'Member'),
        'position', p.position,
        'seniorityDate', p.seniority_date,
        'classification', p.classification,
        'tieBreakNote', p.tie_break_note,
        'question', case when p.question_status is null then null else pg_catalog.jsonb_build_object(
          'status', p.question_status, 'note', p.question_note, 'askedAt', p.questioned_at,
          'answer', p.answer_note, 'answeredAt', p.answered_at) end
      ) order by p.seniority_date, p.id)
      from (select * from page order by seniority_date, id limit cap) p
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
      select pg_catalog.jsonb_build_object('afterDate', last_row.seniority_date, 'afterId', last_row.id)
      from (select seniority_date, id from page order by seniority_date, id offset cap - 1 limit 1) last_row
    ) end,
    'openQuestions', (select pg_catalog.count(*)::integer from private.chapter_seniority_entries q
      where q.chapter_id = p_chapter_id and q.archived_at is null and q.question_status = 'open'
        and q.user_id in (select user_id from permitted_members))
  ) into result;
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.chapter_officer_can_for_scope(p_chapter text, p_capability text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(((p_unit is null or (p_committee is null
      and exists(select 1 from private.chapter_units u where u.id=p_unit and u.chapter_id=p_chapter)))
    and (
      (private.chapter_officer_can(p_chapter,p_capability) and (
        p_unit is null or private.has_organization_role(private.current_member_organization(),array['admin'])
        or private.member_has_chapter_role(p_chapter,array['admin','vp'])
        or exists(select 1 from private.chapter_role_capabilities cap
          join private.effective_chapter_roles r on r.role=cap.role and r.chapter_id=p_chapter and r.user_id=auth.uid()
          where cap.capability=p_capability
            and private.effective_unit_settings(p_chapter,p_unit)->'capabilities'->(cap.role||':'||p_capability)='true'::jsonb
            and not exists(select 1 from private.steward_assignment_scopes(auth.uid(),p_chapter) s where s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role))))
      or (private.chapter_office_role_present(p_chapter,p_capability)
        and exists(select 1 from private.effective_chapter_scopes scope
          join private.chapter_role_capabilities cap on cap.role=scope.role and cap.capability=p_capability
          left join private.chapter_role_settings setting on setting.chapter_id=scope.chapter_id and setting.role=cap.role and setting.capability=cap.capability
          where scope.user_id=auth.uid() and scope.chapter_id=p_chapter and coalesce(setting.enabled,true)
            and ((p_unit is not null and scope.unit_id=p_unit
              and private.effective_unit_settings(p_chapter,p_unit)->'capabilities'->(cap.role||':'||p_capability)='true'::jsonb)
              or (p_committee is not null and p_unit is null and scope.committee_id=p_committee and exists(
                select 1 from private.chapter_committees c where c.id=p_committee and c.chapter_id=p_chapter
                  and c.starts_on<=(select private.chapter_local_day(p_chapter)) and (c.ends_on is null or c.ends_on>=(select private.chapter_local_day(p_chapter)))))))))),false);
$function$;

CREATE OR REPLACE FUNCTION private.casework_can_read(p_case_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not private.member_pin_session_restricted()
    and (private.casework_member_owns(p_case_id) or private.casework_staff_can_read(p_case_id));
$function$;

CREATE OR REPLACE FUNCTION private.coordinator_people_target_allowed(p_list uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from private.coordinator_people_lists l
    where l.id=p_list and l.archived_at is null
      and l.organization_id=private.current_mobile_staff_organization()
      and (private.actor_role_covers_member((select auth.uid()),l.chapter_id,'coordinator',p_member,false)
        or (private.regional_chapter_covers(l.organization_id,l.chapter_id)
          and exists(select 1 from public.member_chapter_memberships m
            join public.organization_memberships o on o.user_id=m.user_id and o.organization_id=l.organization_id
            where m.chapter_id=l.chapter_id and m.user_id=p_member and m.status='active' and o.status='active'))));
$function$;

CREATE OR REPLACE FUNCTION private.organization_coordination_can_read(p_record_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.organization_coordination_records record
    where record.id = p_record_id
      and (
        record.organization_id = (select private.current_mobile_staff_organization())
        or exists (
          select 1
          from public.organization_coordination_organization_participants participant
          where participant.record_id = record.id
            and participant.organization_id = (select private.current_mobile_staff_organization())
            and participant.status = 'active'
        )
      )
      and (
        record.visibility in ('members', 'public')
        or private.organization_coordination_is_staff(
          (select private.current_mobile_staff_organization())
        )
        or (
          record.visibility = 'participants'
          and exists (
            select 1
            from public.organization_coordination_user_participants participant
            where participant.record_id = record.id
              and participant.organization_id = (select private.current_mobile_staff_organization())
              and participant.user_id = (select auth.uid())
              and participant.status in ('active', 'completed')
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.notice_group_has_member(p_organization_id uuid, p_group_id uuid, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive subtree as (
    select g.id, g.chapter_id, g.unit_id, 0 as depth
    from private.organization_groups g
    where g.organization_id = p_organization_id and g.id = p_group_id
    union all
    select child.id, child.chapter_id, child.unit_id, subtree.depth + 1
    from subtree
    join private.organization_groups child on child.organization_id = p_organization_id and child.parent_id = subtree.id
    where subtree.depth < 64
  )
  select coalesce(p_user is not null
    and exists (select 1 from public.organization_memberships om
      where om.organization_id = p_organization_id and om.user_id = p_user and om.status = 'active')
    and (
      exists (select 1 from subtree
        join public.member_chapter_memberships membership on membership.chapter_id = subtree.chapter_id
        join public.chapters chapter on chapter.id = membership.chapter_id and chapter.organization_id = p_organization_id
        where membership.user_id = p_user and membership.status = 'active')
      or exists (select 1 from subtree
        join private.chapter_unit_members unit_member on unit_member.unit_id = subtree.unit_id
        join public.member_chapter_memberships membership on membership.user_id = unit_member.user_id
          and membership.chapter_id = unit_member.chapter_id and membership.status = 'active'
        where unit_member.user_id = p_user)
      or exists (select 1 from subtree
        join private.organization_group_members placed on placed.organization_id = p_organization_id
          and placed.group_id = subtree.id
        join public.member_chapter_memberships membership on membership.user_id = placed.user_id
          and membership.chapter_id = placed.chapter_id and membership.status = 'active'
        where placed.user_id = p_user)
    ), false);
$function$;

CREATE OR REPLACE FUNCTION private.organization_group_unit(p_organization_id uuid, p_group_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with recursive chain as (
    select g.parent_id, g.chapter_id, g.unit_id, 0 as depth
    from private.organization_groups g
    where g.organization_id = p_organization_id and g.id = p_group_id
    union all
    select g.parent_id, g.chapter_id, g.unit_id, chain.depth + 1
    from chain
    join private.organization_groups g on g.organization_id = p_organization_id and g.id = chain.parent_id
    where chain.chapter_id is null and chain.unit_id is null and chain.depth < 64
  )
  select chain.unit_id from chain where chain.unit_id is not null order by chain.depth limit 1;
$function$;

CREATE OR REPLACE FUNCTION private.caller_may_see_member(p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_member is not null and (
    p_member = (select auth.uid())
    or exists (
      select 1 from pg_catalog.unnest(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) as staff_role(role)
      where public.staff_can_see_user(p_member, staff_role.role)));
$function$;

CREATE OR REPLACE FUNCTION private.chapter_staff_member_allowed(p_chapter text, p_target uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_target is not null
    and (select private.mfa_satisfied())
    and exists (
      select 1 from pg_catalog.unnest(p_roles) requested(role)
      where (private.member_has_chapter_staff_grant(p_chapter, array[requested.role])
        or private.chapter_organization_role_allowed(p_chapter,array[requested.role])
        or (requested.role='steward' and private.organization_steward_scope_allows((select auth.uid()),p_chapter,p_target)))
        and public.staff_can_see_user(p_target, requested.role)
    );
$function$;

CREATE OR REPLACE FUNCTION private.steward_intake_report_covers(p_actor uuid, p_reporter uuid, p_chapter_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'steward'=any(private.intake_owner_roles(p_actor,p_chapter_id))
    and private.case_intake_active(p_actor,p_chapter_id) and p_reporter is not null and (
      private.steward_intake_chapter_covers(p_actor,p_chapter_id)
      or exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter_id) s
        where s.chapter_id=p_chapter_id and s.role='steward' and (
          (s.unit_id is not null and private.chapter_unit_has_member(s.unit_id,p_chapter_id,p_reporter))
          or exists(select 1 from private.chapter_committees c
            join private.chapter_committee_members m on m.committee_id=c.id and m.chapter_id=c.chapter_id
            where c.id=s.committee_id and c.chapter_id=p_chapter_id and m.user_id=p_reporter
              and c.starts_on <= private.chapter_local_day(c.chapter_id)
              and (c.ends_on is null or c.ends_on >= private.chapter_local_day(c.chapter_id)))
        ))
    );
$function$;

CREATE OR REPLACE FUNCTION private.seniority_staff_can_manage(p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The chapter's organization is the caller's selected one, or their single
  -- active organization when no chapter is selected
  -- (private.current_mobile_staff_organization), so organization-wide staff
  -- with no chapter of their own are not shut out.
  select p_chapter is not null
    and (select auth.uid()) is not null
    and (select private.mfa_satisfied())
    and exists (
      select 1
      from public.chapters chapter
      where chapter.id = p_chapter
        and chapter.organization_id is not null
        and chapter.organization_id = (select private.current_mobile_staff_organization())
        and (
          private.member_has_chapter_staff_grant(p_chapter, array['steward', 'coordinator'])
          or (
            exists (
              select 1
              from public.organization_role_grants grant_row
              join public.organization_memberships membership
                on membership.organization_id = grant_row.organization_id
               and membership.user_id = grant_row.user_id
               and membership.status = 'active'
              where grant_row.organization_id = chapter.organization_id
                and grant_row.user_id = (select auth.uid())
                and grant_row.role in ('steward', 'coordinator')
            )
            and (
              not private.staff_mfa_required(chapter.organization_id)
              or private.has_second_factor((select auth.uid()))
            )
          )
        )
    )
$function$;

CREATE OR REPLACE FUNCTION private.case_next_deadline(p_case_id uuid, p_case_deadline date, p_case_time_zone text)
 RETURNS TABLE(due_on date, days integer, kind text, label text, deadline_kind text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with step as (
    select private.local_day(d.time_zone, d.due_at) as due_on,
           private.local_day(d.time_zone, d.due_at) - private.local_day(d.time_zone, pg_catalog.now()) as days,
           d.label,
           d.kind as deadline_kind
      from public.casework_deadlines d
     where d.case_id = p_case_id and d.status in ('active', 'extended', 'missed')
     order by days, d.due_at, d.id
     limit 1
  ), own as (
    select p_case_deadline as due_on, p_case_deadline - private.local_day(p_case_time_zone, pg_catalog.now()) as days
     where p_case_deadline is not null
  )
  select s.due_on, s.days, 'step'::text, s.label, s.deadline_kind from step s
   where not exists (select 1 from own o where o.days <= s.days)
  union all
  select o.due_on, o.days, 'case'::text, null::text, null::text from own o
   where not exists (select 1 from step s where s.days < o.days);
$function$;

CREATE OR REPLACE FUNCTION private.chapter_scoped_role_allows(p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and (exists (
      select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join public.chapters c on c.id=s.chapter_id and c.organization_id=private.current_member_organization()
      join public.member_profiles target_profile on target_profile.id=p_target
      join public.chapters target_context on target_context.id=target_profile.chapter_id and target_context.organization_id=c.organization_id
      left join public.member_chapter_memberships actor on actor.user_id=s.user_id and actor.chapter_id=s.chapter_id and actor.status='active'
      join public.member_chapter_memberships target on target.user_id=p_target and target.chapter_id=s.chapter_id and target.status='active'
      join public.organization_memberships ao on ao.user_id=s.user_id and ao.organization_id=c.organization_id and ao.status='active'
      join public.organization_memberships mo on mo.user_id=p_target and mo.organization_id=c.organization_id and mo.status='active'
      where s.user_id=(select auth.uid()) and s.chapter_id=p_chapter and s.role=p_role
        and (actor.user_id is not null or (p_role='steward' and exists(select 1 from public.organization_role_grants grant_row where grant_row.organization_id=c.organization_id and grant_row.user_id=s.user_id and grant_row.role='steward')))
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (
          s.legacy_chapter_coverage or (s.unit_id is not null and private.chapter_unit_has_member(s.unit_id,s.chapter_id,p_target))
          or (s.committee_id is not null and exists (
            select 1 from private.chapter_committees cm
            join private.chapter_committee_members member on member.committee_id=cm.id and member.chapter_id=cm.chapter_id
            where cm.id=s.committee_id and cm.chapter_id=s.chapter_id and member.user_id=p_target
              and cm.starts_on<=private.chapter_local_day(cm.chapter_id) and (cm.ends_on is null or cm.ends_on>=private.chapter_local_day(cm.chapter_id))
              and (not p_grievance or cm.grievance_access)
          ))
        )
    )
    -- #9491 S3, 10A: a group assignment of this role at or above this chapter's group counts as chapter-wide coverage.
    or (private.group_anchor_covers((select auth.uid()),p_role,p_chapter,p_target)
      and exists(select 1 from public.chapters c
        join public.member_profiles target_profile on target_profile.id=p_target
        join public.chapters target_context on target_context.id=target_profile.chapter_id and target_context.organization_id=c.organization_id
        where c.id=p_chapter and c.organization_id=private.current_member_organization()
          and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid()))))));
$function$;

CREATE OR REPLACE FUNCTION private.chapter_case_readable(p_case public.member_cases)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.mfa_satisfied() and private.member_case_row_visible(p_case)
    and (p_case.user_id=(select auth.uid())
      or (p_case.steward_user_id=(select auth.uid()) and public.member_has_role(array['steward'])
        and (p_case.organization_id is null or private.engagement_user_in_organization(p_case.organization_id,p_case.steward_user_id)))
      or private.coordinator_covers_case(p_case)
      or (not p_case.is_restricted
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id=p_case.chapter_id),false)
        and private.chapter_grievance_steward_scope(p_case.chapter_id,p_case.user_id)));
$function$;

CREATE OR REPLACE FUNCTION private.member_draft_shared_to_caller(p_form public.member_forms)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and p_form.status in ('draft','returned')
    and not private.form_template_is_sealed(p_form.template_key)
    and exists(select 1 from private.member_draft_steward_shares share
      where share.form_id=p_form.id and share.steward_id=(select auth.uid())
        and share.organization_id=private.current_member_organization()
        and share.chapter_id=private.current_member_chapter()
        and share.chapter_id=(select chapter_id from public.member_profiles where id=p_form.user_id))
    and exists(select 1 from public.member_profiles owner_profile
      where owner_profile.id=p_form.user_id
        and private.draft_steward_covers_member((select auth.uid()),p_form.user_id,owner_profile.chapter_id)
        and (not private.staff_mfa_required(private.current_member_organization()) or private.has_second_factor((select auth.uid()))));
$function$;

CREATE OR REPLACE FUNCTION private.intake_owner_in_actor_scope(p_actor uuid, p_owner uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p_actor is not null and p_owner is not null and (
    p_owner = p_actor
    or exists (
      select 1
      from public.chapters chapter
      where chapter.id = p_chapter
        and pg_catalog.cardinality(private.intake_owner_roles(p_actor, chapter.id)) > 0
        and (
          chapter.organization_id is null
          or exists (
            select 1 from public.organization_role_grants granted
            where granted.user_id = p_actor and granted.organization_id = chapter.organization_id
              and granted.role = 'coordinator'
          )
          or exists (
            select 1 from public.member_role_chapters granted
            where granted.user_id = p_actor and granted.chapter_id = chapter.id
              and granted.role in ('steward', 'coordinator')
              and not exists (
                select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
                where scope.chapter_id = chapter.id and scope.role = granted.role
                  and not scope.legacy_chapter_coverage
              )
          )
          or exists (
            select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
            where scope.chapter_id = chapter.id and scope.role in ('steward', 'coordinator')
              and scope.legacy_chapter_coverage
          )
          -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
          or private.group_anchor_covers(p_actor, 'steward', chapter.id, null)
          or private.group_anchor_covers(p_actor, 'coordinator', chapter.id, null)
        )
    )
    or exists (
      select 1 from private.steward_assignment_scopes(p_actor, p_chapter) scope
      where scope.chapter_id = p_chapter and scope.role in ('steward', 'coordinator')
        and (
          (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_owner))
          or (scope.committee_id is not null and exists (
            select 1 from private.chapter_committees committee
            join private.chapter_committee_members member
              on member.committee_id = committee.id and member.chapter_id = committee.chapter_id
            where committee.id = scope.committee_id and committee.chapter_id = p_chapter
              and member.user_id = p_owner
              and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
              and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
          ))
        )
    )
  );
$function$;

CREATE OR REPLACE FUNCTION private.member_form_scope_and_identity_allowed(p_form public.member_forms)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Ordinary case-less forms already pass this restrictive predicate. Avoid
  -- consulting draft-sharing or role scopes for that unconditional branch.
  select case when p_form.case_id is null and p_form.template_key not in ('grievance','alliance_grievance')
    then true else (p_form.user_id=(select auth.uid())
    or (p_form.template_key='alliance_grievance' and public.caller_is_accepted_cosigner(p_form.id))
    or private.member_draft_shared_to_caller(p_form)
    or (p_form.case_id is null and (p_form.template_key not in ('grievance','alliance_grievance')
      -- #15944: the member's chapter in the form's own union, and that union open for the Steward.
      or (private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at)) is not distinct from private.current_member_organization()
        and private.actor_role_covers_member((select auth.uid()),private.member_chapter_in_union(p_form.user_id,
          private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at))),'steward',p_form.user_id,true))))
    or exists(select 1 from public.member_cases c where c.id=p_form.case_id and private.chapter_case_readable(c))) end;
$function$;

CREATE OR REPLACE FUNCTION private.steward_intake_chapter_covers(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'steward'=any(private.intake_owner_roles(p_actor,p_chapter)) and (
    private.group_anchor_covers(p_actor,'steward',p_chapter,null)
    or exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter) s
      where s.chapter_id=p_chapter and s.role='steward' and s.legacy_chapter_coverage)
    or (exists(select 1 from public.member_role_chapters r
        where r.user_id=p_actor and r.role='steward' and r.chapter_id=p_chapter)
      and not exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter) s
        where s.chapter_id=p_chapter and s.role='steward' and not s.legacy_chapter_coverage))
  );
$function$;

CREATE OR REPLACE FUNCTION private.case_intake_active(p_user uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.chapters ch
    join public.organizations o on o.id=ch.organization_id and o.status='active'
    join public.member_chapter_memberships m on m.chapter_id=ch.id and m.user_id=p_user
    join public.organization_memberships om on om.organization_id=o.id and om.user_id=m.user_id
    where ch.id=p_chapter and o.id=private.current_member_organization()
      and m.status='active' and m.revoked_at is null and om.status='active' and om.revoked_at is null
  );
$function$;

CREATE OR REPLACE FUNCTION private.chapter_role_scope_expired(p_user uuid, p_chapter text, p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from private.effective_chapter_scopes scope
    join private.chapter_committees committee
      on committee.id = scope.committee_id and committee.chapter_id = scope.chapter_id
    where scope.user_id = p_user and scope.chapter_id = p_chapter and scope.role = p_role
      and not (committee.starts_on <= (select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on >= (select private.chapter_local_day(p_chapter))))
  );
$function$;

CREATE OR REPLACE FUNCTION private.chapter_officer_can(p_chapter text, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists (select 1 from public.chapters c
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and exists(select 1 from public.member_chapter_memberships m where m.user_id=(select auth.uid()) and m.chapter_id=c.id and m.status='active')
        and exists(select 1 from public.organization_memberships m where m.user_id=(select auth.uid()) and m.organization_id=c.organization_id and m.status='active')
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (private.has_organization_role(c.organization_id,array['admin'])
          or private.member_has_chapter_role(c.id,array['admin','vp'])
          or exists(select 1 from private.chapter_role_capabilities cap
            join private.effective_chapter_roles r on r.role=cap.role and r.chapter_id=c.id and r.user_id=(select auth.uid())
            left join private.chapter_role_settings setting on setting.chapter_id=c.id and setting.role=cap.role and setting.capability=cap.capability
            where cap.capability=p_capability and coalesce(setting.enabled,true)
              and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s where s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role))));
$function$;

CREATE OR REPLACE FUNCTION private.chapter_office_role_present(p_chapter text, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.chapter_officer_can(p_chapter,p_capability) or (
    (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists(select 1 from public.chapters c
      join public.member_chapter_memberships m on m.chapter_id=c.id and m.user_id=(select auth.uid()) and m.status='active'
      join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=m.user_id and om.status='active'
      join private.effective_chapter_roles r on r.user_id=m.user_id and r.chapter_id=m.chapter_id
      join private.effective_chapter_scopes scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
      left join private.chapter_committees committee on committee.id=scope.committee_id and committee.chapter_id=scope.chapter_id
      join private.chapter_role_capabilities cap on cap.role=r.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=c.id and setting.role=r.role and setting.capability=cap.capability
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and coalesce(setting.enabled,true)
        and (scope.unit_id is not null or (committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter)))))
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))));
$function$;

CREATE OR REPLACE FUNCTION private.staff_actor_can_see_user(p_actor uuid, p_target uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.member_profiles target
    join public.chapters target_chapter on target_chapter.id = target.chapter_id
    where target.id = p_target
      and (
        (
          target_chapter.organization_id is not null
          and exists (
            select 1
            from public.member_profiles actor_profile
            join public.chapters actor_chapter
              on actor_chapter.id = actor_profile.chapter_id
             and actor_chapter.organization_id = target_chapter.organization_id
            join public.member_chapter_memberships actor_membership
              on actor_membership.user_id = actor_profile.id
             and actor_membership.chapter_id = actor_chapter.id
             and actor_membership.status = 'active'
            where actor_profile.id = p_actor
          )
          and exists (
            select 1
            from public.organizations o
            where o.id = target_chapter.organization_id
              and o.status = 'active'
          )
          and exists (
            select 1
            from public.organization_memberships om
            where om.organization_id = target_chapter.organization_id
              and om.user_id = p_actor
              and om.status = 'active'
          )
          and (
            exists (
              select 1 from public.organization_role_grants g
              where g.organization_id = target_chapter.organization_id
                and g.user_id = p_actor
                and g.role = 'steward'
                and private.organization_steward_scope_allows(p_actor,target_chapter.id,p_target)
            )
            or exists (
              select 1
              from public.member_role_chapters rc
              join public.member_chapter_memberships cm
                on cm.user_id = rc.user_id
               and cm.chapter_id = rc.chapter_id
               and cm.status = 'active'
              where rc.user_id = p_actor
                and rc.chapter_id = target_chapter.id
                and rc.role = 'steward'
                and (
                  -- Migration-only carry-over keeps existing coverage. An explicit
                  -- unit choice is honored for chapter and organization grants.
                  not exists (
                    select 1
                    from (select * from private.steward_assignment_scopes(p_actor,target_chapter.id) where not legacy_chapter_coverage) scope
                    where scope.user_id = rc.user_id
                      and scope.chapter_id = rc.chapter_id
                      and scope.role = rc.role
                  )
                  -- A steward limited to units or committees covers only their
                  -- members (#6682), the rule row-level security applies.
                  or private.actor_role_covers_member(p_actor, target_chapter.id, 'steward', p_target)
                )
            )
          )
          and (
            not private.staff_mfa_required(target_chapter.organization_id)
            or private.has_second_factor(p_actor)
          )
        )
        or (
          target_chapter.organization_id is null
          and exists (
            select 1
            from public.member_profiles actor_profile
            left join public.chapters actor_chapter
              on actor_chapter.id = actor_profile.chapter_id
            where actor_profile.id = p_actor
              and (actor_chapter.id is null or actor_chapter.organization_id is null)
          )
          and exists (
            select 1
            from public.member_roles r
            where r.user_id = p_actor
              and r.role = 'steward'
              and (r.chapter_id is null or r.chapter_id = target_chapter.id)
          )
          and (
            not private.staff_mfa_required()
            or private.has_second_factor(p_actor)
          )
        )
      )
  );
$function$;

CREATE OR REPLACE FUNCTION private.member_notice_in_audience(p_user_id uuid, p_organization_id uuid, p_chapter_id text, p_audience_scope text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_audience_scope in ('organization', 'chapter')
    and exists (
      select 1
      from public.organization_memberships om
      where om.user_id = p_user_id
        and om.organization_id = p_organization_id
        and om.status = 'active'
    )
    and (
      p_audience_scope = 'organization'
      or exists (
        select 1
        from public.member_chapter_memberships m
        where m.user_id = p_user_id
          and m.chapter_id = p_chapter_id
          and m.status = 'active'
      )
    );
$function$;

CREATE OR REPLACE FUNCTION private.notice_container_allows(p_organization_id uuid, p_chapter text, p_unit uuid, p_committee uuid, p_group uuid, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(case
    when p_group is not null then p_unit is null and p_committee is null
      and private.notice_group_has_member(p_organization_id, p_group, p_user)
    when p_unit is not null then p_committee is null
      and private.notice_unit_has_member(p_unit, p_chapter, p_user)
    when p_committee is not null then exists(select 1 from private.chapter_committees c
      join private.chapter_committee_members m on m.committee_id=c.id and m.chapter_id=c.chapter_id
      where c.id=p_committee and c.chapter_id=p_chapter and m.user_id=p_user
        and c.starts_on<=(select private.chapter_local_day(p_chapter))
        and (c.ends_on is null or c.ends_on>=(select private.chapter_local_day(p_chapter))))
    else true
  end, false);
$function$;

CREATE OR REPLACE FUNCTION private.notice_unit_has_member(p_unit uuid, p_chapter text, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select case when unit.is_default then
        private.chapter_unit_has_member(p_unit, p_chapter, p_user)
        and (exists (select 1 from private.chapter_unit_members explicit_member
          where explicit_member.unit_id = p_unit and explicit_member.chapter_id = p_chapter
            and explicit_member.user_id = p_user)
          or not exists (select 1 from private.organization_group_members placed
            where placed.organization_id = unit.organization_id and placed.user_id = p_user
              and placed.chapter_id = p_chapter
              and private.organization_group_unit(placed.organization_id, placed.group_id) is not null))
      else
        private.chapter_unit_has_member(p_unit, p_chapter, p_user)
        or exists (select 1 from private.organization_group_members placed
          join public.member_chapter_memberships membership on membership.user_id = placed.user_id
            and membership.chapter_id = placed.chapter_id and membership.status = 'active'
          where placed.organization_id = unit.organization_id and placed.user_id = p_user
            and placed.chapter_id = p_chapter
            and private.organization_group_unit(placed.organization_id, placed.group_id) = p_unit)
      end
    from private.chapter_units unit
    where unit.id = p_unit and unit.chapter_id = p_chapter), false);
$function$;

CREATE OR REPLACE FUNCTION private.chapter_unit_has_member(p_unit uuid, p_chapter text, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from private.chapter_units unit
    where unit.id=p_unit and unit.chapter_id=p_chapter
      and (exists(select 1 from private.chapter_unit_members membership
        where membership.unit_id=unit.id and membership.chapter_id=p_chapter and membership.user_id=p_user)
        or (unit.is_default and exists(select 1 from public.member_chapter_memberships membership
          join public.organization_memberships organization_membership
            on organization_membership.user_id=membership.user_id and organization_membership.organization_id=unit.organization_id
           and organization_membership.status='active'
          where membership.user_id=p_user and membership.chapter_id=p_chapter and membership.status='active')
          and not exists(select 1 from private.chapter_unit_members membership
            where membership.user_id=p_user and membership.chapter_id=p_chapter))));
$function$;

CREATE OR REPLACE FUNCTION private.intake_owner_roles(p_user uuid, p_chapter text)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(pg_catalog.array_agg(distinct held.role order by held.role), array[]::text[])
  from public.chapters chapter
  join public.member_chapter_memberships membership on membership.user_id = p_user
    and membership.chapter_id = chapter.id and membership.status = 'active' and membership.revoked_at is null
  cross join lateral (
    select granted.role
    from public.member_role_chapters granted
    where granted.user_id = p_user and granted.chapter_id = chapter.id
      and granted.role in ('steward', 'coordinator')
    union all
    select granted.role
    from public.organization_role_grants granted
    where granted.user_id = p_user and granted.organization_id = chapter.organization_id
      and (granted.role = 'coordinator' or (granted.role = 'steward' and (exists (
        select 1 from private.steward_assignment_scopes(p_user, chapter.id) scope
        where scope.chapter_id = chapter.id and scope.role = 'steward'
      ) or private.group_anchor_covers(p_user, 'steward', chapter.id, null))))
    union all
    -- #9491 (10A): a Coordinator's or President's group assignment covers the chapters below it.
    select 'coordinator'
    where private.group_anchor_covers(p_user, 'coordinator', chapter.id, null)
    union all
    select legacy.role
    from public.member_roles legacy
    where chapter.organization_id is null and legacy.user_id = p_user and legacy.chapter_id = chapter.id
      and legacy.role in ('steward', 'coordinator')
  ) held
  where chapter.id = p_chapter
    and (chapter.organization_id is null or exists (
      select 1 from public.organization_memberships org_membership
      join public.organizations organization on organization.id = org_membership.organization_id
        and organization.status = 'active'
      where org_membership.organization_id = chapter.organization_id and org_membership.user_id = p_user
        and org_membership.status = 'active' and org_membership.revoked_at is null
    ));
$function$;

CREATE OR REPLACE FUNCTION private.member_can_access_event_scope_for_user(p_user_id uuid, p_chapter_id text, p_is_public boolean, p_is_public_across_agencies boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when p_user_id is null or p_chapter_id is null then false
    else exists (
      select 1
      from public.member_profiles profile
      join public.chapters member_chapter
        on member_chapter.id = profile.chapter_id
      join public.chapters event_chapter
        on event_chapter.id = p_chapter_id
      join public.organizations organization
        on organization.id = member_chapter.organization_id
       and organization.status = 'active'
      join public.member_chapter_memberships chapter_membership
        on chapter_membership.user_id = profile.id
       and chapter_membership.chapter_id = member_chapter.id
       and chapter_membership.status = 'active'
      join public.organization_memberships organization_membership
        on organization_membership.user_id = profile.id
       and organization_membership.organization_id = member_chapter.organization_id
       and organization_membership.status = 'active'
      where profile.id = p_user_id
        -- Tenant equality is deliberately outside and before every visibility
        -- widening branch. Neither public flag is a cross-tenant capability.
        and member_chapter.organization_id is not null
        and event_chapter.organization_id = member_chapter.organization_id
        and (
          event_chapter.id = member_chapter.id
          or coalesce(p_is_public_across_agencies, false)
          or (
            coalesce(p_is_public, false)
            and event_chapter.region is not null
            and event_chapter.region = member_chapter.region
          )
        )
    )
  end;
$function$;

CREATE OR REPLACE FUNCTION private.group_anchor_covers(p_actor uuid, p_role text, p_chapter text, p_target uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(p_actor is not null and p_role in ('steward', 'coordinator', 'vp') and p_chapter is not null
    and exists (
      select 1 from private.group_anchor_chapters(p_actor, p_role) reach
      where reach.chapter_id = p_chapter
        and (p_target is null or (
          exists (select 1 from public.member_chapter_memberships target
            where target.user_id = p_target and target.chapter_id = p_chapter and target.status = 'active')
          and exists (select 1 from public.organization_memberships target_org
            where target_org.user_id = p_target and target_org.organization_id = reach.organization_id
              and target_org.status = 'active')))
    ), false);
$function$;

CREATE OR REPLACE FUNCTION private.group_anchor_chapters(p_actor uuid, p_role text DEFAULT 'steward'::text)
 RETURNS TABLE(organization_id uuid, chapter_id text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive anchor as (
    select live.organization_id, live.group_id from private.live_group_assignments(p_actor, p_role) live
  ), reach as (
    select node.organization_id, node.id, node.chapter_id
    from anchor
    join private.organization_groups node on node.organization_id = anchor.organization_id and node.id = anchor.group_id
    where node.unit_id is null
      and not exists (
        with recursive above as (
          select parent.id, parent.parent_id, parent.chapter_id, parent.unit_id
          from private.organization_groups parent
          where parent.organization_id = node.organization_id and parent.id = node.parent_id
          union all
          select parent.id, parent.parent_id, parent.chapter_id, parent.unit_id
          from above child
          join private.organization_groups parent on parent.organization_id = node.organization_id and parent.id = child.parent_id
        )
        select 1 from above where above.chapter_id is not null or above.unit_id is not null
      )
    union all
    select child.organization_id, child.id, child.chapter_id
    from reach parent
    join private.organization_groups child on child.organization_id = parent.organization_id and child.parent_id = parent.id
    where parent.chapter_id is null and child.unit_id is null
  )
  select distinct reach.organization_id, reach.chapter_id
  from reach
  join public.chapters chapter on chapter.id = reach.chapter_id and chapter.organization_id = reach.organization_id
  where reach.chapter_id is not null;
$function$;

CREATE OR REPLACE FUNCTION private.live_group_assignments(p_actor uuid, p_role text)
 RETURNS TABLE(organization_id uuid, group_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select scope.organization_id, scope.group_id
  from private.organization_group_steward_roots scope
  join public.organizations tenant on tenant.id = scope.organization_id
    and tenant.kind = 'union' and tenant.status = 'active'
  join public.organization_memberships actor_org on actor_org.organization_id = scope.organization_id
    and actor_org.user_id = scope.user_id and actor_org.status = 'active'
  where scope.user_id = p_actor and scope.role = p_role and p_role in ('steward', 'coordinator', 'vp')
    and case when scope.chapter_id is null then exists (
        select 1 from public.organization_role_grants grant_row
        where grant_row.organization_id = scope.organization_id
          and grant_row.user_id = scope.user_id and grant_row.role = scope.role)
      else exists (
        select 1 from public.member_role_chapters held
        join public.chapters home on home.id = held.chapter_id and home.organization_id = scope.organization_id
        join public.member_chapter_memberships membership on membership.user_id = held.user_id
          and membership.chapter_id = held.chapter_id and membership.status = 'active'
        where held.user_id = scope.user_id and held.role = scope.role and held.chapter_id = scope.chapter_id) end;
$function$;

drop function private.notify_event_audience(text, text, uuid[]);
drop function private.case_reads_for_caller(uuid[]);
drop function private.readable_coordination_record_ids();
drop function private.caller_visible_member_ids();
drop function private.staff_seen_member_ids(text);
drop function private.staff_role_holders(text, text[]);
drop function private.role_listed_people(uuid, text, text);
drop function private.role_covers_unlisted(uuid, text, text);
drop function private.person_may_hold_role(uuid, text);

-- The reviewed list goes back to the former bodies.
-- Account deletion checks every function that a trigger can reach against a
-- reviewed list: take the ones of this file from the surface as it stands now.
delete from private.account_lifecycle_trigger_review
 where kind = 'function' and table_name = '' and schema_name in ('public', 'private')
   and pg_catalog.split_part(object_name, '(', 1) in (
     'caller_may_see_member', 'caller_visible_member_ids', 'case_intake_active', 'case_next_deadline', 'case_reads_for_caller', 'casework_can_read',
     'casework_case_history', 'casework_dashboard_deadline_cases', 'casework_dashboard_deadlines_due_soon', 'casework_dashboard_next_overdue',
     'casework_dashboard_open_case_tiles', 'casework_dashboard_open_cases', 'casework_history_versions', 'casework_list_ulp_deadlines',
     'chapter_case_readable', 'chapter_office_role_present', 'chapter_officer_can', 'chapter_officer_can_for_scope', 'chapter_records_member_permissions',
     'chapter_role_scope_expired', 'chapter_scoped_role_allows', 'chapter_staff_member_allowed', 'chapter_unit_has_member',
     'conversation_named_item_payload', 'coordinator_people_target_allowed', 'create_member_event', 'create_member_event_model', 'cw_event_candidate_ok',
     'engagement_coordinator_only', 'engagement_email_opted_out', 'enqueue_notification_deliveries', 'get_coordinator_people_page',
     'get_organization_coalition_decisions', 'get_organization_coordination_extensions', 'group_anchor_chapters', 'group_anchor_covers',
     'import_chapter_seniority', 'intake_owner_in_actor_scope', 'intake_owner_roles', 'list_casework_audit_events', 'list_chapter_bid_window_bids',
     'list_chapter_bid_windows', 'list_chapter_seniority', 'list_chapter_task_assignees', 'list_chapter_task_template_reviewers',
     'list_coordinator_case_audit', 'list_intake_triage_owners', 'list_member_case_assignment_audit', 'list_organization_coordination_records',
     'list_share_case_destinations', 'list_steward_open_intake_reports', 'live_group_assignments', 'member_can_access_event_scope_for_user',
     'member_draft_shared_to_caller', 'member_form_scope_and_identity_allowed', 'member_notice_in_audience', 'mi1_get_automation_scope_options',
     'notice_container_allows', 'notice_group_has_member', 'notice_unit_has_member', 'notify_event_audience', 'notify_member_event',
     'organization_coordination_can_read', 'organization_group_unit', 'organization_is_demo', 'person_may_hold_role', 'readable_coordination_record_ids',
     'role_covers_unlisted', 'role_listed_people', 'search_chapter_seniority_members', 'seniority_staff_can_manage', 'staff_actor_can_see_user',
     'staff_role_holders', 'staff_seen_member_ids', 'stamp_retention_member_scope', 'steward_intake_chapter_covers', 'steward_intake_report_covers',
     'user_is_demo_persona', 'workload_rebalancing');
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and surface.table_name = '' and surface.schema_name in ('public', 'private')
   and pg_catalog.split_part(surface.object_name, '(', 1) in (
     'caller_may_see_member', 'caller_visible_member_ids', 'case_intake_active', 'case_next_deadline', 'case_reads_for_caller', 'casework_can_read',
     'casework_case_history', 'casework_dashboard_deadline_cases', 'casework_dashboard_deadlines_due_soon', 'casework_dashboard_next_overdue',
     'casework_dashboard_open_case_tiles', 'casework_dashboard_open_cases', 'casework_history_versions', 'casework_list_ulp_deadlines',
     'chapter_case_readable', 'chapter_office_role_present', 'chapter_officer_can', 'chapter_officer_can_for_scope', 'chapter_records_member_permissions',
     'chapter_role_scope_expired', 'chapter_scoped_role_allows', 'chapter_staff_member_allowed', 'chapter_unit_has_member',
     'conversation_named_item_payload', 'coordinator_people_target_allowed', 'create_member_event', 'create_member_event_model', 'cw_event_candidate_ok',
     'engagement_coordinator_only', 'engagement_email_opted_out', 'enqueue_notification_deliveries', 'get_coordinator_people_page',
     'get_organization_coalition_decisions', 'get_organization_coordination_extensions', 'group_anchor_chapters', 'group_anchor_covers',
     'import_chapter_seniority', 'intake_owner_in_actor_scope', 'intake_owner_roles', 'list_casework_audit_events', 'list_chapter_bid_window_bids',
     'list_chapter_bid_windows', 'list_chapter_seniority', 'list_chapter_task_assignees', 'list_chapter_task_template_reviewers',
     'list_coordinator_case_audit', 'list_intake_triage_owners', 'list_member_case_assignment_audit', 'list_organization_coordination_records',
     'list_share_case_destinations', 'list_steward_open_intake_reports', 'live_group_assignments', 'member_can_access_event_scope_for_user',
     'member_draft_shared_to_caller', 'member_form_scope_and_identity_allowed', 'member_notice_in_audience', 'mi1_get_automation_scope_options',
     'notice_container_allows', 'notice_group_has_member', 'notice_unit_has_member', 'notify_event_audience', 'notify_member_event',
     'organization_coordination_can_read', 'organization_group_unit', 'organization_is_demo', 'person_may_hold_role', 'readable_coordination_record_ids',
     'role_covers_unlisted', 'role_listed_people', 'search_chapter_seniority_members', 'seniority_staff_can_manage', 'staff_actor_can_see_user',
     'staff_role_holders', 'staff_seen_member_ids', 'stamp_retention_member_scope', 'steward_intake_chapter_covers', 'steward_intake_report_covers',
     'user_is_demo_persona', 'workload_rebalancing');

commit;

-- Rollback of 20261221067071_group_clocks_for_notices_reports_and_reminders.sql (#9446), sections in reverse order,
-- the locks and the one call-graph check last.
-- Refused once a group's report clock has changed: going back then would
-- publish the weeks since a second time under New York's bounds. While the
-- group-zone switch is held no change is recorded, so this runs.
-- No data moves: a notice, digest or point already sent or paid stays, and a
-- pending reminder keeps its instant and zone.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- A later migration may build on a function this file puts back or drops.
-- Undoing this one underneath it would take that change away without a word,
-- so that migration has to be undone first.
do $installed$
declare
  installed record;
begin
  for installed in select * from (values
    ('private.account_lifecycle_export_member_message_reminders(uuid)', '59587a54cfaa985870dee470b1dd2fde'),
    ('private.award_steward_interaction()', '41abece50b4296ba392bc67c77b9c7cf'),
    ('private.case_deadline_notice_sweep()', '7525c1146f4f1c1c2c046739285aff45'),
    ('private.case_deadline_notice_sweep(integer)', '9c1f6d23aec2ad76c917f6df87591d66'),
    ('private.chapter_connection_previous_quarter(uuid,text)', '97ea21ac1533d43fc2646f5d62fdf1fc'),
    ('private.chapter_connection_workspace(uuid,text,boolean)', '682b5af8ff327411783778a5d342e4a3'),
    ('private.dispatch_due_workflow_reminders(integer)', 'f2db22add6fb6c578f2cf72a1b876524'),
    ('private.enqueue_notification_deliveries()', '6ed428828b5e293886d2fbd7fb58a2b2'),
    ('private.fill_stored_time_zone()', '8d5000bb4bcd20a33858820dd3a227b8'),
    ('private.follow_personal_reminder_clocks()', 'cf87266720cece9a10e055030cd28604'),
    ('private.generate_analytics_usage_digests(timestamp with time zone,integer,boolean)', '7d631e41ad964b645b13792d7d26d6c8'),
    ('private.generate_issue_intelligence_weekly_digests(timestamp with time zone,integer,boolean)', 'b8f64289ee3f4b65a2df39fafa785e76'),
    ('private.issue_digest_completed_week(uuid,timestamptz)', '50e06341fd64adaafebd714365c2a8ff'),
    ('private.issue_intelligence_family_signal(uuid,text,timestamptz,integer,timestamptz,timestamptz)', '6a60b2e7b08bd537849d00747554d39b'),
    ('private.learning_undo_message_reminder(text,jsonb)', 'dc2b85f5da22c4e9802f452194729dab'),
    ('private.pay_waiting_member_referrals(uuid)', 'f7a4cc28aa20c2d369f5f30a14283983'),
    ('private.personal_reminder_due(timestamp,text,integer,text)', '71ec4cc11fadde9c724f390302ec3dde'),
    ('private.personal_reminder_successor(uuid,timestamptz,text,text,timestamp,integer)', '2c5b2605c81237833ac323208438ab80'),
    ('private.pulse_casework_rows(uuid,text)', '2f9467e157c5801ab57caad8bec7097a'),
    ('private.pulse_chart_values(jsonb,text,text)', '68fcb9ad92c0ad48cdb4b82f24ea764a'),
    ('private.pulse_days_to_resolve_owners(uuid,text,date[])', '0b3a8f53e371dc27a6a051c55747e435'),
    ('private.quarterly_survey_gate_state(uuid)', '50fd6bedb8b87f4e1cfb0511d3a35d9a'),
    ('private.record_report_clocks(timestamptz)', 'e387bb94cc449f222abe8f15477a3b1a'),
    ('private.report_day(uuid,text,timestamptz)', '831a11444ca7f1e33ece5e0b0046a101'),
    ('private.report_day_start(uuid,text,date)', '7bdf63c81577f7809788599b86e5dd75'),
    ('private.staff_deadline_notice_sweep()', 'eb65f117c63bc6a9eba20247a930017a'),
    ('private.staff_deadline_notice_sweep(integer)', 'a263f77b4f44ab3144e0e5d1bc7ffa65'),
    ('private.take_pulse_weekly_snapshots(timestamptz)', 'a57e860e8d34c479130df0fa6676cc03'),
    ('private.usage_digest_bucket(uuid,date,date,integer)', '3f3f89f5ec3f0cbd2eed93853ba074bb'),
    ('private.usage_digest_window_publishable(uuid,date,date,integer,text)', '303c94d34657fc355e9f2059afff5e3f'),
    ('private.usage_digest_windows(text,date)', '905a127015f4980fc9cf21067f464d64'),
    ('public.boost_weekly_question(uuid)', '19590bd5417cffd4996802be5aa6df4d'),
    ('public.evaluate_contextual_pulse_in_context(text,uuid,integer,integer)', '3136378f56308fe6aafde28246329bef'),
    ('public.freeze_chapter_connection_issue_aggregates(text,text)', '676db31f13aa253472892385d9efab58'),
    ('public.get_chapter_standing()', '560db3faf29edda7ab4f699cdc55b383'),
    ('public.get_member_engagement_snapshot()', '333e241415db9fac25a01f24c3897b95'),
    ('public.get_member_referral_summary()', '9d828d9bb489326f6b9c94720d677c30'),
    ('public.get_member_union_statistics()', 'c3c67cd89c5667a31d2b33840bcb4ae6'),
    ('public.get_pulse_casework(text)', 'a08bc8387450320aaffa2f6649baa4ce'),
    ('public.get_pulse_days_to_resolve(text)', '99eba96835b954d162a148c1289aabfa'),
    ('public.get_pulse_history(text,integer)', '121a9c49fb2eac518e620bba0b09986d'),
    ('public.get_pulse_open_overdue(text)', '85a712a9f6850d347e02bc8e83a9f02d'),
    ('public.get_pulse_resolution_rate(text)', 'f9ded47f358c9b5f6a9cea95fcdd63ea'),
    ('public.list_weekly_questions()', 'e9256483f6723c82b66e6cd4d6a54ffa'),
    ('public.promote_weekly_question(uuid)', 'a8f5c16b452219d03ac5548bf6a3cc9f'),
    ('public.save_personal_reminder(uuid,text,text,timestamptz,text,text)', 'f9e83cbf3b36813e5f4c2796b6e9bc8f'),
    ('public.set_chapter_connection_source_tags(text,text,text,uuid,text[])', '8cb5f912c0dcf5ba088125c213a9f34d'),
    ('public.submit_weekly_poll_question(text,jsonb)', '9aa1a8c667c4869e38cabe6188c3f77a'),
    ('public.submit_weekly_question(text)', 'b82cbd7561c34988a85c11023393e7f3')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(installed.signature))
      is distinct from installed.hash then
      raise exception '% is not the version 20261221067071 installed; undo the later migration that changed it first', installed.signature using errcode = '55000';
    end if;
  end loop;
end;
$installed$;

-- ===== Stored zones and personal reminders =====

-- public.save_personal_reminder, from 20261216120400_task_history_and_service_updates_part4.sql
create or replace function public.save_personal_reminder(
  p_id uuid, p_title text, p_note text, p_remind_at timestamptz, p_repeat text, p_time_zone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_note text := pg_catalog.btrim(coalesce(p_note, ''));
  rule text := coalesce(nullif(p_repeat, ''), 'none');
  saved public.member_message_reminders%rowtype;
  before_state jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_title) not between 1 and 160 or clean_title ~ '[[:cntrl:]]' then
    raise exception 'title must be 1 to 160 characters' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_note) > 500 then
    raise exception 'note is too long' using errcode = '22023';
  end if;
  if rule not in ('none', 'daily', 'weekly', 'monthly') then
    raise exception 'invalid repeat' using errcode = '22023';
  end if;
  if p_time_zone is null
     or not exists (select 1 from private.iana_timezone_names zone where zone.name = p_time_zone) then
    raise exception 'invalid time zone' using errcode = '22023';
  end if;
  if p_remind_at is null or p_remind_at <= pg_catalog.now()
     or p_remind_at > pg_catalog.now() + interval '1 year' then
    raise exception 'invalid reminder time' using errcode = '22023';
  end if;
  if p_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('personal-reminders:' || caller::text, 0));
    -- The persisted reminder UUID identifies this create operation. A restarted
    -- client has only the normalized payload, so resolve it under the same
    -- per-owner lock as the insert. No extra copy of private text or device
    -- state. Cancelled, fired or edited-away drafts do not reserve the key.
    select r.* into saved from public.member_message_reminders r
    where r.owner_id = caller and r.source_kind = 'personal' and r.status = 'scheduled'
      and r.remind_at = p_remind_at and r.title = clean_title and r.note = clean_note
      and r.repeat_rule = rule and r.time_zone = p_time_zone
    order by r.id limit 1 for update;
    if not found then
      if (select pg_catalog.count(*) from public.member_message_reminders r
          where r.owner_id = caller and r.source_kind = 'personal' and r.status = 'scheduled') >= 200 then
        raise exception 'personal reminder limit reached' using errcode = '54000';
      end if;
      insert into public.member_message_reminders
        (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone)
      values (caller, 'personal', clean_title, clean_note, p_remind_at, 'scheduled', rule, 'me', p_time_zone)
      returning * into saved;
      perform private.learning_reminder_journal('message_reminder_set', saved.id, null);
    end if;
  else
    perform 1 from public.member_message_reminders r where r.id = p_id and r.owner_id = caller for update;
    before_state := private.learning_message_reminder_state(p_id);
    update public.member_message_reminders r
    set title = clean_title, note = clean_note, remind_at = p_remind_at, repeat_rule = rule,
        time_zone = p_time_zone, updated_at = pg_catalog.now()
    where r.id = p_id and r.owner_id = caller and r.source_kind = 'personal' and r.status = 'scheduled'
    returning * into saved;
    if not found then raise exception 'reminder not found' using errcode = 'P0002'; end if;
    perform private.learning_reminder_journal('message_reminder_change', saved.id, before_state);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', saved.id, 'title', saved.title, 'note', saved.note, 'remindAt', saved.remind_at,
    'repeat', saved.repeat_rule, 'status', saved.status);
end;
end;
$function$;

-- private.dispatch_due_workflow_reminders, from 20261129175938_localized_workflow_reminders_and_notice_transport.sql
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
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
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
            insert into public.member_message_reminders
              (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone)
            values (reminder.owner_id, 'personal', reminder.title, reminder.note,
                    private.next_personal_reminder_at(reminder.remind_at, reminder.repeat_rule, reminder.time_zone),
                    'scheduled', reminder.repeat_rule, 'me', reminder.time_zone);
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

-- private.learning_undo_message_reminder, from 20261105181500_learning_period_undo_forward_authority.sql
create or replace function private.learning_undo_message_reminder(p_mode text, p_entry jsonb)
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
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  reminder public.member_message_reminders%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_message_reminders r where r.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_message_reminder_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'message_reminder_set' then return null; end if;
    return image;
  elsif p_mode = 'check' then
    select r.* into reminder from public.member_message_reminders r where r.id = target and r.owner_id = caller;
    if reminder.id is null then
      raise exception 'this reminder is no longer yours to change' using errcode = '42501';
    end if;
    -- Removing your own reminder remains yours. Putting a channel-staff
    -- send back in the queue needs create_channel_here_reminder's current
    -- staff, channel, organization and feature authority, not ownership alone.
    if p_entry ->> 'action_kind' = 'message_reminder_change'
       and image ->> 'audience' = 'here' and image ->> 'status' in ('pending', 'scheduled')
       -- A validated older creation in this exact chain cancels the
       -- reminder before commit. No send is requeued by that net undo.
       -- Standalone change undo has no such creation in its chain.
       and not exists (
         select 1 from private.learning_action_journal j
         where j.id::text in (select value from pg_catalog.jsonb_array_elements_text(
             coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and j.action_kind = 'message_reminder_set' and j.state = 'active'
           and j.target_table = p_entry ->> 'target_table' and j.target_id = target::text
           and j.actor_user_id = caller and j.organization_id = (p_entry ->> 'organization_id')::uuid
           and (j.created_at, j.id) < ((p_entry ->> 'created_at')::timestamptz, (p_entry ->> 'id')::uuid))
       and not exists (
         select 1 from public.chapter_spaces space
         join public.chapters chapter on chapter.id = space.chapter_id
         where space.id::text = reminder.source_ref and reminder.source_kind = 'space'
           and space.archived_at is null and private.can_read_chapter_space(space)
           and chapter.organization_id = private.current_member_organization()
           and private.organization_feature_enabled(chapter.organization_id, 'features.messaging.remind_here')
           and private.remind_here_staff_reads_space(caller, space.id)) then
      raise exception 'channel staff reminder authority required' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if p_entry ->> 'action_kind' = 'message_reminder_set' then
    update public.member_message_reminders r
    set status = 'cancelled', updated_at = pg_catalog.now()
    where r.id = target and r.owner_id = caller and r.status in ('pending', 'scheduled');
  else
    update public.member_message_reminders r
    set status = image ->> 'status', remind_at = (image ->> 'remind_at')::timestamptz, note = image ->> 'note',
        title = image ->> 'title', repeat_rule = image ->> 'repeat_rule', time_zone = image ->> 'time_zone',
        audience = image ->> 'audience', snooze_count = (image ->> 'snooze_count')::smallint,
        completed_at = (image ->> 'completed_at')::timestamptz, delivered_at = (image ->> 'delivered_at')::timestamptz,
        updated_at = pg_catalog.now()
    where r.id = target and r.owner_id = caller;
  end if;
  return null;
end;
end;
$function$;

-- private.account_lifecycle_export_member_message_reminders, from 20261120043250_member_export_arrays_deterministic_order.sql
create or replace function private.account_lifecycle_export_member_message_reminders(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', t.id, 'owner_id', t.owner_id, 'source_kind', t.source_kind,
    'private_message_id', t.private_message_id, 'channel_post_id', t.channel_post_id,
    'task_message_id', t.task_message_id, 'source_ref', t.source_ref, 'audience', t.audience,
    'note', t.note, 'title', t.title, 'repeat_rule', t.repeat_rule, 'time_zone', t.time_zone, 'remind_at', t.remind_at, 'status', t.status, 'snooze_count', t.snooze_count,
    'completed_at', t.completed_at, 'created_at', t.created_at,
    'delivered_at', t.delivered_at, 'updated_at', t.updated_at) order by t.created_at, t.id), '[]'::jsonb)
  from public.member_message_reminders t where t.owner_id = p_caller;
$function$;

drop function private.follow_personal_reminder_clocks();
drop function private.personal_reminder_successor(uuid, timestamptz, text, text, timestamp, integer);
drop function private.personal_reminder_due(timestamp, text, integer, text);
update private.account_lifecycle_manifest
   set export_columns = pg_catalog.array_remove(pg_catalog.array_remove(export_columns, 'local_anchor'), 'occurrence')
 where schema_name = 'public' and table_name = 'member_message_reminders' and user_column = 'owner_id';


-- ===== Published figures =====
do $guard$
begin
  -- No change is recorded between this check and the drop at the end.
  lock table private.report_clock_changes in share row exclusive mode;
  if exists (select 1 from private.report_clock_changes) then
    raise exception 'a group already reports on its own clock' using errcode = '55000';
  end if;
end;
$guard$;
drop function private.chapter_connection_previous_quarter(uuid, text);

-- public.get_pulse_casework, from 20261211083000_pulse_casework_freeze_on_first_read.sql
create or replace function public.get_pulse_casework(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  opened_people jsonb; resolved_people jsonb;
  cohort_people jsonb; finished_people jsonb; active_people jsonb; closed_people jsonb;
  safe boolean; every_week boolean := true; status_safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= week_start and s.intake_on < week_start + 7), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= week_start and s.resolved_on < week_start + 7), '[]'::jsonb)
    into opened_people, resolved_people
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date) where s.trusted;
    safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(opened_people, resolved_people), 'casework:' || week_start::text);
    -- #12684: each week's own live guard still runs, stored or not, and the
    -- eight-weeks status is released only when every week's partition would
    -- release that week now, as before (#13554 r4o1): a member removed after
    -- their week was stored withholds the status, not just the live week.
    every_week := every_week and safe;
    -- A completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when safe then 'ready' else 'withheld' end,
      'opened', case when safe then pg_catalog.jsonb_array_length(opened_people) end,
      'resolved', case when safe then pg_catalog.jsonb_array_length(resolved_people) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'casework', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    -- A week served withheld, frozen or live, also withholds the status.
    every_week := every_week and figure->>'state' = 'ready';
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= this_week - 56 and s.resolved_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and s.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and not s.is_open), '[]'::jsonb)
  into cohort_people, finished_people, active_people, closed_people
  from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
  where s.trusted;
  status_safe := false;
  if every_week then status_safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(cohort_people, finished_people, active_people, closed_people),
    'casework-status:' || this_week::text); end if;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks,
    'status', pg_catalog.jsonb_build_object(
      'state', case when not status_safe then 'withheld'
        when pg_catalog.jsonb_array_length(cohort_people) = 0 and pg_catalog.jsonb_array_length(finished_people) = 0 then 'no_eligible_records' else 'ready' end,
      'cohortStart', this_week - 56,
      'opened', case when status_safe then pg_catalog.jsonb_array_length(cohort_people) end,
      'resolvedInWeeks', case when status_safe then pg_catalog.jsonb_array_length(finished_people) end,
      'open', case when status_safe then pg_catalog.jsonb_array_length(active_people) end,
      'resolved', case when status_safe then pg_catalog.jsonb_array_length(closed_people) end),
    'tags', pg_catalog.jsonb_build_object('state','unavailable','reason','no_approved_taxonomy'));
end;
end;
$function$;

-- public.get_pulse_days_to_resolve, from 20261211143000_pulse_days_to_resolve_reads_owners_once.sql
create or replace function public.get_pulse_days_to_resolve(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  quick jsonb; middle jsonb; slow jsonb; cases bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb := '[]'::jsonb; scoped date[] := '{}'::date[]; pending date[];
  figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    -- #12684: a completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    -- LEDGER-1664: one snapshot of the readable owners, taken the first time a
    -- week needs it, for this week and every later week of this read not stored.
    if not (week_start = any(scoped)) then
      pending := array(select this_week - 7 * later from pg_catalog.generate_series(ago, 1, -1) later
        where later = ago or (not ((this_week - 7 * later) = any(scoped)) and not exists(select 1 from private.pulse_casework_frozen_weeks f
          where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
            and f.chart = 'days-to-resolve' and f.week_starts_on = this_week - 7 * later and f.anonymity_floor = floor_value)));
      select scope || coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o)), '[]'::jsonb)
      into scope from private.pulse_days_to_resolve_owners(org, chapter, pending) o;
      scoped := scoped || pending;
    end if;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 1), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 2), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 3), '[]'::jsonb),
      pg_catalog.count(*)
    into quick, middle, slow, cases
    from pg_catalog.jsonb_to_recordset(scope) as s(week_starts_on date, band integer, person uuid)
    where s.week_starts_on = week_start;
    if cases = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(quick, middle, slow), 'days-to-resolve:' || week_start::text); end if;
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cases = 0 then 'no_eligible_records' else 'ready' end,
      'under30', case when safe and cases > 0 then pg_catalog.jsonb_array_length(quick) end,
      'from30to60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(middle) end,
      'over60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(slow) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'days-to-resolve', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_resolution_rate, from 20261211083000_pulse_casework_freeze_on_first_read.sql
create or replace function public.get_pulse_resolution_rate(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  week_start date;
  due_people jsonb; ontime_people jsonb; cohort bigint; resolved bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    -- #12684: a completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    select coalesce(pg_catalog.jsonb_agg(m.person), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.person) filter (where m.on_time), '[]'::jsonb),
      pg_catalog.count(*), pg_catalog.count(*) filter (where m.on_time)
    into due_people, ontime_people, cohort, resolved
    from (
      select s.person::text as person,
        pg_catalog.bool_and(s.resolved_on is not null and s.resolved_on <= s.intake_on + 60) as on_time
      from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
      where s.trusted and s.intake_on + 60 >= week_start and s.intake_on + 60 < week_start + 7
      group by s.person
    ) m;
    if cohort = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_people, ontime_people), 'resolution-rate:' || week_start::text); end if;
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cohort = 0 then 'no_eligible_records' else 'ready' end,
      'cohort', case when safe and cohort > 0 then cohort end,
      'resolved', case when safe and cohort > 0 then resolved end,
      'percentage', case when safe and cohort > 0 then pg_catalog.round(100.0 * resolved / cohort, 1) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'resolution-rate', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','days',60,'weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_open_overdue, from 20261206104030_pulse_reads_shared_case_graph_admission.sql
create or replace function public.get_pulse_open_overdue(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  month_start date := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/New_York')::date;  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  open_people jsonb; overdue_people jsonb; resolved_people jsonb;
  safe boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One set of distinct owners per figure; each figure is its set's size.
  select coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open and r.overdue), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.trusted and r.resolved_on >= month_start), '[]'::jsonb)
  into open_people, overdue_people, resolved_people
  from private.pulse_casework_rows(org, chapter) r;
  safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_people, overdue_people, resolved_people),
    'open-overdue:' || pg_catalog.date_trunc('week', pg_catalog.now() at time zone 'America/New_York')::date::text);  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
  return pg_catalog.jsonb_build_object(
    'state', case when not safe then 'withheld'
      when pg_catalog.jsonb_array_length(open_people) = 0 and pg_catalog.jsonb_array_length(resolved_people) = 0 then 'no_eligible_records' else 'ready' end,
    'counts', 'members',
    'open', case when safe then pg_catalog.jsonb_array_length(open_people) end,
    'overdue', case when safe then pg_catalog.jsonb_array_length(overdue_people) end,
    'resolvedThisMonth', case when safe then pg_catalog.jsonb_array_length(resolved_people) end,
    'monthStart', month_start,
    'inReview', pg_catalog.jsonb_build_object('state','unavailable','reason','no_review_stage_mapping'));
end;
end;
$function$;

-- private.pulse_casework_rows, from 20261216120300_task_history_and_service_updates_part3.sql
create or replace function private.pulse_casework_rows(p_org uuid, p_chapter text)
 RETURNS TABLE(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date, case_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with facts(person, is_open, overdue, trusted, intake_on, resolved_on, case_id) as (
  select c.user_id,
    c.status = 'active',
    c.status = 'active' and (
      exists(select 1 from public.casework_deadlines d where d.case_id = c.id
        and d.status in ('active','extended','missed') and (d.due_at < pg_catalog.now() or d.status = 'missed'))
      or (c.deadline is not null
        and not exists(select 1 from public.casework_deadlines d where d.case_id = c.id)
        and c.deadline < private.local_day(c.time_zone))),
    intake.recorded_at is not null,
    (intake.recorded_at at time zone 'America/New_York')::date,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    case when intake.recorded_at is not null then (resolution.resolved_at at time zone 'America/New_York')::date end,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    c.id
  from public.member_cases c
  left join lateral (
    select v.at as recorded_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
      and v.new_row->>'status' = 'active'
    order by v.id limit 1
  ) intake on true
  left join lateral (
    select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
      and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
  ) resolution on true
  where c.organization_id = p_org and c.chapter_id = p_chapter
    and c.learning_undone_at is null
    and c.user_id is distinct from (select auth.uid())
  ), buckets as (
    select person, is_open, overdue, trusted, intake_on, resolved_on,
      pg_catalog.array_agg(case_id) as ids
    from facts
    group by person, is_open, overdue, trusted, intake_on, resolved_on
  )
  select b.person, b.is_open, b.overdue, b.trusted, b.intake_on, b.resolved_on, readable.id
  from buckets b
  cross join lateral (
    -- The checks sit in a correlated scalar subquery's select list, which
    -- the planner never turns into a join. It runs once per candidate on
    -- that candidate's row only, and LIMIT 1 stops at the first readable
    -- one under any plan. A join here let a hash plan push the checks into
    -- a scan of every case in the database (CI run 50231030913).
    select candidate.id
    from pg_catalog.unnest(b.ids) candidate(id)
    where (
      select case when private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type) is not null
        then private.chapter_case_readable(c) else false end
      from public.member_cases c
      where c.id = candidate.id
    )
    limit 1
  ) readable;
$function$;

-- private.pulse_days_to_resolve_owners, from 20261211143000_pulse_days_to_resolve_reads_owners_once.sql
create or replace function private.pulse_days_to_resolve_owners(p_org uuid, p_chapter text, p_weeks date[])
returns table(week_starts_on date, band integer, person uuid)
language sql stable security definer set search_path = '' as $function$
  with resolved as materialized (
    select c as case_row, c.user_id as person, w.week_starts_on,
      case when r.resolved_on - r.intake_on < 30 then 1
        when r.resolved_on - r.intake_on <= 60 then 2 else 3 end as band
    from public.member_cases c
    left join lateral (
      select v.at as recorded_at from private.casework_record_versions v
      where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
        and v.new_row->>'status' = 'active'
      order by v.id limit 1
    ) intake on true
    left join lateral (
      select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
      where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
        and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
    ) resolution on true
    cross join lateral (
      select (intake.recorded_at at time zone 'America/New_York')::date as intake_on,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
        (resolution.resolved_at at time zone 'America/New_York')::date as resolved_on  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    ) r
    join pg_catalog.unnest(p_weeks) as w(week_starts_on)
      on r.resolved_on >= w.week_starts_on and r.resolved_on < w.week_starts_on + 7
    where c.organization_id = p_org and c.chapter_id = p_chapter
      and c.learning_undone_at is null
      and c.user_id is distinct from (select auth.uid())
      and c.status <> 'active'
      and intake.recorded_at is not null
  )
  select k.week_starts_on, k.band, k.person
  from (select distinct x.week_starts_on, x.band, x.person from resolved x) k
  cross join lateral (
    -- LIMIT 1 keeps this a per-owner probe that stops at the first readable case.
    select 1 from resolved x
    where x.week_starts_on = k.week_starts_on and x.band = k.band and x.person = k.person
      and private.casework_resolve_procedure((x.case_row).organization_id, (x.case_row).chapter_id, (x.case_row).case_type) is not null
      and private.chapter_case_readable(x.case_row)
    limit 1
  ) readable;
$function$;

-- public.get_pulse_history, from 20261218265000_regional_rep_pulse_read_only_layout_and_empty_history.sql
create or replace function public.get_pulse_history(p_hat text, p_week_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  week_limit integer := greatest(12, least(coalesce(p_week_count, 12), 53));
  org uuid; chapter text; local_level boolean; meetings_visible boolean; weeks date[]; first_week date; series jsonb; current_floor integer; open_month date;
  no_region boolean := false;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #15091 (r4o1): a Regional rep with no region reads no figures (R7.5A), and
  -- its weekly history is the empty one, not the refusal. That message is the
  -- context's last check, raised only for a staff-verified Regional rep; every
  -- other refusal is raised again unchanged.
  begin
    org := private.pulse_chart_context(p_hat);
  exception when insufficient_privilege then
    if p_hat is distinct from 'regional_rep'
      or sqlerrm is distinct from 'Pulse for a Regional rep needs an assigned region. An Advisor or Admin assigns one.' then
      raise;
    end if;
    org := private.current_mobile_staff_organization();
    no_region := true;
  end;
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'weeks','[]'::jsonb,'series','[]'::jsonb,'canLoadOlder',false);
  end if;
  current_floor := greatest(10,coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- fixed-zone: weekly snapshots and whole-month publication use the same stored Eastern reporting calendar.
  open_month := pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'America/New_York')::date;
  chapter := private.current_member_chapter();
  -- #14987 (R7.5A): the weekly history has no region row; a Regional rep keeps
  -- member-level reach here (its own chapter when it is a member of it).
  local_level := p_hat not in ('member','regional_rep') and private.has_organization_role(org,array[p_hat]);
  -- #14987 (r1o2), #15091 (r3o1, r4o1): a Regional rep with no region or no
  -- chapter of its own has no member-level history to show. It gets the empty
  -- history in the shape every client reads (locked, privacyFloor), not a
  -- refusal. (r4o2, a member chapter outside the staff organization, does not
  -- arise: with a profile chapter, current_mobile_staff_organization() is that
  -- chapter's own organization or null, which the context refuses first.)
  if p_hat = 'regional_rep' and (no_region or chapter is null) then
    return pg_catalog.jsonb_build_object('locked',false,'privacyFloor',current_floor,'canLoadOlder',false,
      'since',null,'complete',false,'weeks','[]'::jsonb,'series','[]'::jsonb);
  end if;
  if chapter is null or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
    or not (local_level or exists (select 1 from public.member_chapter_memberships m
      where m.user_id = auth.uid() and m.chapter_id = chapter and m.status = 'active')) then
    raise exception 'history unavailable' using errcode = '42501';
  end if;
  meetings_visible := coalesce(private.member_can_access_event_scope(chapter, false, false), false);
  select pg_catalog.array_agg(w.week_start order by w.week_start) into weeks from (
    select distinct s.week_start from private.pulse_weekly_snapshots s where s.organization_id = org
    order by s.week_start desc limit week_limit) w;
  select pg_catalog.min(s.week_start) into first_week from private.pulse_weekly_snapshots s where s.organization_id = org;
  with levels as (
    select chapter as chapter_id, 'chapter'::text as level
    union all select null::text, 'local' where local_level
  ), shown as (
    -- The organization row stands for the cube: a withheld week is withheld
    -- for every chapter of that organization and measure.
    select m.measure, w.week, not exists (
      select 1 from pg_catalog.generate_series(
          pg_catalog.date_trunc('month', w.week::timestamp), pg_catalog.date_trunc('month', (w.week + 6)::timestamp), interval '1 month') month(start)
      where month.start::date >= open_month or exists (
        select 1 from pg_catalog.generate_series(pg_catalog.date_trunc('week', month.start),
            month.start + interval '1 month' - interval '1 day', interval '7 days') touching(start)
        where not exists (select 1 from private.pulse_weekly_snapshots t where t.organization_id = org and t.chapter_id is null
          and t.measure = m.measure and t.week_start = touching.start::date and not t.withheld and t.privacy_floor >= current_floor))) as ready
    from pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
  ), points as (
    select l.level, m.measure, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'week',pg_catalog.to_char(w.week,'YYYY-MM-DD'),
        'value',case when r.ready and s.privacy_floor >= current_floor then s.value end,
        'withheld',coalesce(s.withheld or s.privacy_floor < current_floor,false),
        'pending',s.week_start is not null and not s.withheld and s.privacy_floor >= current_floor and not r.ready,
        'recorded',s.week_start is not null) order by w.week) as points
    from levels l cross join pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
    join shown r on r.measure = m.measure and r.week = w.week
    left join private.pulse_weekly_snapshots s on s.organization_id = org and s.chapter_id is not distinct from l.chapter_id
      and s.week_start = w.week and s.measure = m.measure
    where m.measure <> 'meeting_checkins' or (l.level = 'chapter' and meetings_visible)
    group by l.level, m.measure
  )
  -- Direction compares the last two shown weeks only when they are adjacent.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('level',p.level,'measure',p.measure,'points',p.points,
      'direction',(select case when pg_catalog.count(*) < 2 or pg_catalog.max(x.week) - pg_catalog.min(x.week) <> 7 then null
          when pg_catalog.max(x.value) filter (where x.n = 1) > pg_catalog.max(x.value) filter (where x.n = 2) then 'up'
          when pg_catalog.max(x.value) filter (where x.n = 1) < pg_catalog.max(x.value) filter (where x.n = 2) then 'down' else 'flat' end
        from (select (e->>'week')::date as week, (e->>'value')::integer as value,
            pg_catalog.row_number() over (order by e->>'week' desc) as n
          from pg_catalog.jsonb_array_elements(p.points) e where pg_catalog.jsonb_typeof(e->'value') = 'number') x where x.n <= 2))
      order by p.level, p.measure),'[]'::jsonb)
  into series from points p;
  return pg_catalog.jsonb_build_object('locked',false,
    'privacyFloor',current_floor,
    'canLoadOlder',meetings_visible and week_limit < 53 and coalesce(first_week < weeks[1], false),
    'since',pg_catalog.to_char(first_week,'YYYY-MM-DD'),'complete',coalesce(pg_catalog.array_length(weeks,1),0) >= 12,
    'weeks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_char(w,'YYYY-MM-DD') order by w) from pg_catalog.unnest(weeks) w),'[]'::jsonb),
    'series',series);
end;
$function$;

-- private.take_pulse_weekly_snapshots, from 20261102175905_pulse_weekly_history.sql
create or replace function private.take_pulse_weekly_snapshots(p_now timestamptz default pg_catalog.now())
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  org uuid; org_floor integer; week_from timestamptz; week_to timestamptz; week date; written integer; added integer;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  written := 0;
  week := (pg_catalog.date_trunc('week', p_now at time zone 'America/New_York') - interval '7 days')::date;
  week_from := week::timestamp at time zone 'America/New_York';
  week_to := (week + 7)::timestamp at time zone 'America/New_York';
  for org in select o.id from public.organizations o where private.organization_is_union(o.id)
    and not exists (select 1 from private.pulse_weekly_snapshots done where done.organization_id = o.id and done.week_start = week)
    and not exists (select 1 from public.member_events open_meeting join public.chapters c on c.id = open_meeting.chapter_id and c.organization_id = o.id
      where open_meeting.event_kind = 'meeting' and open_meeting.cancelled_at is null
        and open_meeting.starts_at >= week_from and open_meeting.starts_at < week_to and open_meeting.starts_at + interval '4 hours' >= p_now)
    order by o.id loop
    org_floor := greatest(10, coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
    with source as materialized (
      select 'meeting_checkins'::text as measure, e.chapter_id as chapter, e.id::text as item, ch.user_id,
        pg_catalog.date_trunc('month', e.starts_at at time zone 'America/New_York') as part
      from public.member_event_checkins ch join public.member_events e on e.id = ch.event_id
      join public.chapters c on c.id = e.chapter_id and c.organization_id = org
      where e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= week_from and e.starts_at < week_to
    ), cells as (
      select measure, chapter, grouping(chapter) = 1 as total, grouping(part) = 1 as whole_week, grouping(item) = 0 as single,
        pg_catalog.count(*)::integer as value, pg_catalog.count(distinct user_id) as people
      from source group by grouping sets ((measure, chapter, part), (measure, part), (measure, item, part), (measure, chapter), (measure))
    ), safety as (
      select m.measure, coalesce(pg_catalog.bool_and(cells.people >= org_floor), true) as safe
      from (values ('meeting_checkins')) m(measure)
      left join cells on cells.measure = m.measure
      group by m.measure
    ), targets as (
      select c.id as chapter from public.chapters c where c.organization_id = org
      union all select null::text
    )
    insert into private.pulse_weekly_snapshots(organization_id,chapter_id,week_start,measure,value,withheld,privacy_floor)
    select org, t.chapter, week, s.measure, case when s.safe then coalesce(x.value, 0) end, not s.safe, org_floor
    from targets t cross join safety s
    left join cells x on x.measure = s.measure and x.whole_week and not x.single and x.total = (t.chapter is null) and (t.chapter is null or x.chapter = t.chapter)
    on conflict on constraint pulse_weekly_snapshots_cell do nothing;
    get diagnostics added = row_count;
    written := written + added;
  end loop;
  return written;
end;
$function$;

-- private.pulse_chart_values, from 20261218258000_regional_rep_compass_limit_and_region_figures.sql
create or replace function private.pulse_chart_values(p_spec jsonb, p_hat text, p_chapter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid; spec jsonb; measure text; privacy_floor integer; rows jsonb; safe boolean;
  first_month timestamptz; selected_month timestamptz; explanation text; local_level boolean;
  region_level boolean; region_chapters text[] := array[]::text[];
begin
  perform private.lock_case_graph_read();
  org := private.pulse_chart_context(p_hat);
  spec := private.pulse_chart_spec(p_spec, p_hat, p_chapter);
  measure := spec->>'measure';
  local_level := coalesce(spec->>'level','chapter') = 'local';
  -- #14987 (R7.5A): the Regional rep's region level counts the chapters its
  -- assigned region covers; every cell keeps the same privacy floor.
  region_level := coalesce(spec->>'level','chapter') = 'region';
  if region_level then
    region_chapters := coalesce(array(select c.id from public.chapters c
      where c.organization_id = org and private.regional_chapter_covers(org, c.id)), array[]::text[]);
  end if;
  if measure <> 'my_actions' and private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'rows','[]'::jsonb,'countedFrom','Complete the quarterly survey to see aggregate figures.','privacyFloor',10);
  end if;
  privacy_floor := greatest(10, coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
  first_month := (pg_catalog.date_trunc('month',pg_catalog.now() at time zone 'America/New_York') - interval '11 months') at time zone 'America/New_York';
  -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
  selected_month := (pg_catalog.date_trunc('month',pg_catalog.now() at time zone 'America/New_York')
    -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
    - case spec->>'period' when '3m' then interval '2 months' when '6m' then interval '5 months' else interval '11 months' end) at time zone 'America/New_York';
  explanation := case measure
    when 'my_actions' then 'Your recorded collective-action sign-ups, grouped by Eastern calendar month. Other people and product analytics are excluded.'
    when 'published_actions' then 'Recorded sign-ups to published collective actions for this chapter. Private drafts, cancelled actions and product analytics are excluded.'
    when 'meeting_turnout' then 'Recorded check-ins at non-cancelled chapter meetings that have started. RSVPs and unrecorded attendance are excluded.'
    else 'Recorded cases in this chapter that your current staff role may read. Restricted or hidden cases outside that scope are excluded. Counts describe filings, not outcomes.' end;
  if local_level then explanation := pg_catalog.replace(explanation,'this chapter','your local');
    explanation := pg_catalog.replace(explanation,'chapter meetings','authorized meetings in your local'); end if;
  if region_level then explanation := pg_catalog.replace(explanation,'this chapter','the chapters your region covers');
    explanation := pg_catalog.replace(explanation,'chapter meetings','meetings you may see in the chapters your region covers'); end if;
  if spec ? 'unitID' then explanation := 'Unit: ' || (select u.name || ' · ' || c.name
    from private.chapter_units u join public.chapters c on c.id = u.chapter_id and c.organization_id = org
    where u.organization_id = org and u.id = (spec->>'unitID')::uuid) || '. ' || explanation; end if;
  if spec ? 'caseType' then explanation := 'Case type: ' || (spec->>'caseType') || '. ' || explanation; end if;
  if spec ? 'unitID' or spec->>'breakdown' = 'unit' then
    explanation := explanation || ' Units use current workplace details shared with administrators; private or unmatched details remain unassigned.';
  end if;
  with source as materialized (
    select p.user_id, p.joined_at as at, ''::text as meeting, ''::text as meeting_label, ''::text as kind, a.chapter_id as chapter
    from public.digital_action_participants p join public.digital_actions a on a.id = p.action_id and a.organization_id = p.organization_id
    where measure in ('my_actions','published_actions') and p.organization_id = org and p.joined_at >= first_month and p.joined_at <= pg_catalog.now()
      and (case when measure = 'my_actions' then p.user_id = auth.uid()
        else (case when region_level then a.chapter_id = any(region_chapters) else (a.chapter_id = p_chapter or local_level) end) and a.status in ('published','closed') end)
    union all
    select ch.user_id, e.starts_at, e.id,
      -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
      pg_catalog.to_char(e.starts_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') || ' · ' || e.title, ''::text, e.chapter_id
    from public.member_event_checkins ch join public.member_events e on e.id = ch.event_id
    join public.chapters event_chapter on event_chapter.id = e.chapter_id
    where measure = 'meeting_turnout' and event_chapter.organization_id = org and (case when region_level then e.chapter_id = any(region_chapters) else (e.chapter_id = p_chapter or local_level) end)
      and e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= first_month and e.starts_at <= pg_catalog.now()
      and private.member_can_access_event_scope(e.chapter_id,e.is_public,e.is_public_across_agencies)
    union all
    select c.user_id, c.created_at, ''::text, ''::text, case when c.case_type in ('Discipline','Scheduling','Telework','Safety','Pay') then c.case_type else 'Other' end, c.chapter_id
    from public.member_cases c
    where measure = 'visible_cases' and c.organization_id = org and (case when region_level then c.chapter_id = any(region_chapters) else (c.chapter_id = p_chapter or local_level) end)
      and c.created_at >= first_month and c.created_at <= pg_catalog.now() and private.casework_staff_can_access(c.id)
      and (p_hat <> 'steward' or c.user_id in (select private.staff_visible_member_ids('steward')))
  ), attributed as materialized (
    -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
    select s.*, pg_catalog.date_trunc('month',s.at at time zone 'America/New_York') as month,
      coalesce(u.id::text,'unassigned') as unit,
      coalesce(u.name,'Unassigned unit') || case when local_level or region_level then ' · ' || coalesce(chapter.name,'Organization-wide') else '' end as unit_name
    from source s
    left join public.member_profile_details d on d.user_id = s.user_id and d.details_visibility = 'admins' and p_hat = 'admin'
    left join private.chapter_units u on u.organization_id = org and u.chapter_id = s.chapter and u.name = d.worksite
    left join public.chapters chapter on chapter.id = s.chapter and chapter.organization_id = org
  ), cells as (
    select month, meeting, kind, unit, chapter, pg_catalog.count(distinct user_id) as people
    from attributed group by month, meeting, kind, unit, chapter
  ), selected as (
    select case spec->>'breakdown' when 'unit' then a.unit_name when 'meeting' then a.meeting_label else pg_catalog.to_char(a.month,'YYYY-MM') end as label,
      pg_catalog.count(*)::integer as value
    from attributed a where a.at >= selected_month
      and (not (spec ? 'unitID') or a.unit = spec->>'unitID') and (not (spec ? 'caseType') or a.kind = spec->>'caseType')
    group by 1, case when spec->>'breakdown' = 'meeting' then a.meeting end
  ), plotted as (
    select label,value from selected where spec->>'breakdown' <> 'month'
    union all
    select pg_catalog.to_char(m.month,'YYYY-MM'),coalesce(s.value,0)
    from pg_catalog.generate_series(
      -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
      pg_catalog.date_trunc('month',selected_month at time zone 'America/New_York'),
      -- fixed-zone: Pulse months follow the stored Eastern reporting calendar, unchanged by #14987.
      pg_catalog.date_trunc('month',pg_catalog.now() at time zone 'America/New_York'),interval '1 month') m(month)
    left join selected s on s.label = pg_catalog.to_char(m.month,'YYYY-MM')
    where spec->>'breakdown' = 'month'
  )
  select coalesce((select pg_catalog.bool_and(people >= privacy_floor) from cells),true),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',label,'value',value) order by label) from plotted),'[]'::jsonb)
    into safe, rows;
  return pg_catalog.jsonb_build_object('rows',case when safe or measure = 'my_actions' then rows else '[]'::jsonb end,
    'withheld',not safe and measure <> 'my_actions','privacyFloor',privacy_floor,'person',measure = 'my_actions',
    'countedFrom',explanation,'period',spec->>'period','form',spec->>'form');
end;
$function$;

-- public.get_chapter_standing, from 20261002135600_restore_review_hotfixes.sql
create or replace function public.get_chapter_standing()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  k constant integer := 25;
  q_end timestamptz;
  q_start timestamptz;
  period_label text;
  cohort integer;
  my_total bigint;
  ahead integer;
  pct numeric;
  standing text;
  cohort_band text;
begin
  if caller is null or not (select private.mfa_satisfied()) then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select chapter_id into caller_chapter
  from public.member_profiles
  where id = caller;

  q_end := pg_catalog.date_trunc('quarter', now() at time zone 'America/New_York') at time zone 'America/New_York';
  q_start := (pg_catalog.date_trunc('quarter', now() at time zone 'America/New_York') - interval '3 months') at time zone 'America/New_York';
  period_label := pg_catalog.to_char(q_start at time zone 'America/New_York', 'YYYY "Q"Q');

  -- Quarterly "give to view": a locked member gets no chapter standing.
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'quarterly_survey_gate', 'locked', true,
      'minCohort', k, 'period', period_label, 'generatedAt', now());
  end if;

  if caller_chapter is null then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'minCohort', k, 'period', period_label, 'generatedAt', now());
  end if;

  -- MATERIALIZED is load-bearing: each aggregate below reads the compact
  -- per-member result, while the event table and profile join execute once.
  with member_totals as materialized (
    select e.user_id, pg_catalog.sum(e.points)::bigint as total
    from public.member_point_events e
    join public.member_profiles p on p.id = e.user_id
    where p.chapter_id = caller_chapter
      and e.occurred_at >= q_start
      and e.occurred_at < q_end
    group by e.user_id
  ), ranked as (
    select total,
      coalesce(
        pg_catalog.max(total) filter (where user_id = caller) over (),
        0::bigint
      ) as caller_total
    from member_totals
  )
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.max(caller_total), 0)::bigint,
    pg_catalog.count(*) filter (where total > caller_total)::integer
  into cohort, my_total, ahead
  from ranked;

  if cohort < k then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'minCohort', k, 'period', period_label, 'generatedAt', now());
  end if;

  pct := ahead::numeric / cohort;
  standing := case
    when my_total = 0 then 'active'
    when pct < 0.10 then 'top10'
    when pct < 0.25 then 'top25'
    when pct < 0.50 then 'topHalf'
    else 'active'
  end;
  cohort_band := case
    when cohort >= 100 then '100+'
    when cohort >= 50 then '50-99'
    else '25-49'
  end;

  return pg_catalog.jsonb_build_object(
    'enoughData', true,
    'period', period_label,
    'cohortBand', cohort_band,
    'standingBand', standing,
    'generatedAt', now());
end;
$$;

-- private.chapter_connection_previous_quarter, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function private.chapter_connection_previous_quarter()
returns table (period_key text, starts_at timestamptz, ends_at timestamptz)
language sql
stable
set search_path = ''
as $function$
  -- #8876: the quarter is the Eastern quarter, so on a quarter's last evening
  -- (from 7 PM Eastern) the quarter still running is not yet the previous one.
  select
    pg_catalog.to_char(q.starts_at at time zone 'America/New_York', 'YYYY"Q"Q') as period_key,
    q.starts_at,
    q.ends_at
  from (
    select
      (pg_catalog.date_trunc('quarter', (select private.eastern_day())::timestamp) - interval '3 months') at time zone 'America/New_York' as starts_at,
      pg_catalog.date_trunc('quarter', (select private.eastern_day())::timestamp) at time zone 'America/New_York' as ends_at
  ) q;
$function$;
revoke all on function private.chapter_connection_previous_quarter() from public, anon, authenticated, service_role;

-- public.freeze_chapter_connection_issue_aggregates, from 20261003058000_switch_limits_caps_floors_lockouts.sql
create or replace function public.freeze_chapter_connection_issue_aggregates(p_selected_hat text, p_chapter_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  chapter text;
  quarter record;
  already boolean;
  topic_count integer;
  frozen_at timestamptz;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
org := private.mi1_require_selected_organization();
  chapter := private.chapter_connection_require_chapter(org, p_chapter_id);
  perform private.chapter_connection_require_hat(org, p_selected_hat, chapter, array['advisor', 'admin', 'vp']);

  select * into quarter from private.chapter_connection_previous_quarter();

  select r.frozen_at, r.published_topic_count into frozen_at, topic_count
  from private.chapter_connection_aggregate_runs r
  where r.chapter_id = chapter and r.period_key = quarter.period_key
  for update;
  already := found;

  if not already then
    frozen_at := pg_catalog.now();
    insert into private.chapter_connection_aggregate_runs
      (chapter_id, organization_id, period_key, period_starts_at, period_ends_at, frozen_at, published_topic_count)
    values (chapter, org, quarter.period_key, quarter.starts_at, quarter.ends_at, frozen_at, 0);

    insert into private.chapter_connection_issue_aggregates (chapter_id, period_key, topic_key, band)
    select
      chapter,
      quarter.period_key,
      per_topic.topic_key,
      -- Band by share of the window's contributors: at most a third, at most
      -- two thirds, or more. Integer arithmetic, so a boundary share lands on
      -- the same band the client-side preview assigns it.
      case
        when per_topic.contributors * 3 <= total.contributors then 'some'
        when per_topic.contributors * 3 <= total.contributors * 2 then 'many'
        else 'most'
      end
    from (
      select t.topic_key, pg_catalog.count(distinct t.contributor_user_id) as contributors
      from private.chapter_connection_source_tags t
      where t.chapter_id = chapter
        and t.organization_id = org
        and t.status = 'confirmed'
        and t.topic_key is not null
        and t.source_occurred_at >= quarter.starts_at
        and t.source_occurred_at < quarter.ends_at
      group by t.topic_key
    ) per_topic
    cross join (
      select pg_catalog.count(distinct t.contributor_user_id) as contributors
      from private.chapter_connection_source_tags t
      where t.chapter_id = chapter
        and t.organization_id = org
        and t.status = 'confirmed'
        and t.source_occurred_at >= quarter.starts_at
        and t.source_occurred_at < quarter.ends_at
    ) total
    where per_topic.contributors >= private.organization_limit(org, 'limits.intelligence.connection_issue_floor')
      and total.contributors - per_topic.contributors >= private.organization_limit(org, 'limits.intelligence.connection_issue_floor');
    get diagnostics topic_count = row_count;

    update private.chapter_connection_aggregate_runs r
    set published_topic_count = topic_count
    where r.chapter_id = chapter and r.period_key = quarter.period_key;

    if exists (
      select 1 from private.chapter_connection_profiles p
      where p.chapter_id = chapter
        and p.publication_status = 'published'
        and p.share_analyzed_issues
    ) then
      perform private.chapter_connection_bump_epoch();
    end if;

    perform private.chapter_connection_audit(org, chapter, 'chapter_connection_aggregates_frozen',
      pg_catalog.jsonb_build_object(
        'entityType', 'aggregate_period',
        'entityId', quarter.period_key,
        'operation', 'freeze',
        'count', topic_count
      ));
  end if;

  return pg_catalog.jsonb_build_object(
    'chapterId', chapter,
    'periodKey', quarter.period_key,
    'periodStartsAt', quarter.starts_at,
    'periodEndsAt', quarter.ends_at,
    'frozenAt', frozen_at,
    'alreadyFrozen', already,
    'topics', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', a.topic_key, 'band', a.band) order by a.topic_key)
      from private.chapter_connection_issue_aggregates a
      where a.chapter_id = chapter and a.period_key = quarter.period_key
    ), '[]'::jsonb)
  );
end;
$function$;

-- private.chapter_connection_workspace, from 20261218227000_chapter_handshake_direct_request_admin_only.sql
create or replace function private.chapter_connection_workspace(
  p_organization_id uuid,
  p_chapter_id text,
  p_can_publish boolean
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  row_data private.chapter_connection_profiles%rowtype;
  chapter_name text;
  has_row boolean;
  quarter record;
  latest_period text;
  latest_frozen_at timestamptz;
  profile jsonb;
  draft jsonb;
  analysis jsonb;
begin
  select c.name into chapter_name from public.chapters c where c.id = p_chapter_id;
  select * into row_data
  from private.chapter_connection_profiles p
  where p.chapter_id = p_chapter_id and p.organization_id = p_organization_id;
  has_row := found;

  profile := case
    when has_row
      and row_data.publication_status = 'published'
      and row_data.expires_at > pg_catalog.now()
    then private.chapter_connection_profile_projection(row_data, chapter_name)
    else null
  end;

  draft := case when has_row then pg_catalog.jsonb_build_object(
    'kind', row_data.kind,
    'location', pg_catalog.jsonb_build_object(
      'country', row_data.location_country,
      'state', row_data.location_state,
      'metro', row_data.location_metro
    ),
    'sectorKeys', pg_catalog.to_jsonb(row_data.sector_keys),
    'expertiseOffered', pg_catalog.to_jsonb(row_data.expertise_offered),
    'declaredIssueKeys', pg_catalog.to_jsonb(row_data.declared_issue_keys),
    'declaredLocalKey', row_data.declared_local_key,
    'declaredUnionFamilyKey', row_data.declared_union_family_key,
    'shareAnalyzedIssues', row_data.share_analyzed_issues,
    'profileRevision', row_data.profile_revision,
    'publication', pg_catalog.jsonb_build_object(
      'status', row_data.publication_status,
      'version', row_data.publication_version,
      'publishedAt', row_data.published_at,
      'expiresAt', row_data.expires_at,
      'withdrawnAt', row_data.withdrawn_at,
      'expired', row_data.publication_status = 'published' and row_data.expires_at <= pg_catalog.now()
    ),
    'consent', pg_catalog.jsonb_build_object(
      'version', row_data.consent_version,
      'recordedAt', row_data.consent_recorded_at,
      'hat', row_data.consent_hat
    ),
    'updatedAt', row_data.updated_at
  ) else null end;

  select * into quarter from private.chapter_connection_previous_quarter();
  select r.period_key, r.frozen_at into latest_period, latest_frozen_at
  from private.chapter_connection_aggregate_runs r
  where r.chapter_id = p_chapter_id
  order by r.period_key desc
  limit 1;
  analysis := pg_catalog.jsonb_build_object(
    'nextPeriodKey', quarter.period_key,
    'nextPeriodFrozen', exists (
      select 1 from private.chapter_connection_aggregate_runs r
      where r.chapter_id = p_chapter_id and r.period_key = quarter.period_key
    ),
    'latest', case when latest_period is null then null else pg_catalog.jsonb_build_object(
      'periodKey', latest_period,
      'frozenAt', latest_frozen_at,
      'topics', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', a.topic_key, 'band', a.band) order by a.topic_key)
        from private.chapter_connection_issue_aggregates a
        where a.chapter_id = p_chapter_id and a.period_key = latest_period
      ), '[]'::jsonb)
    ) end
  );

  return pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id,
    'chapterId', p_chapter_id,
    'chapterName', chapter_name,
    'profile', profile,
    'draft', draft,
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name) order by c.order_index, c.name, c.id)
      from public.chapters c
      where c.organization_id = p_organization_id
    ), '[]'::jsonb),
    'canPublish', coalesce(p_can_publish, false),
    'canRequestHandshake', coalesce(
      p_chapter_id = private.current_member_chapter()
      and private.member_has_chapter_staff_grant(p_chapter_id, array['admin']),
      false
    ),
    'hiddenChapterIds', coalesce((
      select pg_catalog.jsonb_agg(h.hidden_chapter_id order by h.hidden_chapter_id)
      from private.chapter_connection_hides h
      where h.chapter_id = p_chapter_id
    ), '[]'::jsonb),
    'analysis', analysis,
    'taxonomy', pg_catalog.jsonb_build_object(
      'issueKeys', pg_catalog.to_jsonb(private.chapter_connection_issue_keys()),
      'sectorKeys', pg_catalog.to_jsonb(private.chapter_connection_sector_keys()),
      'expertiseKeys', pg_catalog.to_jsonb(private.chapter_connection_expertise_keys()),
      'bands', pg_catalog.jsonb_build_array('some', 'many', 'most'),
      'consentVersion', private.chapter_connection_consent_version(),
      'publicationDays', private.chapter_connection_publication_days()
    )
  );
end;
$function$;

-- public.set_chapter_connection_source_tags, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function public.set_chapter_connection_source_tags(
  p_selected_hat text,
  p_chapter_id text,
  p_source_kind text,
  p_source_id uuid,
  p_topic_keys text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  chapter text;
  kind text;
  topics text[];
  contributor uuid;
  occurred_at timestamptz;
  source_chapter text;
  source_status text;
  confirmed integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_selected_organization();
  chapter := private.chapter_connection_require_chapter(org, p_chapter_id);
  perform private.chapter_connection_require_hat(org, p_selected_hat, chapter, array['advisor', 'admin', 'vp']);

  kind := pg_catalog.lower(pg_catalog.btrim(coalesce(p_source_kind, '')));
  if kind not in ('grievance', 'survey', 'feedback') then
    raise exception 'source kind invalid' using errcode = '22023';
  end if;
  if p_source_id is null then
    raise exception 'source record unavailable' using errcode = '22023';
  end if;
  topics := coalesce(array(
    select pg_catalog.lower(pg_catalog.btrim(key))
    from pg_catalog.unnest(coalesce(p_topic_keys, array[]::text[])) as key
  ), array[]::text[]);
  if pg_catalog.array_position(coalesce(p_topic_keys, array[]::text[]), null) is not null
     or not private.chapter_connection_keys_valid(topics, private.chapter_connection_issue_keys(), 10) then
    raise exception 'topic keys invalid' using errcode = '22023';
  end if;

  if kind = 'grievance' then
    select c.user_id, c.updated_at, c.status into contributor, occurred_at, source_status
    from public.member_cases c
    where c.id = p_source_id
      and c.organization_id = org
      and c.chapter_id = chapter;
    if not found
       or source_status <> 'resolved'
       or not private.casework_can_read(p_source_id)
       or not private.member_case_visible_to_caller(p_source_id) then
      raise exception 'source record unavailable' using errcode = '22023';
    end if;
  elsif kind = 'survey' then
    perform private.engagement_require_staff(org);
    select s.respondent_user_id, s.submitted_at, s.status, v.chapter_id
      into contributor, occurred_at, source_status, source_chapter
    from public.organization_survey_sessions s
    join public.organization_surveys v on v.id = s.survey_id
    where s.id = p_source_id
      and s.organization_id = org;
    if not found
       or source_status <> 'submitted'
       or occurred_at is null
       or not coalesce((
         source_chapter = chapter
         or (source_chapter is null and exists (
           select 1 from public.member_chapter_memberships m
           where m.user_id = contributor and m.chapter_id = chapter and m.status = 'active'
         ))
       ), false) then
      raise exception 'source record unavailable' using errcode = '22023';
    end if;
  else
    perform private.engagement_require_staff(org);
    select e.user_id, e.responded_at, e.state, pr.chapter_id
      into contributor, occurred_at, source_status, source_chapter
    from public.organization_pulse_events e
    join public.organization_pulse_prompts pr on pr.id = e.prompt_id
    where e.id = p_source_id
      and e.organization_id = org;
    if not found
       or source_status <> 'responded'
       or occurred_at is null
       or not coalesce((
         source_chapter = chapter
         or (source_chapter is null and exists (
           select 1 from public.member_chapter_memberships m
           where m.user_id = contributor and m.chapter_id = chapter and m.status = 'active'
         ))
       ), false) then
      raise exception 'source record unavailable' using errcode = '22023';
    end if;
  end if;

  update private.chapter_connection_source_tags t
  set status = 'removed', updated_at = pg_catalog.now()
  where t.source_kind = kind
    and t.source_id = p_source_id
    and t.status = 'confirmed'
    and t.topic_key <> all (topics);

  insert into private.chapter_connection_source_tags as t (
    organization_id, chapter_id, source_kind, case_id, survey_session_id, pulse_event_id,
    topic_key, contributor_user_id, source_occurred_at, status
  )
  select
    org, chapter, kind,
    case when kind = 'grievance' then p_source_id end,
    case when kind = 'survey' then p_source_id end,
    case when kind = 'feedback' then p_source_id end,
    key, contributor, occurred_at, 'confirmed'
  from pg_catalog.unnest(pg_catalog.array_prepend(null::text, topics)) as key
  on conflict (source_kind, source_id, topic_key) do update
    set status = 'confirmed',
        chapter_id = excluded.chapter_id,
        contributor_user_id = excluded.contributor_user_id,
        source_occurred_at = excluded.source_occurred_at,
        updated_at = pg_catalog.now();

  select pg_catalog.count(*)::integer into confirmed
  from private.chapter_connection_source_tags t
  where t.source_kind = kind and t.source_id = p_source_id and t.status = 'confirmed' and t.topic_key is not null;

  perform private.chapter_connection_audit(org, chapter, 'chapter_connection_source_tags_changed',
    pg_catalog.jsonb_build_object(
      'entityType', kind,
      'operation', 'set',
      'count', confirmed
    ));

  return pg_catalog.jsonb_build_object(
    'chapterId', chapter,
    'sourceKind', kind,
    'sourceId', p_source_id,
    'topicKeys', pg_catalog.to_jsonb(topics),
    'occurredAt', occurred_at,
    'periodKey', pg_catalog.to_char(occurred_at at time zone 'America/New_York', 'YYYY"Q"Q')
  );
end;
$function$;

-- public.get_member_union_statistics, from 20261104075000_learning_period_case_records.sql
create or replace function public.get_member_union_statistics()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  privacy_floor integer;
  generated timestamptz := pg_catalog.now();
  first_month timestamp;
  window_start timestamptz;
  months jsonb;
  wins_ok boolean;
  actions_ok boolean;
  outcomes jsonb;
  outcomes_ok boolean;
  chapters jsonb;
  open_ok boolean;
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('available', false, 'locked', true, 'reason', 'quarterly_survey_gate');
  end if;
  org := private.current_member_organization();
  if org is null or not private.is_organization_member(org) or not private.organization_is_union(org) then
    return pg_catalog.jsonb_build_object('available', false);
  end if;
  privacy_floor := greatest(coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), 10);
  first_month := pg_catalog.date_trunc('month', generated at time zone 'America/New_York') - interval '11 months';
  window_start := first_month at time zone 'America/New_York';

  with month_list as (
    select pg_catalog.generate_series(first_month, first_month + interval '11 months', interval '1 month') as month
  ), wins as (
    select pg_catalog.date_trunc('month', o.recorded_at at time zone 'America/New_York') as month,
      pg_catalog.count(*)::integer as value,
      pg_catalog.count(distinct o.user_id)::integer as people
    from public.member_case_outcomes o
    join public.member_cases c on c.id = o.case_id and c.learning_undone_at is null
    where c.organization_id = org
      and c.status = 'resolved'
      and o.outcome in ('upheld', 'settled')
      and o.recorded_at >= window_start
    group by 1
  ), actions as (
    select pg_catalog.date_trunc('month', p.joined_at at time zone 'America/New_York') as month,
      pg_catalog.count(*)::integer as value,
      pg_catalog.count(distinct p.user_id)::integer as people
    from public.digital_action_participants p
    where p.organization_id = org
      and p.joined_at >= window_start
    group by 1
  )
  select
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'month', pg_catalog.to_char(l.month, 'YYYY-MM'),
      'wins', coalesce(w.value, 0),
      'actions', coalesce(a.value, 0)
    ) order by l.month),
    pg_catalog.bool_and(coalesce(w.people, 0) = 0 or w.people >= privacy_floor),
    pg_catalog.bool_and(coalesce(a.people, 0) = 0 or a.people >= privacy_floor)
  into months, wins_ok, actions_ok
  from month_list l
  left join wins w on w.month = l.month
  left join actions a on a.month = l.month;

  with kinds(outcome, position) as (
    values ('upheld', 1), ('settled', 2), ('withdrawn', 3), ('denied', 4), ('other', 5)
  ), counted as (
    select o.outcome,
      pg_catalog.count(*)::integer as value,
      pg_catalog.count(distinct o.user_id)::integer as people
    from public.member_case_outcomes o
    join public.member_cases c on c.id = o.case_id and c.learning_undone_at is null
    where c.organization_id = org
      and c.status = 'resolved'
      and o.recorded_at >= window_start
    group by o.outcome
  )
  select
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('outcome', k.outcome, 'count', coalesce(n.value, 0)) order by k.position),
    pg_catalog.bool_and(coalesce(n.people, 0) = 0 or n.people >= privacy_floor)
  into outcomes, outcomes_ok
  from kinds k
  left join counted n on n.outcome = k.outcome;

  with chapter_rows as (
    select ch.id, ch.name, ch.order_index,
      (select pg_catalog.count(distinct cm.user_id)::integer
         from public.member_chapter_memberships cm
        where cm.chapter_id = ch.id and cm.status = 'active') as members,
      (select pg_catalog.count(*)::integer from public.member_cases c
        where c.organization_id = org and c.chapter_id = ch.id and c.status = 'active' and c.learning_undone_at is null) as open_cases,
      (select pg_catalog.count(distinct c.user_id)::integer from public.member_cases c
        where c.organization_id = org and c.chapter_id = ch.id and c.status = 'active' and c.learning_undone_at is null) as open_people
    from public.chapters ch
    where ch.organization_id = org
  )
  select
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'members', case when r.members >= privacy_floor then r.members else null end,
      'openCases', r.open_cases
    ) order by r.order_index, r.name, r.id),
    coalesce(pg_catalog.bool_and(r.open_people = 0 or r.open_people >= privacy_floor), true)
  into chapters, open_ok
  from chapter_rows r;

  -- A withheld column leaves the chapter rows without it.
  chapters := coalesce((
    select pg_catalog.jsonb_agg(
      case when open_ok then row.value else row.value - 'openCases' end
      order by row.ordinality)
    from pg_catalog.jsonb_array_elements(coalesce(chapters, '[]'::jsonb)) with ordinality as row(value, ordinality)
  ), '[]'::jsonb);

  return pg_catalog.jsonb_build_object(
    'available', true,
    'generatedAt', generated,
    'privacyFloor', privacy_floor,
    'windowStart', pg_catalog.to_char(first_month, 'YYYY-MM'),
    'wins', case when wins_ok
      then pg_catalog.jsonb_build_object('withheld', false, 'months', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('month', m.value ->> 'month', 'count', (m.value ->> 'wins')::integer)) from pg_catalog.jsonb_array_elements(months) m))
      else pg_catalog.jsonb_build_object('withheld', true) end,
    'actions', case when actions_ok
      then pg_catalog.jsonb_build_object('withheld', false, 'months', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('month', m.value ->> 'month', 'count', (m.value ->> 'actions')::integer)) from pg_catalog.jsonb_array_elements(months) m))
      else pg_catalog.jsonb_build_object('withheld', true) end,
    'outcomes', case when outcomes_ok
      then pg_catalog.jsonb_build_object('withheld', false, 'rows', outcomes)
      else pg_catalog.jsonb_build_object('withheld', true) end,
    'chapters', pg_catalog.jsonb_build_object(
      'rows', chapters,
      'openCasesWithheld', not open_ok
    )
  );
end;
$function$;

-- public.get_member_engagement_snapshot, from 20261113145500_visible_days_eastern_day.sql
create or replace function public.get_member_engagement_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  current_period text := pg_catalog.to_char((select private.eastern_day()), 'YYYY')
    || '-Q' || pg_catalog.date_part('quarter', (select private.eastern_day()))::integer;
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if org is null then
    return pg_catalog.jsonb_build_object(
      'quarterlyGate', pg_catalog.jsonb_build_object(
        'periodKey', current_period,
        'surveyId', null,
        'required', false,
        'completed', false,
        'unlocked', true
      ),
      'surveys', '[]'::jsonb,
      'pulsePrompts', '[]'::jsonb,
      'livePolls', '[]'::jsonb,
      'workspace', pg_catalog.jsonb_build_object(
        'moduleOrder', '["inbox","surveys","tasks","cases"]'::jsonb,
        'hiddenModules', '[]'::jsonb
      ),
      'actions', '[]'::jsonb,
      'briefings', '[]'::jsonb
    );
  end if;
  if not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  return private.engagement_member_snapshot_scoped();
end;
$function$;

-- private.quarterly_survey_gate_state, from 20261113145500_visible_days_eastern_day.sql
create or replace function private.quarterly_survey_gate_state(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := p_organization_id;
  actor uuid := (select auth.uid());
  actor_chapter text := private.current_member_chapter();
  current_period text := pg_catalog.to_char((select private.eastern_day()), 'YYYY')
    || '-Q' || pg_catalog.date_part('quarter', (select private.eastern_day()))::integer;
  gate_enabled boolean;
  is_admin boolean;
  survey public.organization_surveys%rowtype;
  answerable boolean;
  session_status text;
  completed boolean;
  gate_reason text;
begin
  gate_enabled := private.organization_feature_enabled(org, 'features.engagement_voice.quarterly_survey_gate');
  is_admin := private.has_organization_role(org, array['admin']);

  select * into survey
  from public.organization_surveys s
  where s.organization_id = org
    and s.cadence = 'quarterly'
    and s.period_key = current_period
    and s.status in ('open', 'closed')
  order by case when s.status = 'open' then 0 else 1 end, s.updated_at desc
  limit 1;

  if not found then
    return pg_catalog.jsonb_build_object(
      'periodKey', current_period, 'surveyId', null, 'required', false,
      'completed', false, 'unlocked', true,
      'reason', case when is_admin then 'admin' when not gate_enabled then 'disabled' else 'no_survey' end,
      'gateEnabled', gate_enabled
    );
  end if;

  answerable := survey.status = 'open'
    and (survey.chapter_id is null or survey.chapter_id = actor_chapter)
    and (survey.opens_at is null or survey.opens_at <= pg_catalog.now())
    and (survey.closes_at is null or survey.closes_at > pg_catalog.now());

  select session.status into session_status
  from public.organization_survey_sessions session
  where session.organization_id = org
    and session.survey_id = survey.id
    and session.respondent_user_id = actor;
  completed := coalesce(session_status = 'submitted', false);

  gate_reason := case
    when is_admin then 'admin'
    when not gate_enabled then 'disabled'
    when completed then 'completed'
    when not answerable then 'unavailable'
    else 'incomplete'
  end;

  return pg_catalog.jsonb_build_object(
    'periodKey', current_period,
    'surveyId', survey.id,
    'title', survey.title,
    'required', answerable,
    'completed', completed,
    'unlocked', gate_reason <> 'incomplete',
    'reason', gate_reason,
    'gateEnabled', gate_enabled,
    'status', coalesce(session_status, 'not_started'),
    'closesAt', survey.closes_at
  );
end;
$function$;

drop function private.record_report_clocks(timestamptz);
drop function private.report_day_start(uuid, text, date);
drop function private.report_day(uuid, text, timestamptz);


-- ===== Notices, digests and the current week =====

drop function private.case_deadline_notice_sweep(integer);
drop function private.staff_deadline_notice_sweep(integer);
drop function private.usage_digest_windows(text,date);
drop function private.issue_digest_completed_week(uuid,timestamp with time zone);
drop function private.issue_intelligence_family_signal(uuid,text,timestamp with time zone,integer,timestamp with time zone,timestamp with time zone);

-- private.award_steward_interaction, from 20261201175318_reward_economy_per_organization.sql
create or replace function private.award_steward_interaction()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform private.lock_case_graph(array[new.user_id], array[]::uuid[]);
declare
  award_org uuid := private.reward_organization_for_member(new.user_id);
  award_scope uuid := private.reward_economy_scope(award_org);
  rule record;
  awarded_this_week integer;
begin
  if new.handled_by = new.user_id then
    return new;
  end if;
  select points, weekly_cap into rule
  from private.reward_point_rules_for(award_org)
  where action_kind = 'steward' and points > 0;
  if not found then
    return new;
  end if;
  if rule.weekly_cap is not null then
    select count(*) into awarded_this_week
    from public.member_point_events
    where user_id = new.user_id and action_kind = 'steward'
      and (organization_id is null or organization_id = award_scope)
      and occurred_at >= pg_catalog.date_trunc('week', now());
    if awarded_this_week >= rule.weekly_cap then
      return new;
    end if;
  end if;
  insert into public.member_point_events (user_id, action_key, action_kind, points, organization_id)
  values (new.user_id, 'steward-' || new.id::text, 'steward', rule.points, award_scope)
  on conflict (user_id, action_key) do nothing;
  return new;
end;
end;
$$;

-- private.case_deadline_notice_sweep, from 20261123104000_case_deadline_time_zones.sql
create or replace function private.case_deadline_notice_sweep()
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
    select c.id, c.user_id, (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) as days_left
    from public.member_cases c
    where c.status = 'active' and c.learning_undone_at is null
      and c.deadline is not null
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
      perform private.notify_member(
        r.user_id,
        case when r.days_left <= 0 then 'deadline.case.today' else 'deadline.case.tomorrow' end,
        '{}'::jsonb, 'deadlines');
    elsif r.days_left <= 3 then
      update public.member_cases
        set deadline_notice_3_sent_at = now(),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), 'deadlines');
    else
      update public.member_cases
        set deadline_notice_7_sent_at = now()
        where id = r.id;
      perform private.notify_member(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), 'deadlines');
    end if;
  end loop;
  begin
    perform private.staff_deadline_notice_sweep();
  exception
    when query_canceled then
      raise;
    when others then
      raise warning 'staff_deadline_notice_sweep failed: % (%)', sqlerrm, sqlstate;
  end;
end;
end;
$function$;

-- private.enqueue_notification_deliveries, from 20261216120300_task_history_and_service_updates_part3.sql
create or replace function private.enqueue_notification_deliveries()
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
    select pg_catalog.count(*) into recent_hour
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '1 hour';
    select pg_catalog.count(*) into recent_day
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '24 hours';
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
    -- fixed-zone: Preserve the legacy counter's shared read/write bucket until #9446 migrates it.
    where c.day = (select private.eastern_day()) and notification_org is null;
    if notification_org is not null then
      select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
      from private.organization_notification_outbound_counters c
      -- fixed-zone: Preserve existing tenant rate buckets until #9446 migrates their readers and writers together.
      where c.organization_id = notification_org and c.day = (select private.eastern_day());
    end if;
    if recent_hour >= max_per_recipient_hour then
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
      -- fixed-zone: Preserve the legacy counter's shared read/write bucket until #9446 migrates it.
      values ((select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (day, shard) do update
        set enqueued = private.notification_outbound_counters.enqueued + 1;
    else
      insert into private.organization_notification_outbound_counters
        (organization_id, day, shard, enqueued)
      -- fixed-zone: Preserve existing tenant rate buckets until #9446 migrates their readers and writers together.
      values (notification_org, (select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (organization_id, day, shard) do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + 1;
    end if;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'email'
    where not (new.kind = 'general' and coalesce(new.copy_key, '') in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published'))
    on conflict (notification_id, channel) do nothing;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'push'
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

-- private.generate_analytics_usage_digests, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function private.generate_analytics_usage_digests(
  p_now timestamptz default pg_catalog.now(),
  p_limit integer default 200,
  p_force boolean default false
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  local_now timestamp := coalesce(p_now, pg_catalog.now()) at time zone 'America/New_York';
  org record;
  period text;
  window_row record;
  first_start date;
  last_end date;
  buckets jsonb;
  deltas jsonb;
  bucket jsonb;
  floor_size integer;
  inserted integer := 0;
  added integer;
  org_inserted integer;
  has_data boolean;
begin
  if not coalesce(p_force, false) and pg_catalog.date_part('hour', local_now) < 9 then
    return 0;
  end if;
  delete from private.analytics_usage_digests d
  where not exists (select 1 from public.organizations o where o.id = d.organization_id);
  delete from private.analytics_usage_digest_visits v
  where v.window_start < ((coalesce(p_now, pg_catalog.now()) at time zone 'America/New_York')::date - 112)
     or not exists (select 1 from public.organizations o where o.id = v.organization_id);

  for org in
    select o.id
    from public.organizations o
    where o.status = 'active' and o.kind = 'union'
      and private.organization_feature_enabled(o.id, 'features.analytics.ai_usage_digest')
      and not exists (
        select 1 from private.analytics_usage_digest_visits v
        where v.organization_id = o.id
          and v.period = 'weekly'
          and v.window_start = (select min(w.bucket_start) from private.usage_digest_windows('weekly', p_now) w)
      )
    order by o.id
    limit greatest(1, least(coalesce(p_limit, 200), 1000))
  loop
    begin
    org_inserted := 0;
    floor_size := greatest(25, coalesce(private.organization_limit(org.id, 'limits.analytics.ai_usage_digest_min_cohort'), 25),
      coalesce(private.organization_limit(org.id, 'limits.analytics.anonymity_floor'), 25));
    foreach period in array array['weekly', 'monthly'] loop
      buckets := '[]'::jsonb;
      deltas := '[]'::jsonb;
      first_start := null;
      last_end := null;
      for window_row in select w.bucket_start, w.bucket_end from private.usage_digest_windows(period, p_now) w order by w.bucket_start loop
        -- An interval stored by an earlier release keeps its first figures
        -- and suppression decision: a recount after account deletion or a
        -- floor change would differ from the published one by exactly what
        -- left the interval, and the difference would be subtractable.
        select b.value into bucket
        from private.analytics_usage_digests d
        cross join lateral pg_catalog.jsonb_array_elements(d.buckets) b
        where d.organization_id = org.id
          and (b.value ->> 'start')::date = window_row.bucket_start
          and (b.value ->> 'end')::date = window_row.bucket_end
        order by d.generated_at, d.id
        limit 1;
        -- Stored under a lower floor than today's: keep it dark rather than
        -- recount it.
        if bucket is not null and coalesce((bucket ->> 'minCohort')::integer, 0) < floor_size then
          bucket := private.usage_digest_withheld_bucket(window_row.bucket_start, window_row.bucket_end, floor_size);
        end if;
        if bucket is null then
          bucket := private.usage_digest_bucket(org.id, window_row.bucket_start, window_row.bucket_end, floor_size);
          -- A bucket that passed its own floors still withholds a figure when
          -- the people it adds beyond its separately publishable inner weeks
          -- are under the floor (project decision Q40 = A; F1 for check-ins).
          if (bucket ->> 'suppressed')::boolean is false
            and not private.usage_digest_window_publishable(org.id, window_row.bucket_start, window_row.bucket_end, floor_size, 'page_view') then
            bucket := private.usage_digest_withheld_bucket(window_row.bucket_start, window_row.bucket_end, floor_size);
          elsif bucket ->> 'checkins' is not null
            and not private.usage_digest_window_publishable(org.id, window_row.bucket_start, window_row.bucket_end, floor_size, 'meeting_check_in') then
            bucket := bucket || pg_catalog.jsonb_build_object('checkins', null);
          end if;
        end if;
        buckets := buckets || pg_catalog.jsonb_build_array(bucket);
        first_start := coalesce(first_start, window_row.bucket_start);
        last_end := window_row.bucket_end;
      end loop;
      insert into private.analytics_usage_digest_visits (organization_id, period, window_start)
      values (org.id, period, first_start)
      on conflict on constraint analytics_usage_digest_visits_pkey do nothing;
      -- The last two buckets are the comparison the old digest reported
      -- (de7df4b57c^:lib/analytics/usage-digest.ts deltas). A withheld figure
      -- on either side reports direction 'unknown' and no figures.
      if pg_catalog.jsonb_array_length(buckets) >= 2 then
        deltas := (
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'metric', metric.name,
            'current', current_bucket.value -> metric.name,
            'previous', previous_bucket.value -> metric.name,
            'direction', private.usage_digest_direction(
              (current_bucket.value ->> metric.name)::integer,
              (previous_bucket.value ->> metric.name)::integer)
          ) order by metric.ordinality), '[]'::jsonb)
          from pg_catalog.unnest(array['actors', 'checkins']) with ordinality as metric(name, ordinality)
          cross join lateral (select buckets -> (pg_catalog.jsonb_array_length(buckets) - 1) as value) current_bucket
          cross join lateral (select buckets -> (pg_catalog.jsonb_array_length(buckets) - 2) as value) previous_bucket
        );
      end if;
      has_data := exists (
        select 1 from pg_catalog.jsonb_array_elements(buckets) element
        where (element.value ->> 'suppressed')::boolean is false
          and (element.value ->> 'actors')::integer > 0
      );
      insert into private.analytics_usage_digests (
        organization_id, period, window_start, window_end, buckets, deltas, has_data, ai_status
      ) values (
        org.id, period, first_start, last_end, buckets, deltas,
        has_data,
        case when has_data and private.organization_feature_enabled(org.id, 'features.analytics.ai_usage_digest_wording')
          then 'available' else 'not_requested' end
      )
      on conflict on constraint analytics_usage_digests_one_per_window do nothing;
      get diagnostics added = row_count;
      org_inserted := org_inserted + added;
    end loop;
    inserted := inserted + org_inserted;
    exception when others then
      -- Do not expose SQL error details or hold later organizations behind a
      -- repeatedly failing first row. Retry this organization next window.
      insert into private.analytics_usage_digest_visits (organization_id, period, window_start)
      select org.id, 'weekly', min(w.bucket_start) from private.usage_digest_windows('weekly', p_now) w
      on conflict on constraint analytics_usage_digest_visits_pkey do nothing;
      raise warning 'usage digest organization skipped (SQLSTATE %)', sqlstate;
    end;
  end loop;
  return inserted;
end;
$function$;

-- private.generate_issue_intelligence_weekly_digests, from 20261028080000_platform_organization_boundary.sql
create or replace function private.generate_issue_intelligence_weekly_digests(
  p_now timestamptz default pg_catalog.now(),
  p_limit integer default 200,
  p_force boolean default false
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  local_now timestamp := coalesce(p_now, pg_catalog.now()) at time zone 'America/New_York';
  week record;
  org record;
  family text;
  signal jsonb;
  floor_size integer;
  inserted integer := 0;
  added integer;
begin
  if not coalesce(p_force, false)
     and (pg_catalog.date_part('isodow', local_now) <> 1 or pg_catalog.date_part('hour', local_now) < 9) then
    return 0;
  end if;
  select * into week from private.issue_digest_completed_week(p_now);
  delete from private.issue_intelligence_weekly_digests d
  where not exists (select 1 from public.organizations o where o.id = d.organization_id);
  delete from private.issue_intelligence_digest_visits v
  where v.window_start < week.window_start - 56
     or not exists (select 1 from public.organizations o where o.id = v.organization_id);

  for org in
    select o.id
    from public.organizations o
    where o.status = 'active' and o.kind = 'union'
      and private.organization_feature_enabled(o.id, 'features.intelligence.issue_signals')
      and private.organization_feature_enabled(o.id, 'features.intelligence.weekly_digest')
      and not exists (
        select 1 from private.issue_intelligence_digest_visits v
        where v.organization_id = o.id and v.window_start = week.window_start
      )
    order by o.id
    limit greatest(1, least(coalesce(p_limit, 200), 1000))
  loop
    insert into private.issue_intelligence_digest_visits (organization_id, window_start)
    values (org.id, week.window_start)
    on conflict on constraint issue_intelligence_digest_visits_pkey do nothing;
    floor_size := greatest(15, coalesce(private.organization_limit(org.id, 'limits.intelligence.issue_signal_min_segment'), 15));
    foreach family in array array['retaliation_protected_activity_pressure', 'contract_rights_confusion'] loop
      if family = 'retaliation_protected_activity_pressure'
         and not private.organization_feature_enabled(org.id, 'features.intelligence.issue_signals_retaliation_family') then
        continue;
      end if;
      if family = 'contract_rights_confusion'
         and not private.organization_feature_enabled(org.id, 'features.intelligence.issue_signals_contract_rights_family') then
        continue;
      end if;
      -- The old digest used the completed week as its window (weekly-digest-store.ts:259-276).
      signal := private.issue_intelligence_family_signal(org.id, family, week.ends_at, 7);
      if not (signal ->> 'active')::boolean or (signal ->> 'contributors')::integer < floor_size then
        continue;
      end if;
      insert into private.issue_intelligence_weekly_digests (
        organization_id, window_start, window_end, thread_family, confidence_label, trend, evidence, recommendations, ai_status
      ) values (
        org.id, week.window_start, week.window_end, family,
        case signal ->> 'confidence' when 'strong' then 'high' when 'active' then 'medium' else 'low' end,
        signal ->> 'trend',
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'evidenceFamilies', signal -> 'evidenceFamilies',
          'qa', private.issue_digest_band((signal #>> '{evidence,qa}')::integer),
          'messages', private.issue_digest_band((signal #>> '{evidence,messages}')::integer),
          'cases', private.issue_digest_band((signal #>> '{evidence,cases}')::integer),
          'polls', private.issue_digest_band((signal #>> '{evidence,polls}')::integer),
          'retaliationReports', private.issue_digest_band((signal #>> '{evidence,retaliationReports}')::integer),
          'kyr', private.issue_digest_band((signal #>> '{evidence,kyr}')::integer),
          'reviewedThemes', case when (signal #>> '{evidence,reviewedThemes}')::boolean then true end
        )),
        private.issue_digest_recommendations(signal, private.organization_limit(org.id, 'limits.intelligence.digest_max_recommendations')),
        case when private.organization_feature_enabled(org.id, 'features.intelligence.weekly_digest_ai')
          then 'available' else 'not_requested' end
      )
      on conflict on constraint issue_intelligence_weekly_digests_one_per_week do nothing;
      get diagnostics added = row_count;
      inserted := inserted + added;
    end loop;
  end loop;
  return inserted;
end;
$function$;

-- private.issue_intelligence_family_signal, from 20261104111500_learning_period_messages_notices_invites_exports.sql
create or replace function private.issue_intelligence_family_signal(
  p_organization_id uuid,
  p_family text,
  p_as_of timestamptz default pg_catalog.now(),
  p_window_days integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  window_end timestamptz := coalesce(p_as_of, pg_catalog.now());
  window_days integer := coalesce(p_window_days, 30);
  window_start timestamptz;
  prior_start timestamptz;
  retaliation boolean;
  qa_count integer := 0; qa_prior integer := 0;
  message_count integer := 0; message_senders integer := 0; message_prior integer := 0;
  case_count integer := 0; case_prior integer := 0;
  poll_count integer := 0; poll_prior integer := 0;
  report_count integer := 0; report_prior integer := 0;
  checklist_count integer := 0; checklist_prior integer := 0;
  reviewed_theme boolean := false;
  people_by_evidence jsonb := '{}'::jsonb;
  families text[] := array[]::text[];
  direct boolean := false;
  contributors integer := 0;
  confidence text := null;
  active boolean := false;
  current_total integer;
  prior_total integer;
  trend text;
begin
  if p_organization_id is null or p_family not in ('contract_rights_confusion', 'retaliation_protected_activity_pressure') then
    raise exception 'invalid issue intelligence family' using errcode = '22023';
  end if;
  if window_days not between 1 and 90 then
    raise exception 'invalid issue intelligence window' using errcode = '22023';
  end if;
  -- The old engine looked back 30 days (load-evidence.ts:7); the old weekly
  -- digest used the completed week. Trend compares the same-length window
  -- immediately before.
  window_start := window_end - pg_catalog.make_interval(days => window_days);
  prior_start := window_end - pg_catalog.make_interval(days => window_days * 2);
  retaliation := p_family = 'retaliation_protected_activity_pressure';

  -- Every evidence row is (evidence, person, occurred_at) inside this tenant,
  -- over the current and the prior window (for the trend).
  with evidence(evidence, person, occurred_at) as (
    -- Q&A: the organization's own forum questions (titles and bodies are
    -- already readable by every member of the organization).
    select 'qa', q.author_user_id, q.created_at
    from public.member_qa_questions q
    where q.organization_id = p_organization_id
      and q.deleted_at is null
      and q.created_at >= prior_start and q.created_at <= window_end
      and case when retaliation
        then private.issue_signal_retaliation_text(q.title || ' ' || q.body)
        else private.issue_signal_contract_rights_text(q.title || ' ' || q.body) end
    union all
    -- Messages: inbound member messages and their conversation title, stamped
    -- with the conversation's organization when it was created. Redacted
    -- rows have no text and are skipped.
    select 'messages', m.user_id, m.created_at
    from public.member_messages m
    join public.member_conversations c on c.id = m.conversation_id
      and c.organization_id = p_organization_id and m.learning_removal_held_at is null
    join public.organization_memberships om
      on om.organization_id = p_organization_id and om.user_id = c.user_id and om.status = 'active'
    where m.sender_kind = 'member'
      and m.redacted_at is null
      and m.created_at >= prior_start and m.created_at <= window_end
      and case when retaliation
        then private.issue_signal_retaliation_text(c.title || ' ' || m.body)
        else private.issue_signal_contract_rights_text(c.title || ' ' || m.body) end
    union all
    -- Cases: category and cited contract articles only; never titles or
    -- narratives; restricted cases never count.
    select 'cases', mc.user_id, mc.created_at
    from public.member_cases mc
    where mc.organization_id = p_organization_id
      and not mc.is_restricted and mc.learning_undone_at is null
      and mc.created_at >= prior_start and mc.created_at <= window_end
      and case when retaliation
        then private.issue_signal_retaliation_text(mc.case_type)
        else private.issue_signal_contract_rights_text(mc.case_type)
          or pg_catalog.btrim(coalesce(mc.articles, '')) <> '' end
    union all
    -- Polls (contract rights): member weekly-question submissions ...
    select 'polls', w.user_id, w.created_at
    from public.member_weekly_questions w
    join public.chapters ch on ch.id = w.chapter_id and ch.organization_id = p_organization_id
    where not retaliation
      and w.created_at >= prior_start and w.created_at <= window_end
      and private.issue_signal_contract_rights_text(w.body)
    union all
    -- ... and contextual pulse responses to a staff-written contract prompt.
    select 'polls', e.user_id, e.responded_at
    from public.organization_pulse_events e
    join public.organization_pulse_prompts pr on pr.id = e.prompt_id and pr.organization_id = p_organization_id
    where not retaliation
      and e.organization_id = p_organization_id
      and e.state = 'responded'
      and e.responded_at >= prior_start and e.responded_at <= window_end
      and private.issue_signal_contract_rights_text(pr.question)
    union all
    -- Retaliation reports (old retaliation_flags): submitted, not withdrawn.
    select 'retaliation_reports', r.reporter_user_id, r.created_at
    from public.casework_retaliation_reports r
    where retaliation
      and r.organization_id = p_organization_id
      and r.status <> 'withdrawn'
      and r.created_at >= prior_start and r.created_at <= window_end
    union all
    -- Know-your-rights emergency checklists (old kyr family) for discipline
    -- scenarios, the current equivalent of the old harassment checklist.
    select 'kyr', k.member_user_id, k.updated_at
    from public.member_emergency_checklists k
    where retaliation
      and k.organization_id = p_organization_id
      and k.scenario in ('disciplinary_meeting', 'pre_discipline_response')
      and k.updated_at >= prior_start and k.updated_at <= window_end
  )
  select
    pg_catalog.count(*) filter (where e.evidence = 'qa' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'qa' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'messages' and e.occurred_at >= window_start),
    pg_catalog.count(distinct e.person) filter (where e.evidence = 'messages' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'messages' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'cases' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'cases' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'polls' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'polls' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'retaliation_reports' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'retaliation_reports' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'kyr' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'kyr' and e.occurred_at < window_start),
    -- People per evidence family in the current window, used only to apply
    -- the privacy floor below; never returned to any caller.
    pg_catalog.jsonb_build_object(
      'qa', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'qa' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'messages', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'messages' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'cases', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'cases' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'polls', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'polls' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'retaliation_reports', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'retaliation_reports' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'kyr', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'kyr' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb)
    )
  into qa_count, qa_prior, message_count, message_senders, message_prior, case_count, case_prior,
    poll_count, poll_prior, report_count, report_prior, checklist_count, checklist_prior, people_by_evidence
  from evidence e;

  -- Reviewed issue themes: the organization's own frozen, privacy-banded
  -- connection aggregates from roughly the last two quarters. They carry no
  -- people and never count toward the privacy floor.
  select exists (
    select 1
    from private.chapter_connection_issue_aggregates a
    join private.chapter_connection_aggregate_runs run
      on run.chapter_id = a.chapter_id and run.period_key = a.period_key
    where run.organization_id = p_organization_id
      and run.period_ends_at >= window_end - interval '200 days'
      and run.period_ends_at <= window_end
      and a.band in ('many', 'most')
      and a.topic_key = any (case when retaliation
        then array['discrimination']
        else array['contract-enforcement', 'discipline'] end)
  ) into reviewed_theme;

  if retaliation then
    if report_count >= 1 then families := families || 'retaliation_reports'::text; direct := true; end if;
    if checklist_count >= 1 then families := families || 'kyr'::text; direct := true; end if;
    if message_count >= 2 and message_senders >= 1 then families := families || 'messages'::text; end if;
    if case_count >= 1 then families := families || 'cases'::text; end if;
    if qa_count >= 1 then families := families || 'qa'::text; end if;
    if reviewed_theme then families := families || 'reviewed_themes'::text; end if;
    active := direct and pg_catalog.cardinality(families) >= 2;
  else
    if qa_count >= 2 then families := families || 'qa'::text; end if;
    if message_count >= 3 and message_senders >= 2 then families := families || 'messages'::text; end if;
    if case_count >= 1 then families := families || 'cases'::text; end if;
    if poll_count >= 1 then families := families || 'polls'::text; end if;
    if reviewed_theme then families := families || 'reviewed_themes'::text; end if;
    active := pg_catalog.cardinality(families) >= 2;
  end if;

  if active then
    confidence := case
      when pg_catalog.cardinality(families) >= 4 then 'strong'
      when pg_catalog.cardinality(families) >= 3 then 'active'
      else 'emerging' end;
  end if;

  -- Distinct people behind the evidence families that made this one active.
  select pg_catalog.count(distinct person.value)
  into contributors
  from pg_catalog.jsonb_each(people_by_evidence) by_family
  cross join lateral pg_catalog.jsonb_array_elements_text(by_family.value) person
  where by_family.key = any (families);

  current_total := qa_count + message_count + case_count + poll_count + report_count + checklist_count;
  prior_total := qa_prior + message_prior + case_prior + poll_prior + report_prior + checklist_prior;
  trend := case
    when current_total >= prior_total + 2 and current_total * 4 >= prior_total * 5 then 'rising'
    when prior_total >= current_total + 2 and current_total * 4 <= prior_total * 3 then 'declining'
    else 'stable' end;

  return pg_catalog.jsonb_build_object(
    'family', p_family,
    'threadKey', case when retaliation then 'retaliation-protected-activity-pressure' else 'contract-rights-confusion' end,
    'active', active,
    'confidence', confidence,
    'evidenceFamilies', pg_catalog.to_jsonb(families),
    'trend', trend,
    'contributors', contributors,
    'windowStart', window_start,
    'windowEnd', window_end,
    'windowDays', window_days,
    'evidence', pg_catalog.jsonb_build_object(
      'qa', qa_count, 'messages', message_count, 'messageSenders', message_senders,
      'cases', case_count, 'polls', poll_count, 'retaliationReports', report_count,
      'kyr', checklist_count, 'reviewedThemes', reviewed_theme
    )
  );
end;
$function$;
revoke all on function private.issue_intelligence_family_signal(uuid, text, timestamptz, integer) from public, anon, authenticated, service_role;

-- private.issue_digest_completed_week, from 20261002151000_issue_intelligence_weekly_digest.sql
create or replace function private.issue_digest_completed_week(p_now timestamptz)
returns table (window_start date, window_end date, ends_at timestamptz)
language sql
stable
set search_path = ''
as $function$
  with local_day as (
    select (coalesce(p_now, pg_catalog.now()) at time zone 'America/New_York')::date as today
  ),
  bounds as (
    select (today - ((pg_catalog.date_part('isodow', today)::integer - 1)))::date as this_monday
    from local_day
  )
  select this_monday - 7, this_monday - 1,
    (this_monday::timestamp at time zone 'America/New_York')
  from bounds
$function$;
revoke all on function private.issue_digest_completed_week(timestamp with time zone) from public, anon, authenticated, service_role;

-- private.pay_waiting_member_referrals, from 20261201175318_reward_economy_per_organization.sql
create or replace function private.pay_waiting_member_referrals(p_referrer uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform private.lock_case_graph(array[p_referrer], array[]::uuid[]);
declare
  v_rule record;
  v_this_week integer;
  v_waiting record;
  v_paid integer;
begin
  v_paid := 0;
  if not exists (
    select 1 from private.member_referral_payouts_waiting w
     where w.referrer_user_id = p_referrer) then
    return 0;
  end if;
  for v_waiting in
    select w.award_key, w.organization_id
    from private.member_referral_payouts_waiting w
    where w.referrer_user_id = p_referrer
    order by w.waiting_since, w.award_key
  loop
    if v_waiting.organization_id is not null
       and private.reward_economy_scope(v_waiting.organization_id) is distinct from v_waiting.organization_id then
      continue;
    end if;
    select points, weekly_cap into v_rule
    from private.reward_point_rules_for(v_waiting.organization_id)
    where action_kind = 'referral' and points > 0;
    if not found then
      continue;
    end if;
    if v_rule.weekly_cap is not null then
      select pg_catalog.count(*) into v_this_week
        from public.member_point_events e
       where e.user_id = p_referrer and e.action_kind = 'referral'
         and (e.organization_id is null or e.organization_id = v_waiting.organization_id)
         and e.occurred_at >= pg_catalog.date_trunc('week', pg_catalog.now());
      if v_this_week >= v_rule.weekly_cap then
        continue;
      end if;
    end if;
    insert into public.member_point_events (user_id, action_key, action_kind, points, organization_id)
    values (p_referrer, v_waiting.award_key, 'referral', v_rule.points, v_waiting.organization_id)
    on conflict (user_id, action_key) do nothing;
    if found then
      v_paid := v_paid + 1;
    end if;
    delete from private.member_referral_payouts_waiting w
     where w.award_key = v_waiting.award_key;
  end loop;
  return v_paid;
end;
end
$fn$;

-- private.staff_deadline_notice_sweep, from 20261220233000_steward_away_coverage.sql
create or replace function private.staff_deadline_notice_sweep()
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
             candidate.due_on, stage.days, stage.stage
        from (
          select 'member_case'::text as source, c.id as deadline_id, c.id as case_id,
                 c.organization_id, c.user_id as owner_id,
                 c.steward_user_id, c.coordinator_user_id, c.deadline as due_on,
                 private.local_day(c.time_zone, pg_catalog.now()) as today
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
                 private.local_day(d.time_zone, pg_catalog.now())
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
                 private.local_day(r.time_zone, pg_catalog.now())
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
          perform private.notify_member(
            v_recipient,
            case v_deadline.stage when 3 then 'deadline.staff.today' when 2 then 'deadline.staff.tomorrow' else 'deadline.staff.days' end,
            case when v_deadline.stage = 1 then pg_catalog.jsonb_build_object('days', v_deadline.days::text) else '{}'::jsonb end,
            'deadlines');
          v_sent := v_sent + 1;
        end if;
      end loop;
    end loop;
    exit when v_batch_rows < v_batch_size or v_read >= v_max_rows;
  end loop;
  return v_sent;
end;
$function$;

-- private.usage_digest_bucket, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function private.usage_digest_bucket(
  p_organization_id uuid,
  p_start date,
  p_end date,
  p_floor integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  floor_size integer := greatest(25, coalesce(p_floor, 25));
  actors bigint;
  checkins bigint;
  checkin_people bigint;
begin
  select pg_catalog.count(distinct e.user_id) into actors
  from public.organization_engagement_events e
  where e.organization_id = p_organization_id and e.event_type = 'page_view'
    and e.occurred_at >= (p_start::timestamp at time zone 'America/New_York') and e.occurred_at < ((p_end + 1)::timestamp at time zone 'America/New_York');

  select pg_catalog.count(*), pg_catalog.count(distinct e.user_id) into checkins, checkin_people
  from public.organization_engagement_events e
  where e.organization_id = p_organization_id and e.event_type = 'meeting_check_in'
    and e.occurred_at >= (p_start::timestamp at time zone 'America/New_York') and e.occurred_at < ((p_end + 1)::timestamp at time zone 'America/New_York');

  if actors < floor_size then
    return private.usage_digest_withheld_bucket(p_start, p_end, floor_size);
  end if;

  return pg_catalog.jsonb_build_object(
    'start', p_start, 'end', p_end, 'suppressed', false, 'minCohort', floor_size,
    'actors', private.usage_digest_floored(actors),
    'checkins', case when checkin_people >= floor_size then private.usage_digest_floored(checkins) end
  );
end;
$function$;

-- private.usage_digest_window_publishable, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function private.usage_digest_window_publishable(
  p_organization_id uuid,
  p_start date,
  p_end date,
  p_floor integer,
  p_event_type text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with weeks as (
    select (p_start + (span.n * 7)) as week_start, (p_start + (span.n * 7) + 6) as week_end
    from pg_catalog.generate_series(0, ((p_end - p_start + 1) / 7) - 1) as span(n)
  ), counted as (
    select weeks.week_start, weeks.week_end, (
      select pg_catalog.count(distinct e.user_id)
      from public.organization_engagement_events e
      where e.organization_id = p_organization_id and e.event_type = p_event_type
        and e.occurred_at >= (weeks.week_start::timestamp at time zone 'America/New_York')
        and e.occurred_at < ((weeks.week_end + 1)::timestamp at time zone 'America/New_York')
    ) as people, exists (
      select 1
      from private.analytics_usage_digests d
      cross join lateral pg_catalog.jsonb_array_elements(d.buckets) b
      where d.organization_id = p_organization_id
        and (b.value ->> 'start')::date = weeks.week_start
        and (b.value ->> 'end')::date = weeks.week_end
        and (b.value ->> 'suppressed')::boolean is false
    ) as stored
    from weeks
  ), publishable_weeks as (
    select counted.week_start, counted.week_end, counted.stored
    from counted
    where (counted.people >= 25 or counted.stored)
      and not (counted.week_start = p_start and counted.week_end = p_end)
  )
  -- Remove people, not just their events: someone in a publishable week is
  -- already in that week's figure.
  select p_event_type in ('page_view', 'meeting_check_in') and (
    select pg_catalog.count(distinct e.user_id)
    from public.organization_engagement_events e
    where e.organization_id = p_organization_id and e.event_type = p_event_type
      and e.occurred_at >= (p_start::timestamp at time zone 'America/New_York')
      and e.occurred_at < ((p_end + 1)::timestamp at time zone 'America/New_York')
      and not exists (
        select 1
        from public.organization_engagement_events p
        join publishable_weeks w
          on (p.occurred_at >= (w.week_start::timestamp at time zone 'America/New_York')
              and p.occurred_at < ((w.week_end + 1)::timestamp at time zone 'America/New_York'))
          -- legacy-utc-bounds: a stored week may have been published before
          -- #8876 on UTC bounds. Its people are removed on those bounds too, so
          -- a month that mixes the two never counts a published person toward
          -- its remainder (gate round 1 of #9031, r2s1). This only removes
          -- people, so it can withhold a figure and never publishes more.
          or (w.stored
              and p.occurred_at >= (w.week_start::timestamp at time zone 'UTC')
              and p.occurred_at < ((w.week_end + 1)::timestamp at time zone 'UTC'))
        where p.organization_id = p_organization_id and p.event_type = p_event_type
          and p.user_id = e.user_id
      )
  ) >= greatest(25, coalesce(p_floor, 25))
$function$;

-- private.usage_digest_windows, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function private.usage_digest_windows(p_period text, p_now timestamptz)
returns table (bucket_start date, bucket_end date)
language sql
immutable
security definer
set search_path = ''
as $function$
  select w.bucket_start, w.bucket_end
  from (
    select
      case when p_period = 'weekly'
        then (pg_catalog.date_trunc('week', (p_now at time zone 'America/New_York'))::date - (offsets.n * 7))
        else (private.usage_digest_block_start((p_now at time zone 'America/New_York')::date) - (offsets.n * 28))
      end as bucket_start,
      case when p_period = 'weekly'
        then (pg_catalog.date_trunc('week', (p_now at time zone 'America/New_York'))::date - ((offsets.n - 1) * 7) - 1)
        else (private.usage_digest_block_start((p_now at time zone 'America/New_York')::date) - ((offsets.n - 1) * 28) - 1)
      end as bucket_end
    from pg_catalog.generate_series(case when p_period = 'weekly' then 4 else 2 end, 1, -1) as offsets(n)
    where p_period in ('weekly', 'monthly')
  ) w
$function$;
comment on function private.usage_digest_windows(text, timestamptz) is
  'REQ-UG-AI-USAGE-DIGEST-20261001: oldest-first completed bucket windows in UTC on one fixed ISO-week grid — four ISO weeks for weekly, two completed four-week blocks for monthly, never a window anchored on the release date.';
revoke all on function private.usage_digest_windows(text,timestamp with time zone) from public, anon, authenticated, service_role;

-- public.boost_weekly_question, from 20261117121800_functions_utc_day_casts_eastern.sql
create or replace function public.boost_weekly_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  inserted boolean := false;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_question_id is null or not exists (
    select 1 from public.member_weekly_questions q
    where q.id = p_question_id
      and q.chapter_id = caller_chapter
      and q.week_start = current_week
      and q.editorial_state in ('submitted', 'reserved')
      and q.user_id <> caller
  ) then
    raise exception 'question unavailable' using errcode = '22023';
  end if;
  insert into public.member_weekly_question_supports (question_id, user_id)
  values (p_question_id, caller)
  on conflict (question_id, user_id) do nothing;
  inserted := found;
  return pg_catalog.jsonb_build_object(
    'questionId', p_question_id,
    'created', inserted,
    'weight', case when private.member_reward_effect_enabled(caller, 'wq-boost-2x') then 2 else 1 end
  );
end;
end;
$function$;

-- public.evaluate_contextual_pulse_in_context, from 20261002136000_contextual_pulse_triggers_and_engagement_producers.sql
create or replace function public.evaluate_contextual_pulse_in_context(
  p_context_key text,
  p_session_key uuid,
  p_dwell_seconds integer,
  p_scroll_percent integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  actor_chapter text := private.current_member_chapter();
  screen_key text := pg_catalog.btrim(coalesce(p_context_key, ''));
  context_class text;
  week_start timestamptz := pg_catalog.date_trunc('week', pg_catalog.now());
  week_bucket text := pg_catalog.to_char(pg_catalog.now(), 'IYYY-"W"IW');
  weekly_target integer;
  sampling_percent integer;
  candidate public.organization_pulse_prompts%rowtype;
  fallback text;
  event_row public.organization_pulse_events%rowtype;
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if screen_key !~ '^[a-z0-9._:-]{1,80}$' then
    raise exception 'invalid pulse context' using errcode = '22023';
  end if;
  if p_session_key is null
     or p_dwell_seconds is null or p_dwell_seconds < 0 or p_dwell_seconds > 86400
     or p_scroll_percent is null or p_scroll_percent < 0 or p_scroll_percent > 100 then
    raise exception 'invalid pulse engagement' using errcode = '22023';
  end if;
  context_class := private.contextual_pulse_context_class(screen_key);
  if context_class = 'blocked' then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'blocked_context');
  end if;
  if context_class is distinct from 'product' then
    raise exception 'invalid pulse context' using errcode = '22023';
  end if;
  -- A newly provisioned account has no organization yet: quiet, no records.
  if org is null then
    return null;
  end if;
  if not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.engagement_voice.contextual_pulses') then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'disabled');
  end if;
  -- Old pulse-actions.ts evaluateContextualPulse: suppressed only when BOTH
  -- the reading time and the scroll depth are below their thresholds.
  if p_dwell_seconds < private.organization_limit(org, 'limits.engagement_voice.pulse_dwell_seconds')
     and p_scroll_percent < private.organization_limit(org, 'limits.engagement_voice.pulse_scroll_percent') then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'engagement_not_met');
  end if;

  -- Two tabs of one session evaluating at once still show one prompt.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'contextual-pulse-session:' || actor::text || ':' || p_session_key::text, 0));
  if exists (
    select 1 from public.organization_pulse_events seen
    where seen.user_id = actor and seen.session_key = p_session_key
  ) then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'session_already_used');
  end if;

  weekly_target := private.organization_limit(org, 'limits.engagement_voice.pulse_weekly_target');
  sampling_percent := private.organization_limit(org, 'limits.engagement_voice.pulse_sampling_percent');

  for candidate in
    select prompt.*
    from public.organization_pulse_prompts prompt
    where prompt.organization_id = org
      and prompt.active
      and prompt.event_key = screen_key
      and (prompt.chapter_id is null or prompt.chapter_id = actor_chapter)
    order by (prompt.chapter_id is not null) desc, prompt.updated_at desc, prompt.id
  loop
    if exists (
      select 1 from public.organization_pulse_events previous
      where previous.prompt_id = candidate.id
        and previous.user_id = actor
        and previous.updated_at > pg_catalog.now() - pg_catalog.make_interval(hours => candidate.cooldown_hours)
    ) then
      fallback := coalesce(fallback, 'cooldown_active');
      continue;
    end if;
    if (
      select pg_catalog.count(*) from public.organization_pulse_events answered
      where answered.prompt_id = candidate.id
        and answered.state = 'responded'
        and answered.responded_at >= week_start
    ) >= weekly_target then
      fallback := coalesce(fallback, 'target_reached');
      continue;
    end if;
    -- Deterministic per member, prompt and ISO week, as the old FNV bucket.
    if ((pg_catalog.hashtextextended(actor::text || ':' || candidate.id::text || ':' || week_bucket, 0) % 100) + 100) % 100
       >= sampling_percent then
      fallback := coalesce(fallback, 'sampled_out');
      continue;
    end if;

    insert into public.organization_pulse_events (
      organization_id, prompt_id, user_id, context_key, session_key
    ) values (
      org, candidate.id, actor, screen_key || ':' || p_session_key::text, p_session_key
    )
    on conflict (prompt_id, user_id, context_key) do nothing
    returning * into event_row;
    if not found then
      return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'session_already_used');
    end if;
    return pg_catalog.jsonb_build_object(
      'eligible', true,
      'eventId', event_row.id,
      'promptId', candidate.id,
      'question', candidate.question,
      'options', candidate.options,
      'contextKey', screen_key
    );
  end loop;

  return pg_catalog.jsonb_build_object('eligible', false, 'reason', coalesce(fallback, 'no_matching_prompt'));
end;
end;
$function$;

-- public.get_member_referral_summary, from 20261111184100_member_referral_attribution.sql
create or replace function public.get_member_referral_summary()
returns pg_catalog.jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select case when exists (
      select 1 from public.organization_memberships m
       where m.user_id = auth.uid() and m.status = 'active')
    then pg_catalog.jsonb_build_object(
      'code', private.member_referral_code(auth.uid()),
      'recruitedYtd', (
        select pg_catalog.count(*)
          from private.member_referrals r
         where r.referrer_user_id = auth.uid()
           and r.created_at >= (pg_catalog.date_trunc('year', pg_catalog.now() at time zone 'America/New_York') at time zone 'America/New_York')))
    else null end
$fn$;

-- public.list_weekly_questions, from 20261201175318_reward_economy_per_organization.sql
create or replace function public.list_weekly_questions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  -- fixed-zone: Use the existing Eastern weekly-question publishing window.
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  promotion_available boolean;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select caller_org is not null
    and private.organization_feature_enabled(caller_org, 'features.engagement_voice.weekly_question_priority_slot')
    and exists (
    select 1
    from public.member_reward_grants g
    join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id) and i.active
    where g.organization_id = caller_org
      and g.user_id = caller
      and g.item_key = 'priority-wq-slot'
      and g.status in ('granted','shipped','delivered')
      and not exists (
        select 1 from public.member_weekly_question_promotions used
        where used.reward_grant_id = g.id
      )
  ) into promotion_available;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', ranked.id,
      'body', ranked.body,
      'options', ranked.options,
      'editorialState', ranked.editorial_state,
      'submittedByMe', ranked.user_id = caller,
      'boostedByMe', ranked.boosted_by_me,
      'promotedByMe', ranked.user_id = caller and ranked.priority,
      'promotionAvailable', promotion_available,
      'priority', ranked.priority,
      'score', ranked.score,
      'createdAt', ranked.created_at
    ) order by ranked.priority desc, ranked.score desc, ranked.created_at, ranked.id)
    from (
      select q.id, q.user_id, q.body, q.options, q.editorial_state, q.created_at,
        exists (
          select 1 from public.member_weekly_question_promotions p
          where p.question_id = q.id
        ) as priority,
        exists (
          select 1 from public.member_weekly_question_supports mine
          where mine.question_id = q.id and mine.user_id = caller
        ) as boosted_by_me,
        coalesce((
          select pg_catalog.sum(case
            when private.member_reward_effect_enabled(s.user_id, 'wq-boost-2x') then 2 else 1 end)::integer
          from public.member_weekly_question_supports s where s.question_id = q.id
        ), 0) as score
      from public.member_weekly_questions q
      where q.chapter_id = caller_chapter
        and q.week_start = current_week
        and q.editorial_state in ('submitted', 'reserved', 'published')
      order by priority desc, score desc, q.created_at, q.id
      limit 25
    ) ranked
  ), '[]'::jsonb);
end;
$function$;

-- public.promote_weekly_question, from 20261201175318_reward_economy_per_organization.sql
create or replace function public.promote_weekly_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  -- fixed-zone: Use the existing Eastern weekly-question publishing window.
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  grant_id uuid;
begin
  if caller is null or caller_chapter is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- REQ-UG-WEEKLY-QUESTION-PRIORITY-AND-WEIGHTED-DRAW-20261001: refuse
  -- before a reward is spent when the organization turned the slot off.
  if not private.organization_feature_enabled(caller_org, 'features.engagement_voice.weekly_question_priority_slot') then
    raise exception 'weekly question priority is turned off' using errcode = '55000';
  end if;

  perform 1
  from public.member_weekly_questions q
  where q.id = p_question_id
    and q.user_id = caller
    and q.chapter_id = caller_chapter
    and q.week_start = current_week
    and q.editorial_state in ('submitted', 'reserved')
  for update;
  if not found then
    raise exception 'only your available question can be promoted' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.member_weekly_question_promotions p
    where p.question_id = p_question_id
  ) then
    return pg_catalog.jsonb_build_object('questionId', p_question_id, 'promoted', false, 'alreadyPromoted', true);
  end if;

  select g.id into grant_id
  from public.member_reward_grants g
  join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id) and i.active
  where g.organization_id = caller_org
    and g.user_id = caller
    and g.item_key = 'priority-wq-slot'
    and g.status in ('granted','shipped','delivered')
    and not exists (
      select 1 from public.member_weekly_question_promotions used
      where used.reward_grant_id = g.id
    )
  order by g.created_at, g.id
  limit 1
  for update of g;

  if grant_id is null then
    raise exception 'no unused promotion entitlement' using errcode = '22023';
  end if;

  insert into public.member_weekly_question_promotions (
    question_id, reward_grant_id, organization_id, chapter_id, user_id
  ) values (p_question_id, grant_id, caller_org, caller_chapter, caller);

  return pg_catalog.jsonb_build_object(
    'questionId', p_question_id,
    'promoted', true,
    'promotionCredits', 0
  );
end;
end;
$function$;

-- public.submit_weekly_poll_question, from 20261120031506_weekly_poll_submission_chapter_scope.sql
create or replace function public.submit_weekly_poll_question(p_body text, p_options jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  clean_body text := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]', ' ', 'g'));
  option_item jsonb;
  option_value text;
  option_values text[] := array[]::text[];
  clean_options jsonb := '[]'::jsonb;
  question_id uuid;
  inserted boolean := false;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 10 and 280
     or pg_catalog.jsonb_typeof(p_options) <> 'array'
     or pg_catalog.jsonb_array_length(p_options) not between 2 and 8 then
    raise exception 'question and 2 to 8 answer options are required' using errcode = '22023';
  end if;
  for option_item in select value from pg_catalog.jsonb_array_elements(p_options)
  loop
    option_value := case when pg_catalog.jsonb_typeof(option_item) = 'string' then option_item #>> '{}' else null end;
    option_value := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(option_value, ''), '[[:cntrl:]]', ' ', 'g'));
    if pg_catalog.char_length(option_value) not between 1 and 120 then
      raise exception 'answer options must be plain text up to 120 characters' using errcode = '22023';
    end if;
    if option_value = any(option_values) then
      raise exception 'answer options must be unique' using errcode = '22023';
    end if;
    option_values := pg_catalog.array_append(option_values, option_value);
    clean_options := clean_options || pg_catalog.jsonb_build_array(option_value);
  end loop;

  insert into public.member_weekly_questions (chapter_id, user_id, week_start, body, options)
  values (caller_chapter, caller, current_week, clean_body, clean_options)
  on conflict (user_id, chapter_id, week_start) do nothing
  returning id into question_id;
  inserted := question_id is not null;
  if not inserted then
    select q.id into question_id
    from public.member_weekly_questions q
    where q.user_id = caller and q.chapter_id = caller_chapter and q.week_start = current_week
    for update;
    update public.member_weekly_questions
    set body = clean_body, options = clean_options, updated_at = pg_catalog.now()
    where id = question_id and chapter_id = caller_chapter and editorial_state = 'submitted';
    if not found then
      raise exception 'reserved or published questions cannot be edited' using errcode = '22023';
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', question_id, 'created', inserted);
end;
end;
$function$;

-- public.submit_weekly_question, from 20261120031506_weekly_poll_submission_chapter_scope.sql
create or replace function public.submit_weekly_question(p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  current_week date := pg_catalog.date_trunc('week', private.eastern_day()::timestamp)::date;
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  question_id uuid;
  inserted boolean := false;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 10 and 280 then
    raise exception 'question must be 10 to 280 characters' using errcode = '22023';
  end if;

  insert into public.member_weekly_questions (chapter_id, user_id, week_start, body)
  values (caller_chapter, caller, current_week, clean_body)
  on conflict (user_id, chapter_id, week_start) do nothing
  returning id into question_id;
  inserted := question_id is not null;
  if not inserted then
    select q.id into question_id from public.member_weekly_questions q
    where q.user_id = caller and q.chapter_id = caller_chapter and q.week_start = current_week;
  end if;

  return pg_catalog.jsonb_build_object('id', question_id, 'created', inserted);
end;
end;
$$;

do $job$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name', true), 'postgres') <> pg_catalog.current_database() then return; end if;
  perform cron.unschedule(jobid) from cron.job where jobname in ('deadline-notices-tick', 'analytics-usage-digest', 'issue-intelligence-weekly-digest');
  perform cron.schedule('deadline-notices-tick', '5 13 * * *', 'select private.case_deadline_notice_sweep();');
  perform cron.schedule('analytics-usage-digest', '7-47/20 13-23 * * *', 'select private.generate_analytics_usage_digests(pg_catalog.now(), 200, false)');
  perform cron.schedule('issue-intelligence-weekly-digest', '8-58/10 13-23 * * 1', 'select private.generate_issue_intelligence_weekly_digests(pg_catalog.now(), 200, false)');
end;
$job$;


-- ===== The locks, last =====

drop table private.report_clock_changes;
drop trigger member_cases_time_zone_fill on public.member_cases;
alter table public.member_cases alter column time_zone set default 'America/New_York';
drop trigger casework_deadlines_time_zone_fill on public.casework_deadlines;
alter table public.casework_deadlines alter column time_zone set default 'America/New_York';
drop trigger m20_retaliation_flag_time_zone_fill on public.casework_retaliation_flags;
alter table public.casework_retaliation_flags alter column time_zone set default 'America/New_York';
drop trigger m20_dues_obligation_time_zone_fill on public.dues_obligations;
alter table public.dues_obligations alter column time_zone set default 'America/New_York';
drop function private.fill_stored_time_zone();
alter table public.member_message_reminders drop constraint member_message_reminders_personal_anchor, drop column local_anchor, drop column occurrence;

-- Reviewed call-graph change, once for the whole file: the restated functions keep
-- their lifecycle receipts, and a form, table or trigger that is gone leaves none.
with surface as materialized (
  select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
    from private.account_lifecycle_trigger_surface() s
), gone as (
  delete from private.account_lifecycle_trigger_review r
   where ((r.kind = 'trigger' and r.object_name in ('member_cases_time_zone_fill', 'casework_deadlines_time_zone_fill', 'm20_retaliation_flag_time_zone_fill', 'm20_dues_obligation_time_zone_fill'))
      or (r.schema_name = 'private' and (r.table_name = 'report_clock_changes' or (r.kind = 'function'
        and pg_catalog.split_part(r.object_name, '(', 1) in ('case_deadline_notice_sweep', 'chapter_connection_previous_quarter', 'fill_stored_time_zone', 'follow_personal_reminder_clocks', 'issue_digest_completed_week', 'issue_intelligence_family_signal', 'personal_reminder_due', 'personal_reminder_successor', 'record_report_clocks', 'report_day', 'report_day_start', 'staff_deadline_notice_sweep', 'usage_digest_windows')))))
     and not exists (select 1 from surface s
       where s.kind = r.kind and s.schema_name = r.schema_name and s.table_name = r.table_name and s.object_name = r.object_name)
)
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from surface s
 where (s.kind = 'trigger' and s.schema_name = 'public' and s.object_name in ('member_cases_time_zone_fill', 'casework_deadlines_time_zone_fill', 'm20_retaliation_flag_time_zone_fill', 'm20_dues_obligation_time_zone_fill'))
    or (s.schema_name in ('public', 'private') and (s.table_name = 'report_clock_changes' or (s.kind = 'function'
      and pg_catalog.split_part(s.object_name, '(', 1) in ('account_lifecycle_export_member_message_reminders', 'award_steward_interaction', 'boost_weekly_question', 'case_deadline_notice_sweep', 'chapter_connection_previous_quarter', 'chapter_connection_workspace', 'dispatch_due_workflow_reminders', 'enqueue_notification_deliveries', 'evaluate_contextual_pulse_in_context', 'fill_stored_time_zone', 'follow_personal_reminder_clocks', 'freeze_chapter_connection_issue_aggregates', 'generate_analytics_usage_digests', 'generate_issue_intelligence_weekly_digests', 'get_chapter_standing', 'get_member_engagement_snapshot', 'get_member_referral_summary', 'get_member_rewards_summary', 'get_member_union_statistics', 'get_pulse_casework', 'get_pulse_days_to_resolve', 'get_pulse_history', 'get_pulse_open_overdue', 'get_pulse_resolution_rate', 'issue_digest_completed_week', 'issue_intelligence_family_signal', 'learning_undo_message_reminder', 'list_weekly_questions', 'pay_waiting_member_referrals', 'personal_reminder_due', 'personal_reminder_successor', 'promote_weekly_question', 'pulse_casework_rows', 'pulse_chart_values', 'pulse_days_to_resolve_owners', 'quarterly_survey_gate_state', 'save_personal_reminder', 'set_chapter_connection_source_tags', 'staff_deadline_notice_sweep', 'submit_weekly_poll_question', 'submit_weekly_question', 'take_pulse_weekly_snapshots', 'usage_digest_bucket', 'usage_digest_window_publishable', 'usage_digest_windows'))))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;

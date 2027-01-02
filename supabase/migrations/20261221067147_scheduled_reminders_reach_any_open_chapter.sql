-- BUG-UNIONGROUND-REMINDERS-MISSED-WHILE-ANOTHER-CHAPTER-IS-OPEN-20261224 (#16047).
--
-- A person can belong to several chapters and has one of them open. Three
-- scheduled jobs asked whether the right chapter is the open one. They ask now
-- whether the person has an active membership in it.
-- 1. Pay and proof log. private.casework_sweep_deadline_reminders works out the
--    filing date of an entry and reminds its owner while they are an active
--    member of the entry's organization with an active chapter in it.
-- 2. Events. private.event_notice_sweep reminds everybody who is going and may
--    still attend through any of their chapters. private.notify_member_event and
--    public.get_event_notification_email, which refused the same person once
--    more, use the same rule, so a cancelled or restored event is told to them
--    as well. A cancelled event is no longer announced as coming up; it keeps
--    no mark, so a restored one still gets its reminder.
-- 3. Organization automations. private.automation_v2_execute notifies a person
--    or gives them a task while they are an active member of the source's
--    chapter with a staff role there; private.prepare_chapter_task accepts that
--    assignee from an automation. For a person's own assignment nothing changes.
--
-- Limits, switches, the 24 hours after which a filing reminder is dropped and
-- the once-only marks are unchanged. The first run tells nobody about a date
-- that has passed. Schema only: no row is read or written but the review list,
-- no table is locked, and signatures, owners and grants stay as they are.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.signature, ', ') into changed
  from (values
    ('private.casework_sweep_deadline_reminders(integer)', 'f9aefdaa261277630d4dfd5f220cad76'),
    ('private.event_notice_sweep()', 'b300478c17c04d9eefbbbfc237bdd5e0'),
    ('private.notify_member_event(uuid, text, text)', 'ef0ea6b11418f0b71bfae118109a31f3'),
    ('public.get_event_notification_email(uuid, integer, bigint, text)', 'b70f0d3affb3c008a5472024bf1aa67a'),
    ('private.automation_v2_execute(uuid)', '022c24289508f932dd8d196136ac4fb1'),
    ('private.prepare_chapter_task()', 'ebee7cbe5e44b086b2ddbaee624553a2')
  ) expected(signature, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure(expected.signature) and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'reminder predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create function private.event_open_to_member_in_any_chapter(
  p_user_id uuid, p_chapter_id text, p_is_public boolean, p_is_public_across_agencies boolean)
returns boolean language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1
    from public.member_chapter_memberships held
    join public.chapters home on home.id = held.chapter_id
    join public.organizations organization on organization.id = home.organization_id and organization.status = 'active'
    join public.organization_memberships membership on membership.organization_id = home.organization_id
      and membership.user_id = held.user_id and membership.status = 'active'
    -- An event never leaves its own organization, however widely it is shown.
    join public.chapters event_chapter on event_chapter.id = p_chapter_id and event_chapter.organization_id = home.organization_id
    where held.user_id = p_user_id and held.status = 'active'
      and (event_chapter.id = home.id
        or coalesce(p_is_public_across_agencies, false)
        or (coalesce(p_is_public, false) and event_chapter.region is not null and event_chapter.region = home.region))
  );
$function$;
revoke all on function private.event_open_to_member_in_any_chapter(uuid, text, boolean, boolean) from public, anon, authenticated, service_role;
comment on function private.event_open_to_member_in_any_chapter(uuid, text, boolean, boolean) is
  'True when one of this person''s active chapter memberships lets them attend the event: private.member_can_access_event_scope_for_user without regard to which chapter is open. For notices, which are made while nobody is signed in (#16047).';

create or replace function private.casework_sweep_deadline_reminders(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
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

create or replace function private.notify_member_event(p_user_id uuid, p_event_id text, p_change text)
returns void language plpgsql security definer set search_path = ''
as $function$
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

create or replace function public.get_event_notification_email(p_delivery_id uuid, p_attempt integer, p_lease_epoch bigint, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  notice public.member_notifications%rowtype;
  source private.member_notification_event_sources%rowtype;
  ev public.member_events%rowtype;
  recipient_lang text;
  recipient_zone text;
  binding jsonb;
begin
  -- Follow the canonical graph-before-row lock order for the private snapshot
  -- update. This also serializes its first presentation with account deletion.
  perform private.lock_case_graph(array[(select user_id from public.member_notification_deliveries
    where id = p_delivery_id)], array[]::uuid[]);
  select notification.* into notice
    from public.member_notification_deliveries delivery
    join public.member_notifications notification on notification.id = delivery.notification_id
      and notification.user_id = delivery.user_id and notification.kind = 'events'
    join public.member_profiles profile on profile.id = delivery.user_id
    join auth.users recipient on recipient.id = delivery.user_id
    join private.notification_controls controls on controls.id and controls.outbound_enabled
    where delivery.id = p_delivery_id and delivery.channel = 'email' and delivery.status = 'sending'
      and p_attempt > 0 and delivery.attempts = p_attempt
      and p_lease_epoch > 0 and delivery.delivery_lease_epoch = p_lease_epoch
      and delivery.updated_at > pg_catalog.statement_timestamp() - interval '15 minutes'
      and delivery.created_at >= pg_catalog.statement_timestamp() - interval '48 hours'
      and recipient.email = p_email and recipient.email_confirmed_at is not null
      and recipient.deleted_at is null
      and (recipient.banned_until is null or recipient.banned_until <= pg_catalog.statement_timestamp())
      and (profile.notification_prefs -> 'events') is distinct from 'false'::jsonb
      and not private.member_focus_blocks(delivery.user_id, 'events');
  if not found then return pg_catalog.jsonb_build_object('status', 'refused'); end if;
  select case when profile.language = 'es' then 'es' else 'en' end,
         coalesce(profile.quiet_hours_timezone, private.person_time_zone(profile.id))
    into recipient_lang, recipient_zone
    from public.member_profiles profile where profile.id = notice.user_id;
  binding := pg_catalog.jsonb_build_object('deliveryId', p_delivery_id, 'attempt', p_attempt,
    'leaseEpoch', p_lease_epoch, 'email', p_email, 'lang', recipient_lang);
  select * into source from private.member_notification_event_sources
    where notification_id = notice.id for update;
  if not found then
    return binding || pg_catalog.jsonb_build_object('status', 'generic');
  end if;
  if source.user_id is distinct from notice.user_id
    or notice.copy_key is distinct from 'event.' || source.source_event_change then
    return pg_catalog.jsonb_build_object('status', 'refused');
  end if;
  select event.* into ev from public.member_events event
    join public.chapters chapter on chapter.id = event.chapter_id
    where event.id = source.source_event_id
      and event.created_at = source.source_event_created_at
      and event.chapter_id = source.source_event_chapter_id
      and chapter.organization_id = source.source_event_organization_id
      and private.event_open_to_member_in_any_chapter(notice.user_id,
        event.chapter_id, event.is_public, event.is_public_across_agencies)
      and pg_catalog.isfinite(event.starts_at)
      and pg_catalog.char_length(event.title) between 3 and 120
      and event.title !~ '[[:cntrl:]]'
      -- Do not send a superseded cancellation or a live-event notice after cancellation.
      and (event.cancelled_at is not null) = (source.source_event_change = 'cancelled');
  if not found then return pg_catalog.jsonb_build_object('status', 'refused'); end if;
  -- Freeze the first authorized presentation, not live event or preference
  -- values on every retry. The delivery-only provider key must keep its copy
  -- even after an ambiguous acceptance followed by a title/date/locale edit.
  -- Every earlier access, lease, account and cancellation check still runs.
  if source.email_projection is null then
    if recipient_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names
      where name = recipient_zone) then
      return pg_catalog.jsonb_build_object('status', 'refused');
    end if;
    source.email_projection := pg_catalog.jsonb_build_object('title', ev.title,
      'startsAt', ev.starts_at, 'change', source.source_event_change,
      'lang', recipient_lang, 'timeZone', recipient_zone, 'email', p_email);
    update private.member_notification_event_sources set email_projection = source.email_projection
      where notification_id = notice.id and email_projection is null;
  end if;
  -- A newly confirmed address must not reuse another address's provider key.
  if source.email_projection ->> 'email' is distinct from p_email then
    return pg_catalog.jsonb_build_object('status', 'refused');
  end if;
  return binding || source.email_projection || pg_catalog.jsonb_build_object('status', 'authorized');
end;
end;
$function$;

create or replace function private.automation_v2_execute(p_run_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  -- Preserve the installed lifecycle -> case-graph -> tenant lock order.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare r public.organization_automation_runs%rowtype; d public.organization_automation_definitions%rowtype;
 s public.organization_automation_settings%rowtype; c record; e uuid; tid uuid; nid uuid; recipient uuid;
 t public.chapter_tasks%rowtype; n integer:=0; failed integer:=0; skipped integer:=0; total integer; raw_total integer; final text; title text;
begin
 select * into strict r from public.organization_automation_runs where id=p_run_id for update;
 if r.status<>'in_progress' then raise exception 'run not executable' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-automation:'||r.organization_id::text,0));
 select * into d from public.organization_automation_definitions where id=r.definition_id and organization_id=r.organization_id and version=r.definition_version and status='active' for update;
 if d.id is null then raise exception 'definition changed' using errcode='PT409'; end if;
 update public.organization_automation_runs set definition_snapshot=coalesce(definition_snapshot,private.automation_v2_definition_json(d)) where id=r.id;
 select * into s from public.organization_automation_settings where organization_id=r.organization_id and enabled for update;
 if s.organization_id is null then raise exception 'automation paused' using errcode='22023'; end if;
 -- Default recipes run only while their switch is on and after approval.
 -- Deleted approvers fail closed until another approver reactivates them.
 if d.recipe_key is not null and not private.organization_feature_enabled(r.organization_id,'features.automation.default_recipes') then
   raise exception 'default recipes are switched off' using errcode='22023'; end if;
 if not private.automation_v2_operator(coalesce(r.initiated_by,d.updated_by),r.organization_id) then
   raise exception 'operator unavailable' using errcode='42501'; end if;
 select count(*) into total from private.automation_v2_candidates(d.id);
 select count(*) into raw_total from private.automation_v2_candidates(d.id,false);
 title:=case d.trigger_kind when 'overdue_task' then 'Review overdue work' when 'case_deadline' then 'Prepare for a case deadline' when 'unassigned_case' then 'Assign case ownership' else 'Review connected work' end;
 for c in select * from private.automation_v2_candidates(d.id) limit s.max_effects_per_run loop
 begin
   -- Lock the source row before re-evaluating it. Scheduler and manual runs
   -- share the tenant lease; human source edits serialize on this row lock.
   case c.source_kind
   when 'task' then perform 1 from public.chapter_tasks where id::text=c.source_id for update;
   when 'case' then perform 1 from public.member_cases where id::text=c.source_id for update;
   when 'casework_deadline' then
     perform 1 from public.member_cases x join public.casework_deadlines y on y.case_id=x.id where y.id::text=c.source_id for update of x;
     perform 1 from public.casework_deadlines where id::text=c.source_id for update;
   when 'checklist' then
     perform 1 from public.member_cases x join public.casework_checklists y on y.case_id=x.id where y.id::text=c.source_id for update of x;
     perform 1 from public.casework_checklists where id::text=c.source_id for update;
     perform 1 from public.casework_checklist_items where checklist_id::text=c.source_id order by id for update;
   when 'appointment' then perform 1 from public.member_appointments where id::text=c.source_id for update;
   when 'event' then perform 1 from public.member_events where id=c.source_id for update;
   end case;
   if not exists(select 1 from private.automation_v2_candidates(d.id) x where x.source_kind=c.source_kind and x.source_id=c.source_id) then skipped:=skipped+1; continue; end if;
   e:=extensions.gen_random_uuid(); tid:=extensions.gen_random_uuid(); nid:=null;
   recipient:=coalesce(d.action_config->>'assigneeId',d.action_config->>'recipientId')::uuid;
   if recipient is not null and not exists(select 1 from public.member_profiles p
      join public.organization_memberships m on m.user_id=p.id and m.organization_id=d.organization_id and m.status='active'
      -- #16047: a member of the source's chapter, whichever chapter they have open.
      join public.member_chapter_memberships cm on cm.user_id=p.id and cm.chapter_id=c.chapter_id and cm.status='active'
      where p.id=recipient and private.actor_has_chapter_staff_role(recipient,c.chapter_id)) then
      raise exception 'recipient unavailable' using errcode='42501'; end if;
   if d.action_kind in ('assign_task','raise_task_priority') then
     select * into strict t from public.chapter_tasks where id::text=c.source_id for update;
     if d.action_kind='assign_task' and (t.assignee_id is not null or exists(select 1 from public.chapter_task_assignments a where a.task_id=t.id)) then skipped:=skipped+1; continue; end if;
     if d.action_kind='raise_task_priority' and array_position(array['low','medium','high'],t.priority)>=array_position(array['low','medium','high'],d.action_config->>'priority') then skipped:=skipped+1; continue; end if;
   end if;
   insert into public.organization_automation_effects(id,organization_id,run_id,definition_id,source_kind,source_id,chapter_id,planned_task_id,task_title,task_priority,action_kind,before_value,after_value)
   values(e,r.organization_id,r.id,d.id,c.source_kind,c.source_id,c.chapter_id,tid,title,d.task_priority,d.action_kind,
     case when d.action_kind in ('assign_task','raise_task_priority') then jsonb_build_object('assigneeId',t.assignee_id,'priority',t.priority) end,
     case d.action_kind when 'assign_task' then jsonb_build_object('assigneeId',recipient) when 'raise_task_priority' then jsonb_build_object('priority',d.action_config->>'priority') end)
   on conflict (organization_id,definition_id,source_kind,source_id) where status in ('pending','created') do nothing;
   if not found then skipped:=skipped+1; continue; end if;
   update public.organization_automation_effects set mutation_xid=pg_current_xact_id() where id=e;
   perform set_config('app.automation_task_receipt',e::text,true);
   case d.action_kind
   when 'create_standard_task' then
     -- (20261003030000) The engine's card always uses the 'General'
     -- workstream, which only chapters that existed at 20260728221223 were
     -- given. Ensure it exists so the effect does not fail in a newer chapter.
     insert into public.chapter_workstreams(chapter_id,name,created_by) values(c.chapter_id,'General',null)
     on conflict (chapter_id,name) do nothing;
     insert into public.chapter_tasks(id,chapter_id,title,description,status,priority,workstream,assignee_id,assignee_name,start_date,due_date,progress,blocked,milestone,order_index,task_type)
     values(tid,c.chapter_id,title,'','to_do',d.task_priority,'General',null,'',null,null,0,false,false,0,'general');
   when 'assign_task' then
     tid:=t.id;
     -- The preparation trigger validates this pending receipt before permitting
     -- a scheduled write without ambient user JWT claims.
     update public.organization_automation_effects set task_id=tid where id=e;
     update public.chapter_tasks set assignee_id=recipient where id=tid;
   when 'raise_task_priority' then
     tid:=t.id;
     update public.organization_automation_effects set task_id=tid where id=e;
     update public.chapter_tasks set priority=d.action_config->>'priority' where id=tid;
   when 'notify_in_app' then
     tid:=null;
     -- 'general' is deliberately outside enqueue_notification_deliveries' closed
     -- external delivery vocabulary. Never call the email/SMS/push dispatcher.
     insert into public.member_notifications(user_id,title,body,kind)
     values(recipient,'Automation needs your attention','Review the connected work in Automations.','general') returning id into nid;
   end case;
   perform set_config('app.automation_task_receipt','',true);
   update public.organization_automation_effects set task_id=tid,notification_id=nid,status='created',
     after_value=case when d.action_kind in ('assign_task','raise_task_priority') then after_value||jsonb_build_object(
       'updatedAt',(select updated_at from public.chapter_tasks where id=tid),
       'taskDigest',(select encode(extensions.digest(convert_to(to_jsonb(x)::text,'UTF8'),'sha256'),'hex') from public.chapter_tasks x where x.id=tid),
       'activityCount',(select count(*) from public.chapter_task_activity where task_id=tid)) else after_value end
   where id=e;
   n:=n+1;
   -- Restored alert routing (20261003030000). Best effort: a routing failure
   -- never undoes the follow-up task.
   if d.action_kind='create_standard_task' then
     begin
       perform private.automation_route_effect(e);
     exception when others then
       raise warning 'automation alert routing failed: % (%)', sqlerrm, sqlstate;
     end;
   end if;
 exception when others then
   -- The effect subtransaction rolls back completely. Later previews retry only
   -- these eligible sources; durable successful receipts remain deduplicated.
   failed:=failed+1;
   insert into public.organization_automation_effects(organization_id,run_id,definition_id,source_kind,source_id,chapter_id,planned_task_id,task_title,task_priority,action_kind,status,reason_code)
   values(r.organization_id,r.id,d.id,c.source_kind,c.source_id,c.chapter_id,extensions.gen_random_uuid(),title,d.task_priority,d.action_kind,'failed',case when sqlstate='42501' then 'permission_lost' else 'action_failed' end);
 end;
 end loop;
 final:=case when total=0 or (n=0 and failed=0) then 'no_op' when n=0 and failed>0 then 'failed' when failed>0 or total>s.max_effects_per_run then 'partial' else 'succeeded' end;
 update public.organization_automation_runs set status=final,candidates_count=total,effects_created=n,deduplicated_count=raw_total-total,cap_limited_count=greatest(total-s.max_effects_per_run,0),
 effects_failed=failed,effects_skipped=skipped+greatest(total-s.max_effects_per_run,0),failure_code=case when failed>0 then 'effect_write_failed' end,
 completed_at=now(),rollback_until=case when n>0 then now()+interval '7 days' end where id=r.id;
 update public.organization_automation_definitions set last_run_at=now(),next_run_at=case when r.mode='scheduled' then private.cr108_next_run(cadence,now()) else next_run_at end where id=d.id;
 perform private.cr108_record_audit(r.organization_id,'automation_run_completed','create','automation_run',r.id::text,r.initiated_by,jsonb_build_object('runId',r.id,'status',final,'count',n,'cadence',d.cadence,'reasonCode',case when failed>0 then 'effect_write_failed' end),extensions.gen_random_uuid());
 return jsonb_build_object('id',r.id,'status',final,'candidatesCount',total,'effectsCreated',n,'effectsFailed',failed,'effectsSkipped',skipped+greatest(total-s.max_effects_per_run,0),'deduplicatedCount',raw_total-total,'capLimitedCount',greatest(total-s.max_effects_per_run,0),'rollbackUntil',case when n>0 then now()+interval '7 days' end);
end;
end;
$$;

create or replace function private.prepare_chapter_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Preserve the installed lifecycle -> case-graph -> tenant lock order.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_name text;
  resolved_assignee_name text;
  previous_assignee uuid;
  automation_insert boolean := false;
  automation_update boolean := false;
  automation_effect public.organization_automation_effects%rowtype;
  automation_run public.organization_automation_runs%rowtype;
  automation_definition public.organization_automation_definitions%rowtype;
  expected_title text;
  offboarding boolean := false;
begin
  -- ON DELETE SET NULL updates are nested trigger writes. They may still see
  -- stale ambient JWT claims for the identity being deleted, so trigger depth
  -- participates in the gate. Match only the exact FK-detach shape: no
  -- business field may change and identities only stay unchanged or become
  -- NULL. This runs before user-edit normalization, notification, and audit.
  if (caller is null or pg_catalog.pg_trigger_depth() > 1)
     and tg_op = 'UPDATE'
     and (pg_catalog.to_jsonb(new) - array[
       'created_by', 'updated_by', 'assignee_id', 'assignee_name', 'deleted_by'
     ]::text[]) = (pg_catalog.to_jsonb(old) - array[
       'created_by', 'updated_by', 'assignee_id', 'assignee_name', 'deleted_by'
     ]::text[])
     and (new.created_by is null or new.created_by is not distinct from old.created_by)
     and (new.updated_by is null or new.updated_by is not distinct from old.updated_by)
     and (new.assignee_id is null or new.assignee_id is not distinct from old.assignee_id)
     and (new.deleted_by is null or new.deleted_by is not distinct from old.deleted_by)
     and (
       new.created_by is distinct from old.created_by
       or new.updated_by is distinct from old.updated_by
       or new.assignee_id is distinct from old.assignee_id
       or new.deleted_by is distinct from old.deleted_by
     ) then
    if new.assignee_id is null and new.assignee_id is distinct from old.assignee_id then
      new.assignee_name := '';
    else
      new.assignee_name := old.assignee_name;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    select e.* into automation_effect
    from public.organization_automation_effects e
    where e.planned_task_id = new.id
      and e.status = 'pending'
    for update of e;

    if found then
      select r.* into strict automation_run
      from public.organization_automation_runs r
      where r.id = automation_effect.run_id
        and r.organization_id = automation_effect.organization_id
        and r.definition_id = automation_effect.definition_id
        and r.status = 'in_progress';

      select d.* into strict automation_definition
      from public.organization_automation_definitions d
      where d.id = automation_effect.definition_id
        and d.organization_id = automation_effect.organization_id
        and d.version = automation_run.definition_version
        and d.action_kind = 'create_standard_task';

      if not exists (
        select 1 from public.chapters ch
        where ch.id = automation_effect.chapter_id
          and ch.organization_id = automation_effect.organization_id
      ) then
        raise exception 'automation effect chapter is outside the organization'
          using errcode = '42501';
      end if;

      automation_insert := true;
      caller := automation_run.initiated_by;
      caller_chapter := automation_effect.chapter_id;
      caller_name := 'Automation';
      expected_title := case automation_definition.trigger_kind
        when 'overdue_task' then 'Review overdue work'
        when 'case_deadline' then 'Prepare for a case deadline'
        when 'unassigned_case' then 'Assign case ownership'
        else 'Review connected work'
      end;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    select e.* into automation_effect from public.organization_automation_effects e
    join public.organization_automation_runs r on r.id=e.run_id and r.organization_id=e.organization_id and r.status='in_progress'
    join public.organization_automation_definitions d on d.id=e.definition_id and (d.version=r.definition_version or e.rollback_target is not null) and d.schema_version=2
    where e.task_id=new.id and e.status='pending' and e.action_kind in ('assign_task','raise_task_priority')
    and e.source_kind='task' and e.source_id=new.id::text and e.chapter_id=new.chapter_id
    and (to_jsonb(new)-array['assignee_id','priority'])=(to_jsonb(old)-array['assignee_id','priority'])
    and case e.action_kind when 'assign_task' then new.assignee_id::text is not distinct from coalesce(e.rollback_target,e.after_value)->>'assigneeId' and new.priority=old.priority
    else new.priority=coalesce(e.rollback_target,e.after_value)->>'priority' and new.assignee_id is not distinct from old.assignee_id end
    for update of e;
    if found then
      select d.* into strict automation_definition from public.organization_automation_definitions d where d.id=automation_effect.definition_id;
      if not private.automation_v2_operator(coalesce(caller,automation_definition.updated_by),automation_effect.organization_id) then
        raise exception 'automation authority unavailable' using errcode='42501';
      end if;
      caller:=coalesce(caller,automation_definition.updated_by);
      caller_chapter:=automation_effect.chapter_id;
      caller_name:='Automation';
      automation_update:=true;
    end if;
  end if;

  if caller is null and not automation_insert and not automation_update then
    raise exception 'authentication required';
  end if;

  if not automation_insert and not automation_update then
    select p.chapter_id, p.full_name
      into caller_chapter, caller_name
    from public.member_profiles p
    where p.id = caller;
  end if;

  -- #14683: offboarding a departing officer hands their task to a live
  -- member of the task's own chapter, whatever chapter the Admin has
  -- selected. It names the one task it updates in a transaction-local
  -- setting and clears it after that statement. Only the new primary
  -- assignee check reads the task's chapter; the chapter, creator and
  -- number stay immutable below, and no insert takes this path.
  if tg_op = 'UPDATE' and caller is not null and not automation_update
     and coalesce(pg_catalog.current_setting('sg.offboarding_task', true), '') = new.id::text then
    offboarding := true;
    caller_chapter := new.chapter_id;
  end if;

  if caller_chapter is null then
    raise exception 'member chapter required';
  end if;

  new.title := pg_catalog.btrim(new.title);
  new.description := pg_catalog.btrim(new.description);
  new.workstream := pg_catalog.btrim(new.workstream);

  if automation_insert and (
    new.title is distinct from expected_title
    or new.description <> ''
    or new.chapter_id is distinct from caller_chapter
    or new.status <> 'to_do'
    or new.priority is distinct from automation_definition.task_priority
    or new.workstream <> 'General'
    or new.assignee_id is not null
    or new.start_date is not null
    or new.due_date is not null
    or new.progress <> 0
    or new.blocked
    or new.milestone
    or new.task_type <> 'general'
  ) then
    raise exception 'automation task shape rejected' using errcode = '23514';
  end if;

  if new.assignee_id is null then
    new.assignee_name := '';
  elsif tg_op = 'INSERT'
     or new.assignee_id is distinct from old.assignee_id then
    select p.full_name
      into resolved_assignee_name
    from public.member_profiles p
    where p.id = new.assignee_id
      -- #16047: so does an automation, which acts on the task's chapter
      -- while its recipient may have another one open.
      and case when offboarding or automation_update then exists (
          select 1
          from public.member_chapter_memberships m
          join public.chapters c on c.id = m.chapter_id
          join public.organization_memberships om
            on om.organization_id = c.organization_id and om.user_id = m.user_id and om.status = 'active'
          where m.user_id = new.assignee_id and m.chapter_id = new.chapter_id and m.status = 'active')
        else p.chapter_id = caller_chapter end;

    if resolved_assignee_name is null then
      raise exception 'assignee must be a member of your chapter'
        using errcode = '22023';
    end if;
    new.assignee_name := pg_catalog.btrim(resolved_assignee_name);
  elsif coalesce(pg_catalog.current_setting('sg.refresh_names', true), '') = '1' then
    new.assignee_name := pg_catalog.btrim(new.assignee_name);
  else
    new.assignee_name := old.assignee_name;
  end if;

  if tg_op = 'INSERT' then
    new.chapter_id := caller_chapter;
    new.created_by := caller;
    new.created_at := pg_catalog.now();
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('chapter_tasks.task_number:' || caller_chapter, 0));

    insert into private.chapter_task_number_counters (chapter_id, last_number)
    select caller_chapter, coalesce(pg_catalog.max(t.task_number), 0)
    from public.chapter_tasks t
    where t.chapter_id = caller_chapter
    on conflict (chapter_id) do nothing;

    update private.chapter_task_number_counters c
       set last_number = c.last_number + 1
     where c.chapter_id = caller_chapter
     returning c.last_number into new.task_number;
  elsif new.chapter_id is distinct from old.chapter_id
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at
     or new.task_number is distinct from old.task_number then
    raise exception 'task ownership fields are immutable';
  end if;

  new.updated_by := caller;
  new.updated_at := pg_catalog.now();

  if new.status = 'done' then
    new.progress := 100;
    new.done_at := case when tg_op = 'UPDATE' then coalesce(old.done_at, pg_catalog.now()) else pg_catalog.now() end;
  else
    if tg_op = 'UPDATE' and old.done_at is not null
       and new.progress = 100 and old.progress = 100 then
      new.progress := 99;
    end if;
    new.done_at := null;
  end if;

  -- Preserve normal in-app assignment notices; the transaction-bound receipt
  -- guard in enqueue_notification_deliveries suppresses only external transport.
  previous_assignee := case when tg_op = 'UPDATE' then old.assignee_id else null end;
  if new.assignee_id is distinct from previous_assignee then
    if new.assignee_id is not null and new.assignee_id <> caller then
      perform private.notify_member(
        new.assignee_id, 'task.assigned',
        pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
    end if;
    if previous_assignee is not null and previous_assignee <> caller then
      perform private.notify_member(
        previous_assignee, 'task.unassigned',
        pg_catalog.jsonb_build_object('name', coalesce(caller_name, 'Someone')), 'tasks');
    end if;
  end if;
  return new;
end;
end;
$function$;

-- The one of these that the account lifecycle review follows.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'prepare_chapter_task()'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;

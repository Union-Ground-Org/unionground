-- Rollback for supabase/migrations/20261220233000_steward_away_coverage.sql. Leave the audit and sent reminders intact.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
do $pin$
begin
  if md5(pg_get_functiondef('private.notify_stewards_of_request()'::regprocedure)) <> 'a5e64925f8e968fb85b594ed7dcae0f7'
    or md5(pg_get_functiondef('private.staff_deadline_notice_sweep()'::regprocedure)) <> '185408146344f9b42272aa86679fe514'
    or md5(pg_get_functiondef('private.casework_sweep_deadline_reminders(integer)'::regprocedure)) <> '43d2ae5c323b5bf820af7c25806556f8'
    or exists(select 1 from private.steward_away_periods) then
    raise exception 'review changed senders or retained coverage before rollback';
  end if;
end;
$pin$;

CREATE OR REPLACE FUNCTION private.notify_stewards_of_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  req_chapter text;
  r record;
  notified integer := 0;
begin
  -- #13805: the writer of the request reads how many people this notice
  -- reached from this transaction-local count. It stays 0 when the notice
  -- fails, because the failure rolls back the block that raised it.
  perform pg_catalog.set_config('union_ground.steward_request_notified', '0', true);
  begin
    select p.chapter_id into req_chapter
    from public.member_profiles p where p.id = new.user_id;

    for r in
      -- #8311: the request's chapter stewards, not legacy role rows.
      select steward.steward_id as user_id
      from private.member_stewards_for_chapter(req_chapter) steward
      where steward.steward_id <> new.user_id
        and private.steward_reader_covers_member(steward.steward_id, new.user_id)
    loop
      perform private.notify_member(r.user_id, 'steward.request.new', '{}'::jsonb, 'cases');
      -- private.notify_member writes no 'cases' notice for a stress-test
      -- account, so that recipient is not counted as notified.
      if not exists (select 1 from private.member_stress_ledger l where l.user_id = r.user_id) then
        notified := notified + 1;
      end if;
    end loop;
    perform pg_catalog.set_config('union_ground.steward_request_notified', notified::text, true);
  exception
    when query_canceled then
      raise warning 'notify_stewards_of_request cancelled for request %', new.id;
    when others then
      raise warning 'notify_stewards_of_request failed for request %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;

  return new;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.staff_deadline_notice_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline record;
  v_today date;
  v_recipient uuid;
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
      for v_recipient in
        select distinct assignee.user_id
          from (values (v_deadline.steward_user_id), (v_deadline.coordinator_user_id)) as assignee(user_id)
         where assignee.user_id is not null
           -- The case owner already gets the member deadline notice.
           and not (v_deadline.source = 'member_case' and assignee.user_id = v_deadline.owner_id)
      loop
        if private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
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

create or replace function private.casework_sweep_deadline_reminders(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit integer;
  v_now timestamptz;
  v_count integer;
  v_deadline public.casework_deadlines%rowtype;
  v_case public.member_cases%rowtype;
  v_recipient uuid;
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
      for v_recipient in
        select distinct u from unnest(array[v_deadline.created_by, v_case.steward_user_id, v_case.coordinator_user_id]) u
        where u is not null
      loop
        if private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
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

  return v_count;
end;
$function$;

update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('private.staff_deadline_notice_sweep()'::regprocedure,
                 'private.casework_sweep_deadline_reminders(integer)'::regprocedure,
                 'private.notify_stewards_of_request()'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

delete from private.account_lifecycle_trigger_review where schema_name='private' and kind='function'
  and split_part(object_name,'(',1) in ('steward_away_eligible','steward_away_recipient','steward_away_deadline_cover');
drop function public.get_steward_away(text,boolean);
drop function public.save_steward_away(text,text,uuid,uuid,timestamptz,timestamptz,text);
drop function private.steward_away_deadline_cover(uuid);
drop function private.steward_away_recipient(text,uuid,uuid);
drop function private.steward_away_eligible(text,uuid);
delete from private.account_lifecycle_trigger_review where schema_name='private' and kind='trigger' and table_name='steward_away_periods';
delete from private.account_lifecycle_manifest where schema_name='private' and table_name='steward_away_periods';
drop table private.steward_away_periods;
do $predecessors$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_constraintdef(con.oid)) from pg_catalog.pg_constraint con
      where con.conrelid = 'public.organization_audit_events'::regclass
        and con.conname = 'organization_audit_events_event_type_check')
     is distinct from 'd9d9583d0bb9c19513ef6dc8360aa357' then
    raise exception 'unreviewed constraint: organization_audit_events_event_type_check' using errcode = '55000';
  end if;
end;
$predecessors$;

alter table public.organization_audit_events drop constraint organization_audit_events_event_type_check,
  add constraint organization_audit_events_event_type_check CHECK ((event_type = ANY (ARRAY['first_organization_bootstrap'::text, 'organization_membership_granted'::text, 'organization_membership_revoked'::text, 'organization_role_granted'::text, 'group_role_anchor_changed'::text, 'organization_role_revoked'::text, 'staff_mfa_policy_changed'::text, 'qa_question_asked'::text, 'qa_official_replied'::text, 'qa_follow_up_replied'::text, 'qa_answer_accepted'::text, 'qa_answer_unaccepted'::text, 'qa_vote_toggled'::text, 'qa_edited'::text, 'qa_deleted'::text, 'analytics_snapshot_read'::text, 'analytics_export_requested'::text, 'pay_scale_grade_upserted'::text, 'pay_scale_step_upserted'::text, 'integration_provider_changed'::text, 'integration_webhook_changed'::text, 'integration_api_key_changed'::text, 'organization_job_acknowledged'::text, 'organization_job_retry_requested'::text, 'survey_draft_saved'::text, 'survey_published'::text, 'survey_closed'::text, 'survey_reopened'::text, 'survey_session_saved'::text, 'survey_session_submitted'::text, 'case_deadline_extension_requested'::text, 'case_deadline_change_reviewed'::text, 'case_deadline_applied'::text, 'case_checklist_patched'::text, 'case_step_advanced'::text, 'case_restriction_toggled'::text, 'case_restriction_access_changed'::text, 'case_alert_acknowledged'::text, 'case_alert_escalated'::text, 'case_reminder_created'::text, 'case_reminder_disposed'::text, 'knowledge_file_uploaded'::text, 'knowledge_file_reviewed'::text, 'knowledge_file_published_to_catalog'::text, 'knowledge_file_downloaded'::text, 'knowledge_source_retried'::text, 'knowledge_source_chunks_cleared'::text, 'contract_clause_created'::text, 'contract_clause_updated'::text, 'contract_clause_retired'::text, 'contract_clause_restored'::text, 'member_access_recorded'::text, 'knowledge_collection_changed'::text, 'knowledge_collection_item_changed'::text, 'knowledge_revision_restored'::text, 'knowledge_ingest_authorized'::text, 'google_drive_operation_authorized'::text, 'member_handoff_initiated'::text, 'member_handoff_acknowledged'::text, 'member_handoff_declined'::text, 'member_handoff_cancelled'::text, 'member_profile_updated'::text, 'member_profiles_bulk_updated'::text, 'welcome_campaign_saved'::text, 'welcome_messages_queued'::text, 'member_operations_import_committed'::text, 'dues_assessment_issued'::text, 'dues_manual_payment_recorded'::text, 'dues_credit_event_applied'::text, 'dues_reminder_queued'::text, 'dues_financial_identity_selected'::text, 'dues_financial_identity_provisioned'::text, 'dues_stripe_connected'::text, 'dues_stripe_oauth_deferred'::text, 'dues_stripe_oauth_failed'::text, 'dues_checkout_attention_resolved'::text, 'dues_stripe_oauth_recovery_required'::text, 'organization_export_completed'::text, 'public_interest_leads_read'::text, 'dues_stripe_disconnect_requested'::text, 'dues_stripe_disconnected'::text, 'dues_stripe_disconnect_attention'::text, 'chapter_space_controls_updated'::text, 'survey_reminders_queued'::text, 'survey_privacy_floor_changed'::text, 'survey_operations_configured'::text, 'survey_task_updated'::text, 'survey_response_review_updated'::text, 'pulse_prompt_saved'::text, 'weekly_question_reviewed'::text, 'weekly_question_policy_saved'::text, 'weekly_question_selection_run'::text, 'live_poll_saved'::text, 'live_poll_transitioned'::text, 'member_operations_import_discarded'::text, 'welcome_campaign_step_saved'::text, 'welcome_member_enrolled'::text, 'welcome_enrollment_transitioned'::text, 'member_economics_items_imported'::text, 'member_economics_item_status_changed'::text, 'coordinator_people.setup_changed'::text, 'coordinator_people.current_changed'::text, 'coordinator_people.list_archived'::text, 'coordinator_people.archive_policy_changed'::text, 'coordinator_people.archive_hold_placed'::text, 'coordinator_people.archive_hold_released'::text, 'member_offboarded'::text, 'bulk_role_change'::text])));
commit;

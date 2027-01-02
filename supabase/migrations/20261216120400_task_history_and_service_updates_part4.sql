begin;
-- Part 4 of 4 of the former single file 20261216010000_task_history_and_service_updates.sql,
-- which was never applied: it exceeded the hosted apply route's time limit as one transaction.
-- Sections 12, 13, 14, statements unchanged. Parts apply in stamp order; roll back in reverse.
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

-- Section: personal_reminder_create_once | Ledger 1860 | forward source 910c3f47c7f8e0e03c0ef93eef6625f682cb2489
-- Ledger 1860: personal reminder create replay across restarts.
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.save_personal_reminder(uuid,text,text,timestamptz,text,text)'::pg_catalog.regprocedure)
      is distinct from '2189160eada2aedeea6b4e1b93fef181' then
    raise exception 'unreviewed predecessor: public.save_personal_reminder' using errcode = '55000';
  end if;
end;
$guard$;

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

notify pgrst, 'reload schema';
-- End section: personal_reminder_create_once
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: former_member_hours_in_account_export | Ledger 1749 | forward source fc05b9ab7256945ffafdde1703f8bc7cf9760420
-- Migration stamp: provisional 20261216034500.
-- Ledger 1749, Hours 1A: a person's own account download
-- includes their own retained current hours log entries, also after their membership of
-- the Union Ground admin organization ends, while the account exists.
--
-- Before this, private.platform_work_sessions was excluded from the account export on
-- the reason that the person reads every entry through get_my_work_hours. That read
-- answers member false once the admin organization membership ends, so a former member
-- had no personal way to their retained entries while the operator still read them.
--
-- What changes: the additional-domains exporter (on its reviewed #14385 body after #14397 and #14386,
-- byte for byte) appends additionalDomains.platform_work_sessions: the caller's own
-- entries that are not removed, as seven columns (id, entered_as, work_day, started_at,
-- ended_at, typed_minutes, note). The manifest row moves from excluded to included.
--
-- What does not: no removed entry, no change history (private.platform_work_session_changes
-- stays operator-only and unexported), no organization, revision or request key, no other
-- person's row. No hours card, timer or writer opens to a former member: get_my_work_hours
-- and the six writers keep their active-membership checks. public.get_member_data_export
-- keeps its sign-in, MFA and full-session (no PIN) requirements; the operator read keeps
-- its step-up; account deletion still cascades both hours tables. No other export domain
-- changes. No table, grant, policy or trigger changes.

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
declare
  expected_14385_prosrc_md5 constant text := 'da341472be4254a0d6f34509ff87e419';
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.account_lifecycle_export_additional_domains(uuid)'::pg_catalog.regprocedure)
      is distinct from expected_14385_prosrc_md5 then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_additional_domains(uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
    'pulse_saved_charts', private.account_lifecycle_export_pulse_saved_charts(p_caller), 'chapter_bid_entries', private.account_lifecycle_export_chapter_bid_entries(p_caller), 'chapter_seniority_entries', private.account_lifecycle_export_chapter_seniority_entries(p_caller), 'chapter_channel_poll_votes', private.account_lifecycle_export_chapter_channel_poll_votes(p_caller), 'chapter_space_notification_settings', private.account_lifecycle_export_chapter_space_notification_settings(p_caller), 'chapter_task_watchers', private.account_lifecycle_export_chapter_task_watchers(p_caller), 'chapter_thread_posts', private.account_lifecycle_export_chapter_thread_posts(p_caller), 'chapter_threads', private.account_lifecycle_export_chapter_threads(p_caller), 'compass_message_briefings', private.account_lifecycle_export_compass_message_briefings(p_caller), 'compass_workspace_preferences', private.account_lifecycle_export_compass_workspace_preferences(p_caller), 'member_ballot_votes', private.account_lifecycle_export_member_ballot_votes(p_caller), 'member_broadcast_receipts', private.account_lifecycle_export_member_broadcast_receipts(p_caller), 'member_chapter_memberships', private.account_lifecycle_export_member_chapter_memberships(p_caller), 'member_emergency_checklists', private.account_lifecycle_export_member_emergency_checklists(p_caller), 'member_event_contact_links', private.account_lifecycle_export_member_event_contact_links(p_caller), 'member_event_contact_opt_ins', private.account_lifecycle_export_member_event_contact_opt_ins(p_caller), 'member_message_reactions', private.account_lifecycle_export_member_message_reactions(p_caller), 'member_message_reminders', private.account_lifecycle_export_member_message_reminders(p_caller), 'member_message_resources', private.account_lifecycle_export_member_message_resources(p_caller), 'member_profile_details', private.account_lifecycle_export_member_profile_details(p_caller), 'member_qa_votes', private.account_lifecycle_export_member_qa_votes(p_caller), 'member_report_preferences', private.account_lifecycle_export_member_report_preferences(p_caller), 'member_reward_tier_attainment', private.account_lifecycle_export_member_reward_tier_attainment(p_caller), 'member_saved_messages', private.account_lifecycle_export_member_saved_messages(p_caller), 'member_weekly_question_promotions', private.account_lifecycle_export_member_weekly_question_promotions(p_caller), 'member_weekly_question_supports', private.account_lifecycle_export_member_weekly_question_supports(p_caller), 'member_weekly_questions', private.account_lifecycle_export_member_weekly_questions(p_caller), 'organization_engagement_events', private.account_lifecycle_export_organization_engagement_events(p_caller), 'organization_live_poll_votes', private.account_lifecycle_export_organization_live_poll_votes(p_caller), 'organization_memberships', private.account_lifecycle_export_organization_memberships(p_caller), 'organization_pulse_events', private.account_lifecycle_export_organization_pulse_events(p_caller), 'steward_contact_preferences', private.account_lifecycle_export_steward_contact_preferences(p_caller), 'steward_private_reminders', private.account_lifecycle_export_steward_private_reminders(p_caller), 'compass_training_member_consents', private.account_lifecycle_export_compass_training_member_consents(p_caller), 'compass_training_samples', private.account_lifecycle_export_compass_training_samples(p_caller)
  ) || pg_catalog.jsonb_build_object(
    'chapter_unit_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'unit_id',m.unit_id) order by m.chapter_id,m.unit_id) from private.chapter_unit_members m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_committee_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'committee_id',m.committee_id) order by m.chapter_id,m.committee_id) from private.chapter_committee_members m where m.user_id=p_caller),'[]'::jsonb),
    'organization_steward_unit_assignments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('organization_id',m.organization_id,'user_id',m.user_id,'role',m.role,'chapter_id',m.chapter_id,'unit_id',m.unit_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id) from private.organization_steward_unit_assignments m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_role_scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'role',m.role,'unit_id',m.unit_id,'committee_id',m.committee_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id,m.role) from private.chapter_role_scopes m where m.user_id=p_caller),'[]'::jsonb)
  ) || jsonb_build_object('chapter_financial_requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'chapter_id',r.chapter_id,'subject_id',r.subject_id,'kind',r.kind,'title',r.title,'description',r.description,'amount',r.amount,'currency',r.currency,'status',r.status,'decision_note',r.decision_note,'revision',r.revision,'created_at',r.created_at,'decided_at',r.decided_at) order by r.created_at,r.id) from private.chapter_financial_requests r where r.subject_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('member_referral_payouts_waiting', private.account_lifecycle_export_member_referral_payouts_waiting(p_caller))
  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('app_feedback', private.account_lifecycle_export_app_feedback(p_caller))
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('coordinator_people_current',private.account_lifecycle_export_coordinator_people_current(p_caller),'coordinator_people_history',private.account_lifecycle_export_coordinator_people_history(p_caller))
  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('weekly_response', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('period_id',r.period_id,'workload',r.workload,'safety',r.safety) order by r.period_id) from private.weekly_response r join private.weekly_period p on p.id=r.period_id where r.author_id=p_caller and r.workload is not null and p.closes + interval '720 hours' > pg_catalog.statement_timestamp()),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_evidence_log_entries', private.account_lifecycle_export_member_evidence_log_entries(p_caller),
    'member_evidence_log_files', private.account_lifecycle_export_member_evidence_log_files(p_caller)
  )
  || pg_catalog.jsonb_build_object('case_filing_states', private.account_lifecycle_export_case_filing_states(p_caller))
  || pg_catalog.jsonb_build_object('platform_work_sessions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'entered_as',s.entered_as,'work_day',s.work_day,'started_at',s.started_at,'ended_at',s.ended_at,'typed_minutes',s.typed_minutes,'note',s.note) order by s.work_day,s.started_at,s.id) from private.platform_work_sessions s where s.user_id=p_caller and s.removed_at is null),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;

revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;

do $manifest$
declare changed integer;
begin
  update private.account_lifecycle_manifest
     set export_disposition = 'included', export_projection = 'additional_domains',
         export_projection_version = 1, export_domain = 'additionalDomains.platform_work_sessions',
         export_columns = array['id','entered_as','work_day','started_at','ended_at','typed_minutes','note']::text[],
         exclusion_reason = null,
         note = 'A person''s own hours log entries in the Union Ground admin organization (times, typed minutes, optional note). The account download carries the entries that are not removed, also after the admin organization membership ends (ledger 1749, OD 20261213-0758 Hours 1A); removed entries and the change history stay with the platform operator. Hours log removed with the account.'
   where schema_name = 'private' and table_name = 'platform_work_sessions' and user_column = 'user_id'
     and export_disposition = 'excluded_with_reason';
  get diagnostics changed = row_count;
  if changed <> 1 then
    raise exception 'hours log manifest row is not the reviewed exclusion' using errcode = '55000';
  end if;
end;
$manifest$;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private'
  and s.object_name = 'account_lifecycle_export_additional_domains(p_caller uuid)'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
-- End section: former_member_hours_in_account_export
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: group_clock_workload_report_calendars | #9446 | forward source fc5f8bf5a12a32972e1da54855624874e5ce7ccc
-- #9446. One cutover for the six group clock readers and writers.
-- Keep the group time zone release switch held. No data backfill.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- D1a — Chapter health group days
-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), 6a: the
-- Chapter health date picker and its save limit use the same chapter day.
-- The existing zone hold applies. Stored measurement dates, cohort floors,
-- revision rules and EXECUTE grants stay as in 20261113145500.

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.get_chapter_health_portfolio()'::regprocedure)
     is distinct from '98d436e1487701988f50504ef33a798a' then
    raise exception 'unreviewed predecessor: public.get_chapter_health_portfolio()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.record_chapter_health_snapshot(text,date,integer,integer,integer,integer,integer,integer)'::regprocedure)
     is distinct from 'd6ce40c11922d7aaca1e50a2c46ab86d' then
    raise exception 'unreviewed predecessor: public.record_chapter_health_snapshot(text,date,integer,integer,integer,integer,integer,integer)' using errcode = '55000';
  end if;
end
$preflight$;

CREATE OR REPLACE FUNCTION public.get_chapter_health_portfolio()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  return (
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'chapterId', chapter.id,
    'chapterName', chapter.name,
    'databaseDate', private.chapter_local_day(chapter.id),
    'measuredOn', latest.measured_on,
    'cohortProtected', coalesce(latest.member_count, 0) < private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor'),
    'memberCount', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then latest.member_count else null end,
    'score', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then latest.score else null end,
    'recordedAt', latest.created_at,
    'recordedBy', case when latest.id is null then null else coalesce(
      nullif(pg_catalog.btrim(snapshot_creator.full_name), ''), 'Former staff member') end,
    'revisedAt', latest.updated_at,
    'revisedBy', case when latest.updated_at is null then null else coalesce(
      nullif(pg_catalog.btrim(snapshot_reviser.full_name), ''), 'Former staff member') end,
    'drivers', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then pg_catalog.jsonb_build_object(
      'participation', latest.participation,
      'caseTimeliness', latest.case_timeliness,
      'stewardCapacity', latest.steward_capacity,
      'trainingCoverage', latest.training_coverage,
      'communicationReach', latest.communication_reach,
      'governanceReadiness', latest.governance_readiness
    ) else null end,
    'trend', case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'measuredOn', trend.measured_on, 'score', trend.score
      ) order by trend.measured_on)
      from (
        select snapshot.measured_on, snapshot.score
        from public.chapter_health_snapshots snapshot
        where snapshot.chapter_id = chapter.id and snapshot.member_count >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor')
        order by snapshot.measured_on desc limit 12
      ) trend
    ), '[]'::jsonb) else '[]'::jsonb end,
    'coaching', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', coaching.id,
        'summary', coaching.summary,
        'nextAction', coaching.next_action,
        'attentionLevel', coaching.attention_level,
        'createdAt', coaching.created_at,
        'authorName', coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'Former staff member')
      ) order by coaching.created_at desc)
      from (
        select * from public.chapter_health_coaching health_coaching
        where health_coaching.chapter_id = chapter.id
        order by health_coaching.created_at desc limit 20
      ) coaching
      left join public.member_profiles profile on profile.id = coaching.author_id
    ), '[]'::jsonb)
  ) order by
      case when coalesce(latest.member_count, 0) >= private.organization_limit(chapter.organization_id, 'limits.analytics.chapter_health_cohort_floor') then latest.score else null end nulls last,
      chapter.name), '[]'::jsonb)
  from public.chapters chapter
  left join lateral (
    select * from public.chapter_health_snapshots snapshot
    where snapshot.chapter_id = chapter.id
    order by snapshot.measured_on desc limit 1
  ) latest on true
  left join public.member_profiles snapshot_creator on snapshot_creator.id = latest.created_by
  left join public.member_profiles snapshot_reviser on snapshot_reviser.id = latest.updated_by
  where private.mfa_satisfied()
    and private.can_manage_chapter_health(chapter.id)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_chapter_health_snapshot(p_chapter_id text, p_measured_on date, p_participation integer, p_case_timeliness integer, p_steward_capacity integer, p_training_coverage integer, p_communication_reach integer, p_governance_readiness integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  members integer;
  calculated integer;
  saved public.chapter_health_snapshots%rowtype;
begin
  if caller is null
     or not private.mfa_satisfied()
     or not private.can_manage_chapter_health(p_chapter_id) then
    raise exception 'leadership role required' using errcode = '42501';
  end if;
  if p_measured_on is null or p_measured_on > (select private.chapter_local_day(p_chapter_id))
     or p_participation not between 0 and 100 or p_case_timeliness not between 0 and 100
     or p_steward_capacity not between 0 and 100 or p_training_coverage not between 0 and 100
     or p_communication_reach not between 0 and 100 or p_governance_readiness not between 0 and 100 then
    raise exception 'invalid health drivers' using errcode = '22023';
  end if;
  select pg_catalog.count(*)::integer into members
  from public.member_chapter_memberships membership
  where membership.chapter_id = p_chapter_id and membership.status = 'active';
  calculated := pg_catalog.round((p_participation + p_case_timeliness + p_steward_capacity
    + p_training_coverage + p_communication_reach + p_governance_readiness)::numeric / 6)::integer;
  insert into public.chapter_health_snapshots
    (chapter_id, measured_on, member_count, participation, case_timeliness,
     steward_capacity, training_coverage, communication_reach, governance_readiness,
     score, created_by)
  values (p_chapter_id, p_measured_on, members, p_participation, p_case_timeliness,
    p_steward_capacity, p_training_coverage, p_communication_reach, p_governance_readiness,
    calculated, caller)
  on conflict (chapter_id, measured_on) do update
    set member_count = excluded.member_count, participation = excluded.participation,
        case_timeliness = excluded.case_timeliness, steward_capacity = excluded.steward_capacity,
        training_coverage = excluded.training_coverage, communication_reach = excluded.communication_reach,
        governance_readiness = excluded.governance_readiness, score = excluded.score,
        updated_by = caller, updated_at = pg_catalog.clock_timestamp()
  returning * into saved;
  return pg_catalog.to_jsonb(saved);
end;
end;
$function$;

-- D1b — Workload report calendars
-- #9446, owner 2026-12-12, workload 1A/2A. No backfill or release.
-- Only closed, disjoint intervals can be published. The chapter owns both
-- reports. A frozen answer includes suppression, never an individual log.

do $before$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_workload_stats()'::regprocedure))
       is distinct from '401d9f68243d20313a75e9caac571125'
     or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_steward_workload_intelligence(integer)'::regprocedure))
       is distinct from '61211f8e99223396aef868a33538587f' then
    raise exception 'unreviewed workload calendar predecessor' using errcode = '55000';
  end if;
end;
$before$;

create table private.workload_report_periods (
  organization_id uuid not null,
  chapter_id text not null,
  cadence text not null check (cadence in ('week','quarter')),
  -- The first civil date of the next numbered period, even for a short bridge.
  end_on date not null,
  starts_at timestamptz,
  ends_at timestamptz not null,
  time_zone text not null,
  phase text not null check (phase in ('legacy','gap','adjusted','regular')),
  generation date not null,
  privacy_floor integer not null check (privacy_floor >= 25),
  figure jsonb not null,
  primary key (organization_id, chapter_id, cadence, end_on),
  foreign key (organization_id, chapter_id) references public.chapters(organization_id,id) on update cascade on delete cascade,
  check (case when phase = 'gap' then starts_at is null and figure = '{}'::jsonb
              else starts_at is not null and starts_at < ends_at end)
);
alter table private.workload_report_periods enable row level security;
alter table private.workload_report_periods force row level security;
revoke all on private.workload_report_periods from public, anon, authenticated, service_role;
comment on table private.workload_report_periods is
  'RPC-only anonymous workload results and immutable chapter calendar boundaries. A gap is a restart fence, never a report. No member identifiers or raw submissions.';

-- The chapter foreign key participates in lifecycle serialization even
-- though an anonymous period has no member or case key of its own.
create trigger a00_case_graph_lock before insert or update or delete on private.workload_report_periods
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.workload_report_periods
for each row execute function private.lock_case_graph_row_keys('', '');
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where schema_name='private' and table_name='workload_report_periods';

-- One qualifying snapshot per contributor. Keep the saved configuration
-- predicates before selecting latest, and floor every category independently.
create function private.workload_period_figure(
  p_org uuid, p_chapter text, p_start timestamptz, p_end timestamptz, p_floor integer
) returns jsonb language sql stable set search_path = '' as $function$
  with latest as materialized (
    select distinct on (w.user_id) w.user_id, w.priority, w.pending, w.unread_docs, w.todos,
      w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases,
      w.employment, case when w.ot_hours is not null then least(w.ot_hours, 40) end as ot_hours
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = p_chapter
      and w.created_at >= p_start and w.created_at < p_end
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
        w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = p_org::text)
    order by w.user_id, w.created_at desc, w.id desc
  ), metrics as (
    select v.key, v.ord, pg_catalog.avg(least(v.value,150)::numeric) as mean,
      pg_catalog.percentile_disc(0.5) within group (order by least(v.value,150)) as median,
      pg_catalog.percentile_disc(0.9) within group (order by least(v.value,150)) as p90
    from latest l cross join lateral (values
      ('priority', 1, l.priority), ('pending', 2, l.pending),
      ('unread_docs', 3, l.unread_docs), ('todos', 4, l.todos),
      ('referrals', 5, l.referrals), ('ce_activities', 6, l.ce_activities),
      ('assistance_requests', 7, l.assistance_requests), ('aged_cases', 8, l.aged_cases)
    ) v(key, ord, value)
    where v.value is not null
    group by v.key, v.ord having pg_catalog.count(*) >= p_floor
  )
  select case when pg_catalog.count(*) < p_floor then
      pg_catalog.jsonb_build_object('enoughData', false, 'reason', 'anonymity_floor')
    else pg_catalog.jsonb_build_object(
      'enoughData', true,
      'submittersBand', case when pg_catalog.count(*) >= 100 then '100+' when pg_catalog.count(*) >= 50 then '50-99' else '25-49' end,
      'categories', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', key, 'avg', pg_catalog.round(mean), 'median', median, 'p90', p90) order by ord) from metrics), '[]'::jsonb),
      'points', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', key, 'value', mean, 'ord', ord) order by ord) from metrics), '[]'::jsonb),
      'tiles', pg_catalog.jsonb_build_object(
        'pctFullTime', case when pg_catalog.count(employment) >= p_floor then pg_catalog.round(100.0 * pg_catalog.avg((employment = 'full_time')::int) / 10.0) * 10 end,
        'pctPartTime', case when pg_catalog.count(employment) >= p_floor then pg_catalog.round(100.0 * pg_catalog.avg((employment = 'part_time')::int) / 10.0) * 10 end,
        'avgOtHours', case when pg_catalog.count(ot_hours) >= p_floor then pg_catalog.round(pg_catalog.avg(ot_hours)::numeric, 1) end))
    end
  from latest;
$function$;
revoke all on function private.workload_period_figure(uuid,text,timestamptz,timestamptz,integer)
  from public, anon, authenticated, service_role;

-- A single append path for the chapter. Record boundaries and figures together.
-- Nothing from this helper is executable by clients; only authorized readers
-- below supply the chapter, horizon and cadence.
create function private.workload_calendar(p_chapter text, p_cadence text, p_weeks integer)
returns jsonb language plpgsql volatile set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  org uuid;
  zone text;
  released boolean;
  moment timestamptz;
  step interval := case when p_cadence = 'week' then interval '7 days' else interval '3 months' end;
  tail private.workload_report_periods%rowtype;
  next_on date;
  stop_at timestamptz;
  start_at timestamptz;
  fence timestamptz;
  floor_value integer;
  phase_name text;
  epoch_on date;
  label_on date;
  answer jsonb;
  adjusted jsonb;
  trends jsonb;
  eligible integer;
  reason text;
  unavailable jsonb := '{"reason":"history_unavailable","available":false,"enoughData":false,"categories":[],"eligibleWeeks":0,"comparable":false}'::jsonb;
begin
  select organization_id into org from public.chapters where id = p_chapter;
  if org is null then return null; end if; -- preserve the legacy ownerless reader
  -- Serialize both readers with each other, including a second request that
  -- began before the first one committed. The graph gate protects placements.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('workload-report:' || p_chapter, 0));
  moment := pg_catalog.clock_timestamp();
  released := private.group_time_zones_released(org);
  zone := private.group_time_zone(org, p_chapter, null);
  if zone is null or released is null or not pg_catalog.isfinite(moment) then return unavailable; end if;
  floor_value := greatest(25, private.organization_limit(org, 'limits.analytics.anonymity_floor'));
  unavailable := unavailable || pg_catalog.jsonb_build_object('minSubmitters',floor_value);
  select * into tail from private.workload_report_periods r
   where r.organization_id = org and r.chapter_id = p_chapter and r.cadence = p_cadence
   order by r.end_on desc limit 1;
  if not released then
    -- Never resume an overlapping old calculation after a rollback of the switch.
    if tail.phase is not null and tail.phase <> 'legacy' then return unavailable; end if;
    if p_cadence = 'week' then return null; end if;
    next_on := pg_catalog.date_trunc('quarter', private.local_day(zone, moment)::timestamp)::date;
    if tail.end_on is null or tail.end_on < next_on then
      start_at := private.local_day_start(zone, (next_on - step)::date);
      stop_at := private.local_day_start(zone, next_on);
      insert into private.workload_report_periods values
        (org,p_chapter,p_cadence,next_on,start_at,stop_at,zone,'legacy',next_on,floor_value,
         private.workload_period_figure(org,p_chapter,start_at,stop_at,floor_value) - 'points')
      returning * into tail;
    end if;
  else
    if tail.end_on is null then
      if p_cadence = 'quarter' then
        -- The previous reader only showed completed New York quarters.
        -- Protect its last possible end without reconstructing any result.
        next_on := pg_catalog.date_trunc('quarter', moment at time zone 'America/New_York')::date; -- fixed-zone: predecessor's published boundary
        stop_at := private.local_day_start('America/New_York', next_on); -- fixed-zone: predecessor's published boundary
      else
        -- The old query included the open week with no recorded session zone.
        -- Bound its end by the latest possible local Monday + a day on each
        -- side for civil offsets. Never infer a particular session zone.
        if exists (select 1 from public.member_workload_logs w join public.member_profiles p on p.id = w.user_id
                   where p.chapter_id = p_chapter and w.created_at > moment) then return unavailable; end if;
        fence := (pg_catalog.date_trunc('week', (moment at time zone 'UTC') + interval '1 day')
          + interval '8 days') at time zone 'UTC';
        next_on := pg_catalog.date_trunc('week', private.local_day(zone, fence)::timestamp)::date;
        if private.local_day_start(zone,next_on) < fence then next_on := next_on + 7; end if;
        stop_at := private.local_day_start(zone,next_on);
      end if;
      if stop_at is null or not pg_catalog.isfinite(stop_at) then return unavailable; end if;
      insert into private.workload_report_periods values
        (org,p_chapter,p_cadence,next_on,null,stop_at,zone,'gap',next_on,floor_value,'{}')
      returning * into tail;
    end if;

    -- The start always comes from the frozen previous end. Advance the
    -- numbered date, not a duration or the civil date of a westbound start.
    loop
      next_on := (tail.end_on + step)::date;
      stop_at := private.local_day_start(zone,next_on);
      if stop_at is null or stop_at <= tail.ends_at then return unavailable; end if;
      exit when stop_at > moment;
      start_at := tail.ends_at;
      phase_name := case when private.local_day_start(zone,tail.end_on) = start_at then 'regular' else 'adjusted' end;
      epoch_on := case when zone <> tail.time_zone or phase_name = 'adjusted' then tail.end_on else tail.generation end;
      answer := private.workload_period_figure(org,p_chapter,start_at,stop_at,floor_value);
      if phase_name = 'adjusted' then
        -- Publish only the approved standalone total. Older readers must
        -- not be able to build comparison bars from a shortened period.
        answer := answer - 'points' - 'categories' - 'tiles';
      elsif p_cadence = 'quarter' then
        answer := answer - 'points';
      else
        answer := answer - 'categories' - 'tiles';
      end if;
      insert into private.workload_report_periods values
        (org,p_chapter,p_cadence,next_on,start_at,stop_at,zone,phase_name,epoch_on,floor_value,answer)
      returning * into tail;
    end loop;
  end if;

  if p_cadence = 'quarter' then
    if tail.phase = 'gap' then return unavailable; end if;
    label_on := (tail.end_on - step)::date;
    answer := case when tail.privacy_floor < floor_value then '{"enoughData":false,"reason":"anonymity_floor"}'::jsonb else tail.figure end;
    if tail.phase = 'adjusted' then
      return pg_catalog.jsonb_build_object('enoughData',false,'reason',case when answer->>'enoughData' = 'true'
        then 'adjusted_period' else 'anonymity_floor' end, 'minSubmitters',floor_value, 'comparable',false,
        'adjusted',case when answer->>'enoughData' = 'true' then pg_catalog.jsonb_build_object(
          'startsAt',tail.starts_at,'endsAt',tail.ends_at,'timeZone',tail.time_zone,
          'submittersBand',answer->>'submittersBand','comparable',false) end);
    end if;
    return answer || pg_catalog.jsonb_build_object(
      'period', pg_catalog.to_char(label_on, 'YYYY-"Q"Q'), 'minSubmitters', floor_value,
      'startsAt', tail.starts_at, 'endsAt', tail.ends_at, 'timeZone', tail.time_zone,
      'comparable', true, 'generatedAt', moment);
  end if;

  if tail.phase = 'gap' or tail.time_zone <> zone then return unavailable; end if;
  -- One released transition summary, never an input to the regression.
  select pg_catalog.jsonb_build_object('startsAt',r.starts_at,'endsAt',r.ends_at,'timeZone',r.time_zone,
         'submittersBand',r.figure->>'submittersBand','comparable',false) into adjusted
    from private.workload_report_periods r
    where r.organization_id = org and r.chapter_id = p_chapter and r.cadence = 'week'
      and r.generation = tail.generation and r.phase = 'adjusted' and r.privacy_floor >= floor_value
      and r.end_on > tail.end_on - 7 * p_weeks and r.figure->>'enoughData' = 'true'
    order by r.end_on desc limit 1;
  with weeks as materialized (
    select r.end_on, r.figure from private.workload_report_periods r
    where r.organization_id = org and r.chapter_id = p_chapter and r.cadence = 'week'
      and r.generation = tail.generation and r.phase = 'regular' and r.privacy_floor >= floor_value
      and r.end_on > tail.end_on - 7 * p_weeks and r.figure->>'enoughData' = 'true'
  ), per_category as (
    select item.key, item.ord, pg_catalog.count(*) as points,
      pg_catalog.regr_slope(item.value, (w.end_on - date '2000-01-03') / 7)::numeric as slope,
      (pg_catalog.array_agg(item.value order by w.end_on desc))[1] as latest
    from weeks w cross join lateral pg_catalog.jsonb_to_recordset(w.figure->'points') item(key text, ord integer, value numeric)
    group by item.key, item.ord having pg_catalog.count(*) >= 2
  )
  select (select pg_catalog.count(*) from weeks), pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key',key,'points',points,'slope',pg_catalog.round(slope,2),'latest',pg_catalog.round(latest,1),
    'forecast4Weeks',pg_catalog.round(greatest(latest + slope * 4,0),1)) order by ord)
  into eligible,trends from per_category;
  if trends is null then
    reason := case when tail.end_on <= tail.generation + 7 then 'history_unavailable'
                   when eligible = 0 then 'anonymity_floor' else 'insufficient_weeks' end;
  end if;
  return pg_catalog.jsonb_build_object('available',trends is not null,'reason',reason,
    'eligibleWeeks',eligible,'categories',coalesce(trends,'[]'::jsonb),'adjusted',adjusted,'generatedAt',moment);
end;
end;
$function$;
revoke all on function private.workload_calendar(text,text,integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_workload_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  frozen jsonb;
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  loc_now timestamp := (pg_catalog.now() at time zone 'America/New_York'); -- fixed-zone: original ownerless and gated quarter label
  q_start_local timestamp := pg_catalog.date_trunc('quarter', loc_now) - interval '3 months';
  q_end_local timestamp := pg_catalog.date_trunc('quarter', loc_now);
  q_start timestamptz := q_start_local at time zone 'America/New_York'; -- fixed-zone: original ownerless and gated quarter label
  q_end timestamptz := q_end_local at time zone 'America/New_York'; -- fixed-zone: original ownerless and gated quarter label
  period_label text := pg_catalog.date_part('year', q_start_local)::int::text
    || '-Q' || pg_catalog.date_part('quarter', q_start_local)::int::text;
  n_sub integer;
  k constant integer := 25;
  cats jsonb;
  tiles jsonb;
  band text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Quarterly "give to view": a locked member gets no workload statistics.
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'quarterly_survey_gate', 'locked', true,
      'minSubmitters', k, 'period', period_label, 'generatedAt', pg_catalog.now());
  end if;
  if caller_chapter is null then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'chapter_unavailable',
      'minSubmitters', k, 'period', period_label, 'generatedAt', pg_catalog.now());
  end if;
  if private.chapter_belongs_to_platform(caller_chapter) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  frozen := private.workload_calendar(caller_chapter, 'quarter', null);
  if frozen is not null then return frozen; end if;

  -- The original calculation remains for ownerless chapters.
  select pg_catalog.count(*) into n_sub from (
    select distinct on (w.user_id) w.id
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= q_start and w.created_at < q_end
    order by w.user_id, w.created_at desc
  ) s;

  if n_sub < k then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'anonymity_floor',
      'minSubmitters', k, 'period', period_label, 'generatedAt', pg_catalog.now());
  end if;
  band := case when n_sub >= 100 then '100+' when n_sub >= 50 then '50-99' else '25-49' end;

  with latest as (
    select distinct on (w.user_id)
      w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
      w.ce_activities, w.assistance_requests, w.aged_cases,
      w.employment, case when w.ot_hours is not null then least(w.ot_hours, 40) end as ot_hours
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= q_start and w.created_at < q_end
    order by w.user_id, w.created_at desc
  ), values_by_key as (
    select v.key, v.ord, least(v.value, 150)::numeric as value
    from latest l
    cross join lateral (values
      ('priority', 1, l.priority), ('pending', 2, l.pending),
      ('unread_docs', 3, l.unread_docs), ('todos', 4, l.todos),
      ('referrals', 5, l.referrals), ('ce_activities', 6, l.ce_activities),
      ('assistance_requests', 7, l.assistance_requests), ('aged_cases', 8, l.aged_cases)
    ) v(key, ord, value)
    where v.value is not null
  ), metrics as (
    select key, ord,
      pg_catalog.round(pg_catalog.avg(value)) as avg,
      pg_catalog.percentile_disc(0.5) within group (order by value) as median,
      pg_catalog.percentile_disc(0.9) within group (order by value) as p90
    from values_by_key group by key, ord
    having pg_catalog.count(*) >= k
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key', key, 'avg', avg, 'median', median, 'p90', p90) order by ord), '[]'::jsonb)
  into cats from metrics;

  with latest as (
    select distinct on (w.user_id) w.employment, case when w.ot_hours is not null then least(w.ot_hours, 40) end as ot_hours
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= q_start and w.created_at < q_end
    order by w.user_id, w.created_at desc
  )
  select pg_catalog.jsonb_build_object(
    'pctFullTime', case when pg_catalog.count(employment) >= k then pg_catalog.round(100.0 * pg_catalog.avg((employment = 'full_time')::int) / 10.0) * 10 end,
    'pctPartTime', case when pg_catalog.count(employment) >= k then pg_catalog.round(100.0 * pg_catalog.avg((employment = 'part_time')::int) / 10.0) * 10 end,
    'avgOtHours', case when pg_catalog.count(ot_hours) >= k then pg_catalog.round(pg_catalog.avg(ot_hours)::numeric, 1) end)
  into tiles from latest;

  return pg_catalog.jsonb_build_object(
    'enoughData', true, 'period', period_label, 'generatedAt', pg_catalog.now(),
    'submittersBand', band, 'categories', cats, 'tiles', tiles);
end;
end;
$function$;

create or replace function public.get_steward_workload_intelligence(p_weeks integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  frozen jsonb;
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  weeks integer := greatest(2, least(coalesce(p_weeks, 12), 52));
  held_floor integer;
  eligible_points integer := 0;
  trends jsonb := '[]'::jsonb;
  balancing jsonb;
  reason text;
begin
  if caller is null or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if caller_chapter is null then
    return pg_catalog.jsonb_build_object(
      'available', false, 'reason', 'chapter_unavailable', 'eligibleWeeks', 0,
      'categories', '[]'::jsonb, 'rebalancing', pg_catalog.jsonb_build_object('stewards', '[]'::jsonb, 'suggestions', '[]'::jsonb));
  end if;
  if not private.member_has_chapter_staff_grant(
    caller_chapter,
    array['steward', 'coordinator', 'advisor', 'admin', 'vp']
  ) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  if private.chapter_belongs_to_platform(caller_chapter) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  balancing := private.workload_rebalancing(caller_chapter);

  frozen := private.workload_calendar(caller_chapter, 'week', weeks);
  if frozen is not null then return frozen || pg_catalog.jsonb_build_object('rebalancing',balancing); end if;

  -- The original calculation remains for ownerless chapters and held weeks.
  select case when organization_id is null then 25 else
    greatest(25, private.organization_limit(organization_id,'limits.analytics.anonymity_floor')) end
    into held_floor from public.chapters where id = caller_chapter;
  with latest_weekly as materialized (
    select distinct on (pg_catalog.date_trunc('week', w.created_at), w.user_id)
      pg_catalog.date_trunc('week', w.created_at)::date as week_start, w.user_id,
      w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
      w.ce_activities, w.assistance_requests, w.aged_cases
    from public.member_workload_logs w
    join public.member_profiles p on p.id = w.user_id
    where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
      and w.created_at >= pg_catalog.date_trunc('week', pg_catalog.now()) - pg_catalog.make_interval(weeks => weeks)
    order by pg_catalog.date_trunc('week', w.created_at), w.user_id, w.created_at desc
  ), eligible_weeks as materialized (
    select week_start
    from latest_weekly
    group by week_start
    having pg_catalog.count(distinct user_id) >= 25
       and pg_catalog.count(distinct user_id) >= held_floor
  )
  select pg_catalog.count(*) into eligible_points from eligible_weeks;

  if eligible_points >= 2 then
    with latest_weekly as materialized (
      select distinct on (pg_catalog.date_trunc('week', w.created_at), w.user_id)
        pg_catalog.date_trunc('week', w.created_at)::date as week_start, w.user_id,
        w.priority, w.pending, w.unread_docs, w.todos, w.referrals,
        w.ce_activities, w.assistance_requests, w.aged_cases
      from public.member_workload_logs w
      join public.member_profiles p on p.id = w.user_id
      where p.chapter_id = caller_chapter
      and pg_catalog.num_nulls(w.priority, w.pending, w.unread_docs, w.todos, w.referrals, w.ce_activities, w.assistance_requests, w.aged_cases) < 8
      and (w.employment is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'employment' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.ot_hours is not null or exists (select 1
        from pg_catalog.jsonb_array_elements(w.workload_configuration -> 'definition' -> 'fields') f(value)
        where f.value ->> 'key' = 'otHours' and (not (f.value ->> 'visible')::boolean or (f.value ->> 'retired')::boolean)))
      and (w.workload_configuration is null or w.workload_configuration ->> 'organizationId' = (select c.organization_id::text from public.chapters c where c.id = caller_chapter))
        and w.created_at >= pg_catalog.date_trunc('week', pg_catalog.now()) - pg_catalog.make_interval(weeks => weeks)
      order by pg_catalog.date_trunc('week', w.created_at), w.user_id, w.created_at desc
    ), eligible as (
      select week_start from latest_weekly group by week_start
      having pg_catalog.count(distinct user_id) >= 25
         and pg_catalog.count(distinct user_id) >= held_floor
    ), weekly_categories as (
      -- least() ignores NULL, so unknown values are removed before the cap.
      select l.week_start, v.key, v.ord, pg_catalog.avg(least(v.value, 150))::numeric as value
      from latest_weekly l join eligible e using (week_start)
      cross join lateral (values
        ('priority', 1, l.priority), ('pending', 2, l.pending),
        ('unread_docs', 3, l.unread_docs), ('todos', 4, l.todos),
        ('referrals', 5, l.referrals), ('ce_activities', 6, l.ce_activities),
        ('assistance_requests', 7, l.assistance_requests), ('aged_cases', 8, l.aged_cases)
      ) v(key, ord, value)
      where v.value is not null
      group by l.week_start, v.key, v.ord
      having pg_catalog.count(*) >= 25
         and pg_catalog.count(*) >= held_floor
    ), regression as (
      select key, ord, pg_catalog.count(*)::integer as points,
        pg_catalog.regr_slope(value, extract(epoch from week_start) / 604800.0)::numeric as slope,
        (pg_catalog.array_agg(value order by week_start desc))[1] as latest
      from weekly_categories group by key, ord
      having pg_catalog.count(*) >= 2
    )
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key', key, 'points', points,
      'slope', pg_catalog.round(slope, 2),
      'latest', pg_catalog.round(latest, 1),
      'forecast4Weeks', pg_catalog.round(greatest(latest + slope * 4, 0), 1)) order by ord)
    into trends from regression;
    -- Weeks can each clear the floor while no single category has two
    -- publishable weekly points; that is still too few weeks for a trend.
    if trends is null then reason := 'insufficient_weeks'; end if;
  else
    reason := case when eligible_points = 0 then 'anonymity_floor' else 'insufficient_weeks' end;
  end if;

  return pg_catalog.jsonb_build_object(
    'available', reason is null,
    'reason', reason,
    'eligibleWeeks', eligible_points,
    'categories', coalesce(trends, '[]'::jsonb),
    'rebalancing', balancing,
    'generatedAt', pg_catalog.now());
end;
end;
$function$;

-- D1c — Organization seat review day
-- #9446 6a: use the organization's day for reviews of organization-wide
-- chart seats. The existing hold still resolves that clock to New York.
-- Keep chapter-scoped reviews on their existing calendar. No date is rewritten.

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.organization_chart_effective_seat_status(text,date)'::regprocedure) is distinct from 'e19d5d2d263e562c723e0ed409d00fb4' then
    raise exception 'unreviewed predecessor: private.organization_chart_effective_seat_status(text,date)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.set_organization_chart_seat_status(text,uuid,text,boolean)'::regprocedure) is distinct from 'd28b379ea902749b6804ebbb2c17f327' then
    raise exception 'unreviewed predecessor: public.set_organization_chart_seat_status(text,uuid,text,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.get_member_organization_structure()'::regprocedure) is distinct from 'd7fc5deb1bbbcb3bad405900d1c5a4ce' then
    raise exception 'unreviewed predecessor: public.get_member_organization_structure()' using errcode = '55000';
  end if;
end
$preflight$;

comment on column public.organization_chart_nodes.seat_status_reviewed_on is
  'Date of the last seat review. Organization-wide seats use the organization calendar; chapter-scoped seats retain their original calendar.';

drop function private.organization_chart_effective_seat_status(text, date);
create function private.organization_chart_effective_seat_status(
  p_seat_status text,
  p_reviewed_on date,
  p_today date
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_seat_status = 'confirmed'
      and (p_reviewed_on is null
        or p_reviewed_on < p_today - 365)
      then 'stale'
    else coalesce(p_seat_status, 'unconfirmed')
  end;
$function$;
revoke all on function private.organization_chart_effective_seat_status(text, date, date)
  from public, anon, authenticated, service_role;

create or replace function public.set_organization_chart_seat_status(
  p_selected_hat text,
  p_node_id uuid,
  p_seat_status text,
  p_vacant boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  caller uuid;
  reviewed date;
begin
  -- Case-graph gate first: organization_chart_nodes is in the account graph.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_selected_organization();
  caller := (select auth.uid());
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  -- The same hats as save_organization_chart_node: the chart's editors.
  if p_selected_hat not in ('advisor', 'admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat]) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_node_id is null or p_vacant is null
     or p_seat_status is null
     or p_seat_status not in ('confirmed', 'unconfirmed', 'unknown', 'stale') then
    raise exception 'invalid seat status' using errcode = '22023';
  end if;
  perform pg_catalog.set_config('union_ground.chart_seat_review', p_node_id::text, true);
  update public.organization_chart_nodes n
     set seat_status = p_seat_status,
         seat_status_reviewed_on = case when n.chapter_id is null
           then private.local_day(private.group_time_zone(org), pg_catalog.now())
           else private.eastern_day(pg_catalog.now()) end, -- fixed-zone: existing chapter-scoped review rule
         vacant = p_vacant,
         updated_by = caller,
         updated_at = pg_catalog.now()
   where n.id = p_node_id and n.organization_id = org
  returning n.seat_status_reviewed_on into reviewed;
  if not found then
    perform pg_catalog.set_config('union_ground.chart_seat_review', '', true);
    raise exception 'chart node not found' using errcode = 'P0002';
  end if;
  perform pg_catalog.set_config('union_ground.chart_seat_review', '', true);
  perform private.write_organization_intelligence_audit(
    org, 'chart_node_saved', 'chart_node', p_node_id::text,
    pg_catalog.jsonb_build_object('status', p_seat_status)
  );
  return pg_catalog.jsonb_build_object(
    'id', p_node_id, 'organizationId', org, 'seatStatus', p_seat_status,
    'vacant', p_vacant, 'seatStatusReviewedOn', reviewed
  );
end;
$function$;

create or replace function public.get_member_organization_structure()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  caller_chapter text;
  organization_today date;
  scoped_today date;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '22023';
  end if;

  organization_today := private.local_day(private.group_time_zone(org), pg_catalog.now());
  scoped_today := private.eastern_day(pg_catalog.now()); -- fixed-zone: existing chapter-scoped review rule
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'chapterId', caller_chapter,
    'generatedAt', pg_catalog.now(),
    'charts', coalesce((
      select pg_catalog.jsonb_agg(chart order by chart->>'chartKind')
      from (
        select pg_catalog.jsonb_build_object(
          'chartKind', k.chart_kind,
          'nodes', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'id', n.id,
              'parentId', n.parent_id,
              'chapterId', n.chapter_id,
              'nodeKind', n.node_kind,
              'label', n.label,
              'subtitle', n.subtitle,
              'positionX', n.position_x,
              'positionY', n.position_y,
              'sortOrder', n.sort_order,
              -- Descriptive columns from the import lane (API-CONTRACT.md 1.1).
              -- Organization content, member-safe once the organization
              -- imported it, and scoped by the same predicates as the node.
              'badge', n.badge,
              'roleClass', n.role_class,
              'vacant', n.vacant,
              'reportsToLabel', n.reports_to_label,
              'chipLabel', n.chip_label,
              'sourceLabel', n.source_label,
              'sourceAsOf', n.source_as_of,
              -- REQ-UNIONGROUND-TENANT-ORG-CHART-BASELINE-20261030. The
              -- effective seat state, decided here so every client labels the
              -- same seat the same way: a confirmation older than a year reads
              -- stale, never as current.
              'seatStatus', private.organization_chart_effective_seat_status(
                n.seat_status, n.seat_status_reviewed_on,
                case when n.chapter_id is null then organization_today else scoped_today end),
              'seatStatusReviewedOn', n.seat_status_reviewed_on,
              'collapsedByDefault', n.collapsed_by_default
            ) order by n.sort_order, n.label, n.id)
            from (
              select scoped.*
              from public.organization_chart_nodes scoped
              where scoped.organization_id = org
                and scoped.chart_kind = k.chart_kind
                -- Organization-level nodes carry no chapter and belong to
                -- everyone in the organization; a node stamped with another
                -- chapter belongs to that chapter and never leaves it.
                and (scoped.chapter_id is null or scoped.chapter_id = caller_chapter)
              order by scoped.sort_order, scoped.label, scoped.id
              limit 5000
            ) n
          ), '[]'::jsonb),
          'edges', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'id', e.id,
              'sourceId', e.source_node_id,
              'targetId', e.target_node_id,
              'kind', 'reports_to'
            ) order by e.id)
            from (
              select r.id, src.node_id as source_node_id, tgt.node_id as target_node_id
              from public.organization_relationships r
              -- Resolution is all-or-nothing per participant. The lateral
              -- returns a node id only when the participant resolves to
              -- EXACTLY ONE admitted node of this chart, so an ambiguous
              -- person-node mapping omits the edge instead of fanning it out
              -- into several lines the member cannot account for.
              cross join lateral (
                select case when pg_catalog.count(*) = 1 then (pg_catalog.array_agg(n.id))[1] end as node_id
                from public.organization_chart_nodes n
                where n.organization_id = r.organization_id
                  and n.chart_kind = k.chart_kind
                  and n.user_id = r.source_user_id
                  and (n.chapter_id is null or n.chapter_id = caller_chapter)
              ) src
              cross join lateral (
                select case when pg_catalog.count(*) = 1 then (pg_catalog.array_agg(n.id))[1] end as node_id
                from public.organization_chart_nodes n
                where n.organization_id = r.organization_id
                  and n.chart_kind = k.chart_kind
                  and n.user_id = r.target_user_id
                  and (n.chapter_id is null or n.chapter_id = caller_chapter)
              ) tgt
              -- Allow-list, inside the projection. Adding a kind here is a
              -- reviewed schema/flag change, never a client filter.
              where r.organization_id = org
                and r.relationship_kind = 'reports_to'
                and src.node_id is not null
                and tgt.node_id is not null
              order by r.id
              limit 5000
            ) e
          ), '[]'::jsonb)
        ) as chart
        from (values ('agency'), ('union')) as k(chart_kind)
      ) charts
    ), '[]'::jsonb)
  );
end;
$$;

-- D1d — Member home return person day
-- #9446: Home records a personal calendar date, not a selected chapter's day.
-- Existing dates stay as written; the person resolver owns the hold and hierarchy.

do $check$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid='public.record_member_home_return()'::regprocedure)
     is distinct from 'ea0ee3ba179011e1312af775dc0d4a20' then
    raise exception 'unreviewed predecessor: public.record_member_home_return()' using errcode='55000';
  end if;
end
$check$;
create or replace function public.record_member_home_return()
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
    after_days integer;
    today date;
    previous date;
  begin
    if caller is null or not private.mfa_satisfied() then
      raise exception 'authentication required' using errcode = '42501';
    end if;
    org := private.current_member_organization();
    if org is null or not private.is_organization_member(org) then
      raise exception 'active organization membership required' using errcode = '42501';
    end if;

    if not private.organization_feature_enabled(org, 'features.home.reactivation_welcome_back') then
      return pg_catalog.jsonb_build_object('enabled', false, 'welcomeBack', false);
    end if;
    after_days := private.organization_limit(org, 'limits.home.reactivation_after_days');

    today := private.local_day(private.person_time_zone(caller), pg_catalog.now());
    select m.last_active_on into previous
    from private.member_home_return_marks m
    where m.user_id = caller
    for update;

    if previous is null then
      insert into private.member_home_return_marks (user_id, last_active_on)
      values (caller, today)
      on conflict (user_id) do update set last_active_on = excluded.last_active_on
        where member_home_return_marks.last_active_on < excluded.last_active_on;
    elsif previous < today then
      update private.member_home_return_marks
        set last_active_on = today
        where user_id = caller;
    end if;

    -- Old rule: the previous session is MORE than the threshold ago.
    return pg_catalog.jsonb_build_object(
      'enabled', true,
      'welcomeBack', previous is not null and previous < today - after_days,
      'afterDays', after_days
    );
  end;
end;
$function$;

-- D1e — Steward email draft chapter day
-- #9446: the intake chapter owns the receipt day in a new knowledge draft.
-- Existing labels, revision history and the provider replay key stay as written.

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.route_steward_email_intake(uuid)'::regprocedure)
      is distinct from 'f9c6b129a47e8fff12b240502a526993' then
    raise exception 'unreviewed predecessor: private.route_steward_email_intake(uuid)' using errcode = '55000';
  end if;
end
$guard$;

create or replace function private.route_steward_email_intake(p_intake_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  intake public.steward_email_intakes%rowtype;
  org uuid;
  unquoted text;
  scan text;
  tokens text[];
  references_wanted text[];
  want_case boolean;
  want_knowledge boolean;
  sender uuid;
  sender_count integer;
  case_count integer;
  target_case public.member_cases%rowtype;
  new_article uuid;
  new_title text;
  new_ref text;
  hold text := null;
begin
  select * into intake from public.steward_email_intakes where id = p_intake_id for update;
  if not found or intake.status <> 'pending' or intake.auto_routed_at is not null then
    return pg_catalog.jsonb_build_object('routed', false);
  end if;
  select c.organization_id into org from public.chapters c where c.id = intake.chapter_id;
  if org is null then
    return pg_catalog.jsonb_build_object('routed', false);
  end if;
  if not intake.sender_authenticated then
    update public.steward_email_intakes
    set auto_route_hold = 'sender_unverified' where id = intake.id;
    return pg_catalog.jsonb_build_object('routed', false, 'hold', 'sender_unverified');
  end if;

  unquoted := private.steward_email_unquoted_body(intake.body_text);
  scan := intake.subject || pg_catalog.chr(10) || unquoted;
  tokens := private.steward_email_case_tokens(scan);
  want_case := private.organization_feature_enabled(org, 'features.messaging.steward_email_auto_route_cases')
    and pg_catalog.cardinality(tokens) > 0
    and scan ~* '\m(timeline|case\s*note|evidence)\M';
  want_knowledge := private.organization_feature_enabled(org, 'features.messaging.steward_email_auto_route_knowledge')
    and scan ~* '((^|\s)#knowledge\M|\mknowledge\s*(base|article|library)\M)';
  if not want_case and not want_knowledge then
    return pg_catalog.jsonb_build_object('routed', false);
  end if;

  select pg_catalog.count(*)::integer, (pg_catalog.array_agg(u.id))[1] into sender_count, sender
  from auth.users u
  where pg_catalog.lower(u.email) = intake.from_address
    and u.email_confirmed_at is not null
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= pg_catalog.now());
  if sender_count <> 1 then
    hold := 'sender_unknown';
  elsif not private.steward_email_sender_reviews_chapter(sender, intake.chapter_id) then
    hold := 'sender_not_steward';
  end if;

  if hold is null and want_case then
    select pg_catalog.array_agg(distinct candidate) into references_wanted
    from (
      select token as candidate from pg_catalog.unnest(tokens) token
      union
      select 'GR-' || token from pg_catalog.unnest(tokens) token
    ) refs;
    select pg_catalog.count(*)::integer into case_count
    from public.member_cases mc
    where mc.chapter_id = intake.chapter_id
      and pg_catalog.upper(mc.reference) = any(references_wanted);
    if case_count = 0 then
      hold := 'case_not_found';
    elsif case_count > 1 then
      hold := 'case_ambiguous';
    else
      select mc.* into target_case
      from public.member_cases mc
      where mc.chapter_id = intake.chapter_id
        and pg_catalog.upper(mc.reference) = any(references_wanted);
      if target_case.organization_id is distinct from org
         or not private.casework_reminder_owner_can_read(sender, target_case.id)
         or target_case.user_id = sender then
        hold := 'case_access';
      end if;
    end if;
  end if;

  if hold is not null then
    update public.steward_email_intakes set auto_route_hold = hold where id = intake.id;
    return pg_catalog.jsonb_build_object('routed', false, 'hold', hold);
  end if;

  if want_case then
    perform private.lock_case_graph(array[sender], array[target_case.id]);
    update public.steward_email_intakes set routed_case_id = target_case.id where id = intake.id;
    insert into public.casework_audit_events (
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (
      target_case.organization_id, target_case.chapter_id, target_case.id, sender,
      'entity_linked', 'steward_email', intake.id,
      pg_catalog.jsonb_build_object('source', 'steward_email', 'automatic', true));
    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org, 'casework', 'casework.steward_email_attached', 'create', sender,
      'case', target_case.id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('sourceKind', 'steward_email', 'sourceId', intake.id::text, 'outcome', 'routed'));
  end if;

  if want_knowledge then
    new_article := extensions.gen_random_uuid();
    new_ref := 'Steward email ' || pg_catalog.to_char(
      private.local_day(private.group_time_zone(org, intake.chapter_id), intake.received_at), 'YYYY-MM-DD');
    new_title := pg_catalog.left(coalesce(nullif(intake.subject, ''), new_ref), 200);
    -- Always a draft: no verifier, no verification time, status 'draft'.
    -- Staff-typed text with no Storage provenance, so 'authored'.
    insert into public.member_kb_articles (
      id, slug, kind, title, article_ref, body, keywords, order_index,
      chapter_id, status, is_sample, version, created_by, updated_by,
      verified_by, verified_at, updated_at, content_origin
    )
    select
      new_article,
      'chapter-kb-' || pg_catalog.replace(new_article::text, '-', ''),
      'faq', new_title, new_ref,
      coalesce(nullif(unquoted, ''), intake.body_text),
      array['email-intake']::text[],
      coalesce(pg_catalog.max(article.order_index), 0) + 1,
      intake.chapter_id, 'draft', false, 1, sender, sender,
      null, null, pg_catalog.now(), 'authored'
    from public.member_kb_articles article
    where article.chapter_id = intake.chapter_id;
    insert into public.member_kb_article_revisions (
      article_id, chapter_id, version, status, kind, title, article_ref, body,
      keywords, changed_by, verified_by, verified_at, content_origin, knowledge_source_id
    )
    select a.id, a.chapter_id, a.version, a.status, a.kind, a.title, a.article_ref, a.body,
      a.keywords, sender, null, null, a.content_origin, null
    from public.member_kb_articles a where a.id = new_article;
    update public.steward_email_intakes set knowledge_article_id = new_article where id = intake.id;
    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      org, 'knowledge', 'knowledge.steward_email_draft_created', 'create', sender,
      'document', new_article::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('sourceKind', 'steward_email', 'sourceId', intake.id::text,
        'reviewStatus', 'draft', 'outcome', 'routed'));
  end if;

  update public.steward_email_intakes
  set status = 'accepted', reviewed_at = pg_catalog.now(), auto_routed_at = pg_catalog.now(),
      auto_route_hold = null
  where id = intake.id;
  return pg_catalog.jsonb_build_object('routed', true, 'case', want_case, 'knowledge', want_knowledge);
end;
end;
$function$;

-- D1f — Coverage schedule organization zone
-- #9446: keep a coverage window's stored zone. Only an empty or null
-- zone falls back to the organization clock (Eastern while held).

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid='public.recommend_organization_coverage(text,timestamptz)'::regprocedure)
     is distinct from 'b9c49390c620ca51c58df201d9fc2dcd' then
    raise exception 'unreviewed predecessor: public.recommend_organization_coverage(text,timestamptz)' using errcode='55000';
  end if;
end
$guard$;

create or replace function public.recommend_organization_coverage(
  p_chapter_id text,
  p_at timestamptz default pg_catalog.now()
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_member_organization();
  nearest boolean;
  chosen record;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.is_organization_member(organization)
    or not exists (
      select 1 from public.chapters c
      where c.id = p_chapter_id and c.organization_id = organization
    ) then
    raise exception 'chapter coverage unavailable' using errcode = '42501';
  end if;
  nearest := private.organization_feature_enabled(organization, 'features.casework.nearest_steward_matching');

  select r.id, (r.config ->> 'stewardUserId')::uuid as steward_user_id,
    'override'::text as source,
    case when nearest then private.steward_proximity_rank(organization, caller, (r.config ->> 'stewardUserId')::uuid) end as rank
  into chosen
  from public.organization_coordination_records r
  join private.member_roster_stewards_for_chapter(p_chapter_id) eligible
    on eligible.steward_id = (r.config ->> 'stewardUserId')::uuid
  where r.organization_id = organization and r.chapter_id = p_chapter_id
    and r.kind = 'coverage_override' and r.status = 'active'
    and coalesce((r.config ->> 'available')::boolean, true)
    and p_at >= (r.config ->> 'startsAt')::timestamptz
    and p_at < (r.config ->> 'endsAt')::timestamptz
  order by case when nearest then private.steward_proximity_rank(organization, caller, (r.config ->> 'stewardUserId')::uuid) end nulls last,
    r.updated_at desc, r.id desc limit 1;

  if not found then
    select r.id, (r.config ->> 'stewardUserId')::uuid as steward_user_id,
      'schedule'::text as source,
      case when nearest then private.steward_proximity_rank(organization, caller, (r.config ->> 'stewardUserId')::uuid) end as rank
    into chosen
    from public.organization_coordination_records r
    join private.member_roster_stewards_for_chapter(p_chapter_id) eligible
      on eligible.steward_id = (r.config ->> 'stewardUserId')::uuid
    cross join lateral (
      select p_at at time zone coalesce(nullif(r.config ->> 'timezone', ''), private.group_time_zone(organization)) as local_at
    ) local_time
    where r.organization_id = organization and r.chapter_id = p_chapter_id
      and r.kind = 'coverage_schedule' and r.status = 'active'
      and extract(dow from local_time.local_at)::integer = (r.config ->> 'dayOfWeek')::integer
      and (extract(hour from local_time.local_at)::integer * 60
        + extract(minute from local_time.local_at)::integer)
        between (r.config ->> 'startMinute')::integer
          and ((r.config ->> 'endMinute')::integer - 1)
    order by coalesce((r.config ->> 'priority')::integer, 0) desc,
      case when nearest then private.steward_proximity_rank(organization, caller, (r.config ->> 'stewardUserId')::uuid) end nulls last,
      r.updated_at desc, r.id desc limit 1;
  end if;

  if chosen.steward_user_id is null and nearest then
    select null::uuid as id, e.steward_id as steward_user_id, 'nearest'::text as source,
      private.steward_proximity_rank(organization, caller, e.steward_id) as rank
    into chosen
    from private.member_roster_stewards_for_chapter(p_chapter_id) e
    where e.steward_id is distinct from caller
    order by private.steward_proximity_rank(organization, caller, e.steward_id), e.steward_id
    limit 1;
  end if;

  if chosen.steward_user_id is null then
    return pg_catalog.jsonb_build_object(
      'state', 'uncovered', 'chapterId', p_chapter_id,
      'recommendedUserId', null
    );
  end if;
  return pg_catalog.jsonb_build_object(
    'state', case when chosen.source = 'nearest' then 'nearest' else 'covered' end,
    'chapterId', p_chapter_id,
    'recommendedUserId', chosen.steward_user_id,
    'source', chosen.source, 'recordId', chosen.id,
    'contactRoute', 'member_message',
    'matchLevel', case chosen.rank when 0 then 'work_location' when 1 then 'department' when 2 then 'chapter' end,
    -- Name and opted-in routes only for a chapter the caller belongs to, the
    -- same audience as the Find my steward roster.
    'steward', case when exists (
      select 1 from public.member_chapter_memberships cm
      where cm.user_id = caller and cm.chapter_id = p_chapter_id and cm.status = 'active'
    ) then (
      select pg_catalog.jsonb_build_object(
        'name', coalesce(profile.full_name, ''),
        'contact', pg_catalog.jsonb_build_object(
          'conversation', true,
          'email', case when coalesce(pref.share_email, false) then pref.contact_email end,
          'phone', case when coalesce(pref.share_phone, false) then pref.contact_phone end))
      from (select 1) one
      left join public.member_profiles profile on profile.id = chosen.steward_user_id
      left join public.steward_contact_preferences pref on pref.steward_user_id = chosen.steward_user_id
    ) end
  );
end;

end;
$function$;

notify pgrst, 'reload schema';
-- End section: group_clock_workload_report_calendars
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

commit;

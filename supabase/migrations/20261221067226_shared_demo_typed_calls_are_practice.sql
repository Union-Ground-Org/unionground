-- Shared demo typed calls are practice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.demo_request_audit()'::pg_catalog.regprocedure))
       is distinct from '9dbda28874f7ad113b2c26a216c20b20' then
    raise exception 'unreviewed predecessor: public.demo_request_audit()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.is_shared_demo_persona_email(text)'::pg_catalog.regprocedure))
       is distinct from '4c578a04e73972a179a3446d7ccd1898' then
    raise exception 'unreviewed predecessor: private.is_shared_demo_persona_email(text)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure))
       is distinct from '01c8f943107403bfbbde220c3a1f6df0' then
    raise exception 'unreviewed predecessor: private.guard_shared_demo_personal_data_write()' using errcode = '55000';
  end if;
end;
$preflight$;

create table private.shared_demo_practice_calls (
  path text primary key check (path ~ '^/(rpc/)?[a-z][a-z0-9_]*$')
);
alter table private.shared_demo_practice_calls enable row level security;
revoke all on private.shared_demo_practice_calls from public, anon, authenticated, service_role;
comment on table private.shared_demo_practice_calls is
  'The writes that are practice for the seven shared SAMPLE demo people, as PostgREST names their path (#16388). They carry typed words, names, addresses, amounts or files. An empty list switches the check off.';

insert into private.shared_demo_practice_calls (path) values
  ('/chapter_channel_poll_options'), ('/chapter_channel_polls'), ('/chapter_documents'),
  ('/chapter_governance_requests'), ('/chapter_records'), ('/chapter_spaces'),
  ('/chapter_thread_posts'), ('/chapter_threads'), ('/chapter_workstreams'),
  ('/member_profiles'), ('/rpc/accept_member_qa_answer'), ('/rpc/accept_organization_form_document'),
  ('/rpc/acknowledge_member_handoff'), ('/rpc/add_appointment_blackout'), ('/rpc/add_chapter_health_coaching'),
  ('/rpc/add_chapter_task_attachment'), ('/rpc/add_chapter_workplace_issue_update'), ('/rpc/add_field_note_evidence'),
  ('/rpc/add_member_mentorship_note'), ('/rpc/add_my_work_hours'), ('/rpc/add_sso_domain'),
  ('/rpc/alert_member_emergency_steward'), ('/rpc/answer_chapter_seniority_question'), ('/rpc/apply_dues_credit_event'),
  ('/rpc/approve_and_open_case'), ('/rpc/approve_form'), ('/rpc/approve_member_request_invitation'),
  ('/rpc/archive_appointment_blackout'), ('/rpc/archive_member_evidence_log_entry'), ('/rpc/ask_member_qa_question'),
  ('/rpc/attach_member_evidence_log_to_case'), ('/rpc/attach_organization_coordination_page_document'), ('/rpc/attach_public_chapter_page_document'),
  ('/rpc/attest_compass_ai_provider'), ('/rpc/award_chapter_bid'), ('/rpc/begin_chapter_task_file_upload'),
  ('/rpc/begin_constant_contact_oauth'), ('/rpc/begin_google_drive_oauth'), ('/rpc/begin_member_evidence_log_file_upload'),
  ('/rpc/begin_organization_calendar_oauth'), ('/rpc/book_appointment'), ('/rpc/bulk_update_member_operational_profiles'),
  ('/rpc/cancel_appointment'), ('/rpc/cancel_member_event'), ('/rpc/cancel_member_handoff'),
  ('/rpc/cancel_member_message_reminder'), ('/rpc/cancel_personal_reminder'), ('/rpc/casework_acknowledge_alert'),
  ('/rpc/casework_add_case_note'), ('/rpc/casework_add_management_addendum'), ('/rpc/casework_advance_step'),
  ('/rpc/casework_bulk_update_cases'), ('/rpc/casework_create_alert'), ('/rpc/casework_create_deadline'),
  ('/rpc/casework_decide_deadline_extension'), ('/rpc/casework_flag_retaliation_incident'), ('/rpc/casework_grant_access'),
  ('/rpc/casework_link_cases'), ('/rpc/casework_log_information_request'), ('/rpc/casework_log_management_behavior'),
  ('/rpc/casework_record_information_response'), ('/rpc/casework_rename_case'), ('/rpc/casework_request_deadline_extension'),
  ('/rpc/casework_review_retaliation_flag'), ('/rpc/casework_review_retaliation_pattern'), ('/rpc/casework_save_intake_draft'),
  ('/rpc/casework_save_macro'), ('/rpc/casework_save_procedure'), ('/rpc/casework_set_holidays'),
  ('/rpc/casework_set_restriction'), ('/rpc/casework_take_back_step'), ('/rpc/civic_request_bill'),
  ('/rpc/close_admin_governance_request'), ('/rpc/compass_training_preferences'), ('/rpc/configure_organization_survey_operations'),
  ('/rpc/convert_chapter_task_to_template'), ('/rpc/convert_chapter_workplace_issue_to_case'), ('/rpc/convert_chapter_workplace_issue_to_task'),
  ('/rpc/coordinator_add_case_note'), ('/rpc/coordinator_log_case_contact'), ('/rpc/coordinator_move_case_deadline_earlier'),
  ('/rpc/coordinator_record_case_outcome'), ('/rpc/coordinator_update_case'), ('/rpc/correct_my_typed_hours'),
  ('/rpc/correct_my_work_timer'), ('/rpc/create_admin_chapter'), ('/rpc/create_channel_here_reminder'),
  ('/rpc/create_chapter_handshake_offer'), ('/rpc/create_chapter_office_document'), ('/rpc/create_chapter_task'),
  ('/rpc/create_chapter_task_from_message'), ('/rpc/create_chapter_task_from_template'), ('/rpc/create_contract_clause'),
  ('/rpc/create_dues_checkout_reservation'), ('/rpc/create_event_from_member_message'), ('/rpc/create_former_member_invitation'),
  ('/rpc/create_integration_api_key'), ('/rpc/create_integration_webhook'), ('/rpc/create_member_accommodation_request'),
  ('/rpc/create_member_case'), ('/rpc/create_member_contact_note'), ('/rpc/create_member_event'),
  ('/rpc/create_member_event_with_rsvp'), ('/rpc/create_member_evidence_log_entry'), ('/rpc/create_member_invitation'),
  ('/rpc/create_member_message_reminder'), ('/rpc/create_my_organization'), ('/rpc/create_organization_coordination_record'),
  ('/rpc/create_roster_member_invitation'), ('/rpc/create_roster_officer_invitation'), ('/rpc/create_task_checkoff_list'),
  ('/rpc/create_unit_task_from_template'), ('/rpc/decide_chapter_financial_request'), ('/rpc/decide_chapter_handshake_request'),
  ('/rpc/decide_member_request'), ('/rpc/decline_member_handoff'), ('/rpc/delete_member_qa_question'),
  ('/rpc/delete_member_qa_reply'), ('/rpc/detach_member_evidence_log_from_case'), ('/rpc/discard_form_draft'),
  ('/rpc/disposition_failed_login_attempt'), ('/rpc/draft_field_note_packet'), ('/rpc/edit_member_message'),
  ('/rpc/edit_member_qa_question'), ('/rpc/edit_member_qa_reply'), ('/rpc/enqueue_integration_job'),
  ('/rpc/enqueue_integration_webhook_test'), ('/rpc/execute_administrative_object_action'), ('/rpc/fulfill_reward'),
  ('/rpc/grant_free_cosmetic'), ('/rpc/grant_reward'), ('/rpc/graphql'),
  ('/rpc/import_chapter_seniority'), ('/rpc/import_member_economics_items'), ('/rpc/import_organization_structure'),
  ('/rpc/initiate_member_handoff'), ('/rpc/invite_cosigner'), ('/rpc/issue_dues_assessment_batch'),
  ('/rpc/issue_scim_token'), ('/rpc/join_organization_coordination_record'), ('/rpc/load_casework_starter_procedure'),
  ('/rpc/mark_appointment_outcome'), ('/rpc/mi1_review_automation_definition'), ('/rpc/mi1_save_automation_definition_v2'),
  ('/rpc/mi1_save_automation_routing_rule'), ('/rpc/move_chapter_task'), ('/rpc/nominate_for_ballot'),
  ('/rpc/open_form_as_case'), ('/rpc/persist_compass_message_briefing'), ('/rpc/prepare_sealed_form'),
  ('/rpc/prepare_steward_library_upload'), ('/rpc/prepare_unit_sealed_form'), ('/rpc/propose_compass_workspace_action'),
  ('/rpc/propose_organization_coalition_decision'), ('/rpc/publish_announcement_draft'), ('/rpc/publish_chapter_office_notice'),
  ('/rpc/publish_group_notice'), ('/rpc/publish_member_broadcast'), ('/rpc/publish_notice_with_decision_guide'),
  ('/rpc/publish_organization_survey_with_operations'), ('/rpc/publish_steward_file_to_catalog'), ('/rpc/publish_vote_campaign'),
  ('/rpc/publish_weekly_poll_question'), ('/rpc/question_my_seniority_entry'), ('/rpc/queue_dues_reminder'),
  ('/rpc/reassign_chapter_appointment'), ('/rpc/record_chapter_bid'), ('/rpc/record_dues_manual_payment'),
  ('/rpc/record_form_profile_autofill'), ('/rpc/record_member_hr_contact'), ('/rpc/record_officer_removal_outcome'),
  ('/rpc/record_organization_coordination_outreach'), ('/rpc/register_member_form_file'), ('/rpc/register_my_native_push_installation'),
  ('/rpc/reject_chapter_leadership_claim'), ('/rpc/reject_knowledge_conversion'), ('/rpc/remove_member_qa_question'),
  ('/rpc/remove_member_qa_reply'), ('/rpc/remove_my_work_entry'), ('/rpc/rename_chapter_workstream'),
  ('/rpc/reply_member_qa_follow_up'), ('/rpc/reply_member_qa_official'), ('/rpc/reply_to_member_message'),
  ('/rpc/request_chapter_connection_setup'), ('/rpc/request_partner_founder_invitation'), ('/rpc/reschedule_appointment'),
  ('/rpc/resolve_member_emergency_checklist'), ('/rpc/respond_to_cosign'), ('/rpc/restore_appointment_blackout'),
  ('/rpc/restore_member_form_draft'), ('/rpc/restore_member_form_file'), ('/rpc/return_form'),
  ('/rpc/review_catalog_form_takedown_request'), ('/rpc/review_weekly_poll_question'), ('/rpc/revoke_reward'),
  ('/rpc/rotate_integration_api_key'), ('/rpc/save_analytics_usage_digest_ai'), ('/rpc/save_case_handoff'),
  ('/rpc/save_chapter_bid_window'), ('/rpc/save_chapter_budget'), ('/rpc/save_chapter_committee'),
  ('/rpc/save_chapter_financial_document'), ('/rpc/save_chapter_kb_article'), ('/rpc/save_chapter_minutes'),
  ('/rpc/save_chapter_seniority_entry'), ('/rpc/save_chapter_unit'), ('/rpc/save_chapter_workplace_issue'),
  ('/rpc/save_connected_workflow_reminder'), ('/rpc/save_coordinator_people_setup'), ('/rpc/save_digital_action'),
  ('/rpc/save_form_draft'), ('/rpc/save_institutional_record'), ('/rpc/save_issue_intelligence_digest_ai'),
  ('/rpc/save_knowledge_collection'), ('/rpc/save_member_emergency_checklist'), ('/rpc/save_member_event_draft'),
  ('/rpc/save_member_form_draft'), ('/rpc/save_member_guide_exchange'), ('/rpc/save_member_mentorship_goal'),
  ('/rpc/save_member_message_draft'), ('/rpc/save_member_operational_profile'), ('/rpc/save_member_saved_view'),
  ('/rpc/save_officer_removal_ballot_draft'), ('/rpc/save_organization_analytics_layout'), ('/rpc/save_organization_automation_definition'),
  ('/rpc/save_organization_case_type'), ('/rpc/save_organization_hr_directory'), ('/rpc/save_organization_live_poll'),
  ('/rpc/save_organization_local_profile'), ('/rpc/save_organization_onboarding_step'), ('/rpc/save_organization_pulse_prompt'),
  ('/rpc/save_organization_survey_draft'), ('/rpc/save_organization_survey_session'), ('/rpc/save_organization_workload_categories'),
  ('/rpc/save_organization_workload_configuration'), ('/rpc/save_personal_reminder'), ('/rpc/save_platform_announcement_draft'),
  ('/rpc/save_pulse_board'), ('/rpc/save_reward_item'), ('/rpc/save_reward_tier'),
  ('/rpc/save_scoped_institutional_record'), ('/rpc/save_sealed_form_draft'), ('/rpc/save_site_guide'),
  ('/rpc/save_sso_connection'), ('/rpc/save_steward_away'), ('/rpc/save_unit_form_draft'),
  ('/rpc/save_unit_member_form_draft'), ('/rpc/save_vote_campaign_draft'), ('/rpc/save_welcome_campaign'),
  ('/rpc/save_welcome_campaign_step'), ('/rpc/schedule_member_message'), ('/rpc/send_chapter_task_message'),
  ('/rpc/send_connected_workflow_message'), ('/rpc/send_cross_chapter_peer_message'), ('/rpc/send_member_message'),
  ('/rpc/send_member_resource'), ('/rpc/send_organization_coordination_message'), ('/rpc/send_reward_peer_message'),
  ('/rpc/send_steward_message'), ('/rpc/send_steward_reply'), ('/rpc/send_steward_resource'),
  ('/rpc/set_appointment_note'), ('/rpc/set_appointment_schedule'), ('/rpc/set_appointment_schedule_details'),
  ('/rpc/set_appointment_windows'), ('/rpc/set_chapter_workplace_issue_status'), ('/rpc/set_member_chapter_display_title'),
  ('/rpc/set_member_event_agenda'), ('/rpc/set_member_evidence_log_share'), ('/rpc/set_member_qa_question_archived'),
  ('/rpc/set_member_qa_reply_archived'), ('/rpc/set_my_home_layout'), ('/rpc/set_my_home_layout_for_home'),
  ('/rpc/set_my_member_pin'), ('/rpc/set_my_profile_details'), ('/rpc/set_my_profile_details_v2'),
  ('/rpc/set_my_steward_contact_visibility'), ('/rpc/set_organization_calendar_push_calendar'), ('/rpc/set_organization_catalog_placement'),
  ('/rpc/set_platform_setting_release'), ('/rpc/set_reward_shipping_address'), ('/rpc/set_task_checkoff_entry'),
  ('/rpc/share_organization_coordination_resource'), ('/rpc/shift_platform_setting_releases'), ('/rpc/sign_member_form'),
  ('/rpc/staff_update_member_onboarding_plan'), ('/rpc/stage_member_operations_import'), ('/rpc/start_member_conversation'),
  ('/rpc/start_member_steward_conversation'), ('/rpc/start_my_work_timer'), ('/rpc/start_officer_conversation'),
  ('/rpc/steward_add_case_note'), ('/rpc/steward_attach_private_reminder'), ('/rpc/steward_save_private_reminder'),
  ('/rpc/steward_set_private_reminder_archived'), ('/rpc/steward_start_review'), ('/rpc/stop_my_work_timer'),
  ('/rpc/submit_chapter_financial_request'), ('/rpc/submit_chapter_handshake_request'), ('/rpc/submit_form'),
  ('/rpc/submit_member_request'), ('/rpc/submit_organization_survey_session'), ('/rpc/submit_weekly_poll_question'),
  ('/rpc/submit_workload_log'), ('/rpc/take_down_catalog_fillable_form'), ('/rpc/take_over_organization_coordination_page'),
  ('/rpc/take_over_public_chapter_page'), ('/rpc/transition_member_accommodation_request'), ('/rpc/transition_member_mentorship_pair'),
  ('/rpc/transition_organization_coordination_record'), ('/rpc/update_admin_chapter'), ('/rpc/update_chapter_document_content'),
  ('/rpc/update_chapter_space_content'), ('/rpc/update_chapter_task_fields'), ('/rpc/update_chapter_task_template_details'),
  ('/rpc/update_contract_clause'), ('/rpc/update_coordinator_people_current'), ('/rpc/update_member_event'),
  ('/rpc/update_member_event_model'), ('/rpc/update_my_member_case'), ('/rpc/update_organization_label'),
  ('/rpc/update_organization_setting'), ('/rpc/update_organization_survey_review'), ('/rpc/update_scheduled_member_message'),
  ('/rpc/upsert_chapter_integration_override'), ('/rpc/upsert_form_template'), ('/rpc/upsert_organization_integration'),
  ('/rpc/upsert_organization_network_profile'), ('/rpc/upsert_pay_scale_grade'), ('/rpc/upsert_pay_scale_step'),
  ('/rpc/upsert_public_chapter_microsite_page'), ('/rpc/upsert_public_chapter_microsite_section'), ('/rpc/upsert_public_chapter_profile'),
  ('/rpc/upsert_push_subscription'), ('/rpc/vote_organization_coalition_decision'), ('/rpc/withdraw_cosign'),
  ('/rpc/write_sensitive_content');

create function private.refuse_shared_demo_practice_call()
returns void language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_path text := coalesce(pg_catalog.current_setting('request.path', true), '');
  v_listed boolean;
begin
  if not private.is_shared_demo_persona_email(
      pg_catalog.current_setting('request.jwt.claims', true)::jsonb ->> 'email') then
    return;
  end if;
  -- PostgREST runs GET, HEAD and a POST to a STABLE or IMMUTABLE function in a
  -- read-only transaction: such a request cannot keep anything.
  if pg_catalog.current_setting('transaction_read_only') = 'on' then
    return;
  end if;
  begin
    -- Our own clients write a path plainly. One that is written another way
    -- counts as listed, so an escaped letter does not lead around the list.
    select exists (
      select 1 from private.shared_demo_practice_calls c
      where c.path = v_path or v_path !~ '^/(rpc/)?[a-z][a-z0-9_]*$'
    ) into v_listed;
  exception when others then
    v_listed := true;
  end;
  if v_listed then
    raise exception 'practice only for a shared demo person'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
end;
$function$;
revoke all on function private.refuse_shared_demo_practice_call() from public, anon, authenticated, service_role;
comment on function private.refuse_shared_demo_practice_call() is
  'Called by the PostgREST pre-request hook for a token of the demo''s own domain: refuses a listed write of a shared SAMPLE person with 42501 shared-demo-practice-only (#16388).';

create or replace function public.demo_request_audit()
returns void language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claims jsonb;
  v_persona uuid;
  v_session uuid;
  v_act private.demo_act_as_sessions%rowtype;
  v_method text;
begin
  -- #16388: only a token that names an address of the demo's own domain goes
  -- further. For everybody else this is one more string search and no read.
  if pg_catalog.strpos(pg_catalog.lower(coalesce(pg_catalog.current_setting('request.jwt.claims', true), '')), '@example.invalid') > 0 then
    perform private.refuse_shared_demo_practice_call();
  end if;
  -- Ordinary requests: one string search, then out. Only a token whose
  -- claims mention the demo marker goes further.
  if pg_catalog.strpos(coalesce(pg_catalog.current_setting('request.jwt.claims', true), ''), 'ug_demo_persona') = 0 then
    return;
  end if;
  v_claims := pg_catalog.current_setting('request.jwt.claims', true)::jsonb;
  -- The marker counts only in application metadata, which only the service
  -- role can write; the same word in user metadata is ignored.
  if (v_claims -> 'app_metadata' ->> 'ug_demo_persona') is distinct from 'true' then
    return;
  end if;
  v_persona := nullif(v_claims ->> 'sub', '')::uuid;
  v_session := nullif(v_claims ->> 'session_id', '')::uuid;
  -- A signed token alone proves neither Auth session is still usable.
  select s.* into v_act from private.demo_act_as_sessions s
    join auth.sessions a on a.id = s.persona_session_id and a.user_id = s.persona_user_id
   where s.persona_session_id = v_session and s.persona_user_id = v_persona
     and s.state = 'active' and s.expires_at > pg_catalog.statement_timestamp()
     and a.not_after > pg_catalog.statement_timestamp() and a.not_after <= s.expires_at
     and private.demo_admin_session_deadline(s.admin_user_id, s.admin_session_id) > pg_catalog.statement_timestamp()
     and private.demo_persona_actable(s.persona_user_id);
  if v_act.id is null then
    raise exception 'demo mode session ended' using errcode = '42501';
  end if;
  -- Reads are not recorded. PostgREST runs GET and HEAD, and a POST to a
  -- STABLE or IMMUTABLE function, in a read-only transaction, where an insert
  -- would fail the request; such a request cannot write anything to record.
  v_method := pg_catalog.upper(coalesce(pg_catalog.current_setting('request.method', true), ''));
  if v_method in ('GET', 'HEAD') or pg_catalog.current_setting('transaction_read_only') = 'on' then
    return;
  end if;
  insert into private.demo_mode_audit (event, admin_user_id, persona_user_id, act_session_id, method, path)
  values ('request', v_act.admin_user_id, v_persona, v_act.id,
    case when v_method ~ '^[A-Z]{3,7}$' then v_method end,
    pg_catalog.left(pg_catalog.regexp_replace(
      coalesce(pg_catalog.current_setting('request.path', true), ''), '[[:cntrl:]]', '', 'g'), 200));
end;
$function$;
comment on function public.demo_request_audit() is
  '#12624, #16388: PostgREST pre-request hook. Refuses a listed write of a shared SAMPLE demo person as practice. Then returns at once unless the token carries the demo marker; refuses a demo person outside an open act-as session and records each non-read request as the admin acting as that person. Rollback: alter role authenticator reset pgrst.db_pre_request.';

create or replace function private.guard_shared_demo_personal_data_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_user uuid;
  shared_target boolean;
begin
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_profiles' then
    target_user := case when tg_op = 'DELETE' then old.id else new.id end;
  else
    target_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  end if;
  shared_target := private.is_shared_demo_persona_user(target_user);

  if not shared_target then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- Shared personas may still change ordinary notification settings. The names,
  -- the line about their work and a setting under a name of one's own are words
  -- a later visitor would find (#16388).
  if tg_table_name = 'member_profiles' then
    if tg_op = 'UPDATE'
       and (new.first_name is distinct from old.first_name
         or new.full_name is distinct from old.full_name
         or new.initials is distinct from old.initials
         or new.role_line is distinct from old.role_line
         or (new.notification_prefs is distinct from old.notification_prefs and case pg_catalog.jsonb_typeof(new.notification_prefs)
           when 'object' then exists (
             select 1 from pg_catalog.jsonb_each(new.notification_prefs) as chosen(name, choice)
             where pg_catalog.jsonb_typeof(chosen.choice) <> 'boolean'
               or chosen.name <> all (array['deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments',
                 'workload', 'dues', 'messages', 'announcements', 'surveys', 'welcome', 'onboarding']))
           else true end)) then
      raise exception 'shared demo profile names are practice only'
        using errcode = '42501', hint = 'shared-demo-practice-only';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_reward_grants' then
    -- Claiming a shippable reward first creates the grant, then fills its
    -- address. Let the address-less grant exist only long enough for that
    -- second statement to be refused and roll the whole transaction back.
    if tg_op = 'INSERT' and new.shipping_address is null then
      return new;
    end if;
    if tg_op = 'UPDATE' and new.shipping_address is not distinct from old.shipping_address then
      return new;
    end if;
  end if;

  raise exception 'shared demo personal data writes are practice only'
    using errcode = '42501', hint = 'shared-demo-practice-only';
end;
$function$;

-- The key of a tick is text. The website and the phones send two kinds; a
-- function of the database writes the others as its owner and is not judged.
create function private.guard_shared_demo_action_key()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if private.is_shared_demo_persona_user((select auth.uid()))
     and not exists (select 1 from public.member_rights_lessons l where new.action_key = 'rights-' || l.id)
     and not exists (select 1 from public.member_steward_requests r
       where r.user_id = (select auth.uid()) and new.action_key = 'steward-' || r.id::text) then
    raise exception 'practice only for a shared demo person'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_shared_demo_action_key() from public, anon, authenticated, service_role;
comment on function private.guard_shared_demo_action_key() is
  'Refuses a tick of a shared SAMPLE demo person whose key is neither a rights lesson nor their own request to a Steward, as practice (#16388).';
create trigger a01_guard_shared_demo_action_key
before insert or update on public.member_action_log
for each row when (current_user = 'authenticated')
execute function private.guard_shared_demo_action_key();

-- The server keeps a question to Compass with its own key, so no check of a
-- request sees it. Switching that on is on the list; this holds also where a
-- demo person had it on before.
create or replace function public.retain_compass_training_pair(
  p_request_id uuid, p_user_id uuid, p_kind text, p_prompt text, p_response text, p_notice_version text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  request_row public.member_ai_requests%rowtype;
  org uuid;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role' then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_user_id is null or p_request_id is null or p_kind is null or p_kind not in ('question', 'civic-draft')
    or p_notice_version is distinct from 'compass-training-v1' or p_prompt is null or p_response is null
    or char_length(p_prompt) not between 1 and 1200 or char_length(p_response) not between 1 and 8000
    or p_prompt like '%[details withheld]%' or p_response like '%[details withheld]%' then return false; end if;
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
  -- #16388: what a visitor of the shared demo asks is never kept.
  if private.is_shared_demo_persona_user(p_user_id) then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-ai-global', 509));
  select * into request_row from public.member_ai_requests
    where id = p_request_id and user_id = p_user_id for update;
  org := request_row.compass_organization_id;
  if org is null or request_row.dispatch_authorized_at is null
    or request_row.dispatch_authorized_at < pg_catalog.now() - interval '10 minutes' then return false; end if;
  perform 1 from public.organizations where id = org and status = 'active' for share;
  if not found then return false; end if;
  if not exists (select 1 from public.organization_memberships where organization_id = org and user_id = p_user_id and status = 'active') then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('compass-training', 509));
  if not exists (select 1 from private.compass_training_organization_consents where organization_id = org and enabled
      and notice_version = p_notice_version and updated_at <= request_row.created_at)
    or not exists (select 1 from private.compass_training_member_consents where organization_id = org and user_id = p_user_id and enabled
      and notice_version = p_notice_version and updated_at <= request_row.created_at) then return false; end if;
  if exists (select 1 from private.compass_training_samples where request_id = p_request_id) then return false; end if;
  -- Keep at most 100 current samples for this person across organizations.
  delete from private.compass_training_samples where user_id = p_user_id and
    (expires_at <= pg_catalog.now() or id in (select id from private.compass_training_samples where user_id = p_user_id order by created_at desc, id desc offset 99));
  insert into private.compass_training_samples(organization_id, user_id, request_id, kind, prompt, response, notice_version)
    values (org, p_user_id, p_request_id, p_kind, p_prompt, p_response, p_notice_version);
  return true;
end;
$$;

-- The review rows of the changed and the new guard, taken directly: the surface
-- function reads the whole site and would hold the lock above meanwhile. The
-- database test compares them with that function.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select 'function', 'private', '', p.proname || '()', pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
from pg_catalog.pg_proc p
where p.oid in ('private.guard_shared_demo_personal_data_write()'::pg_catalog.regprocedure, 'private.guard_shared_demo_action_key()'::pg_catalog.regprocedure)
union all
select 'trigger', 'public', 'member_action_log', t.tgname::text, pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text)
from pg_catalog.pg_trigger t
where t.tgrelid = 'public.member_action_log'::pg_catalog.regclass and t.tgname = 'a01_guard_shared_demo_action_key'
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;

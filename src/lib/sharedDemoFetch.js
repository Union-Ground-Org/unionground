import { emailFromAccessToken } from "./exactSessionStorage.js";
import { isSamplePersonaEmail } from "./sampleBackend.js";

// Every visitor of the shared demo signs in as the same few people, so
// what one of them types into a form, a support request, the pay and proof log,
// a request to invite a colleague, a Steward's contact details, an appointment,
// a reminder, Questions, a handoff or work hours would wait on that account for
// the next. In the demo these calls never leave the browser:
// they answer as the database answers a shared demo write it refuses, so every
// page says "Practice only". It is decided where a request goes out, by the
// person whose token it carries, so it holds for every page, a queued save and
// a call added later to a page. Reads, and every ordinary account, are unchanged.
const SAID_BY_THE_PAGE = new Set([
  // Forms: answers, signatures, co-signers, and a Steward's review
  "save_form_draft", "save_unit_form_draft", "save_member_form_draft", "save_unit_member_form_draft", "prepare_sealed_form", "prepare_unit_sealed_form",
  "save_sealed_form_draft", "record_form_profile_autofill", "submit_form", "sign_member_form", "invite_cosigner", "respond_to_cosign", "withdraw_cosign",
  "discard_form_draft", "restore_member_form_draft", "steward_start_review", "approve_form", "return_form", "approve_and_open_case", "open_form_as_case",
  "register_member_form_file", "restore_member_form_file",
  // Member support: accommodation, HR contact, emergency checklist
  "create_member_accommodation_request", "transition_member_accommodation_request", "record_member_hr_contact",
  "save_member_emergency_checklist", "alert_member_emergency_steward", "resolve_member_emergency_checklist",
  "resolve_member_emergency_alert_attempt",
  // Pay and proof log
  "create_member_evidence_log_entry", "set_member_evidence_log_share", "attach_member_evidence_log_to_case", "detach_member_evidence_log_from_case",
  "archive_member_evidence_log_entry", "begin_member_evidence_log_file_upload",
  // A request to invite a colleague or for a role, and its decision
  "submit_member_request", "decide_member_request",
  // A Steward's contact details shown to members
  "set_my_steward_contact_visibility",
  // Appointments: the place, a Steward's note and schedule
  "book_appointment", "cancel_appointment", "reschedule_appointment", "mark_appointment_outcome", "reassign_chapter_appointment", "set_appointment_note",
  "set_appointment_schedule", "set_appointment_schedule_details", "set_appointment_windows", "add_appointment_blackout", "archive_appointment_blackout",
  "restore_appointment_blackout",
  // Asking for a calendar leaves a waiting request on the shared account
  "request_calendar_connection",
  // The order and choice of one's own report cards
  "save_my_report_preferences",
  // Reminders. act_on_member_message also reacts and saves, so the database judges its reminders.
  "save_personal_reminder", "cancel_personal_reminder", "create_member_message_reminder", "cancel_member_message_reminder", "create_channel_here_reminder",
  "save_connected_workflow_reminder", "act_on_connected_workflow_reminder", "steward_save_private_reminder", "steward_attach_private_reminder",
  "steward_set_private_reminder_archived",
  // Questions and replies (a vote still counts), and a suggested poll question
  "ask_member_qa_question", "edit_member_qa_question", "delete_member_qa_question", "remove_member_qa_question", "set_member_qa_question_archived",
  "reply_member_qa_follow_up", "reply_member_qa_official", "accept_member_qa_answer", "edit_member_qa_reply", "delete_member_qa_reply", "remove_member_qa_reply",
  "set_member_qa_reply_archived", "submit_weekly_poll_question", "review_weekly_poll_question", "publish_weekly_poll_question",
  // Mentoring, handoffs and work hours
  "save_member_mentorship_goal", "add_member_mentorship_note", "transition_member_mentorship_pair", "initiate_member_handoff",
  "acknowledge_member_handoff", "decline_member_handoff", "cancel_member_handoff",
  "add_my_work_hours", "correct_my_typed_hours", "start_my_work_timer", "stop_my_work_timer", "correct_my_work_timer", "remove_my_work_entry",
]);
export const PRACTICE_CALLS = new Set([
  ...SAID_BY_THE_PAGE,
  // Tasks, their comments, checklists and files
  "add_chapter_task_attachment", "add_chapter_task_comment", "begin_member_case_file_upload", "convert_chapter_task_to_template", "create_chapter_task",
  "create_chapter_task_from_template", "create_unit_task_from_template", "create_task_checkoff_list", "set_task_checkoff_entry",
  "update_chapter_task_content", "update_chapter_task_fields", "update_chapter_task_template_details", "rename_chapter_workstream", "move_chapter_task",
  "send_chapter_task_message", "propose_compass_workspace_action",
  // Messages, channels and Compass
  "edit_member_message", "reply_to_member_message", "schedule_member_message", "send_connected_workflow_message", "send_conversation_named_item",
  "send_cross_chapter_peer_message", "send_member_message", "send_member_resource", "send_reward_peer_message", "send_steward_message", "send_steward_reply", "send_steward_request_message",
  "send_steward_resource", "start_member_conversation", "start_member_steward_conversation", "start_officer_conversation", "set_channel_keyword_alerts",
  "update_chapter_space_content", "save_member_guide_exchange",
  // Events and their drafts
  "cancel_member_event", "create_event_from_member_message", "create_member_event", "create_member_event_model", "create_member_event_with_rsvp",
  "save_member_event_draft", "set_member_event_agenda", "update_member_event", "update_member_event_model",
  // Records, documents, the public page, the guide, lessons
  "attach_public_chapter_page_document", "create_chapter_office_document", "add_chapter_document", "submit_chapter_governance_request", "send_member_intake_report", "create_contract_clause", "update_contract_clause", "save_chapter_minutes",
  "save_institutional_record", "save_scoped_institutional_record", "save_organization_timeline_event", "update_chapter_document_content",
  "save_chapter_kb_article", "save_knowledge_collection", "upsert_public_chapter_microsite_page", "upsert_public_chapter_microsite_section",
  "upsert_public_chapter_profile", "take_over_public_chapter_page", "save_site_guide", "save_learning_content", "add_field_note_evidence",
  "draft_field_note_packet",
  // Casework, contacts and saved views
  "casework_add_bargaining_event", "casework_add_bargaining_proposal", "casework_create_bargaining_workspace", "casework_create_checklist_template",
  "casework_save_macro", "casework_set_holidays", "create_member_contact_note", "save_chapter_contact_log", "save_case_settlement", "save_member_saved_view",
  "save_organization_case_type",
  // Organizing: a campaign, its incidents, its first bargaining cycle and ratification
  "create_organizing_campaign", "set_organizing_campaign_status", "transition_organizing_campaign", "record_resistance_incident",
  "open_organizing_bargaining_cycle", "transition_organizing_bargaining_cycle", "schedule_organizing_bargaining_session",
  "record_organizing_bargaining_session_outcome", "create_organizing_bargaining_proposal", "transition_organizing_bargaining_proposal",
  "record_organizing_first_contract", "record_organizing_ratification", "correct_organizing_ratification", "resolve_ratification_integrity_hold",
  "create_learning_session", "offer_capacity_commitment", "assign_learning_session", "respond_learning_assignment", "verify_learning_completion",
  "respond_capacity_commitment", "start_capacity_commitment", "verify_capacity_commitment", "record_member_recognition",
  // Votes, surveys and polls
  "nominate_for_ballot", "save_officer_removal_ballot_draft", "save_vote_campaign_draft", "publish_vote_campaign", "record_officer_removal_outcome",
  "propose_organization_coalition_decision", "vote_organization_coalition_decision", "save_organization_survey_draft",
  "publish_organization_survey_with_operations", "configure_organization_survey_operations", "save_organization_survey_session",
  "submit_organization_survey_session", "update_organization_survey_review", "save_organization_live_poll", "save_organization_pulse_prompt",
  "respond_contextual_pulse",
  // Coordination, partners and committees
  "create_organization_coordination_record", "join_organization_coordination_record", "transition_organization_coordination_record",
  "send_organization_coordination_message", "record_organization_coordination_outreach", "share_organization_coordination_resource", "save_digital_action",
  "create_chapter_handshake_offer", "request_chapter_connection_handshake", "request_chapter_handshake", "save_chapter_connection_profile",
  "request_partner_founder_invitation", "upsert_organization_network_profile", "save_chapter_committee",
  // People, seniority, bids and requests
  "bulk_update_member_operational_profiles", "save_member_operational_profile", "staff_update_member_onboarding_plan", "answer_chapter_seniority_question",
  "question_my_seniority_entry", "save_chapter_seniority_entry", "save_chapter_unit", "award_chapter_bid", "save_chapter_bid_window", "save_steward_away",
  "reject_chapter_leadership_claim", "close_admin_governance_request", "request_admin_approval", "disposition_failed_login_attempt",
  "execute_administrative_object_action", "save_organization_hr_directory",
  // Dues, budgets and pay scales
  "apply_dues_credit_event", "issue_dues_assessment_batch", "record_dues_manual_payment", "save_chapter_budget", "save_chapter_financial_document",
  "submit_chapter_financial_request", "decide_chapter_financial_request", "upsert_pay_scale_grade", "upsert_pay_scale_step",
  // Workload
  "save_configured_workload_log", "save_unit_workload_log", "submit_workload_log", "save_organization_workload_configuration",
  "save_organization_workload_categories",
  // Settings, forms, rewards, automations and connections
  "add_sso_domain", "save_sso_connection", "create_integration_api_key", "create_integration_webhook", "upsert_organization_integration",
  "upsert_chapter_integration_override", "set_organization_setting", "update_organization_setting", "update_organization_label", "save_unit_settings",
  "save_chapter_unit_settings", "save_organization_local_profile", "save_organization_onboarding_step", "save_welcome_campaign",
  "save_welcome_campaign_step", "save_organization_chart_node", "set_organization_catalog_placement", "upsert_form_template", "save_reward_item",
  "save_reward_tier", "grant_free_cosmetic", "mi1_review_automation_definition", "mi1_save_automation_definition_v2", "mi1_save_automation_routing_rule",
  "save_organization_automation_definition", "request_chapter_connection_setup", "casework_save_procedure", "save_organization_topic_progress", "take_down_catalog_fillable_form", "review_catalog_form_takedown_request",
  "reject_knowledge_conversion",
  // A member's own case, its reminders and a report of retaliation
  "open_member_case", "add_my_case_update", "update_my_member_case", "create_my_case_reminder", "casework_submit_retaliation_report",
  "casework_withdraw_retaliation_report",
  // Names of organizations, locals, groups and officers; rewards and their notes
  "create_my_organization", "create_admin_chapter", "update_admin_chapter", "create_organization_group", "import_organization_structure",
  "set_member_chapter_display_title", "grant_reward", "revoke_reward", "fulfill_reward", "claim_reward_for_organization", "record_chapter_bid",
  // The settings of a group, and a PIN that would lock out the next visitor
  "set_organization_group_settings", "set_my_member_pin",
  // Files put in the catalog, starter steps, a problem report, the order of one's home
  "publish_steward_file_to_catalog", "load_casework_starter_procedure", "submit_problem_report", "set_my_home_layout", "set_my_home_layout_for_home",
  // Connections to other services
  "rotate_integration_api_key", "enqueue_integration_webhook_test", "enqueue_integration_job", "set_organization_calendar_push_calendar",
  "attest_compass_ai_provider", "queue_dues_reminder", "create_dues_checkout_reservation",
  // Saved charts and boards
  "save_organization_analytics_layout", "save_pulse_chart", "save_pulse_chart_note", "save_pulse_board",
]);

// The tables a page writes itself, without a function. Reading them is unchanged.
export const PRACTICE_TABLES = new Set([
  "chapter_channel_poll_options", "chapter_channel_polls", "chapter_documents", "chapter_governance_requests", "chapter_records", "chapter_spaces",
  "chapter_thread_posts", "chapter_threads", "chapter_workstreams",
]);

const REFUSAL = Object.freeze({ code: "42501", details: null, hint: "shared-demo-practice-only", message: "Practice only" });

/** The refusal for a call that is practice for this token's person, or null. */
export function practiceRefusal(accessToken, name) {
  return (PRACTICE_CALLS.has(name) || PRACTICE_TABLES.has(name)) && isSamplePersonaEmail(emailFromAccessToken(accessToken)) ? { ...REFUSAL } : null;
}

// Opening what a reminder is about goes through the call that also changes it,
// and keeps nothing.
const onlyOpensReminder = (name, body) => {
  if (name !== "act_on_connected_workflow_reminder" || typeof body !== "string") return false;
  try { return JSON.parse(body)?.p_action === "open"; } catch {
    return false; // swallow-ok: words that cannot be read are no "open", so the call stays practice
  }
};

// Which practice write this request is: a function by its name, a table by its
// own when it is written and not read.
const practiceWrite = (input, init) => {
  const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
  const [, rpc, name] = /\/rest\/v1\/(rpc\/)?([a-z0-9_]+)(?:[?#]|$)/.exec(url ?? "") ?? [];
  if (rpc) return PRACTICE_CALLS.has(name) && !onlyOpensReminder(name, init?.body) ? name : null;
  const method = String(init?.method ?? (typeof input === "object" ? input?.method : null) ?? "GET").toUpperCase();
  return PRACTICE_TABLES.has(name) && method !== "GET" && method !== "HEAD" ? name : null;
};

// Pages that were read one by one say themselves that it was practice. For every
// other listed write the app says it (App.jsx), beside whatever the page answers.
const listeners = new Set();
export function onPracticeWrite(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
// Saved while somebody types or reads, not by a press: said once per page load.
const SAVES_ITSELF = new Set(["save_member_event_draft", "save_organization_survey_session", "save_member_guide_exchange", "save_vote_campaign_draft", "save_organization_survey_draft", "submit_problem_report"]);
const said = new Set();
function tell(name) {
  if (SAID_BY_THE_PAGE.has(name) || (SAVES_ITSELF.has(name) && said.has(name))) return;
  said.add(name);
  for (const listener of [...listeners]) listener(name);
}

/** The client's fetch, which keeps a shared demo person's practice calls in the browser. */
export function sharedDemoFetch(transport) {
  const guarded = (input, init) => {
    const name = practiceWrite(input, init);
    if (name) {
      const headers = new Headers(init?.headers ?? (typeof input === "object" ? input.headers : undefined));
      const refusal = practiceRefusal((headers.get("Authorization") ?? "").replace(/^Bearer /i, ""), name);
      if (refusal) {
        tell(name);
        return Promise.resolve(new Response(JSON.stringify(refusal), { status: 403, headers: { "Content-Type": "application/json" } }));
      }
    }
    return transport(input, init);
  };
  if (transport.transport) guarded.transport = transport.transport;
  return guarded;
}

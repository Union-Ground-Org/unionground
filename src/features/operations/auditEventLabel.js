import { AUDIT_DOMAINS } from "./auditEnvelope.js";

// prepare_steward_library_upload writes knowledge_file_uploaded with
// reviewStatus pending_scan when it hands out a storage handle, before any
// bytes arrive or the scanner runs, and no later ledger row records the bytes
// or the scan. The ledger names that row an upload started, never an upload.
export const PREPARED_KNOWLEDGE_UPLOAD_LABEL = "operations.audit.event.knowledgeFileUploadStarted";

export function isPreparedKnowledgeUpload(event) {
  return event?.eventType === "knowledge_file_uploaded" && event?.metadata?.reviewStatus === "pending_scan";
}

export const AUDIT_LEDGER_DOMAINS = Object.freeze([...AUDIT_DOMAINS, "privacy"]);

const EVENT_TYPE_LABELS = new Map([
  ["role.granted", "operations.audit.event.roleGranted"],
  ["role.revoked", "operations.audit.event.roleRevoked"],
  ["membership.granted", "operations.audit.event.membershipGranted"],
  ["membership.revoked", "operations.audit.event.membershipRevoked"],
  // organization_audit_events rows reach the ledger under their stored names.
  ["organization_role_granted", "operations.audit.event.roleGranted"],
  ["organization_role_revoked", "operations.audit.event.roleRevoked"],
  ["organization_membership_granted", "operations.audit.event.membershipGranted"],
  ["organization_membership_revoked", "operations.audit.event.membershipRevoked"],
  ["event.created", "operations.audit.event.eventCreated"],
  ["event.updated", "operations.audit.event.eventUpdated"],
  ["event.cancelled", "operations.audit.event.eventCancelled"],
  ["event.restored", "operations.audit.event.eventRestored"],
  ["event.deleted", "operations.audit.event.eventDeleted"],
  ["mfa.reset", "operations.audit.event.twoStepReset"],
  ["mfa.policy_changed", "operations.audit.event.twoStepPolicyChanged"],
  ["settings.changed", "operations.audit.event.settingsChanged"],
  ["reward.claimed", "operations.audit.event.rewardClaimed"],
  ["reward.granted", "operations.audit.event.rewardGranted"],
  ["reward.revoked", "operations.audit.event.rewardRevoked"],
  ["reward.fulfilled", "operations.audit.event.rewardFulfilled"],
  ["campaign.created", "operations.audit.event.campaignCreated"],
  ["campaign.updated", "operations.audit.event.campaignUpdated"],
  ["campaign.published", "operations.audit.event.campaignPublished"],
  ["campaign.closed", "operations.audit.event.campaignClosed"],
  ["signin.recovered", "operations.audit.event.signInRecovered"],
  ["signin.recovery_failed", "operations.audit.event.signInRecoveryFailed"],
  ["email.intake_reviewed", "operations.audit.event.emailReviewed"],
  ["organization.bootstrapped", "operations.audit.event.organizationCreated"],
  ["case.status_changed", "operations.audit.event.caseStatusChanged"],
  ["analytics.snapshot_read", "operations.audit.event.analyticsViewed"],
  ["knowledge_file_uploaded", "operations.audit.event.knowledgeFileUploaded"],
  // Each export is named, so a member list never reads like any other file.
  ["member_directory_export", "operations.audit.event.memberDirectoryExported"],
  ["audit_ledger_export", "operations.audit.event.auditLogExported"],
  ["analytics_export_requested", "operations.audit.event.analyticsExportRequested"],
  ["organization_export_completed", "operations.audit.event.organizationDataExported"],
  ["chapter.created", "admin.command.chapterCreated"],
  ["chapter.updated", "admin.command.chapterUpdated"],
  ["invitation.created", "operations.audit.event.invitationCreated"],
  ["invitation.sent", "operations.audit.event.invitationSent"],
  ["invitation.delivery_failed", "operations.audit.event.invitationDeliveryFailed"],
  ["invitation.resent", "operations.audit.event.invitationResent"],
  ["invitation.revoked", "operations.audit.event.invitationRevoked"],
  ["invitation.claimed", "operations.audit.event.invitationAcceptanceStarted"],
  ["invitation.accepted", "operations.audit.event.invitationAccepted"],
  ["invitation.expired", "operations.audit.event.invitationExpired"],
  ["invitation.reinvite_requested", "operations.audit.reinviteRequested"],
  ["invitation.reinvite_accepted", "operations.audit.reinviteAccepted"],
  ["invitation.role_cleared", "operations.audit.invitationRoleCleared"],
  ["automation_definition.submitted", "automation.reviewStatus.submitted"],
  ["automation_definition.approved", "automation.reviewStatus.approved"],
  ["automation_definition.changes_requested", "automation.reviewStatus.changes_requested"],
  ["case.assigned", "operations.audit.event.caseAssigned"],
  ["case.reassigned", "operations.audit.event.caseReassigned"],
  ["case.unassigned", "operations.audit.event.caseAssignmentRemoved"],
  ["case.updated", "operations.audit.event.caseUpdated"],
  ["case.note_added", "operations.audit.event.caseNoteAdded"],
  ["case.contact_logged", "operations.audit.event.caseContactLogged"],
  ["case.outcome_recorded", "operations.audit.event.caseOutcomeRecorded"],
  ["case.strength_scored", "operations.audit.event.caseStrengthScored"],
  ["case.deadline_created", "operations.audit.event.caseDeadlineCreated"],
  ["case.deadline_requested", "operations.audit.event.caseDeadlineRequested"],
  ["case.deadline_decided", "operations.audit.event.caseDeadlineDecided"],
  ["case.checklist_created", "operations.audit.event.caseChecklistCreated"],
  ["case.checklist_item_changed", "operations.audit.event.caseChecklistItemChanged"],
  ["case.step_advanced", "operations.audit.event.caseStepAdvanced"],
  ["case.step_taken_back", "operations.audit.event.caseStepTakenBack"],
  ["case.restricted", "operations.audit.event.caseRestrictionChanged"],
  ["case.access_granted", "operations.audit.event.caseAccessGranted"],
  ["case.access_revoked", "operations.audit.event.caseAccessRevoked"],
  ["case.alert_created", "operations.audit.event.caseAlertCreated"],
  ["case.alert_acknowledged", "operations.audit.event.caseAlertAcknowledged"],
  ["case.alert_escalated", "operations.audit.event.caseAlertEscalated"],
  ["case.behavior_logged", "operations.audit.event.caseBehaviorLogged"],
  ["case.behavior_addendum_added", "operations.audit.event.caseBehaviorAddendumAdded"],
  ["case.retaliation_submitted", "operations.audit.event.caseRetaliationSubmitted"],
  ["case.retaliation_withdrawn", "operations.audit.event.caseRetaliationWithdrawn"],
  ["case.pattern_detected", "operations.audit.event.casePatternDetected"],
  ["case.pattern_reviewed", "operations.audit.event.casePatternReviewed"],
  ["case.draft_saved", "operations.audit.event.caseDraftSaved"],
  ["case.bulk_updated", "operations.audit.event.caseBulkUpdated"],
  ["case.entity_linked", "operations.audit.event.caseEntityLinked"],
  ["case.reminder_changed", "operations.audit.event.caseReminderChanged"],
  ["case.bargaining_changed", "operations.audit.event.caseBargainingChanged"],
  ["case.cases_exported", "operations.audit.event.caseCasesExported"],
  ["case.macro_saved", "operations.audit.event.caseMacroSaved"],
  ["case.macro_applied", "operations.audit.event.caseMacroApplied"],
  ["case.note_mentioned", "operations.audit.event.caseNoteMentioned"],
  ["case.procedure_starter_loaded", "operations.audit.event.caseProcedureStarterLoaded"],
  ["case.renamed", "operations.audit.event.caseRenamed"],
  ["case.information_request_logged", "operations.audit.event.caseInformationRequestLogged"],
  ["case.information_request_answered", "operations.audit.event.caseInformationRequestAnswered"],
  ["case.information_request_withdrawn", "operations.audit.event.caseInformationRequestWithdrawn"],
  ["welcome_campaign_saved", "operations.audit.event.welcomeCampaignSaved"],
  ["welcome_campaign_step_saved", "operations.audit.event.welcomeCampaignStepSaved"],
  ["welcome_member_enrolled", "operations.audit.event.welcomeMemberEnrolled"],
  ["welcome_enrollment_transitioned", "operations.audit.event.welcomeEnrollmentStatusChanged"],
  ["welcome_messages_queued", "operations.audit.event.welcomeMessagesQueued"],
]);

const AUTOMATION_LEDGER_EVENT_LABELS = new Map([
  ["automation_definition_created", "operations.audit.event.automationDefinitionCreated"],
  ["automation_definition_updated", "operations.audit.event.automationDefinitionUpdated"],
  ["automation_definition_submitted", "operations.audit.event.automationDefinitionSubmitted"],
  ["automation_definition_approved", "operations.audit.event.automationDefinitionApproved"],
  ["automation_definition_changes_requested", "operations.audit.event.automationDefinitionChangesRequested"],
  ["automation_run_completed", "operations.audit.event.automationRunFinished"],
  ["automation_kill_switch_changed", "operations.audit.event.automationMasterSwitchChanged"],
  ["automation_safety_cap_changed", "operations.audit.event.automationSafetyLimitChanged"],
]);

const RETENTION_EVENT_LABELS = new Map([
  ["retention.policy_saved", "operations.audit.event.retentionPolicySaved"],
  ["retention.authorized", "operations.audit.event.retentionRunAuthorized"],
  ["retention.completed", "operations.audit.event.retentionRunCompleted"],
]);

// One event covers several files; its stored exportType says which.
const ORGANIZATION_EXPORT_LABELS = new Map([
  ["survey", "operations.audit.event.surveyResultsExported"],
  ["filtered", "operations.audit.event.filteredDataExported"],
]);

// The phone only bundles these strings. The parity test checks its copy
// against the website catalogue whenever a label is added or changed.
export function auditLedgerLabelKeys() {
  return new Set([
    ...EVENT_TYPE_LABELS.values(),
    ...AUTOMATION_LEDGER_EVENT_LABELS.values(),
    ...RETENTION_EVENT_LABELS.values(),
    ...ORGANIZATION_EXPORT_LABELS.values(),
    PREPARED_KNOWLEDGE_UPLOAD_LABEL,
    ...AUDIT_LEDGER_DOMAINS.map((domain) => `operations.audit.domainName.${domain}`),
  ]);
}

export function auditEventTypeLabelKey(eventType) {
  return EVENT_TYPE_LABELS.get(eventType);
}

export function auditLedgerEventLabelKey(event) {
  const { eventType } = event;
  if (isPreparedKnowledgeUpload(event)) {
    return PREPARED_KNOWLEDGE_UPLOAD_LABEL;
  }
  const exported = eventType === "organization_export_completed" && ORGANIZATION_EXPORT_LABELS.get(event.metadata?.exportType);
  if (exported) return exported;
  return AUTOMATION_LEDGER_EVENT_LABELS.get(eventType)
    ?? RETENTION_EVENT_LABELS.get(eventType)
    ?? auditEventTypeLabelKey(eventType);
}

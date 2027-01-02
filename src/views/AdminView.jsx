import { useApprovalOffer, useApprovalsEnabled } from "../features/adminApprovals/ApprovalProvider.jsx";
import { ApprovalsCard } from "../features/adminApprovals/ApprovalsCard.jsx";
import { OrganizerPeopleSetup } from "../features/organizerPeople/OrganizerPeopleSetup.jsx";
import { createOrganizerPeopleSetupApi } from "../features/organizerPeople/api.js";
import { OrganizationRegionalFormatsCard } from "../features/orgSetup/OrganizationRegionalFormatsCard.jsx";
import { RosterInvitations } from "../components/RosterInvitations.jsx";
import { GroupClockNote, GroupInstantInput, typedTimeReason, unresolvedTime } from "../components/GroupTimeInput.jsx";
import { rosterOfficeEnabled } from "../lib/chapterOfficeRoles.js";
import { DEFAULT_LANGUAGE, LANGUAGE_NAME_KEYS, isShippedLanguage } from "../lib/languages.js";
import "./adminInvitations.css";
import "./fern-admin-tools.css";
import "./adminRows.css";
import "./adminButtons.css";
import { WorkspaceSection, WorkspaceOverview, useWorkspaceTitle, useWorkspace, WorkspaceListPager, workspaceListRows, WorkspaceCardTitle, WorkspaceCardHead } from "../components/WorkspacePages.jsx";
import { cloneElement, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CheckCircle2, ClipboardList, Compass, FileUp, KeyRound, Lock, Search, ShieldAlert, ShieldCheck, UserPlus, X } from "lucide-react";
import { ConversationLegalHoldControls } from "../components/ConversationLegalHoldControls.jsx";
import { AutomationWorkspaceLink } from "../components/AutomationWorkspaceLink.jsx";
import { Dialog } from "../components/Dialog.jsx";
import { BusyButton, BusySelect } from "../components/BusyControls.jsx";
import { Button } from "../components/Button.jsx";
import { Chip } from "../components/Chip.jsx";
import { statusTone } from "../lib/statusTone.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { ConfirmActionDialog } from "../components/ConfirmActionDialog.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { PlaneHeader, useFernStaffHome } from "../components/PlaneHeader.jsx";
import { invitationHasAddress, invitationName } from "../lib/invitationGroups.js";
import { DeskTrendsFigures } from "../components/staffDesk/DeskTrendsFigures.jsx";
import { staffDeskT } from "../lib/i18n/staffDeskFigures.js";
import { StaffRoster } from "../components/StaffRoster.jsx";
import { RosterRemovalReview } from "../components/RosterRemovalReview.jsx";
import { requiresRosterPreview, rosterReferences } from "../lib/rosterRoleRemoval.js";
import { ChapterAppointmentsPanel } from "../components/ChapterAppointmentsPanel.jsx";
import { EventAuthoringCard } from "../components/EventAuthoringCard.jsx";
import { caseTypeActivity } from "../lib/caseTypeAudit.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { failedSaveKey, saveMayHaveLanded } from "../lib/lostReply.js";
import { useDesk } from "../lib/useDesk.js";
import { useExpiryTick } from "../lib/useExpiryTick.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";
import { isOfflineError } from "../lib/outbox.js";
import { countKey } from "../lib/i18n.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { useGroupEntryZone, useGroupTimeZone, useGroupTimeZones } from "../lib/groupTimeZones.js";
import { formatReaderDay } from "../lib/i18n/readerMoment.js";
import { groupTimeZone } from "../lib/zoneTime.js";
import { ROLE_LABEL_KEYS, PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { LeadershipClaimsPanel } from "../features/governance/LeadershipClaimsPanel.jsx";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { AdminFormTemplateEditor, TemplateKeyDetails } from "../components/AdminFormTemplateEditor.jsx";
import { AdminOrganizationHtmlForms } from "../components/AdminOrganizationHtmlForms.jsx";
import { AdminCommandCenter, DeskPageLink } from "../components/AdminCommandCenter.jsx";
import { AdministrativeEvidencePanel } from "../components/AdministrativeEvidencePanel.jsx";
import { MemberOperations } from "../features/memberOperations/MemberOperations.jsx";
import { RetentionEnginePanel } from "../features/retention/RetentionEnginePanel.jsx";
import { WorkspaceStatusState } from "../components/WorkspaceStatusState.jsx";
import { SetupBanner } from "../features/orgSetup/SetupBanner.jsx";
import { systemConversationTitle } from "../features/messaging/systemLabels.js";
import { holdSearchStart, loadHoldSearchPage } from "../features/messaging/holdConversationSearch.js";
import { TwoStepSettingsLink } from "../features/orgSetup/SetupTwoStepNotice.jsx";
import { useCaseReaderGaps } from "../features/caseReaders/useCaseReaderGaps.js";
import { AdminLaunchChecklistSlot } from "../features/orgSetup/AdminLaunchChecklist.jsx";
import { StaffHomeBoard } from "../features/memberHome/StaffHomeBoard.jsx";
import { LearningPeriodAdminCard } from "../features/learningPeriod/LearningPeriod.jsx";
import { AdminAttention, invitationNeedsAttention } from "../features/orgSetup/AdminAttention.jsx";
import { SetupReviewPage } from "../features/orgSetup/SetupReviewPage.jsx";
import { ChapterUnitsCard, LocalProfileCard, useDeskUnitList } from "../features/orgSetup/ChapterUnitsCard.jsx";
import { GroupTimeZonesCard } from "../features/orgSetup/GroupTimeZonesCard.jsx";
import { GroupManagementCard } from "../features/orgSetup/GroupManagementCard.jsx";
import { createOrganizationGroupApi } from "../features/orgSetup/groupsApi.js";
import { StewardGroupDirectory } from "../features/chapterAccess/StewardGroupDirectory.jsx";
import { createChapterAccessApi } from "../lib/chapterAccessApi.js";
import { unitsForChapter } from "../features/orgSetup/unitsApi.js";
import { OrganizationRoleRefusal } from "../components/OrganizationRoleRefusal.jsx";
import { CHAPTER_ONLY_ADMIN_ACCESS, adminDeskScope } from "../lib/organizationWorkspaceAccess.js";
import { useKnownOrganizationName } from "../lib/organizationName.js";
import { ChapterSetupLink, NoChapterYetNotice, organizationHasNoChapter } from "../components/NoChapterYetNotice.jsx";
import { PeopleWaitingPage } from "../features/intakeQueue/PeopleWaitingPage.jsx";
import { IssueSignalsStaffPanel } from "../features/issueIntelligence/IssueSignals.jsx";
import { invitationDisplayStatus, invitationErrorKey, invitationRevokeErrorKey, invitationStatusLine } from "../lib/adminInvitationApi.js";
import { usePageExplainerAccess } from "../features/pageExplainers/access.js";
import { CoordinatorLoadingBody } from "../components/CoordinatorLoading.jsx";
import SpokenMessage from "../components/SpokenMessage.jsx";

const MEMBER_SEARCH_MIN_LENGTH = 2;


// Chapter admin — real, role-gated plane: staff role management (audited
// grant/revoke through admin-gated definer RPCs), event + check-in-code
// management (the only surface that shows the static SG- code), and the live
// admin audit trail. The demo fictions (integrations, SSO/SCIM, webhooks,
// API keys, 2FA/retention toggles, pending invites) had no backing and were
// removed rather than faked.
//
// Wave 2e: restyled to the prototype's Users & dues anatomy (pg.xusers) —
// the .ph page strip, accent-left KPI tiles, and the table-row card idiom.
// The prototype's dues column, dues KPIs, bulk CSV import, "+ Add member"
// and per-row "Manage ▾" menus are absent for the same reason as the demo
// fictions above: nothing in this schema backs them. Paint moved out of
// inline style objects into the xus- classes so it can be contrast-audited;
// no behaviour, guard or wording changed with it.

// Organizer is a Union Ground hat (PRODUCT.md) and is grantable like the
// other staff hats.
const GRANTABLE = ["steward", "organizer", "coordinator", "advisor", "admin", "vp"];
const GRANT_RESULT_KEYS = {
  done: "admin.grantResultDone",
  noop: "admin.grantResultNoop",
  failed: "admin.grantResultFailed",
  removed: "admin.revokeResultDone",
  organizationRemoved: "admin.roster.removed",
  removeFailed: "admin.revokeResultFailed",
  grantUnconfirmed: "admin.grantResultUnconfirmed",
  removeUnconfirmed: "admin.revokeResultUnconfirmed",
};

function adminWriteRefusalKey(error) {
  if (saveMayHaveLanded(error)) return "offline.unconfirmed";
  const raw = typeof error?.message === "string" ? error.message : "";
  const message = raw.replace(/^[^:\r\n]+:\s*/u, "");
  if (message === "admin with two-step required") return "admin.adminWithTwoStepRequired";
  if (message === "turn on your own two-step sign-in before requiring it of staff") return "admin.mfaPolicySelfFirst";
  if (String(error?.code ?? "") === "22023" && /last organization admin/i.test(message)) return "admin.revokeLastAdmin";
  return rpcRefusalKey(error, "toast.saveFailed");
}

function memberSearchRefusalKey(error) {
  const key = rpcRefusalKey(error, isOfflineError(error, null) ? "error.readConnectionLost" : "admin.memberSearchFailed");
  return key === "rpcError.notPermitted" ? "admin.memberSearchDenied" : key;
}
const COMPASS_ROLE_LABEL_KEYS = {
  member: "admin.compassRoleMember",
  steward: "admin.compassRoleSteward",
  coordinator: "admin.compassRoleCoordinator",
  advisor: "admin.compassRoleAdvisor",
  admin: "admin.compassRoleAdmin",
  vp: "admin.chapterLead",
};
const COMPASS_HOURLY_LIMIT = { min: 0, max: 200 };
const GOVERNANCE_STATUSES = ["submitted", "reviewing", "fulfilled", "denied", "cancelled"];
const GOVERNANCE_OUTCOMES = ["reviewing", "fulfilled", "denied"];
const GOVERNANCE_CLOSED_STATUSES = new Set(["fulfilled", "denied", "cancelled"]);

// A draft remembers the status its request had when it was started. Once the
// server reports another status (another administrator answered), the draft
// no longer applies: the row shows the newer outcome, read-only when closed,
// and a stale prefilled outcome cannot be saved over it unseen.
function liveGovernanceDraft(drafts, item) {
  const saved = drafts[item?.id];
  return saved && saved.from === item.status ? saved : null;
}
// Tooling ledger 813: an outcome the server confirmed, shown on its row until
// a read has the row past the status it was saved from or carrying its answer.
function shownGovernanceSave(saved, item) {
  const entry = saved[item?.id];
  return entry && entry.from === item.status && item.response !== entry.response ? entry : null;
}
// No Regional rep starting access; an Advisor or Admin gives a Regional rep a region.
const INVITABLE_ROLES = ["", "steward", "organizer", "coordinator", "advisor", "vp", "admin", "secretary", "records", "treasurer"];

// The chapter an invitation goes to: the admin's pick when the database lists
// it as one this admin may invite into, otherwise the selected chapter.
// President is offered only for a chapter this admin administers
// (grantsAccess): create_member_invitation refuses it in a chapter they only
// preside over.
export function invitableRolesFor(invitations, pickedId) {
  const target = invitationTargetChapterId(invitations, pickedId);
  const chapters = Array.isArray(invitations?.chapters) ? invitations.chapters : [];
  const administrable = chapters.some((chapter) => chapter.id === target && chapter.grantsAccess === true);
  return administrable ? INVITABLE_ROLES : [""];
}

// Units are offered, and sent, only for a chapter this admin administers
// (grantsAccess): set_member_invitation_unit refuses a unit in a chapter they
// only preside over, and the invitation would go out without it.
export function invitationUnitsFor(invitations, pickedId, units) {
  const target = invitationTargetChapterId(invitations, pickedId);
  const chapters = Array.isArray(invitations?.chapters) ? invitations.chapters : [];
  return chapters.some((chapter) => chapter.id === target && chapter.grantsAccess === true) ? unitsForChapter(units, target) : [];
}

export function invitationTargetChapterId(invitations, pickedId) {
  const chapters = Array.isArray(invitations?.chapters) ? invitations.chapters : [];
  return pickedId && chapters.some((chapter) => chapter.id === pickedId)
    ? pickedId
    : invitations?.chapter?.id ?? null;
}

function memberReference(person, t) {
  const suffix = String(person?.userId || "").split("-").at(-1)?.slice(-6).toUpperCase();
  return suffix ? t("admin.memberReference", { suffix }) : "";
}

function memberIdentityContext(person, t) {
  return [
    person?.memberSince ? t("today.memberSince", { year: person.memberSince }) : null,
    person?.chapterName,
  ].filter(Boolean).join(" · ");
}

function memberActionName(person, t) {
  return [person.fullName, memberIdentityContext(person, t), memberReference(person, t)]
    .filter(Boolean)
    .join(" — ");
}

// In a grant or
// removal note the member's name reads as a strong block and the tenure,
// chapter and ID ending follow it in parentheses as quieter text, so the
// outcome after them reads at a glance. The catalogue sentence is unchanged:
// it is rendered with a {name} marker and the identity goes in its place.
function memberIdentityDetail(person, t) {
  return [memberIdentityContext(person, t), memberReference(person, t)].filter(Boolean).join(" · ");
}

function GrantResultSentence({ sentence, result }) {
  const marked = sentence("{name}");
  const at = marked.indexOf("{name}");
  if (at < 0 || !result.shortName) return sentence(result.name);
  return (
    <>
      {marked.slice(0, at)}
      <span className="xus-grant-identity">
        <strong>{result.shortName}</strong>
        {result.detail ? <span className="xus-grant-identity__detail"> ({result.detail})</span> : null}
      </span>
      {marked.slice(at + "{name}".length)}
    </>
  );
}

const AUDIT_CAMPAIGN_KINDS = ["ballot", "pulse"];

// Every code member_admin_audit_action_check allows has a sentence here
// (tests/admin-audit-text.test.jsx reads the constraint and fails on a code
// without one); a code added later reads as a generic change, never the slug.
// The reader returns no target name once the person's account is deleted, so
// the sentence names a removed account instead of ending on "to".
// The setting's own label in the reader's language when the catalogue has one,
// else the registry's label, else its key.
function settingLabel(detail, t) {
  const key = typeof detail?.item === "string" ? detail.item : "";
  const translated = key ? t(`settings.def.${key}.label`) : "";
  if (translated && translated !== `settings.def.${key}.label`) return translated;
  return (typeof detail?.label === "string" && detail.label.trim()) || key;
}

// A reward row stores the reward's key and the step it moved to. Name the
// reward from the catalogue and the step as a word, never the key.
// When the reward cannot be named the sentence says "a reward" and claims
// nothing more about it: a key missing from the loaded catalogue proves
// nothing (paging, scope, a failed read). The key stays reachable under the
// row's Technical details control.
const REWARD_SENTENCE_KEYS = Object.freeze({
  claim_reward: "admin.actionClaimReward",
  grant_reward: "admin.actionGrantReward",
  revoke_reward: "admin.actionRevokeReward",
  fulfill_reward: "admin.actionFulfillReward",
});

function auditRewardKey(item) {
  return typeof item.detail?.item === "string" ? item.detail.item : "";
}

// A catalog reward's price is audited as an
// organization setting keyed `rewards.price.<reward key>`, which has no
// settings label, so the row named the raw key. It reads as a price change of
// a catalog reward; the reward's key stays under Technical details.
// A tier reward's price is audited the same way under
// `rewards.tier_price.<reward key>` and reads as a tier reward's price change.
const REWARD_PRICE_PREFIX = "rewards.price.";
const TIER_REWARD_PRICE_PREFIX = "rewards.tier_price.";
function auditRewardPricePrefix(item) {
  const key = auditRewardKey(item);
  if (item.action !== "organization_setting_updated" && item.action !== "organization_setting_reset") return "";
  return [REWARD_PRICE_PREFIX, TIER_REWARD_PRICE_PREFIX].find((prefix) => key.startsWith(prefix)) ?? "";
}
function auditRewardPriceKey(item) {
  const prefix = auditRewardPricePrefix(item);
  return prefix ? auditRewardKey(item).slice(prefix.length) : "";
}
function auditRewardPriceSentence(item, t, vars) {
  const tier = auditRewardPricePrefix(item) === TIER_REWARD_PRICE_PREFIX;
  const cleared = item.action === "organization_setting_reset";
  return t(`admin.action${tier ? "TierRewardPrice" : "RewardPrice"}${cleared ? "Cleared" : "Set"}`, vars);
}

function auditRewardStep(item, t) {
  const to = item.detail?.to;
  return to === "shipped" || to === "delivered" ? t(`admin.auditRewardTo.${to}`) : to || "";
}

function auditRewardSentence(item, t, vars, rewardName) {
  const sentenceKey = REWARD_SENTENCE_KEYS[item.action];
  const step = item.action === "fulfill_reward" ? { to: auditRewardStep(item, t) } : {};
  const key = auditRewardKey(item);
  const name = key ? rewardName(key) : "";
  if (name) return t(sentenceKey, { ...vars, ...step, item: name });
  return t(`${sentenceKey}Unnamed`, { ...vars, ...step });
}

function auditPhrase(item, t, chapterName, rewardName) {
  const roleSlug = item.detail?.role || "";
  const kind = AUDIT_CAMPAIGN_KINDS.includes(item.detail?.kind) ? item.detail.kind : "other";
  const chapterId = item.detail?.chapterId || "";
  const chapterLead = roleSlug === "vp" && chapterId && !item.detail?.organizationId && item.detail?.scope !== "organization";
  const vars = {
    actor: item.actorName || "",
    name: item.targetName || t("admin.auditRemovedAccount"),
    chapter: chapterId ? chapterName(chapterId) || chapterId : t("admin.auditUnknownChapter"),
    campaign: t(`admin.auditCampaign.${kind}`),
    // Chapter-role audit rows carry their target chapter. Organization and
    // legacy unscoped grants keep their existing role name. Both are
    // President now, so the chapter grant names its scope ("chapter President",
    // as "organization Admin" does; standards 2.3).
    role: chapterLead ? t("admin.auditChapterPresident") : ROLE_LABEL_KEYS[roleSlug] ? t(ROLE_LABEL_KEYS[roleSlug]) : roleSlug,
    title: item.detail?.title || item.detail?.eventId || "",
    item: item.detail?.item || "",
  };
  switch (item.action) {
    case "grant_role": return t("admin.actionGrant", vars);
    case "revoke_role": return t("admin.actionRevoke", vars);
    case "create_event": return t("admin.actionCreateEvent", vars);
    case "update_event": return t("admin.actionUpdateEvent", vars);
    // UB-EVT-06 verbs: calling off or removing an event is exactly what a
    // member asks the trail about afterwards, so none may fall through to the
    // raw action slug.
    case "cancel_event": return t("admin.actionCancelEvent", vars);
    case "restore_event": return t("admin.actionRestoreEvent", vars);
    case "delete_event": return t("admin.actionDeleteEvent", vars);
    // Lowering a member's account security is exactly the entry a reviewer
    // scans the trail for, so it must not fall through to the raw slug.
    case "reset_mfa": return t("admin.actionResetMfa", { ...vars, count: item.detail?.factorsRemoved ?? 0 });
    case "recover_signin_address": return t("admin.actionRecoverSignin", vars);
    case "recover_signin_address_failed": return t("admin.actionRecoverSigninFailed", vars);
    case "self_service_password_reset": return t("admin.actionSelfServicePasswordReset", vars);
    case "mfa_recovery_code_used": return t("admin.actionMfaRecoveryCodeUsed", vars);
    case "claim_reward":
    case "grant_reward":
    case "revoke_reward":
    case "fulfill_reward": return auditRewardSentence(item, t, vars, rewardName);
    case "set_staff_mfa_policy": return t(Object.hasOwn(item.detail || {}, "requireMemberMfa")
      ? (item.detail.requireMemberMfa ? "admin.actionSetMemberMfaOn" : "admin.actionSetMemberMfaOff")
      : item.detail?.requireStaffMfa ? "admin.actionSetStaffMfaOn" : "admin.actionSetStaffMfaOff", vars);
    case "set_compass_ai_enabled": return t(item.detail?.enabled ? "admin.actionCompassEnabled" : "admin.actionCompassPaused", vars);
    case "set_compass_ai_role_limit": return t("admin.actionCompassLimit", {
      ...vars,
      role: COMPASS_ROLE_LABEL_KEYS[roleSlug] ? t(COMPASS_ROLE_LABEL_KEYS[roleSlug]) : roleSlug,
      count: item.detail?.hourlyLimit ?? "",
    });
    case "attest_compass_ai_provider": return t(item.detail?.status === "revoked" ? "admin.actionCompassRevoked" : "admin.actionCompassAttested", vars);
    // An
    // organization setting saved or reset (get_admin_audit merges the
    // configuration audit), named by its translated label.
    // A case type added, retired or restored is audited as a
    // setting keyed case_types.<action>; it reads as what happened to a type.
    case "organization_setting_updated": return auditRewardPriceKey(item) ? auditRewardPriceSentence(item, t, vars)
      : caseTypeActivity(item.detail, t.lang) ? t(caseTypeActivity(item.detail, t.lang).key, { ...vars, ...caseTypeActivity(item.detail, t.lang).vars })
        : t("admin.actionSettingUpdated", { ...vars, item: settingLabel(item.detail, t) });
    case "organization_setting_reset": return auditRewardPriceKey(item) ? auditRewardPriceSentence(item, t, vars)
      : t("admin.actionSettingReset", { ...vars, item: settingLabel(item.detail, t) });
    // An unknown chapter reads "created a chapter", never "created chapter a
    // chapter".
    case "create_chapter": return t(chapterId ? "admin.actionCreateChapter" : "admin.actionCreateChapterUnnamed", vars);
    case "update_chapter": return t(chapterId ? "admin.actionUpdateChapter" : "admin.actionUpdateChapterUnnamed", vars);
    case "grant_chapter_membership": return t("admin.actionGrantChapterMembership", vars);
    case "revoke_chapter_membership": return t("admin.actionRevokeChapterMembership", vars);
    case "set_chapter_display_title": return t(item.detail?.title ? "admin.actionSetChapterTitle" : "admin.actionClearChapterTitle", vars);
    case "committee_updated": return t("admin.actionCommitteeUpdated", vars);
    case "access_membership_updated": return t("admin.actionAccessMembershipUpdated", vars);
    case "access_policy_updated": return t("admin.actionAccessPolicyUpdated", vars);
    case "role_capability_updated": return t("admin.actionRoleCapabilityUpdated", vars);
    case "role_scope_updated": return t("admin.actionRoleScopeUpdated", vars);
    case "grievance_identity_visibility_updated": return t("admin.actionGrievanceIdentityUpdated", vars);
    case "case_row_topic_policy_updated": return t(item.detail?.enabled === true ? "admin.actionCaseRowTopicChapterOn" : "admin.actionCaseRowTopicChapterOff", vars);
    case "case_row_topic_updated": return t(item.detail?.shown === true ? "admin.actionCaseRowTopicCaseOn" : "admin.actionCaseRowTopicCaseOff", vars);
    case "create_campaign": return t("admin.actionCreateCampaign", vars);
    case "update_campaign_draft": return t("admin.actionUpdateCampaignDraft", vars);
    case "publish_campaign": return t(item.detail?.state === "results_published" ? "admin.actionPublishPulseResults" : "admin.actionPublishCampaign", vars);
    case "close_campaign": return t("admin.actionCloseCampaign", vars);
    case "review_email_intake": return t("admin.actionReviewEmailIntake", vars);
    case "event_checkin_lockout": return t("admin.actionEventCheckinLockout", { ...vars, count: item.detail?.wrongAttempts ?? 0 });
    default: return t("admin.actionOther", vars);
  }
}

export function auditText(item, t, chapterName = (id) => id, rewardName = () => "") {
  const text = auditPhrase(item, t, chapterName, rewardName);
  // "a removed account claimed…" starts a sentence; capitalize only that.
  return !item.targetName && text.startsWith(t("admin.auditRemovedAccount"))
    ? text.charAt(0).toLocaleUpperCase() + text.slice(1)
    : text;
}

// The key of a reward row whose sentence could not name the reward, shown
// under Technical details so keyboard and screen-reader users reach it too.
export function auditUnnamedRewardKey(item, rewardName = () => "") {
  const priced = auditRewardPriceKey(item);
  if (priced) return priced;
  const key = auditRewardKey(item);
  return REWARD_SENTENCE_KEYS[item.action] && key && !rewardName(key) ? key : "";
}

function CompassGovernanceCard({ governance, api, busy, run, t }) {
  // Attestation times read on the organization's group clock with its zone.
  const { lang, regionalFormats } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const limitRangeId = useId();
  const serverLimitsKey = JSON.stringify(Object.fromEntries(
    (governance?.roleLimits || []).map((row) => [row.role, String(row.hourlyLimit)]),
  ));
  const syncedLimitsKey = useRef(serverLimitsKey);
  const [limits, setLimits] = useState(() => JSON.parse(serverLimitsKey));
  const [evidenceRef, setEvidenceRef] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [confirmZdr, setConfirmZdr] = useState(false);
  const [confirmTraining, setConfirmTraining] = useState(false);
  const [revokeReason, setRevokeReason] = useState("");

  useEffect(() => {
    // The card first paints in the same turn that the async desk read lands.
    // Initializing from that payload keeps the following passive effect from
    // overwriting a fast admin edit before Save receives the click. Later
    // reloads still replace the draft when the authoritative values change.
    if (syncedLimitsKey.current === serverLimitsKey) return;
    syncedLimitsKey.current = serverLimitsKey;
    setLimits(JSON.parse(serverLimitsKey));
  }, [serverLimitsKey]);

  // The attestation is the organization's, so its expiry is typed on the
  // organization's clock; text that clock could not read is no expiry.
  const expiryZone = useGroupEntryZone();
  const expiryClockId = useId();
  const hasExpiry = Boolean(expiryZone && expiresAt && !unresolvedTime(expiresAt));
  const canAttest = evidenceRef.trim().length > 0
    && hasExpiry
    && confirmZdr
    && confirmTraining;
  const attestBlockKey = !evidenceRef.trim() ? "admin.compassAttestNeedsEvidence"
    : !hasExpiry ? "admin.compassAttestNeedsExpiry"
      : "admin.compassAttestNeedsConfirmations";
  // A typed expiry that is no moment yet says why, not that none was chosen.
  const attestBlockText = (attestBlockKey === "admin.compassAttestNeedsExpiry" && typedTimeReason(t, lang, expiryZone, expiresAt)) || t(attestBlockKey);

  async function createAttestation(event) {
    event.preventDefault();
    if (!canAttest) return;
    const saved = await run(() => api.attestCompassAiProvider({
      evidenceRef: evidenceRef.trim(),
      expiresAt,
      confirmZeroDataRetention: true,
      confirmDisallowPromptTraining: true,
      status: "verified",
    }), "admin.compassAttested");
    if (saved) {
      setEvidenceRef("");
      setExpiresAt("");
      setConfirmZdr(false);
      setConfirmTraining(false);
    }
  }

  async function revokeAttestation(event) {
    event.preventDefault();
    if (!revokeReason.trim()) return;
    if (!window.confirm(t("admin.compassRevokeConfirm"))) return;
    const saved = await run(() => api.attestCompassAiProvider({
      evidenceRef: revokeReason.trim(),
      expiresAt: null,
      confirmZeroDataRetention: false,
      confirmDisallowPromptTraining: false,
      status: "revoked",
    }), "admin.compassRevoked");
    if (saved) setRevokeReason("");
  }

  return (
    <WorkspaceSection name="admin-compass-governance"><article id="admin-compass-governance" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><Compass size={18} /></span>
        <div className="xus-cardhead__copy">
          <h2 className="xus-cardttl">{t("admin.compassGovernanceTitle")}</h2>
          <p className="xus-cardsub">{t("admin.compassGovernanceSub")}</p>
        </div>
      </header>
      {governance === null ? (
        <SpokenMessage as="div" className="xus-cardbody xus-inline">
          <p className="xus-note">{t("admin.compassGovernanceUnavailable")}</p>
        </SpokenMessage>
      ) : (
        <>
          <div className="xus-cardbody xus-ai-status" role="status" aria-live="polite">
            <div>
              {governance.demo && <p className="xus-ai-demo">{t("admin.compassDemo")}</p>}
              <p className={`xus-ai-state ${governance.enabled ? "xus-ai-state--on" : ""}`}>
                {governance.enabled
                  ? t("admin.compassEnabled")
                  : t(governance.attestationReady ? "admin.compassPausedReady" : "admin.compassPausedUnattested")}
              </p>
              <p className="xus-note xus-note--pad">{t("admin.compassExactPolicy")}</p>
            </div>
            {/* blocked-control: the note under the button names the attestation it waits for and links to it */}
            <BusyButton
              type="button"
              className={`xus-btn ${governance.enabled ? "" : "xus-btn--go"}`}
              pending={busy} disabled={!governance.enabled && !governance.attestationReady}
              aria-describedby={!governance.enabled && !governance.attestationReady ? "compass-enable-requirement" : undefined}
              onClick={() => run(
                () => api.setCompassAiEnabled(!governance.enabled),
                governance.enabled ? "admin.compassPausedNotice" : "admin.compassEnabledNotice",
              )}
            >
              {governance.enabled ? t("admin.compassPause") : t("admin.compassEnable")}
            </BusyButton>
            {/* An unavailable Enable names the requirement it is waiting on and
                jumps to it (design audit APP-ADMIN-06). */}
            {!governance.enabled && !governance.attestationReady && (
              <p className="xus-note" id="compass-enable-requirement">
                {t("admin.compassEnableNeedsAttestation")} <a href="#compass-attestation-title">{t("admin.compassGoToAttestation")}</a>
              </p>
            )}
          </div>

          <section className="xus-cardbody xus-ai-section" aria-labelledby="compass-role-limits-title">
            <div>
              <h3 id="compass-role-limits-title" className="xus-eyebrow">{t("admin.compassLimitsTitle")}</h3>
              <p className="xus-note xus-note--pad">{t("admin.compassLimitsHelp")}</p>
              <p className="xus-note xus-note--pad" id={limitRangeId}>{t("admin.compassLimitsRange", COMPASS_HOURLY_LIMIT)}</p>
            </div>
            <div className="xus-ai-grid">
              {governance.roleLimits.filter(({ role }) => COMPASS_ROLE_LABEL_KEYS[role]).map(({ role }) => {
                const label = t(COMPASS_ROLE_LABEL_KEYS[role]);
                const value = limits[role] ?? "";
                const hourlyLimit = Number(value);
                const { min, max } = COMPASS_HOURLY_LIMIT;
                const valid = String(value).trim() !== "" && Number.isSafeInteger(hourlyLimit) && hourlyLimit >= min && hourlyLimit <= max;
                return (
                  <div className="xus-ai-limit" key={role}>
                    <label className="xus-field">
                      {t("admin.compassRoleLimit", { role: label })}
                      <input
                        className="xus-input"
                        type="number"
                        min={min}
                        max={max}
                        step="1"
                        value={value}
                        aria-describedby={limitRangeId}
                        aria-invalid={!valid || undefined}
                        onChange={(event) => setLimits((previous) => ({ ...previous, [role]: event.target.value }))}
                      />
                    </label>
                    <BusyButton
                      type="button"
                      className="xus-btn"
                      pending={busy} disabled={!valid}
                      disabledReason={t("admin.compassLimitInvalid", { ...COMPASS_HOURLY_LIMIT, role: label })}
                      onClick={() => run(() => api.setCompassAiRoleLimit(role, hourlyLimit), "admin.compassLimitSaved")}
                    >
                      {t("admin.compassSaveRoleLimit", { role: label })}
                    </BusyButton>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="xus-cardbody xus-ai-section" aria-labelledby="compass-attestation-title">
            <div>
              <h3 id="compass-attestation-title" className="xus-eyebrow">{t("admin.compassAttestationTitle")}</h3>
              <p className="xus-note xus-note--pad">{t("admin.compassAttestationHelp")}</p>
            </div>
            <form className="xus-form" onSubmit={createAttestation}>
              <label className="xus-field">{t("admin.compassEvidence")}
                <input className="xus-input" value={evidenceRef} maxLength="500" onChange={(event) => setEvidenceRef(event.target.value)} required />
              </label>
              <label className="xus-field">{t("admin.compassExpiry")}
                <GroupInstantInput className="xus-input" value={expiresAt} onChange={setExpiresAt} zone={expiryZone} noteId={expiryClockId} required />
              </label>
              <GroupClockNote id={expiryClockId} zone={expiryZone} />
              <label className="xus-ai-check">
                <input type="checkbox" checked={confirmZdr} onChange={(event) => setConfirmZdr(event.target.checked)} />
                <span>{t("admin.compassConfirmZdr")}</span>
              </label>
              <label className="xus-ai-check">
                <input type="checkbox" checked={confirmTraining} onChange={(event) => setConfirmTraining(event.target.checked)} />
                <span>{t("admin.compassConfirmTraining")}</span>
              </label>
              <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy} disabled={!canAttest} disabledReason={attestBlockText}>{t("admin.compassAttest")}</BusyButton>
            </form>
            {governance.latestAttestation?.status === "verified" && (
              <form className="xus-form xus-ai-revoke" onSubmit={revokeAttestation}>
                <label className="xus-field">{t("admin.compassRevokeReason")}
                  <input className="xus-input" value={revokeReason} maxLength="500" onChange={(event) => setRevokeReason(event.target.value)} required />
                </label>
                <BusyButton type="submit" className="xus-btn xus-btn--danger" pending={busy} disabled={!revokeReason.trim()} disabledReason={t("admin.compassRevokeNeedsReason")}>{t("admin.compassRevoke")}</BusyButton>
              </form>
            )}
          </section>

          <section className="xus-ai-log" aria-label={t("admin.compassAttestationLog")}>
            {governance.attestations.length === 0 && <p className="xus-note">{t("admin.compassAttestationEmpty")}</p>}
            {governance.attestations.map((row) => (
              <div className="xus-arow" key={row.id}>
                <p className="xus-atext">
                  {t(row.status === "verified" ? "admin.compassAttestationVerified" : "admin.compassAttestationRevoked", {
                    actor: [row.actorName, row.attestedBy].filter(Boolean).join(" · "),
                    evidence: row.evidenceRef,
                    expiry: formatGroupMoment(row.expiresAt, lang, organizationTimeZone, regionalFormats) || t("date.notSet"),
                  })}
                </p>
                <small className="xus-atime">{formatGroupMoment(row.createdAt, lang, organizationTimeZone, regionalFormats)}</small>
              </div>
            ))}
          </section>
        </>
      )}
    </article></WorkspaceSection>
  );
}

// The demo never reaches the claim review route: it gets the same permanent
// 404 not-available answer the demo host gives (api/organization-claim-review.js).
// A password reissue failure names its own class; it is never shown as the
// address-change error.
const PASSWORD_REISSUE_ERRORS = Object.freeze({
  "reissue-unavailable": "reissue-unavailable",
  "not-permitted": "reissue-not-permitted",
  "reissue-incomplete": "reissue-incomplete",
});
const RECOVERY_ERROR_KEYS = Object.freeze({
  recovery: "admin.recoveryError",
  unconfirmed: "offline.unconfirmed",
  "email-domain-blocked": "admin.emailDomainBlocked",
  "practice-only": "rpcError.sharedDemoPracticeOnly",
  "reissue-unavailable": "admin.passwordReissueBusy",
  "reissue-not-permitted": "admin.passwordReissueNotPermitted",
  "reissue-incomplete": "admin.passwordReissueIncomplete",
  "reissue-failed": "admin.passwordReissueFailed",
});

// The quick invitation or event re-read after a write never holds the form
// busy for long; past this the whole-desk reload is the refresh.
const PANEL_REREAD_DEADLINE_MS = 4_000;

// begin_mfa_reset
// refuses a self reset, so the admin's own row used to send them to "another
// admin" even when the roster listed none. It now says whether another admin
// is listed, and names the self-service way back: their recovery codes (the
// unused count, or a prompt to generate them), then who can reset it if those
// fail. A founder locked
// out alone is not recovered, not even by support, so a sole admin is told to
// keep their codes and add a second administrator instead of to email support.
// `recovery` is the caller's get_mfa_recovery_code_status answer, or null
// while it is unknown; whether recovery codes are on is read live at render. Nothing here lets an admin reset their own factor.
// The chip sits with the row's actions; the note sits under the name, where
// long text wraps.
function SelfMfaRecoveryNote({ t, otherAdmin, twoStepOn, recovery, enrollmentEnabled, securityOffered = true }) {
  if (!twoStepOn) return null;
  const none = recovery?.unusedCount === 0;
  const key = recovery?.unusedCount > 0 ? "admin.selfRecoveryCount"
    : none && enrollmentEnabled ? "admin.selfRecoveryNone"
      : none ? "admin.selfRecoveryOff" : "admin.selfRecoveryUnknown";
  return <span className="xus-note" role={none && !otherAdmin ? "note" : undefined} data-self-mfa-recovery="">
    {t(key, { count: recovery?.unusedCount ?? 0 })} {t(otherAdmin ? "admin.selfRecoveryOtherAdmin" : "admin.selfRecoverySoleAdmin")}
    {/* Only where Settings offers Security; the shared demo
        persona's Settings has none, so the link would land on its overview. */}
    {none && enrollmentEnabled && securityOffered && <> <a className="xus-btn xus-btn--wrap admin-self-recovery__action" href="/m/settings/security">{t("admin.selfRecoveryGenerate")}</a></>}
  </span>;
}

function AdminDemoUnavailable({ id, title, reason }) {
  const { t } = useLang();
  const headingId = useId();
  return <article id={id} className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1" aria-labelledby={headingId}>
    <div className="xus-cardbody">
      <WorkspaceCardTitle outline className="xus-cardttl" id={headingId}>{title}</WorkspaceCardTitle>
      <p role="status">{reason}</p>
      {/* The way back names the page as the rail does (an
          organization may rename it) and reads as a button, not body text. */}
      <DeskPageLink path="/m/admin" className="xus-btn">{t("admin.backTo", { page: t("admin.title") })}</DeskPageLink>
    </div>
  </article>;
}

// A desk belongs to one signed-in person in one organization and chapter. A
// scope change (new session, organization, rail or chapter-card switch) mounts
// a fresh desk, so nothing read for the old scope, and no draft, confirmation
// or busy state from it, stays on screen or actionable while the new scope
// loads, after it fails, or while Try again retries it. The old desk's pending
// read is retired by useDesk's unmount guard.
export function AdminView(props) {
  const { t } = useLang();
  const section = useWorkspace()?.section;
  const theme = useContext(WorkspaceThemeContext);
  // Job health takes the the workspace layout tool header like the other
  // Admin pages, so its one title is the page hero and its card keeps a card head.
  const fernTool = usesFernLayout(theme) && section
    && !["overview", "admin-automation-control"].includes(section) ? section : undefined;
  const member = props.data?.member;
  const scope = `${member?.id ?? ""}:${member?.organizationId ?? ""}:${member?.chapterId ?? ""}`;
  const scopeFocus = useRef(null);
  if (props.chapterTransition) return <div className="screen xus-plane" data-fern-admin-tool={fernTool}>
    <div className="xus-body">
      {props.chapterTransition === "error" ? <EmptyState>
        <p role="alert">{t("admin.chapterRefreshFailed")}</p>
        <button type="button" className="xus-btn admin-panel-retry" onClick={props.onRetryChapter}>{t("app.tryAgain")}</button>
      </EmptyState> : <p className="empty-state" role="status">{t("admin.loading")}</p>}
    </div>
  </div>;
  return <AdminDesk key={scope} {...props} evidenceScope={scope} scopeFocus={scopeFocus} fernTool={fernTool} />;
}

// Ledger 423 (slice 10 review): the admin desks shown now, by member and
// organization. A setup create that settles after its own desk unmounted (a
// hat or view switch, then back) refreshes the desk now shown for the same
// member and organization; the app's setup guard fences the rest.
const shownDesks = new Map();
function reloadShownDesks(owner) {
  for (const load of shownDesks.get(owner) || []) void load();
}

function AdminUnitsNotice({ phase, empty, onRetry, canOpenOrganization }) {
  const { t } = useLang();
  const message = phase === "loading" ? "access.unitsLoading"
    : phase === "failed" ? "access.unitsLoadFailed"
    : empty ? (canOpenOrganization ? "access.unitsEmpty" : "access.unitsAskAdmin") : null;
  return <div>
    <div aria-live="polite" aria-atomic="true">{message && <p className="xus-note">{t(message)}</p>}</div>
    {phase === "failed" && onRetry && <Button size="small" variant="secondary" onClick={onRetry}>{t("app.tryAgain")}</Button>}
    {phase === "ready" && empty && canOpenOrganization &&
      <DeskPageLink path="/m/admin/organization">{t("access.openOrganization")}</DeskPageLink>}
  </div>;
}

// An opener hands focus to its inline confirmation and gets it back
// when the confirmation closes without acting, unless focus already went
// elsewhere. The opener stays pressable while the confirmation is open (a
// second press keeps what was typed), so it never blocks without a reason. A
// row that the action removed has no opener left to focus.
function useOpenerFocusReturn(openKey) {
  const opener = useRef(null);
  useEffect(() => {
    if (openKey != null) return;
    const node = opener.current;
    opener.current = null;
    const active = node?.ownerDocument.activeElement;
    if (node?.isConnected && !node.disabled && (!active || active === node.ownerDocument.body)) node.focus();
  }, [openKey]);
  return opener;
}

function AdminDesk({ securityOffered = true, scopeFocus, evidenceScope, fernTool, data, api, demo = false, sampleLive = false, railChapter = null, onNotice: publishNotice, onProfile, onAssistant, operationsHealth = null, automationControl = null, memberOperationsActor = null, memberOperationsClient = null, memberOperationsSession = null, memberOperationsDemo = false, peopleSetupApi = null, renderConnectedEventActions = null, issueSignals = null, setupCompletionGuard = undefined, homeLayoutApi = null, onLastingNotice = undefined }) {
  const workspace = useWorkspace();
  const pageTitle = useWorkspaceTitle(null);
  const fernHome = useFernStaffHome();
  const organizationName = useKnownOrganizationName();
  const { t, lang, regionalFormats } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const groupZones = useGroupTimeZones()?.zones;
  const organizationGroups = useMemo(
    () => createOrganizationGroupApi(memberOperationsClient, data.member?.organizationId, data.member?.id),
    [memberOperationsClient, data.member?.organizationId, data.member?.id],
  );
  // A chapter's own Admin has no Organization groups card; the officers' group list serves them.
  const chapterGroups = useMemo(() => createChapterAccessApi(memberOperationsClient), [memberOperationsClient]);
  const chapterGroupPeople = useMemo(() => chapterGroups?.groupPeople(data.member?.organizationId, "admin") ?? null, [chapterGroups, data.member?.organizationId]);
  const resolvedPeopleSetupApi = useMemo(
    () => peopleSetupApi ?? (!demo && memberOperationsClient ? createOrganizerPeopleSetupApi(memberOperationsClient) : null),
    [peopleSetupApi, demo, memberOperationsClient],
  );
  const { desk, error, pending: deskPending, load: readDesk, patch: patchDesk } = useDesk(api, "app.loadFailed", workspace?.section);
  const { gaps: caseReaderGaps, checking: checkingCaseReaders } = useCaseReaderGaps(!workspace?.section || workspace.section === "overview" ? api?.loadCaseReaderGaps : null, desk);
  // Focus inside a section that a scope change unmounts (a chapter switch
  // button, say) returns to that section once the new scope's desk is shown.
  const rootRef = useRef(null);
  const lastFocusedSection = useRef(null);
  const activeScope = useRef(true);
  // Synchronous write locks: a second activation is refused before React
  // commits the busy state that marks the controls unavailable.
  const busyWriteRef = useRef(new Set());
  const load = useCallback(() => activeScope.current ? readDesk() : Promise.resolve(), [readDesk]);
  const deskOwner = JSON.stringify([data.member?.id, data.member?.organizationId]);
  useEffect(() => {
    const loads = shownDesks.get(deskOwner) || new Set();
    loads.add(load);
    shownDesks.set(deskOwner, loads);
    return () => {
      loads.delete(load);
      if (loads.size === 0 && shownDesks.get(deskOwner) === loads) shownDesks.delete(deskOwner);
    };
  }, [deskOwner, load]);
  const reloadSetupDesk = useCallback(() => reloadShownDesks(deskOwner), [deskOwner]);
  const onNotice = useCallback((notice) => { if (activeScope.current) publishNotice(notice); }, [publishNotice]);
  // The setup page's completion notice is fenced by the app's
  // member and organization scope (setupCompletionGuard), which outlives this
  // desk, so it reaches the app's notice directly after a hat or view switch.
  // Its reload refreshes the desk shown now for this member and organization
  // (reloadShownDesks), not this desk once it has gone.
  useLayoutEffect(() => {
    activeScope.current = true;
    const root = rootRef.current;
    return () => {
      activeScope.current = false;
      const active = document.activeElement;
      if (!active || active === document.body || root?.contains(active)) {
        scopeFocus.current = lastFocusedSection.current;
      }
    };
  }, [scopeFocus]);
  useEffect(() => {
    if (!desk || !scopeFocus.current) return;
    const sectionId = scopeFocus.current;
    scopeFocus.current = null;
    if (!document.activeElement || document.activeElement === document.body) document.getElementById(sectionId)?.focus();
  }, [desk, scopeFocus]);
  const canManageOrganizationRoles = Array.isArray(data.member?.organizationRoles)
    && data.member.organizationRoles.includes("admin");
  const [busy, setBusy] = useState(false);
  const [visibleRows, setVisibleRows] = useState({ invitations: 6, mfa: 6, rewards: 6, governance: 6, audit: 6, reviews: 6 });
  const requestedInvitationStatus = workspace?.section === "admin-invitations"
    ? new URLSearchParams(window.location.search).get("invitationStatus")
    : null;
  const invitationStatus = requestedInvitationStatus === "delivery_failed" || requestedInvitationStatus === "pending"
    ? requestedInvitationStatus
    : null;
  useLayoutEffect(() => {
    if (!invitationStatus) return;
    setVisibleRows((current) => current.invitations === 6 ? current : { ...current, invitations: 6 });
  }, [invitationStatus]);
  const revealMore = (key) => setVisibleRows((current) => ({ ...current, [key]: current[key] + 6 }));
  const [query, setQuery] = useDeviceParityState("admin.memberQuery", "");
  const [searchFailure, setSearchFailure] = useState(null);
  const [results, setResults] = useDeviceParityState("admin.memberResults", null);
  // Starts empty on every visit: a remembered role would be given by the next
  // press on Grant.
  const [roleToGrant, setRoleToGrant] = useState("");
  const [askingGrant, setAskingGrant] = useState(null);
  const [stewardGrantScope, setStewardGrantScope] = useState({ chapterId: "", unitId: "" });
  const [confirmingMfa, setConfirmingMfa] = useState(null);
  const [confirmingRole, setConfirmingRole] = useState(null);
  // The last grant's outcome, kept on the access card until the next grant: a
  // toast alone left an admin unsure whether the grant stuck. It names a
  // member, so like invitation drafts it stays out of companion parity.
  const [grantResult, setGrantResult] = useState(null);
  const searchMinimum = t("admin.searchMinimum", { min: MEMBER_SEARCH_MIN_LENGTH });
  const [governanceDrafts, setGovernanceDrafts] = useDeviceParityState("admin.governanceDrafts", {});
  // Tooling ledger 813: a saved outcome shows on its row at once. The desk
  // read after a save is not awaited, so until it brings the new status (or
  // if it fails) the row shows what the server just confirmed, not the status
  // from before the save.
  const [governanceSaved, setGovernanceSaved] = useState({});
  // Invitation drafts contain member identity data, so unlike disclosure and
  // filter state they deliberately stay in this document instead of being
  // mirrored into the companion-phone parity channel.
  const [invitationForm, setInvitationForm] = useState({ fullName: "", email: "", chapterId: "", unitId: "", initialRole: "", locale: lang, formerMember: false });
  // Units
  // and worksites the invite form offers for its chapter; the Units card
  // replaces them after every change it saves.
  // A slow picker read can add new choices after a partial save, but
  // cannot replace rows a later save produced or undo an archive.
  const [lastChapterUnits, setChapterUnitsState] = useState(null);
  const chapterUnits = lastChapterUnits ?? [];
  const stewardGrantUnits = unitsForChapter(chapterUnits, stewardGrantScope.chapterId);
  const stewardGrantUnit = stewardGrantUnits.find((unit) => unit.id === stewardGrantScope.unitId);
  const noStewardUnits = stewardGrantScope.chapterId ? stewardGrantUnits.length === 0 : chapterUnits.length === 0;
  const [unitsRead, setUnitsRead] = useState("loading");
  const [unitsAttempt, setUnitsAttempt] = useState(0);
  const unitsPublished = useRef(0);
  const unitsReplaced = useRef(0);
  const setChapterUnits = useCallback((rows, { partial = false } = {}) => {
    unitsPublished.current += 1;
    setChapterUnitsState(rows);
    // A partial change supersedes old rows, not a picker's load status.
    // A full list also supersedes the outstanding read and its errors.
    if (!partial) {
      unitsReplaced.current += 1;
      setUnitsRead("ready");
    }
  }, []);
  const unitList = useDeskUnitList(evidenceScope, setChapterUnits);
  const unitsPhase = api.listChapterUnits ? unitsRead : "failed";
  const retryUnits = api.listChapterUnits ? () => setUnitsAttempt((attempt) => attempt + 1) : null;
  const invitationPage = !workspace || workspace.section === "admin-invitations";
  const accessPage = !workspace || workspace.section === "admin-access";
  useEffect(() => {
    // The organization page's Units card owns its read; only invitations
    // need this separate list. Hidden cards must not repeat it on overview.
    if ((!invitationPage && !accessPage) || !api.listChapterUnits) return undefined;
    let live = true;
    const before = unitsPublished.current;
    const replaced = unitsReplaced.current;
    const through = unitList.next;
    setUnitsRead("loading");
    const read = Promise.resolve().then(() => api.listChapterUnits());
    void withLoadDeadline(read).then((rows) => {
      if (!live || unitsReplaced.current !== replaced) return;
      if (unitsPublished.current === before) {
        unitList.read(rows, through);
        setChapterUnitsState(rows);
      } else {
        setChapterUnitsState(unitList.addNewChoices(rows));
      }
      setUnitsRead("ready");
    }).catch(() => {
      if (!live || unitsReplaced.current !== replaced) return;
      setUnitsRead("failed");
    });
    return () => { live = false; };
  }, [api, invitationPage, accessPage, unitsAttempt, unitList]);
  const [invitationBusy, setInvitationBusy] = useState(null);
  const [invitationError, setInvitationError] = useState(null);
  const [invitationSuccess, setInvitationSuccess] = useState(false);
  const [confirmingInvitation, setConfirmingInvitation] = useState(null);
  // Recovery drafts are identity data and stay local to this render. They are
  // deliberately excluded from companion-device parity and browser storage.
  const [recoveryQuery, setRecoveryQuery] = useState("");
  const [recoveryResults, setRecoveryResults] = useState(null);
  const [recoveryTarget, setRecoveryTarget] = useState(null);
  const [recoveryForm, setRecoveryForm] = useState({ newEmail: "", reason: "lost_inbox", identityVerified: false });
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryConfirming, setRecoveryConfirming] = useState(false);
  const [recoveryError, setRecoveryError] = useState(null);
  const [recoverySuccess, setRecoverySuccess] = useState(null);

  // notice is an i18n key, or a function of the RPC result so no-op writes
  // (granted:false / revoked:false / updated:false) toast honestly.
  async function run(work, notice, onRefusal = null) {
    // Every admin write funnels through here, so one guard covers the event
    // create/edit submits and the grant/revoke/reset-MFA buttons alike.
    if (!activeScope.current || busy) return false;
    const outcome = await runBusyWrite(busyWriteRef, "admin", async () => {
      setBusy(true);
      try {
        const result = await work();
        if (!activeScope.current) return false;
        onNotice(t(typeof notice === "function" ? notice(result) : notice));
        load();
        return result ?? true;
      } catch (err) {
        if (activeScope.current && !onRefusal?.(err)) onNotice(t(adminWriteRefusalKey(err)));
        return false;
      } finally {
        if (activeScope.current) setBusy(false);
      }
    });
    return outcome ?? false;
  }

  async function search(event) {
    event.preventDefault();
    if (busy) return;
    if (query.trim().length < MEMBER_SEARCH_MIN_LENGTH) return event.currentTarget.querySelector('button[type="submit"]')?.click();
    setSearchFailure(null);
    try {
      const rows = await api.searchMembers(query);
      if (activeScope.current) setResults(rows);
    } catch (err) {
      if (activeScope.current) setSearchFailure(memberSearchRefusalKey(err));
    }
  }

  // The signed-in admin's own id. Used only to HIDE the reset control on their
  // own row: the endpoint and begin_mfa_reset each refuse a self-target on
  // their own, so this is presentation, not the guard.
  const selfUserId = data.member?.id || null;
  const offerApproval = useApprovalOffer();
  const approvalsEnabled = useApprovalsEnabled();
  // Somebody who is a Steward already is given a unit, not the role.
  const assigningUnit = Boolean(askingGrant?.unit) && (askingGrant.person.roles || []).includes("steward");
  const isSelf = (person) => Boolean(selfUserId) && person?.userId === selfUserId;
  const [selfRecovery, setSelfRecovery] = useState(null);
  useEffect(() => {
    if (typeof api.loadMfaRecoveryStatus !== "function") return undefined;
    let live = true;
    api.loadMfaRecoveryStatus().then((status) => { if (live) setSelfRecovery(status); }, () => { if (live) setSelfRecovery(null); });
    return () => { live = false; };
  }, [api]);

  // Resetting a member's second factor shares the desk's `busy`, so it takes
  // the same "admin" lock as every other desk write, released where
  // busy clears.
  function resetMfa(person) {
    return runBusyWrite(busyWriteRef, "admin", (unlock) => resetMfaNow(person, unlock));
  }

  async function resetMfaNow(person, unlock) {
    if (isSelf(person) || !api.resetMfa) return;
    // Reports what actually happened. A member with no factors enrolled is a
    // removed:0 result, and saying "second factor removed" there would tell an
    // admin they fixed a lockout they did not fix. Whether the member was told
    // is reported too, because when the notice did not land the admin is the
    // one who has to reach them.
    setBusy(true);
    try {
      const result = await api.resetMfa(person.userId);
      if (!activeScope.current) return;
      onNotice(t(result?.audited === false ? "admin.mfaResetAuditGap"
        : result?.notified !== true ? "admin.mfaResetUnnotified"
          : result?.removed ? "admin.mfaResetNotified" : "admin.mfaResetNone"));
      setConfirmingMfa(null);
      load();
    } catch (error) {
      if (!activeScope.current) return;
      if (offerApproval(error, { kind: "reset_admin_mfa", targetUserId: person.userId, targetName: memberActionName(person, t) })) {
        setConfirmingMfa(null);
        return;
      }
      onNotice(t(error.code === "partial-reset" ? "admin.mfaResetPartial"
        : error.code === "not-permitted" ? "admin.mfaResetDenied" : failedSaveKey(error, "admin.mfaResetFailed"), error));
    } finally { unlock(); if (activeScope.current) setBusy(false); }
  }

  // Preservation orders (legal holds). Loaded separately from the desk so a
  // failed read degrades to an explicit "could not load" line on its own card.
  const [legalHolds, setLegalHolds] = useState({ rows: [], loading: Boolean(api.listLegalHolds), error: !api.listLegalHolds });
  const [holdQuery, setHoldQuery] = useState("");
  const [holdConversations, setHoldConversations] = useState(null);
  const [holdSearchBusy, setHoldSearchBusy] = useState(false);
  const [holdSearchError, setHoldSearchError] = useState(false);
  const [selectedHoldConversation, setSelectedHoldConversation] = useState(null);
  async function searchHoldConversations(event, cursor = null) {
    event?.preventDefault();
    if (holdSearchBusy || !api.loadHoldConversations) return;
    await runBusyWrite(busyWriteRef, "holdSearch", async () => {
      setHoldSearchBusy(true);
      setHoldSearchError(false);
      try {
        // The typed search, then each stored system title whose label in the
        // reader's language was typed, in the server's order (holdConversationSearch.js).
        const page = await loadHoldSearchPage(api.loadHoldConversations, cursor ?? holdSearchStart(holdQuery, t));
        if (activeScope.current) {
          // A later page with nothing new is never a bare "No matches".
          // At the end it keeps the last rows and says so; with more to come it
          // says the results were already listed and keeps "Next".
          if (cursor && !page.failed && page.rows.length === 0) {
            setHoldConversations((previous) => (page.nextCursor
              ? { rows: [], nextCursor: page.nextCursor, note: "repeated" }
              : { rows: previous?.rows ?? [], nextCursor: null, note: "end" }));
          } else setHoldConversations({ rows: page.rows, nextCursor: page.nextCursor });
          setHoldSearchError(page.failed);
        }
      } catch { if (activeScope.current) setHoldSearchError(true); }
      finally { if (activeScope.current) setHoldSearchBusy(false); }
    });
  }
  const [confirmingHold, setConfirmingHold] = useState(null);
  const holdOpener = useOpenerFocusReturn(confirmingHold);
  const legalHoldGeneration = useRef(0);
  const loadLegalHolds = useCallback(async () => {
    if (!api.listLegalHolds) return;
    const generation = ++legalHoldGeneration.current;
    setLegalHolds((prev) => ({ ...prev, loading: true, error: false }));
    try {
      const rows = await api.listLegalHolds();
      if (generation === legalHoldGeneration.current) setLegalHolds({ rows: Array.isArray(rows) ? rows : [], loading: false, error: false });
    } catch {
      if (generation === legalHoldGeneration.current) setLegalHolds({ rows: [], loading: false, error: true });
    }
  }, [api]);
  useEffect(() => {
    loadLegalHolds();
    return () => { legalHoldGeneration.current += 1; };
  }, [loadLegalHolds]);

  async function releaseLegalHold(hold) {
    setConfirmingHold(null);
    await run(
      () => api.releaseLegalHold(hold.conversationId),
      (r) => (r?.released === false ? "admin.legalHoldReleaseNoop" : "admin.legalHoldReleased"),
    );
    // Read again whatever the answer was: a lost reply sends the reader here.
    if (activeScope.current) await loadLegalHolds();
  }

  async function grant({ person, role, unit: scope }) {
    let failure = null;
    setGrantResult(null);
    const result = await run(
      async () => {
        try {
          return role === "steward"
            ? await api.grantRole(person.userId, role, { chapterId: scope.chapterId, unitId: scope.id })
            : await api.grantRole(person.userId, role);
        } catch (err) {
          failure = err;
          throw err;
        }
      },
      (r) => (r?.granted === false ? "admin.grantNoop" : "admin.roleGranted"),
      (err) => {
        if (role !== "admin" || !offerApproval(err, {
          kind: "grant_organization_admin", targetUserId: person.userId, targetName: memberActionName(person, t),
        })) return false;
        failure = null;
        return true;
      },
    );
    if (!activeScope.current) return;
    if (failure) {
      // A key, never error.message: the note outlives the toast, so raw
      // English server text would sit on a Spanish screen.
      setGrantResult({ userId: person.userId, name: memberActionName(person, t), shortName: person.fullName, detail: memberIdentityDetail(person, t), role, outcome: saveMayHaveLanded(failure) ? "grantUnconfirmed" : "failed", reasonKey: adminWriteRefusalKey(failure) });
    } else if (result) {
      setGrantResult({ userId: person.userId, name: memberActionName(person, t), shortName: person.fullName, detail: memberIdentityDetail(person, t), role, outcome: result.granted === false ? "noop" : "done" });
    }
    if (result && result.granted !== false) {
      // Functional update: a search submitted while the grant was in flight
      // must not be clobbered by the list captured at click time.
      setResults((prev) => prev && prev.map((row) => (row.userId === person.userId && !row.roles.includes(role)
        ? { ...row, roles: [...row.roles, role].sort() }
        : row)));
    }
  }

  // A removal leaves the same in-place note as a grant: a founder stepping
  // back needs to see that their Admin role is gone, or why it is not. It also
  // replaces a "now holds" note that a removal would make false.
  async function removeReviewedRole(fingerprint) {
    if (!reviewTarget || !fingerprint || !activeScope.current) return false;
    const role = confirmingRole.role;
    let failure;
    const result = await run(
      () => api.directoryRoles.removeRosterRole(reviewTarget.userId, role, fingerprint, data.member.organizationId),
      "admin.roleRevoked", (err) => { failure = err; return true; },
    );
    if (failure) throw failure;
    if (result && activeScope.current) {
      // A chapter grant may still supply the same chip. Discard the old
      // search result rather than treating that grant as removed too.
      setResults(null);
      setGrantResult({ userId: reviewTarget.userId, name: rosterName(reviewTarget), role, outcome: "organizationRemoved" });
      return true;
    }
    return false;
  }

  async function revoke(person, role) {
    if (requiresRosterPreview(role)) return;
    let failure = null;
    const result = await run(async () => {
      try {
        return await api.revokeRole(person.userId, role);
      } catch (err) {
        failure = err;
        throw err;
      }
    }, (r) => (r?.revoked === false ? "admin.revokeNoop" : "admin.roleRevoked"));
    if (!activeScope.current) return;
    if (failure) {
      setGrantResult({ userId: person.userId, name: memberActionName(person, t), shortName: person.fullName, detail: memberIdentityDetail(person, t), role, outcome: saveMayHaveLanded(failure) ? "removeUnconfirmed" : "removeFailed", reasonKey: adminWriteRefusalKey(failure) });
    } else if (result && result.revoked !== false) {
      setGrantResult({ userId: person.userId, name: memberActionName(person, t), shortName: person.fullName, detail: memberIdentityDetail(person, t), role, outcome: "removed" });
      // Mirror of grant(): the search rows under the note must not still
      // show the removed role.
      setResults((prev) => prev && prev.map((row) => (row.userId === person.userId
        ? { ...row, roles: row.roles.filter((held) => held !== role) }
        : row)));
    }
  }





  async function submitGovernance(event, requestId) {
    event.preventDefault();
    const draft = liveGovernanceDraft(governanceDrafts, governance.find((row) => row.id === requestId));
    if (!draft || !GOVERNANCE_OUTCOMES.includes(draft.status) || !draft.response?.trim()) return;
    const ok = await run(
      () => api.closeGovernance(requestId, draft.status, draft.response.trim()),
      "admin.governanceSaved",
    );
    // A saved request goes back to its own status: read-only when the
    // outcome closed it, the select on that status when it stays open.
    if (activeScope.current && ok) {
      setGovernanceSaved((current) => ({ ...current, [requestId]: { from: draft.from, status: draft.status, response: draft.response.trim() } }));
      setGovernanceDrafts((current) => dropGovernanceDraft(current, requestId));
    }
  }

  function dropGovernanceDraft(current, requestId) {
    const next = { ...current };
    delete next[requestId];
    return next;
  }

  // The invitation and event lists re-read on their own after a write, so the
  // row shows (or changes) as soon as the server has it instead of after every
  // other admin panel reloads. The whole-desk reload still follows. A failed
  // or absent quick read leaves that reload as the only refresh. Each panel
  // numbers its reads: only the newest action's read may patch the desk, so a
  // resend's slow read never lands over the revoke that followed it (the
  // whole-desk reload has the same guard inside useDesk).
  const panelReads = useRef({ invitations: 0, events: 0 });
  const rereadPanel = useCallback(async (panel, read, usable) => {
    const ticket = ++panelReads.current[panel];
    const reread = read
      ? withLoadDeadline(Promise.resolve().then(read), PANEL_REREAD_DEADLINE_MS).catch(() => null) // swallow-ok: the whole-desk reload below follows and says what failed
      : Promise.resolve(null);
    const full = load();
    const value = await reread;
    if (!usable(value) || ticket !== panelReads.current[panel] || !activeScope.current) return { full, value: null };
    patchDesk((current) => ({ ...current, [panel]: value }));
    return { full, value };
  }, [load, patchDesk]);

  async function refreshInvitations() {
    const { value } = await rereadPanel("invitations", api.loadInvitations ? () => api.loadInvitations() : null, Boolean);
    return value;
  }

  // The same quick re-read for the event list after any event write.
  const reloadEvents = useCallback(async () => {
    const { full } = await rereadPanel("events", api.loadEvents ? () => api.loadEvents() : null, Array.isArray);
    return full;
  }, [api, rereadPanel]);

  // Create, resend and revoke share one lock: one invitation write at a time.
  function submitInvitation(event) {
    event.preventDefault();
    // SAMPLE's invitation endpoint answers 404 so it never mails anyone.
    if (sampleLive) return undefined;
    return runBusyWrite(busyWriteRef, "invitation", () => sendInvitation(event), event);
  }

  function showInvitationFailure(error, chapterId, kind) {
    const key = kind === "revoke" ? invitationRevokeErrorKey(error) : invitationErrorKey(error);
    const chapters = desk?.invitations?.chapters ?? [];
    const chapter = chapters.find((item) => item.id === chapterId) ?? desk?.invitations?.chapter;
    const rateLimited = key === "admin.invitationLimit" || key === "admin.invitationRevokeLimited";
    setInvitationError({ key, timeZone: groupTimeZone(chapter), retryAt: rateLimited ? error.retryAt : null });
  }

  async function sendInvitation(event) {
    event.preventDefault();
    if (invitationBusy || !desk?.invitations?.chapter) return;
    const chapterId = invitationTargetChapterId(desk.invitations, invitationForm.chapterId);
    const email = invitationForm.email.trim();
    const listedBefore = new Set((desk.invitations.items ?? []).map((item) => item.id));
    setInvitationBusy("create");
    setInvitationError(null);
    setInvitationSuccess(false);
    let fields;
    try {
      if (!invitationForm.formerMember && invitationForm.initialRole === "steward"
          && !invitationUnitsFor(desk.invitations, invitationForm.chapterId, chapterUnits).some((unit) => unit.id === invitationForm.unitId)) throw new Error("unit-required");
      fields = {
        fullName: invitationForm.fullName.trim(),
        email,
        chapterId,
        // A role the selected chapter cannot take (President where this admin
        // only presides) is never sent.
        initialRole: invitationForm.formerMember || !invitableRolesFor(desk?.invitations, invitationForm.chapterId).includes(invitationForm.initialRole)
          ? null
          : (invitationForm.initialRole || null),
        locale: invitationForm.locale,
        formerMember: invitationForm.formerMember,
        // Only a unit of the chapter actually sent, and never for a former member.
        ...(!invitationForm.formerMember && invitationUnitsFor(desk?.invitations, invitationForm.chapterId, chapterUnits).some((unit) => unit.id === invitationForm.unitId)
          ? { unitId: invitationForm.unitId } : {}),
      };
      await api.inviteMember(fields);
      if (!activeScope.current) return;
      setInvitationForm((current) => ({ ...current, fullName: "", email: "", unitId: "", initialRole: "", formerMember: false }));
      // The server answers the same for every address, so the generic line
      // stays unless the authorized list now shows a new pending row for this
      // address: that row is already visible to this admin, so naming it
      // reveals nothing the list does not.
      const invitations = await refreshInvitations();
      if (!activeScope.current) return;
      const normalized = email.toLowerCase();
      const sent = (invitations?.items ?? []).some((item) => !listedBefore.has(item.id)
        && item.status === "pending" && String(item.normalizedEmail ?? "").toLowerCase() === normalized);
      const confirmation = sent ? t("admin.invitationSent", { email: normalized }) : t("admin.invitationAccepted");
      setInvitationSuccess(confirmation);
      onNotice(confirmation);
    } catch (error) {
      // Provider, duplicate, and identity state never appear in operator copy.
      // The endpoint's successful shape is already uniform; only the failure
      // class (worth retrying or not) is read, never the raw error.
      if (!activeScope.current) return;
      if (fields?.initialRole === "admin" && offerApproval(error, {
        kind: "invite_admin", chapterId, inviteEmail: email, inviteName: fields.fullName,
        chapterName: desk.invitations.chapters?.find(item => item.id === chapterId)?.name
          || (chapterId === desk.invitations.chapter.id && desk.invitations.chapter.name),
        unitName: chapterUnits.find(item => item.id === fields.unitId)?.name,
        details: { email, fullName: fields.fullName, locale: fields.locale, unitId: fields.unitId },
      })) return;
      showInvitationFailure(error, chapterId);
    } finally {
      if (activeScope.current) setInvitationBusy(null);
    }
  }

  function mutateInvitation(kind, invitation) {
    return runBusyWrite(busyWriteRef, "invitation", () => changeInvitation(kind, invitation));
  }

  async function changeInvitation(kind, invitation) {
    if (invitationBusy) return;
    setInvitationBusy(`${kind}:${invitation.id}`);
    setInvitationError(null);
    setInvitationSuccess(false);
    setConfirmingInvitation(null);
    try {
      if (kind === "resend") await api.resendInvitation(invitation.id);
      else await api.revokeInvitation(invitation.id);
      if (!activeScope.current) return;
      if (kind === "revoke") {
        // The endpoint also accepts requests that did not change a row.
        const refreshed = await refreshInvitations();
        if (!activeScope.current) return;
        if (!Array.isArray(refreshed?.items) || !refreshed.items.some((item) => item.id === invitation.id && item.status === "revoked")) {
          showInvitationFailure(null, invitation.chapterId, kind);
          return;
        }
      }
      // The server answers the same when it sent nothing (the person has
      // accepted, or the row was replaced), so "was sent" is said only once the
      // list shows a new open invitation for this address.
      const confirmation = t(kind === "resend" ? "admin.invitationAccepted" : "admin.invitationRevoked");
      setInvitationSuccess(confirmation);
      onNotice(confirmation);
      if (kind === "resend") void refreshInvitations().then((refreshed) => {
        const sent = activeScope.current && refreshed?.items?.some((item) => item.status === "pending" && item.normalizedEmail === invitation.normalizedEmail
          && !invitations.some((before) => before.id === item.id));
        if (sent) setInvitationSuccess((shown) => shown === confirmation ? t("admin.invitationResent", { name: invitationName(invitation, t) }) : shown);
      });
    } catch (error) {
      if (activeScope.current) showInvitationFailure(error, invitation.chapterId, kind);
      // A failed send has already replaced this row: the next press must meet the new one.
      if (kind === "resend") void refreshInvitations();
    } finally {
      if (activeScope.current) setInvitationBusy(null);
    }
  }

  async function searchRecovery(event) {
    event.preventDefault();
    if (recoveryBusy) return;
    if (recoveryQuery.trim().length < MEMBER_SEARCH_MIN_LENGTH) return event.currentTarget.querySelector('button[type="submit"]')?.click();
    setRecoveryError(null);
    setRecoverySuccess(null);
    try {
      const rows = await api.searchRecoveryMembers(recoveryQuery);
      if (activeScope.current) setRecoveryResults(rows);
    } catch {
      if (!activeScope.current) return;
      setRecoveryResults(null);
      setRecoveryError("recovery");
    }
  }

  function reviewRecovery(event) {
    event.preventDefault();
    if (!recoveryTarget || !recoveryForm.newEmail.trim() || !recoveryForm.identityVerified) return;
    setRecoveryError(null);
    setRecoverySuccess(null);
    setRecoveryConfirming(true);
  }

  // The address recovery and the password reissue share `recoveryBusy`, so
  // they share one lock, released where it clears. Their controls are
  // pending while it runs, so the lock alone refuses a second press.
  function submitRecovery() {
    return runBusyWrite(busyWriteRef, "recovery", (unlock) => submitRecoveryNow(unlock));
  }

  async function submitRecoveryNow(unlock) {
    if (!recoveryTarget || !recoveryForm.identityVerified) return;
    setRecoveryBusy(true);
    setRecoveryError(null);
    setRecoverySuccess(null);
    try {
      await api.recoverSigninAddress({
        userId: recoveryTarget.userId,
        newEmail: recoveryForm.newEmail.trim(),
        reason: recoveryForm.reason,
        identityVerified: true,
      });
      if (!activeScope.current) return;
      setRecoveryQuery("");
      setRecoveryResults(null);
      setRecoveryTarget(null);
      setRecoveryForm({ newEmail: "", reason: "lost_inbox", identityVerified: false });
      setRecoveryConfirming(false);
      setRecoverySuccess("address");
      onNotice(t("admin.recoveryNotice"));
      load();
    } catch (error) {
      if (!activeScope.current) return;
      setRecoveryConfirming(false);
      setRecoveryError(["email-domain-blocked", "practice-only"].includes(error?.code) ? error.code : saveMayHaveLanded(error) ? "unconfirmed" : "recovery");
    } finally {
      unlock();
      if (activeScope.current) setRecoveryBusy(false);
    }
  }

  function submitPasswordReissue() {
    return runBusyWrite(busyWriteRef, "recovery", (unlock) => submitPasswordReissueNow(unlock));
  }

  async function submitPasswordReissueNow(unlock) {
    if (!recoveryTarget || !recoveryForm.identityVerified) return;
    setRecoveryBusy(true);
    setRecoveryError(null);
    setRecoverySuccess(null);
    try {
      await api.reissuePassword({ userId: recoveryTarget.userId, identityVerified: true });
      if (!activeScope.current) return;
      setRecoverySuccess("password");
      onNotice(t("admin.passwordReissueNotice"));
      load();
    } catch (error) {
      if (activeScope.current) setRecoveryError(PASSWORD_REISSUE_ERRORS[error?.code] || (saveMayHaveLanded(error) ? "reissue-incomplete" : "reissue-failed"));
    } finally {
      unlock();
      if (activeScope.current) setRecoveryBusy(false);
    }
  }

  // null roster/events = the read failed or came back malformed. The panel
  // says so and offers Try again; the KPIs show a dash, never a confident 0.
  const rosterUnavailable = Boolean(desk) && !Array.isArray(desk.roster);
  const eventsUnavailable = Boolean(desk) && !Array.isArray(desk.events);
  const roster = rosterUnavailable ? [] : desk?.roster || [];
  const canReview = Boolean(canManageOrganizationRoles && !demo && !sampleLive && data.member?.organizationId
    && api.directoryRoles?.previewRosterRemoval && api.directoryRoles?.removeRosterRole);
  const references = canReview ? rosterReferences(roster, t) : null;
  const reviewTarget = canReview && confirmingRole && requiresRosterPreview(confirmingRole.role)
    && roster.find(person => person.userId === confirmingRole.person.userId
      && person.fullName === confirmingRole.person.fullName && person.roles?.includes(confirmingRole.role));
  function rosterName(person) {
    return [person.fullName, memberIdentityContext(person, t), references.get(person.userId) || memberReference(person, t)]
      .filter(Boolean).join(" — ");
  }
  const events = eventsUnavailable ? [] : desk?.events || [];
  // null audit = the reader RPC failed; an empty trail and an unreadable
  // trail are different facts on a compliance surface.
  const auditUnavailable = Boolean(desk) && desk.audit === null;
  const audit = Array.isArray(desk?.audit) ? desk.audit : [];
  const auditChapterName = (id) => desk?.organization?.chapters?.find((chapter) => chapter.id === id)?.name || id;
  const auditRewardLabel = () => ""; // the reward catalogue is retired; old rows show their key
  // Same null sentinel as the audit: "could not read who has MFA on" must
  // never render as "nobody has MFA on".
  const mfaUnavailable = Boolean(desk) && desk.mfa === null;
  const mfaStaff = desk?.mfa?.staff || [];
  const mfaStaffOn = mfaStaff.filter((person) => person.totpVerified).length;
  // The signed-in admin's own row leads the roster, whatever the sort and
  // page, so their recovery guidance is on the first page.
  const mfaRoster = [...mfaStaff.filter(isSelf), ...mfaStaff.filter((person) => !isSelf(person))];
  const otherAdminListed = mfaStaff.some((row) => !isSelf(row) && (row.roles || []).includes("admin"));
  const selfMfaChip = <span className="xus-chip xus-chip--note xus-chip--wrap" data-self-mfa-chip="">{t(otherAdminListed ? "admin.resetMfaSelf" : "admin.resetMfaSelfSole")}</span>;
  const selfMfaNote = (person) => isSelf(person) && <>
    <SelfMfaRecoveryNote
      t={t}
      otherAdmin={otherAdminListed}
      twoStepOn={person.totpVerified}
      recovery={selfRecovery}
      enrollmentEnabled={api.recoveryCodeEnrollmentEnabled?.() !== false}
      securityOffered={securityOffered}
    />
    {canManageOrganizationRoles && !otherAdminListed && (
      <p className="xus-note"><DeskPageLink path="/m/admin/access">{t("admin.selfRecoveryAddAdmin")}</DeskPageLink></p>
    )}
  </>;
  // undefined is a pre-migration/demo-fixture shape and therefore unavailable,
  // never an authoritative Off. This keeps the control honest across a DB-first
  // rollout and prevents a stale client from inviting a write it cannot make.
  const mfaPolicy = desk?.mfaPolicy ?? null;
  // Feature switches, labels, the staff requirement, catalog verification and
  // member operations need an organization-wide Admin grant. A chapter-only
  // Admin is told so and who can extend the role, instead of a load failure.
  // The demo keeps its fixture pages.
  // A-8: the header names what the pages act on. An organization-wide
  // Admin sees the organization and "Organization admin tools", not one
  // chapter's name over "Chapter admin tools".
  const deskScope = adminDeskScope({
    serverScope: desk?.organization?.scope ?? null,
    organizationRoles: data.member?.organizationRoles,
    chapterRoles: data.member?.chapterRoles,
  });
  const organizationAdmin = deskScope === "organization";
  const chapterScopedAdmin = !demo && deskScope === "chapter";
  const canManageGroups = !demo && organizationAdmin && canManageOrganizationRoles && Boolean(organizationGroups);
  // The About this page panel lists organization-only tools only while this
  // desk offers them.
  usePageExplainerAccess({
    organizationRoles: canManageOrganizationRoles, organizationAdmin: !chapterScopedAdmin,
    legalHoldSearch: Boolean(api.loadHoldConversations),
    groupManagement: !error && desk && !demo && organizationGroups ? canManageGroups : undefined,
  });
  const chapterOnlyRefusal = (id, pageKey) => <article id={id} className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1"><div className="xus-cardbody"><OrganizationRoleRefusal pageKey={pageKey} access={CHAPTER_ONLY_ADMIN_ACCESS} /></div></article>;
  const isDemo = demo || sampleLive;
  // Unknown is not Off. The card renders an unavailable state without a
  // switch, while the server independently denies every reservation.
  const compassAiGovernance = desk?.compassAiGovernance ?? null;
  // The About panel lists the Compass controls only for a
  // reader whose governance read succeeded (a platform operator); anyone
  // else, the demo included, is told who can change them. The catalog and
  // intake pages the demo replaces with a reason promise no tools there.
  usePageExplainerAccess({ compassGovernance: desk ? compassAiGovernance != null : undefined, liveOrganization: !isDemo });
  // Job health leaves out a job that serves a held switch: the settings list
  // leaves a held switch out (Sunday release sweep, signed-in finding 1). A
  // Compass AI platform operator, the only viewer whose Compass governance
  // read succeeds, sees every job; an operator whose read fails sees them
  // hidden, which fails closed.
  const deskSettings = desk?.configuration?.settings;
  const heldScope = useMemo(() => ({
    listedSettingKeys: Array.isArray(deskSettings) ? new Set(deskSettings.map((item) => item?.key)) : null,
    platformOperator: compassAiGovernance != null,
  }), [deskSettings, compassAiGovernance]);
  const reviewsUnavailable = Boolean(desk) && desk.leadershipReviews === null;
  const leadershipReviews = Array.isArray(desk?.leadershipReviews) ? desk.leadershipReviews : [];
  const governanceUnavailable = Boolean(desk) && desk.governance === null;
  const governanceRows = desk?.governance;
  // Every reader of the rows (the list, a save, a reopen) sees a
  // just-confirmed outcome until the desk read catches up.
  const governance = useMemo(() => (Array.isArray(governanceRows) ? governanceRows : []).map((row) => {
    const saved = shownGovernanceSave(governanceSaved, row);
    return saved ? { ...row, status: saved.status, response: saved.response } : row;
  }), [governanceRows, governanceSaved]);
  useEffect(() => {
    if (!Array.isArray(governanceRows)) return;
    const stale = governance
      .filter((row) => governanceDrafts[row?.id] && !liveGovernanceDraft(governanceDrafts, row))
      .map((row) => row.id);
    if (stale.length) setGovernanceDrafts((current) => stale.reduce(dropGovernanceDraft, current));
  }, [governanceRows, governance, governanceDrafts, setGovernanceDrafts]);
  // Once a read shows the row moved on from the status it was
  // saved from, or already carries the saved answer, the read is the truth.
  useEffect(() => {
    if (!Array.isArray(governanceRows)) return;
    const settled = governanceRows
      .filter((row) => governanceSaved[row?.id] && !shownGovernanceSave(governanceSaved, row))
      .map((row) => row.id);
    if (settled.length) setGovernanceSaved((current) => settled.reduce(dropGovernanceDraft, current));
  }, [governanceRows, governanceSaved]);
  const invitationsUnavailable = Boolean(desk) && desk.invitations === null;
  const invitationChapter = desk?.invitations?.chapter ?? null;
  const invitationRetryTime = formatGroupMoment(invitationError?.retryAt, lang, invitationError?.timeZone);
  const invitationRetryKey = invitationError?.key === "admin.invitationRevokeLimited" ? "admin.invitationRevokeLimitedUntil" : "admin.invitationLimitUntil";
  // An organization with no chapter yet: invitations, the roster
  // import and sign-in help say so and link to where one is added.
  const noChapterYet = organizationHasNoChapter(desk?.organization);
  // The invitations reader requires a chapter and can refuse before it can
  // return an empty list. Use the separate organization read to name that case.
  const invitationsNeedChapter = noChapterYet && !invitationChapter;
  // The event reader and writer both require the caller's selected chapter.
  // The organization reader may itself refuse, so the two facts are separate.
  const eventsNeedChapter = noChapterYet || Boolean(data.member.organizationId
    && (data.member.chapterId === "" || data.member.chapterId === null));
  // Roster import is administrator-only (create_roster_member_invitation): offer
  // only chapters this admin administers, never one they only preside over.
  const rosterChapters = Array.isArray(desk?.invitations?.chapters)
    ? desk.invitations.chapters.filter((chapter) => chapter?.grantsAccess === true)
    : [invitationChapter].filter(Boolean);
  // More than one chapter means this admin may choose where the invitee lands.
  const invitationChapters = Array.isArray(desk?.invitations?.chapters) && desk.invitations.chapters.length > 1
    ? desk.invitations.chapters
    : null;
  const invitations = desk?.invitations?.items ?? [];
  const invitationNow = useExpiryTick(invitations);
  const invitationRows = invitationStatus
    ? [...invitations].sort((left, right) => Number(invitationNeedsAttention(right, invitationStatus, invitationNow)) - Number(invitationNeedsAttention(left, invitationStatus, invitationNow)))
    : invitations;
  const invitableRoles = invitableRolesFor(desk?.invitations, invitationForm.chapterId);
  const invitationUnits = desk?.invitations ? invitationUnitsFor(desk.invitations, invitationForm.chapterId, chapterUnits) : [];
  // Officer titles are display-only and set in the member directory once the
  // person has joined.
  // Say so only when the directory carries titles, so the form never points at
  // an editor the database cannot back yet.
  const officerTitlesAvailable = Array.isArray(desk?.memberDirectory?.items)
    && desk.memberDirectory.items.some((person) => Object.hasOwn(person ?? {}, "displayTitle"));

  return (
    <div ref={rootRef} className="screen xus-plane" data-fern-admin-tool={fernTool} data-fern-staff-home={fernHome ? "admin" : undefined} onFocus={(event) => { lastFocusedSection.current = event.target.closest?.(".role-section-target")?.id || null; }}>
      {/* The eyebrow ScreenHeader used to carry becomes the strip's subline —
          same string, and the avatar / assistant entry points it also carried
          now live in the shared plane chrome. */}
      <PlaneHeader chapterName={organizationAdmin ? organizationName : data.member?.chapterName} title={pageTitle || t("admin.title")} sub={t(organizationAdmin ? "admin.eyebrowOrganization" : "admin.eyebrow")} initials={data.member.initials} onProfile={onProfile} onAssistant={onAssistant} />

      <div className="xus-body">
        {/* Removing your own Admin role ends your admin reads, so the reload
            after it fails; the confirmation takes the failure card's place
            instead of being hidden behind it (#4104). */}
        {error && grantResult?.outcome === "removed" && grantResult.role === "admin" && grantResult.userId === selfUserId ? (
          <EmptyState>
            <SpokenMessage><GrantResultSentence sentence={(name) => t(GRANT_RESULT_KEYS.removed, { name, role: t(ROLE_LABEL_KEYS.admin) })} result={grantResult} /></SpokenMessage>
          </EmptyState>
        ) : error && (
          <EmptyState>
            <p>{error}</p>
            <button type="button" className="xus-btn" onClick={load}>{t("app.tryAgain")}</button>
          </EmptyState>
        )}

        {/* The wait names the page and
            holds its space (the stat row on the overview, a panel elsewhere),
            so the grid and lists do not arrive and push the page down. */}
        {!error && !desk && <CoordinatorLoadingBody label={pageTitle ? t("admin.loadingPage", { page: pageTitle }) : t("admin.loading")}
          showMetrics={!workspace?.section || workspace.section === "overview"} />}

        {/* The
            numbers lead, directly under the desk header, as on the other
            staff desks. The checklist, learning-period card, Needs your
            attention and Issue intelligence keep their order behind them. */}
        {/* The admin's Home is this overview, and its cards are the
            admin's to rearrange, as member Home's are. The default is the
            order the overview has always had: the numbers lead
            (events held, staff roles granted and
            admin actions recorded per period, from the desk's period read and
            floored on the server), then the
            checklist, the learning-period offer (on the admin home where
            a founder lands after accepting the invitation), Needs your
            attention, Issue intelligence, and the section list, which still
            paints before the desk loads. */}
        <WorkspaceSection name="overview">
          <ApprovalsCard api={api} chapters={desk?.organization?.chapters ?? desk?.invitations?.chapters} units={chapterUnits} />
          <StaffHomeBoard home="admin" api={homeLayoutApi} cards={[
          { key: "admin-home-summary", size: "wide", node: !error && desk ? <DeskTrendsFigures name="admin-desk" loadTrends={api?.loadTrends} labels={{
            eventsHeld: staffDeskT(lang, "deskFigures.label_eventsHeld"), roleGrants: staffDeskT(lang, "deskFigures.label_roleGrants"),
            adminActions: staffDeskT(lang, "deskFigures.label_adminActions"),
          }} /> : null },
          { key: "admin-home-checklist", size: "wide", node: !error && desk ? <AdminLaunchChecklistSlot error={error} desk={desk} caseReaderGaps={caseReaderGaps} organizationAdmin={canManageOrganizationRoles} securityOffered={securityOffered} /> : null },
          { key: "admin-home-learning", size: "wide", node: <LearningPeriodAdminCard onNotice={onNotice} /> },
          { key: "admin-home-attention", size: "wide", node: !error && desk ? <><SetupBanner organization={desk.organization} organizationId={data.member.organizationId} /><AdminAttention desk={desk} caseReaderGaps={caseReaderGaps} checking={checkingCaseReaders} chapterId={data.member.chapterId ?? null} /></> : null },
          { key: "admin-home-signals", size: "wide", node: !error && desk && issueSignals ? <IssueSignalsStaffPanel issueSignals={issueSignals} hat="admin" /> : null },
          { key: "admin-home-pages", size: "wide", node: <WorkspaceOverview /> },
        ]} /></WorkspaceSection>
        {/* The learning period offer in organization settings too. */}
        <WorkspaceSection name="admin-organization"><LearningPeriodAdminCard onNotice={onNotice} /></WorkspaceSection>        {!demo && canManageOrganizationRoles && data.organizationConfiguration?.organizationId
          && data.organizationConfiguration?.regionalFormats && api.saveRegionalFormats && (
          <WorkspaceSection name="admin-organization">
            <OrganizationRegionalFormatsCard key={data.organizationConfiguration.organizationId}
              formats={data.organizationConfiguration.regionalFormats}
              save={(formats) => api.saveRegionalFormats(data.organizationConfiguration.organizationId, formats)} />
          </WorkspaceSection>
        )}
        {!error && desk && (
          <>

            <WorkspaceSection name={["admin-member-directory","admin-organization","admin-chapter-handshake","admin-handshake-documents","admin-chapter-memberships","admin-configuration","admin-labels","admin-failed-logins","admin-lifecycle"]}><AdminCommandCenter
              directory={desk.memberDirectory ?? null}
              roleAdmin={canManageOrganizationRoles && desk.organization?.scope === "organization"}
              rosterOffice={rosterOfficeEnabled(data.organizationConfiguration)}
              organization={desk.organization ?? null}
              chapterLifecycle={desk.chapterLifecycle ?? null}
              railChapter={railChapter}
              configuration={desk.configuration ?? null}
              configurationCurrent={!deskPending}
              chapterScoped={chapterScopedAdmin}
              failedLoginInbox={desk.failedLoginInbox ?? null}
              showRetention={canManageOrganizationRoles}
              selfUserId={selfUserId}
              api={api}
              reload={load}
              onNotice={onNotice}
            /></WorkspaceSection>

            <WorkspaceSection name="admin-organization">
              <ChapterUnitsCard api={api} chapters={desk.organization?.chapters ?? null} onNotice={onNotice} onUnitsChange={setChapterUnits} unitList={unitList} />
              {canManageGroups && <GroupManagementCard api={organizationGroups} />}
              {chapterScopedAdmin && <StewardGroupDirectory key={`${data.member?.id}:${data.member?.chapterId}`} loadPage={chapterGroups?.nestedGroups} people={chapterGroupPeople} />}
              <GroupTimeZonesCard onNotice={onNotice} />
              <LocalProfileCard api={api} units={lastChapterUnits} onNotice={onNotice} />
            </WorkspaceSection>

            <WorkspaceSection name="admin-setup-review"><SetupReviewPage api={api} data={data} organization={desk.organization} demo={demo} onNotice={setupCompletionGuard ? publishNotice : onNotice} reload={setupCompletionGuard ? reloadSetupDesk : load} issueSignals={issueSignals} organizationGuard={setupCompletionGuard} /></WorkspaceSection>

            <WorkspaceSection name="admin-people-waiting">{isDemo
              ? <AdminDemoUnavailable id="admin-people-waiting" title={t("admin.peopleWaitingTitle")} reason={t("admin.demoPeopleWaiting")} />
              : <PeopleWaitingPage requestReview={async (action, payload) => api.requestIntakeReview(action, payload)}
                requestTopicSend={async (action, payload) => api.requestTopicSend(action, payload)} />}</WorkspaceSection>

            <WorkspaceSection name="admin-evidence-operations"><AdministrativeEvidencePanel api={api} scopeKey={evidenceScope} /></WorkspaceSection>

            <WorkspaceSection name="admin-automation-control">{automationControl ?? <AutomationWorkspaceLink />}</WorkspaceSection>

            {/* Without the live member-operations client (the preview, or a
                desk that never wired it) the page states that dependency and
                routes to the member directory instead of rendering blank. */}
            <WorkspaceSection name="admin-member-operations">{(!demo || memberOperationsDemo) && memberOperationsActor && memberOperationsClient
              ? (chapterScopedAdmin
                ? chapterOnlyRefusal("admin-member-operations", "memberOperations.title")
                : <MemberOperations actor={memberOperationsActor} client={memberOperationsClient} session={memberOperationsSession} onNotice={onNotice} onLastingNotice={onLastingNotice} />)
              : <WorkspaceStatusState
                title={t("admin.memberOperationsUnavailableTitle")}
                body={t(demo ? "admin.memberOperationsUnavailablePreview" : "admin.memberOperationsUnavailableBody")}
                hint={t("admin.memberOperationsUnavailableWho")}
                links={[
                  { label: t("admin.openMemberDirectory"), path: "/m/admin/member-directory" },
                  { label: t("admin.backTo", { page: t("admin.title") }), path: "/m/admin" },
                ]}
              />}</WorkspaceSection>
            {/* The retention RPC is organization-admin only; a chapter-only
                admin would see its refusal as an outage, so the page names the
                role it needs instead of rendering blank. */}
            <WorkspaceSection name="admin-retention-engine">{canManageOrganizationRoles
              ? <RetentionEnginePanel
                engine={desk.retentionEngine ?? null}
                unavailableReason={desk.retentionEngineUnavailable ?? null}
                api={api}
                reload={load}
                onNotice={onNotice}
              />
              : <WorkspaceStatusState
                title={t("admin.retentionUnavailableTitle")}
                body={t("admin.retentionUnavailableBody")}
                hint={t("admin.retentionUnavailableWho")}
                links={[{ label: t("admin.backTo", { page: t("admin.title") }), path: "/m/admin" }]}
              />}</WorkspaceSection>

            <WorkspaceSection name="admin-people-lists">{canManageOrganizationRoles
              ? <section id="admin-people-lists" className="role-section-target" tabIndex="-1">
                <OrganizerPeopleSetup api={resolvedPeopleSetupApi} scopeKey={evidenceScope} />
              </section>
              : <WorkspaceStatusState
                title={t("admin.peopleListsUnavailableTitle")}
                body={t("admin.peopleListsUnavailableBody")}
                hint={t("admin.peopleListsUnavailableWho")}
                links={[{ label: t("admin.backTo", { page: t("admin.title") }), path: "/m/admin" }]}
              />}</WorkspaceSection>

            <WorkspaceSection name="admin-invitations"><article id="admin-invitations" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><UserPlus size={18} /></span>
                <div className="xus-cardhead__copy">
                  <WorkspaceCardTitle outline className="xus-cardttl">{t("admin.inviteTitle")}</WorkspaceCardTitle>
                  <p className="xus-cardsub">{t(sampleLive ? "admin.invitationsSampleUnavailable" : "admin.inviteSub")}</p>
                </div>
              </header>
              {invitationsNeedChapter ? (
                <div className="xus-cardbody"><NoChapterYetNotice /></div>
              ) : invitationsUnavailable ? (
                <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("admin.invitationsUnavailable")}</p>
                  <button type="button" className="xus-btn" onClick={load}>{t("app.tryAgain")}</button>
                </div>
              ) : null}
              {!invitationsUnavailable && invitationChapter && (
                <>
                  {/* SAMPLE sends no invitations, but the page
                      still shows the form it is named for, with every field off and
                      Send stating why, instead of only the history. */}
                  <div className="xus-cardbody">
                    <form className="xus-form" onSubmit={submitInvitation}>
                      <div className="xus-formgrid">
                        <label className="xus-field">{t("admin.inviteName")}
                          <input className="xus-input" autoComplete="name" value={invitationForm.fullName} onChange={(event) => setInvitationForm((current) => ({ ...current, fullName: event.target.value }))} minLength={invitationForm.formerMember ? 0 : 2} maxLength={120} required={!invitationForm.formerMember} disabled={sampleLive || invitationForm.formerMember} />
                        </label>
                        <label className="xus-field">{t("admin.inviteEmail")}
                          <input className="xus-input" type="email" inputMode="email" autoComplete="email" value={invitationForm.email} onChange={(event) => setInvitationForm((current) => ({ ...current, email: event.target.value }))} maxLength={254} required disabled={sampleLive} />
                        </label>
                        <label className="xus-field">{t("admin.inviteChapter")}
                          {invitationChapters ? (
                            <select className="xus-input" disabled={sampleLive} value={invitationTargetChapterId(desk.invitations, invitationForm.chapterId)} onChange={(event) => { const chapterId = event.target.value; setInvitationForm((current) => ({ ...current, chapterId, unitId: "", initialRole: invitableRolesFor(desk.invitations, chapterId).includes(current.initialRole) ? current.initialRole : "" })); }}>
                              {invitationChapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
                            </select>
                          ) : (
                            <input className="xus-input" value={invitationChapter.name} disabled />
                          )}
                        </label>
                        {(invitationUnits.length > 0 || invitationForm.initialRole === "steward") && !invitationForm.formerMember && <label className="xus-field">{t(invitationForm.initialRole === "steward" ? "access.unit" : "units.inviteField")}
                          <select className="xus-input" aria-label={t(invitationForm.initialRole === "steward" ? "access.unit" : "units.inviteField")} disabled={sampleLive} required={invitationForm.initialRole === "steward"} value={invitationForm.unitId} aria-describedby="admin-invite-unit-help" onChange={(event) => setInvitationForm((current) => ({ ...current, unitId: event.target.value }))}>
                            <option value="">{t("units.inviteNone")}</option>
                            {invitationUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name} · {t(`units.kind.${unit.kind}`)}</option>)}
                          </select>
                          <small className="xus-note" id="admin-invite-unit-help">{t(invitationForm.initialRole === "steward" ? "access.unitRequired" : "units.inviteHelp")}</small>
                        </label>}
                        {!invitationForm.formerMember && invitationForm.initialRole === "steward" &&
                          <AdminUnitsNotice phase={unitsPhase} empty={invitationUnits.length === 0} onRetry={retryUnits} canOpenOrganization={canManageOrganizationRoles} />}
                        <label className="xus-field">{t("admin.inviteRole")}
                          <select className="xus-input" aria-describedby="admin-invite-role-help" value={invitationForm.formerMember ? "" : invitationForm.initialRole} disabled={sampleLive || invitationForm.formerMember} onChange={(event) => setInvitationForm((current) => ({ ...current, initialRole: event.target.value }))}>
                            {invitableRoles.map((role) => <option key={role || "member"} value={role}>{role ? t(role === "vp" ? "admin.chapterLead" : ROLE_LABEL_KEYS[role]) : t("admin.inviteMemberRole")}</option>)}
                          </select>
                        </label>
                        {/* Say what the chosen starting access does, where it is chosen. */}
                        <small id="admin-invite-role-help" className="xus-note" data-testid="invite-role-help">{t(`admin.inviteRoleHelp.${(invitationForm.formerMember ? "" : invitationForm.initialRole) || "member"}`)} {t("admin.inviteRoleHelpGeneral")}</small>
                        <label className="xus-field">{t("admin.inviteLanguage")}
                          <select className="xus-input" disabled={sampleLive} value={invitationForm.locale} onChange={(event) => setInvitationForm((current) => ({ ...current, locale: event.target.value }))}>
                            <option value="en">English</option>
                            <option value="es">Español</option>
                          </select>
                        </label>
                      </div>
                      <label className="xus-ai-check">
                        <input type="checkbox" disabled={sampleLive} checked={invitationForm.formerMember} onChange={(event) => setInvitationForm((current) => ({ ...current, formerMember: event.target.checked, ...(event.target.checked ? { fullName: "", initialRole: "" } : {}) }))} />
                        <span>{t("admin.inviteFormerMember")}</span>
                      </label>
                      {invitationForm.formerMember && <p className="xus-note">{t("admin.inviteFormerMemberHelp")}</p>}
                      {!invitationForm.formerMember && invitationForm.initialRole === "vp" && invitableRoles.includes("vp") && <p className="xus-note">{t("admin.invitePresidentScope")}</p>}
                      {officerTitlesAvailable && <p className="xus-note">{t("admin.inviteOfficerTitles")}</p>}
                      <p className="xus-note" id="admin-invite-lifetime">{t("admin.inviteSafety")}</p>
                      {invitationError && <p role="alert" className="xus-note xus-note--error">{invitationRetryTime
                        ? t(invitationRetryKey, { time: invitationRetryTime }) : t(invitationError.key)}</p>}
                      {invitationSuccess && <SpokenMessage className="xus-note xus-note--success">{invitationSuccess}</SpokenMessage>}
                      <div className="xus-btnrow">
                        <BusyButton type="submit" className="xus-btn xus-btn--go" aria-describedby={sampleLive ? undefined : "admin-invite-lifetime"} pending={Boolean(invitationBusy)} disabled={sampleLive} disabledReason={sampleLive ? t("admin.invitationSendSampleReason") : null}>{invitationBusy === "create" ? t("admin.invitationSending") : t("admin.invitationSend")}</BusyButton>
                      </div>
                    </form>
                    {!sampleLive && rosterChapters.length > 0 && <p className="xus-note xus-roster-link"><DeskPageLink path="/m/admin/roster-import">{t("roster.importLink")}</DeskPageLink></p>}
                  </div>
                  {invitations.length === 0 && <div className="xus-cardbody xus-cardbody--divided"><p className="xus-note">{t("admin.invitationsEmpty")}</p></div>}
                  {workspaceListRows(invitationRows, visibleRows.invitations, Boolean(workspace)).map((invitation) => {
                    const canAct = ["pending", "delivery_failed", "expired"].includes(invitation.status) && invitationHasAddress(invitation);
                    const rowBusy = invitationBusy?.endsWith(`:${invitation.id}`);
                    const invitationStatusNow = invitationDisplayStatus(invitation);
                    const invitationDates = invitationStatusLine(invitation, t, { lang, chapter: invitationChapter, chapters: desk.invitations.chapters, chip: true });
                    return (
                      <div key={invitation.id} className="xus-row">
                        <span className="xus-av" aria-hidden="true">{invitationName(invitation, t).split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
                        <div className="xus-rowmain">
                          <strong className="xus-name">{invitationName(invitation, t)}</strong>
                          {invitation.normalizedEmail && <small className="xus-meta">{invitation.normalizedEmail}</small>}
                          {/* The chip says the status; the line gives only its dates. */}
                          {invitationDates && <small className="xus-meta">{invitationDates}</small>}
                          <span className="xus-chiprow">
                            <Chip tone={statusTone(invitationStatusNow)} size="compact" className="xus-chip" data-status={invitationStatusNow}>{t(`admin.invitationStatus.${invitationStatusNow}`)}</Chip>
                            {invitation.kind === "reactivation" && <span className="xus-chip xus-chip--note">{t("admin.invitationKindReactivation")}</span>}
                            {/* A member-sent invitation names the member who sent it. */}
                            {invitation.source === "member" && <span className="xus-chip xus-chip--note">{invitation.sentByMemberName ? t("admin.invitationSentByMember", { name: invitation.sentByMemberName }) : t("admin.invitationSentByAMember")}</span>}
                            {invitationChapters && invitation.chapterName && <span className="xus-chip xus-chip--note">{invitation.chapterName}</span>}
                            {/* A founder
                                invitation stores no initial role (an operator-issued one is accepted as
                                the organization admin), so it is labelled Founder, never Member. */}
                            <span className="xus-chip xus-chip--note">{invitation.kind === "founder" ? t("admin.invitationKindFounder") : invitation.initialRole ? t(invitation.initialRole === "vp" ? "admin.chapterLead" : ROLE_LABEL_KEYS[invitation.initialRole]) : t("admin.inviteMemberRole")}</span>
                            <span className="xus-chip xus-chip--note">{t(LANGUAGE_NAME_KEYS[isShippedLanguage(invitation.locale) ? invitation.locale : DEFAULT_LANGUAGE])}</span>
                          </span>
                        </div>
                        {canAct && !sampleLive && (
                          <span className="xus-rowact">
                            <BusyButton type="button" className="xus-btn" pending={Boolean(invitationBusy)} aria-label={invitationStatusNow === "expired" && !rowBusy ? t("admin.invitationSendNewTo", { name: invitationName(invitation, t) }) : undefined} onClick={() => mutateInvitation("resend", invitation)}>{rowBusy && invitationBusy.startsWith("resend") ? t("admin.invitationSending") : t(invitationStatusNow === "expired" ? "admin.invitationSendNew" : "admin.invitationResend")}</BusyButton>
                            <BusyButton type="button" className="xus-btn" pending={Boolean(invitationBusy)} onClick={() => setConfirmingInvitation(invitation.id)}>{t("admin.invitationRevoke")}</BusyButton>
                          </span>
                        )}
                        {confirmingInvitation === invitation.id && (
                          <div role="group" aria-label={t("admin.invitationRevokeConfirm", { name: invitation.fullName })} className="xus-confirm">
                            <p className="xus-note">{t("admin.invitationRevokeConfirm", { name: invitation.fullName })}</p>
                            <div className="xus-btnrow">
                              <BusyButton type="button" className="xus-btn xus-btn--danger" pending={Boolean(invitationBusy)} onClick={() => mutateInvitation("revoke", invitation)}>{t("admin.invitationRevokeYes")}</BusyButton>
                              <BusyButton type="button" className="xus-btn" pending={Boolean(invitationBusy)} onClick={() => setConfirmingInvitation(null)}>{t("admin.cancel")}</BusyButton>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <WorkspaceListPager count={invitations.length} end={visibleRows.invitations} onChange={(end) => setVisibleRows(current => ({ ...current, invitations: end }))}>{invitations.length > visibleRows.invitations && <button type="button" className="xus-btn xus-show-more" onClick={() => revealMore("invitations")}>{t("coordinator.showMore", { count: invitations.length - visibleRows.invitations })}</button>}</WorkspaceListPager>
                </>
              )}
            </article></WorkspaceSection>

            <WorkspaceSection name="admin-roster-import">{sampleLive && rosterChapters.length === 0 ? (
              <AdminDemoUnavailable id="admin-roster-import" title={t("roster.importTitle")} reason={t("roster.importSample")} />
            ) : <article id="admin-roster-import" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><FileUp size={18} /></span>
                <div className="xus-cardhead__copy">
                  <WorkspaceCardTitle outline className="xus-cardttl">{t("roster.importTitle")}</WorkspaceCardTitle>
                  <p className="xus-cardsub">{t("roster.importSub")}</p>
                </div>
              </header>
              {invitationsNeedChapter ? (
                <div className="xus-cardbody"><NoChapterYetNotice /></div>
              ) : invitationsUnavailable ? (
                <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("roster.importUnavailable")}</p>
                  <button type="button" className="xus-btn" onClick={load}>{t("app.tryAgain")}</button>
                </div>
              ) : rosterChapters.length > 0 ? (
                <RosterInvitations api={api} chapters={rosterChapters} reload={load} invitations={invitations} demoReason={sampleLive ? t("roster.importSample") : null} />
              ) : (
                <div className="xus-cardbody"><p className="xus-note">{t("roster.importNoChapter")}</p></div>
              )}
            </article>}</WorkspaceSection>

            <WorkspaceSection name="admin-signin-recovery"><article id="admin-signin-recovery" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><KeyRound size={18} /></span>
                <div className="xus-cardhead__copy">
                  <WorkspaceCardTitle outline className="xus-cardttl">{t("admin.recoveryTitle")}</WorkspaceCardTitle>
                  <p className="xus-cardsub">{t("admin.recoverySub")}</p>
                </div>
              </header>
              <div className="xus-cardbody">
                <p className="xus-note">{t("admin.recoverySafety")}</p>
                {!sampleLive && (noChapterYet ? <NoChapterYetNotice /> : <p className="xus-note">{t("admin.passwordReissueHatNotice")}</p>)}
                {!recoveryTarget && (
                  <form className="xus-searchrow xus-recovery-search" onSubmit={searchRecovery}>
                    <input
                      className="xus-input xus-search"
                      type="search"
                      value={recoveryQuery}
                      onChange={(event) => setRecoveryQuery(event.target.value)}
                      placeholder={t("admin.recoverySearchLabel")}
                      aria-label={t("admin.recoverySearchLabel")}
                      minLength={MEMBER_SEARCH_MIN_LENGTH}
                    />
                    <BusyButton type="submit" className="xus-btn xus-btn--go" pending={recoveryBusy}
                      disabled={recoveryQuery.trim().length < MEMBER_SEARCH_MIN_LENGTH} disabledReason={searchMinimum}>
                      {t("admin.recoverySearchButton")}
                    </BusyButton>
                  </form>
                )}
                {/* Before a search the page said nothing
                    below the field; it now names the three steps that follow. */}
                {!recoveryTarget && recoveryResults === null && (
                  <section className="xus-recovery-steps" aria-labelledby="admin-recovery-steps-title">
                    <h3 id="admin-recovery-steps-title" className="xus-cardttl">{t("admin.recoveryStepsTitle")}</h3>
                    <ol className="xus-list">
                      <li>{t("admin.recoveryStepFind")}</li>
                      <li>{t("admin.recoveryStepVerify")}</li>
                      <li>{t("admin.recoveryStepRestore")}</li>
                    </ol>
                  </section>
                )}
                {recoveryResults !== null && recoveryResults.length === 0 && !recoveryTarget && (
                  <p className="xus-note xus-note--pad">{t("admin.recoverySearchEmpty")}</p>
                )}
                {recoveryError && <p role="alert" className="xus-note xus-note--error xus-note--pad">{t(RECOVERY_ERROR_KEYS[recoveryError] || "admin.recoveryError")}</p>}
                {recoverySuccess && <SpokenMessage className="xus-note xus-note--success xus-note--pad">{t(recoverySuccess === "password" ? "admin.passwordReissueNotice" : "admin.recoverySuccess")}</SpokenMessage>}
              </div>
              {!recoveryTarget && (recoveryResults || []).map((person) => (
                <div key={person.userId} className="xus-row">
                  <span className="xus-av">{person.initials}</span>
                  <div className="xus-rowmain">
                    <strong className="xus-name">{person.fullName}</strong>
                    <small className="xus-meta">
                      {memberIdentityContext(person, t)}
                    </small>
                    <small className="xus-meta">{memberReference(person, t)}</small>
                  </div>
                  <button
                    type="button"
                    className="xus-btn"
                    aria-label={t("admin.recoveryChoose", { name: memberActionName(person, t) })}
                    onClick={() => { setRecoveryTarget(person); setRecoveryResults(null); setRecoveryError(null); setRecoverySuccess(null); }}
                  >
                    {t("admin.recoveryChooseButton")}
                  </button>
                </div>
              ))}
              {recoveryTarget && (
                <div className="xus-cardbody xus-cardbody--divided">
                  <div className="xus-recovery-target">
                    <span className="xus-av">{recoveryTarget.initials}</span>
                    <div className="xus-rowmain">
                      <strong className="xus-name">{recoveryTarget.fullName}</strong>
                      <small className="xus-meta">
                        {memberIdentityContext(recoveryTarget, t)}
                      </small>
                      <small className="xus-meta">{memberReference(recoveryTarget, t)}</small>
                    </div>
                    <BusyButton type="button" className="xus-btn" pending={recoveryBusy} onClick={() => { setRecoveryTarget(null); setRecoveryConfirming(false); setRecoveryForm({ newEmail: "", reason: "lost_inbox", identityVerified: false }); }}>
                      {t("admin.cancel")}
                    </BusyButton>
                  </div>
                  <form className="xus-form xus-recovery-form" onSubmit={reviewRecovery}>
                    <div className="xus-formgrid">
                      <label className="xus-field">{t("admin.recoveryNewEmail")}
                        <input className="xus-input" type="email" inputMode="email" autoComplete="off" maxLength={254} required value={recoveryForm.newEmail} onChange={(event) => { setRecoveryConfirming(false); setRecoveryForm((current) => ({ ...current, newEmail: event.target.value })); }} />
                      </label>
                      <label className="xus-field">{t("admin.recoveryReason")}
                        <select className="xus-input" value={recoveryForm.reason} onChange={(event) => { setRecoveryConfirming(false); setRecoveryForm((current) => ({ ...current, reason: event.target.value })); }}>
                          <option value="lost_inbox">{t("admin.recoveryReasonLost")}</option>
                          <option value="address_retired">{t("admin.recoveryReasonRetired")}</option>
                        </select>
                      </label>
                    </div>
                    <label className="xus-checkline">
                      <input type="checkbox" checked={recoveryForm.identityVerified} onChange={(event) => { setRecoveryConfirming(false); setRecoveryForm((current) => ({ ...current, identityVerified: event.target.checked })); }} />
                      <span>{t("admin.recoveryVerified")}</span>
                    </label>
                    <BusyButton type="submit" className="xus-btn xus-btn--go" aria-label={t("admin.recoveryReviewFor", { name: memberActionName(recoveryTarget, t) })} pending={recoveryBusy} disabled={!recoveryForm.newEmail.trim() || !recoveryForm.identityVerified} disabledReason={t(!recoveryForm.newEmail.trim() ? "admin.recoveryNeedsAddress" : "admin.recoveryNeedsVerified")}>
                      {t("admin.recoveryReview")}
                    </BusyButton>
                    {sampleLive ? (
                      <p className="xus-note">{t("admin.passwordReissueSampleUnavailable")}</p>
                    ) : (
                      <>
                        <BusyButton type="button" className="xus-btn" aria-label={t("admin.passwordReissueFor", { name: memberActionName(recoveryTarget, t) })} pending={recoveryBusy} disabled={!recoveryForm.identityVerified} disabledReason={t("admin.recoveryNeedsVerified")} onClick={submitPasswordReissue}>
                          {recoveryBusy ? t("admin.passwordReissuePending") : t("admin.passwordReissue")}
                        </BusyButton>
                        <p className="xus-note">{t("admin.passwordReissueHelp")}</p>
                      </>
                    )}
                  </form>
                  {recoveryConfirming && (
                    <div role="group" aria-label={t("admin.recoveryConfirm", { name: memberActionName(recoveryTarget, t) })} className="xus-confirm xus-recovery-confirm">
                      <p className="xus-note">{t("admin.recoveryConfirmDetail", { name: memberActionName(recoveryTarget, t), address: recoveryForm.newEmail.trim() })}</p>
                      <div className="xus-btnrow">
                        <BusyButton type="button" className="xus-btn xus-btn--danger" aria-label={t("admin.recoveryGoFor", { name: memberActionName(recoveryTarget, t) })} pending={recoveryBusy} onClick={submitRecovery}>
                          {recoveryBusy ? t("admin.recoveryPending") : t("admin.recoveryGo")}
                        </BusyButton>
                        <BusyButton type="button" className="xus-btn" pending={recoveryBusy} onClick={() => setRecoveryConfirming(false)}>{t("admin.cancel")}</BusyButton>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </article></WorkspaceSection>

            <WorkspaceSection name="admin-access"><section id="admin-access" className="xus-sec role-section-target" tabIndex="-1">
              <header className="xus-sechead">
                <WorkspaceCardTitle outline className="xus-eyebrow">{t("admin.rolesTitle")}</WorkspaceCardTitle>
                <p className="xus-secsub">{t("admin.rolesSub")}</p>
              </header>
              {!canManageOrganizationRoles && <p className="xus-note xus-note--pad">{t("admin.rolesRestricted")}</p>}
              {/* An unread roster renders no rows and so no remove buttons:
                  nothing here may act on a roster the desk could not read. */}
              {rosterUnavailable && (
                <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("admin.rosterUnavailable")}</p>
                  <button type="button" className="xus-btn admin-panel-retry" onClick={load}>{t("app.tryAgain")}</button>
                </div>
              )}
              {!canReview && canManageOrganizationRoles && roster.some((person) => person.roles?.includes("steward")) && (
                <p id="roster-steward" role="note" className="xus-note xus-note--pad">{t("admin.stewardRemovalPaused")}</p>
              )}
              {!rosterUnavailable && <StaffRoster
                roster={roster}
                references={canReview ? references : undefined}
                renderRoleChip={(role, label, person) => canManageOrganizationRoles && requiresRosterPreview(role)
                  && !canReview ? (
                  <span key={role} className="reward-chip reward-chip--tier" role="group" aria-label={label} aria-describedby={canReview ? "roster-self-rep" : `roster-${role}`}>{label}</span>
                ) : (
                  <span key={role} className="reward-chip reward-chip--tier" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {label}
                    {canManageOrganizationRoles && (
                      <BusyButton
                        type="button"
                        className="xus-role-remove"
                        aria-label={requiresRosterPreview(role)
                          ? t("admin.roster.review", { role: label, name: rosterName(person) })
                          : t("admin.removeFor", { role: label, name: person.fullName })}
                        pending={busy}
                        onClick={(event) => {
                          event.currentTarget.focus();
                          setConfirmingRole({ person, role });
                        }}
                      ><X size={16} aria-hidden="true" /></BusyButton>
                    )}
                  </span>
                )}
              />}

              <article className={`${PLANE_CARD_CLASS} xus-card`}>
                <header className="xus-cardhead">
                  <span className="xus-glyph" aria-hidden="true"><Search size={18} /></span>
                  <div className="xus-cardhead__copy">
                    <h3 className="xus-cardttl">{t("admin.promoteTitle")}</h3>
                  </div>
                </header>
                <div className="xus-cardbody">
                  <form onSubmit={search} className="xus-searchrow">
                    <input
                      className="xus-input xus-search"
                      type="search"
                      value={query}
                      onChange={(event) => { setQuery(event.target.value); setSearchFailure(null); }}
                      placeholder={t("admin.searchPlaceholder")}
                      aria-label={t("admin.searchPlaceholder")}
                      minLength={MEMBER_SEARCH_MIN_LENGTH}
                    />
                    <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy}
                      disabled={query.trim().length < MEMBER_SEARCH_MIN_LENGTH} disabledReason={searchMinimum}>{t("admin.searchButton")}</BusyButton>
                  </form>
                  {searchFailure && <p className="xus-note" role="alert">{t(searchFailure)}</p>}
                  {canManageOrganizationRoles && (
                    <><label className="xus-field xus-field--role">
                      {t("access.roleToGrant")}
                      <BusySelect className="xus-input" pending={busy} value={roleToGrant} onChange={(event) => setRoleToGrant(event.target.value)} aria-label={t("access.roleToGrant")}>
                        <option value="">{t("access.chooseRole")}</option>
                        {GRANTABLE.map((role) => <option key={role} value={role}>{t(ROLE_LABEL_KEYS[role])}</option>)}
                      </BusySelect>
                    </label>
                    {roleToGrant === "steward" && <div className="xus-formgrid">
                      <label className="xus-field">{t("admin.inviteChapter")}<BusySelect className="xus-input" pending={busy} value={stewardGrantScope.chapterId} onChange={(event) => setStewardGrantScope({ chapterId: event.target.value, unitId: "" })}>
                        <option value="">{t("access.chooseChapter")}</option>
                        {Array.from(new Map(chapterUnits.map((unit) => [unit.chapterId, unit.chapterName || t("access.chapter")]))).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                      </BusySelect></label>
                      <label className="xus-field">{t("access.unit")}<BusySelect className="xus-input" pending={busy} disabled={!stewardGrantScope.chapterId} value={stewardGrantScope.unitId} onChange={(event) => setStewardGrantScope((current) => ({ ...current, unitId: event.target.value }))}>
                        <option value="">{t("access.chooseUnit")}</option>
                        {stewardGrantUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
                      </BusySelect></label>
                      <AdminUnitsNotice phase={unitsPhase} empty={noStewardUnits} onRetry={retryUnits} canOpenOrganization />
                      {stewardGrantUnits.length > 0 && <p className="xus-note">{t("access.promoteStewardUnitHelp")}</p>}
                    </div>}</>
                  )}
                  {grantResult && (
                    <SpokenMessage as="div" urgent={/(?:ailed|Unconfirmed)$/u.test(grantResult.outcome)} className="xus-note xus-note--pad">
                      <p><GrantResultSentence
                        sentence={(name) => t(GRANT_RESULT_KEYS[grantResult.outcome], {
                          name,
                          role: t(ROLE_LABEL_KEYS[grantResult.role]),
                          reason: grantResult.reasonKey ? t(grantResult.reasonKey) : "",
                        })}
                        result={grantResult}
                      /></p>
                      {/* Mirrors loadMemberApp: with the staff two-step policy on,
                          a grantee without an authenticator app loads with no
                          staff roles at all, so the next-load promise is made
                          only when it holds. The roster lists role holders only,
                          so a first grant is absent until the post-grant reload,
                          and an unread roster or policy is unknown: then the
                          note says what decides it instead of promising. */}
                      {(grantResult.outcome === "done" || grantResult.outcome === "noop") && (() => {
                        const vars = { name: grantResult.shortName ?? grantResult.name, role: t(ROLE_LABEL_KEYS[grantResult.role]) };
                        const row = desk?.mfa ? mfaStaff.find((item) => item.userId === grantResult.userId) : null;
                        const standing = mfaPolicy && !mfaPolicy.requireStaffMfa ? "visible"
                          : mfaPolicy?.requireStaffMfa && row ? (row.totpVerified ? "visible" : "paused")
                            : "unknown";
                        if (standing === "paused") return <p>{t("admin.grantResultMfa", vars)}</p>;
                        if (grantResult.outcome !== "done") return null;
                        return <p>{t(standing === "visible" ? "admin.grantResultVisible" : "admin.grantResultMfaUnknown", vars)}</p>;
                      })()}
                    </SpokenMessage>
                  )}
                  {results !== null && results.length === 0 && <p className="xus-note xus-note--pad">{t("admin.searchEmpty")}</p>}
                  {canManageOrganizationRoles && results?.every(isSelf) && (
                    <p className="xus-note xus-note--pad">
                      <SpokenMessage as="span">{t("admin.promoteInviteFirst")}</SpokenMessage>{" "}
                      <DeskPageLink path="/m/admin/invitations">{t("admin.inviteTitle")}</DeskPageLink>
                      {" · "}
                      <DeskPageLink path="/m/admin/roster-import">{t("roster.importTitle")}</DeskPageLink>
                    </p>
                  )}
                </div>
                {(results || []).map((person) => (
                  <div key={person.userId} className="xus-row">
                    <span className="xus-av">{person.initials}</span>
                    <div className="xus-rowmain">
                      <strong className="xus-name">{person.fullName}</strong>
                      {/* Tenure, chapter, and a short stable ID suffix let an admin
                          distinguish duplicate names without exposing the
                          member's full opaque identifier. */}
                      <small className="xus-meta">
                        {memberIdentityContext(person, t)}
                      </small>
                      <small className="xus-meta">{memberReference(person, t)}</small>
                      <span className="xus-chiprow">
                        {(person.roles || []).map((role) => (
                          <span key={role} className="reward-chip reward-chip--tier">{ROLE_LABEL_KEYS[role] ? t(ROLE_LABEL_KEYS[role]) : role}</span>
                        ))}
                      </span>
                    </div>
                    <span className="xus-rowact">
                      {canManageOrganizationRoles && (
                        <span className="xus-reasoned"><BusyButton type="button" className="xus-btn xus-btn--go" aria-label={!roleToGrant ? t("admin.grantForNone", { name: memberActionName(person, t) }) : roleToGrant === "steward" ? t("access.assignUnitFor", { name: memberActionName(person, t) }) : t("admin.grantFor", { role: t(ROLE_LABEL_KEYS[roleToGrant]), name: memberActionName(person, t) })} pending={busy} disabled={!roleToGrant || (roleToGrant !== "steward" && (person.roles || []).includes(roleToGrant)) || (roleToGrant === "steward" && !stewardGrantUnit)}
                          disabledReason={!roleToGrant ? t("admin.grantNeedsRole") : roleToGrant === "steward" ? t("admin.grantNeedsUnit") : t("admin.grantAlreadyHeld", { role: t(ROLE_LABEL_KEYS[roleToGrant]) })} onClick={() => { setGrantResult(null); setAskingGrant({ person, role: roleToGrant, unit: roleToGrant === "steward" ? stewardGrantUnit : null }); }}>
                          {t(roleToGrant === "steward" ? "access.assignUnit" : "admin.grant")}
                        </BusyButton></span>
                      )}
                      {/* The way back in for a member who enrolled TOTP and lost the
                          device: GoTrue refuses to unenrol a verified factor from
                          the aal1 session they are stuck at, and a fresh magic link
                          lands them at aal1 too. Confirmed because it genuinely
                          lowers that member's account security. */}
                      {!isSelf(person) && (
                        // blocked-control: only while this person's reset confirmation dialog is open over the page
                        <BusyButton
                          type="button"
                          className="xus-btn"
                          aria-label={t("admin.resetMfaFor", { name: memberActionName(person, t) })}
                          pending={busy} disabled={confirmingMfa?.userId === person.userId}
                          onClick={() => setConfirmingMfa(person)}
                        >
                          {t("admin.resetMfa")}
                        </BusyButton>
                      )}
                    </span>
                  </div>
                ))}
              </article>
            </section></WorkspaceSection>

            <WorkspaceSection name="admin-mfa"><article id="admin-mfa" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><ShieldCheck size={18} /></span>
                <div className="xus-cardhead__copy">
                  <WorkspaceCardTitle outline as="h3" className="xus-cardttl">{t("admin.mfaTitle")}</WorkspaceCardTitle>
                  <p className="xus-cardsub">{t("admin.mfaSub")}</p>
                </div>
              </header>
              {mfaUnavailable && (
                <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("admin.mfaUnavailable")}</p>
                  <button type="button" className="xus-btn" onClick={load}>{t("app.tryAgain")}</button>
                </div>
              )}
              {/* The org policy (UB-IDN-03). Rendered above the roster because
                  it is the control the roster exists to inform: the roster says
                  who is unprotected, this says whether that costs them anything.
                  Kept OUTSIDE the mfaUnavailable branch — the two reads are
                  independent RPCs, and losing the roster is no reason to hide a
                  security control that loaded fine. */}
              {chapterScopedAdmin ? (
                <div className="xus-cardbody">
                  <p className="xus-eyebrow">{t("admin.mfaPolicyTitle")}</p>
                  <p className="xus-note" role="note" data-organization-role-refusal="">{t("admin.mfaPolicyChapterOnly")}</p>
                </div>
              ) : mfaPolicy === null ? (
                <div className="xus-cardbody">
                  <p className="xus-note">{t("admin.mfaPolicyUnavailable")}</p>
                </div>
              ) : (
                <div className="xus-cardbody">
                  <p className="xus-eyebrow">{t("admin.mfaPolicyTitle")}</p>
                  <p className="xus-note">
                    {mfaPolicy.requireStaffMfa ? t("admin.mfaPolicyOn") : t("admin.mfaPolicyOff")}
                  </p>
                  <p className="xus-note">{t(mfaPolicy.requireStaffMfa ? "admin.mfaPolicySource" : "admin.mfaPolicyRecommendation")}</p>
                  {/* The reader checks verified apps for staff and the caller’s
                      current verified passkey session. */}
                  {!mfaPolicy.requireStaffMfa && mfaPolicy.staffTotal > mfaPolicy.staffEnrolled && (
                    <p className="xus-note xus-note--pad">
                      {t("admin.mfaPolicyImpact", { count: mfaPolicy.staffTotal - mfaPolicy.staffEnrolled, total: mfaPolicy.staffTotal })}
                    </p>
                  )}
                  {/* The server refuses this exact case; disabling the button
                      says so before the press rather than after the error. */}
                  {/* "staff must set up" beside half the staff
                      reading Off needs the count of who has not yet. */}
                  {mfaPolicy.requireStaffMfa && mfaPolicy.staffTotal > mfaPolicy.staffEnrolled && (
                    <p className="xus-note xus-note--pad">
                      {t(mfaPolicy.staffTotal === 1 ? "admin.mfaPolicyWaitingOnly" : countKey("admin.mfaPolicyWaiting", mfaPolicy.staffTotal - mfaPolicy.staffEnrolled), { count: mfaPolicy.staffTotal - mfaPolicy.staffEnrolled, total: mfaPolicy.staffTotal })}
                    </p>
                  )}
                  {mfaPolicy.staffTotal > mfaPolicy.staffEnrolled && (
                    <p className="xus-note">{t("admin.mfaPolicyCountsScope")}</p>
                  )}
                  {!mfaPolicy.requireStaffMfa && !mfaPolicy.callerEnrolled && (
                    <p className="xus-note xus-note--pad"><TwoStepSettingsLink>{t("admin.mfaPolicySelfFirst")}</TwoStepSettingsLink></p>
                  )}
                  {!mfaPolicy.requireStaffMfa && <div className="xus-btnrow">
                    {/* blocked-control: the note above says to set up your own authenticator app first and links to it */}
                    <BusyButton
                      type="button"
                      className={`xus-btn ${mfaPolicy.requireStaffMfa ? "" : "xus-btn--go"}`}
                      pending={busy} disabled={!mfaPolicy.requireStaffMfa && !mfaPolicy.callerEnrolled}
                      onClick={() => run(
                        () => api.setStaffMfaPolicy(true),
                        mfaPolicy.requireStaffMfa ? "admin.mfaPolicyDisabled" : "admin.mfaPolicyEnabled",
                      )}
                    >
                      {mfaPolicy.requireStaffMfa ? t("admin.mfaPolicyDisable") : t("admin.mfaPolicyEnable")}
                    </BusyButton>
                  </div>}
                  <p className="xus-note">{t(mfaPolicy.requireMemberMfa ? "admin.mfaMembersOn" : "admin.mfaMembersOff")}</p>
                  <p className="xus-note">{t("admin.mfaMembersImpact")}</p>
                  <div className="xus-btnrow">
                    <BusyButton type="button" className="xus-btn" pending={busy} disabled={!mfaPolicy.callerEnrolled || !api.setMemberMfaPolicy}
                      disabledReason={t(mfaPolicy.callerEnrolled ? "admin.mfaMembersUnavailable" : "admin.mfaMembersSelfFirst")}
                      onClick={() => run(() => api.setMemberMfaPolicy(!mfaPolicy.requireMemberMfa), "admin.mfaMembersSaved")}>
                      {t(mfaPolicy.requireMemberMfa ? "admin.mfaMembersDisable" : "admin.mfaMembersEnable")}
                    </BusyButton>
                  </div>
                </div>
              )}
              {!mfaUnavailable && (
                <>
                  <div className="xus-cardbody">
                    <p className="xus-note">
                      {deskScope && <>{t(deskScope === "organization" ? "admin.mfaScopeOrganization" : "admin.mfaScopeChapter")}{" "}</>}
                      {t("admin.mfaSummary", { on: mfaStaffOn, total: mfaStaff.length })} · {t(countKey("admin.mfaMemberTotal", desk.mfa?.enrolledMembers ?? 0), { count: desk.mfa?.enrolledMembers ?? 0 })}
                    </p>
                    {/* UB-IDN-03: the roster counts TOTP; verified key sign-in can meet policy separately. */}
                    <p className="xus-note xus-note--pad">{t("admin.mfaRosterExplanation")}</p>
                    {mfaStaff.some((person) => !person.totpVerified && !isSelf(person)) && (
                      <p className="xus-note xus-note--pad">{t("admin.mfaResetOffHelp")}</p>
                    )}
                    {mfaStaff.length === 0 && <p className="xus-note xus-note--pad">{t("admin.mfaEmpty")}</p>}
                  </div>
                  {workspaceListRows(mfaRoster, visibleRows.mfa, Boolean(workspace)).map((person) => (
                    <div key={person.userId} className="xus-row">
                      <span className="xus-av">{person.initials}</span>
                      <div className="xus-rowmain">
                        <strong className="xus-name">{person.fullName}</strong>
                        <small className="xus-meta">
                          {/* This security roster merges both grant scopes. */}
                          {(person.roles || []).map((role) => (role === "vp" ? t("admin.roleVpAccess") : ROLE_LABEL_KEYS[role] ? t(ROLE_LABEL_KEYS[role]) : role)).join(" · ")}
                        </small>
                        {selfMfaNote(person)}
                      </div>
                      <span className={`xus-rowact${isSelf(person) ? " xus-rowact--wrap" : ""}`}>
                        {/* An account with no verified app needs attention, so its chip is amber. */}
                        <Chip tone={person.totpVerified ? "ok" : "due"} size="compact" className="xus-chip" data-status={person.totpVerified ? "verified" : "unverified"}>
                          <span className="xus-chip__ic" aria-hidden="true">{person.totpVerified ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}</span>
                          <span>{person.totpVerified ? [t("admin.mfaOn"), formatReaderDay(person.verifiedAt, lang, groupZones, organizationTimeZone)].filter(Boolean).join(" · ") : t("admin.mfaOff")}</span>
                        </Chip>
                        {/* This count is for non-app factors recorded in the
                            roster; it does not represent passkey sign-ins. */}
                        {Number(person.otherFactors) > 0 && (
                          <span className="xus-chip xus-chip--note">{person.otherFactors === 1 ? t("admin.mfaOtherOne") : t("admin.mfaOther", { count: person.otherFactors })}</span>
                        )}
                        {/* Same audited reset as the member search, offered where
                            an admin actually looks when a staffer is locked out.
                            Never on the admin's own row: begin_mfa_reset refuses
                            self, so that row names the recovery codes instead.
                            Kept on Off rows too (gate read): the reset
                            deletes every factor GoTrue lists, unverified ones
                            included, and releases recovery locks and sessions;
                            this row counts verified factors only, so it can
                            never show there is nothing to reset. */}
                        {isSelf(person) ? selfMfaChip : (
                          /* A quiet text action, so the
                              roster reads as names and status; the dialog still confirms. */
                          // blocked-control: only while this person's reset confirmation dialog is open over the page
                          <BusyButton
                            type="button"
                            className="admin-mfa-reset"
                            aria-label={t("admin.resetMfaFor", { name: memberActionName(person, t) })}
                            pending={busy} disabled={confirmingMfa?.userId === person.userId}
                            onClick={() => setConfirmingMfa(person)}
                          >
                            {t("admin.resetMemberMfa")}
                          </BusyButton>
                        )}
                      </span>
                    </div>
                  ))}
                  <WorkspaceListPager count={mfaStaff.length} end={visibleRows.mfa} onChange={(end) => setVisibleRows(current => ({ ...current, mfa: end }))}>{mfaStaff.length > visibleRows.mfa && <button type="button" className="xus-btn xus-show-more" onClick={() => revealMore("mfa")}>{t("coordinator.showMore", { count: mfaStaff.length - visibleRows.mfa })}</button>}</WorkspaceListPager>
                </>
              )}
            </article></WorkspaceSection>

            {/* Preservation orders live on the organization-ledger page: every
                place/release is a `message.legal_hold_*` ledger event, and the
                ledger card beneath is where an admin reads them back. */}
            <WorkspaceSection name="admin-organization-audit"><article id="admin-legal-holds" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><Lock size={18} /></span>
                <div className="xus-cardhead__copy">
                  <h2 className="xus-cardttl">{t("admin.legalHoldsTitle")}</h2>
                  <p className="xus-cardsub">{t("admin.legalHoldsSub")}</p>
                </div>
              </header>
              {api.loadHoldConversations && <div className="xus-cardbody">
                <form className="xus-searchrow" onSubmit={searchHoldConversations}>
                  <label className="xus-field">{t("admin.legalHoldSearch")}
                    <input className="xus-input" value={holdQuery} onChange={(event) => { setHoldQuery(event.target.value); setHoldConversations(null); }} />
                  </label>
                  <BusyButton type="submit" className="xus-btn" pending={holdSearchBusy}>{t("admin.legalHoldFind")}</BusyButton>
                </form>
                {holdSearchError && <p role="alert">{t("admin.legalHoldsUnavailable")}</p>}
                {holdSearchBusy && <p role="status">{t("app.loading")}</p>}
                {!holdSearchError && holdConversations?.rows.length === 0 && !holdConversations.note && <p>{t("steward.noMatches")}</p>}
                {holdConversations?.note && <SpokenMessage className="xus-note">{t(holdConversations.note === "end" ? "admin.legalHoldNoMore" : "admin.legalHoldRepeated")}</SpokenMessage>}
                {holdConversations?.rows.map((conversation) => <div className="xus-row" key={conversation.id}>
                  <div className="xus-rowmain"><strong>{conversation.memberName}</strong><small className="xus-meta">{systemConversationTitle(conversation.title, t)}</small></div>
                  <button type="button" className="xus-btn" onClick={() => setSelectedHoldConversation(conversation)}>{t("admin.legalHoldManage")}</button>
                </div>)}
                {holdConversations?.nextCursor && <BusyButton className="xus-btn" type="button" pending={holdSearchBusy} onClick={() => searchHoldConversations(null, holdConversations.nextCursor)}>{t("admin.legalHoldNext")}</BusyButton>}
              </div>}
              {legalHolds.loading && <p className="xus-note" role="status">{t("app.loading")}</p>}
              {legalHolds.error && (
                <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("admin.legalHoldsUnavailable")}</p>
                  {api.listLegalHolds && <button type="button" className="xus-btn" onClick={loadLegalHolds}>{t("app.tryAgain")}</button>}
                </div>
              )}
              {!legalHolds.error && !legalHolds.loading && legalHolds.rows.length === 0 && (
                <div className="xus-cardbody">
                  <p className="xus-note">{t("admin.legalHoldsEmpty")}</p>
                </div>
              )}
              {!legalHolds.error && legalHolds.rows.map((hold) => {
                const date = formatGroupMoment(hold.placedAt, lang, organizationTimeZone, regionalFormats);
                const reason = t(`steward.legalHoldReason.${hold.reasonCode}`);
                return <div key={hold.conversationId} className="xus-row">
                  <span className="xus-av">{hold.memberInitials}</span>
                  <div className="xus-rowmain">
                    <strong className="xus-name">{(hold.memberName || t("admin.legalHoldUnnamed"))}</strong>
                    <small className="xus-meta">{t("admin.legalHoldConversation", { title: systemConversationTitle(hold.conversationTitle, t) })}</small>
                    <small className="xus-meta">
                      {date ? t("admin.legalHoldSince", { reason, date }) : `${reason} · ${t("operations.audit.timeUnavailable")}`}
                    </small>
                  </div>
                  <span className="xus-rowact">
                    {api.releaseLegalHold && (
                      <BusyButton
                        type="button"
                        className="xus-btn"
                        aria-label={t("admin.legalHoldReleaseFor", { name: (hold.memberName || t("admin.legalHoldUnnamed")) })}
                        pending={busy}
                        onClick={(event) => { holdOpener.current = event.currentTarget; setConfirmingHold(hold.conversationId); }}
                      >
                        {t("admin.legalHoldRelease")}
                      </BusyButton>
                    )}
                  </span>
                  {confirmingHold === hold.conversationId && (
                    <div role="group" aria-label={t("admin.legalHoldReleaseFor", { name: (hold.memberName || t("admin.legalHoldUnnamed")) })} className="xus-confirm">
                      <p className="xus-note">{t("admin.legalHoldReleaseConfirm", { name: (hold.memberName || t("admin.legalHoldUnnamed")) })}</p>
                      <div className="xus-btnrow">
                        <BusyButton type="button" className="xus-btn xus-btn--danger" aria-label={t("admin.legalHoldReleaseGoFor", { name: (hold.memberName || t("admin.legalHoldUnnamed")) })} pending={busy} onClick={() => releaseLegalHold(hold)}>
                          {t("admin.legalHoldReleaseGo")}
                        </BusyButton>
                        <BusyButton type="button" className="xus-btn" pending={busy} autoFocus onClick={() => setConfirmingHold(null)}>
                          {t("admin.cancel")}
                        </BusyButton>
                      </div>
                    </div>
                  )}
                </div>;
              })}
            </article></WorkspaceSection>

            <WorkspaceSection name="admin-compass-governance">{sampleLive && compassAiGovernance === null
              ? <AdminDemoUnavailable id="admin-compass-governance" title={t("admin.compassGovernanceTitle")} reason={t("admin.demoCompassGovernance")} />
              : <CompassGovernanceCard governance={compassAiGovernance} api={api} busy={busy} run={run} t={t} />}
            </WorkspaceSection>

            {/* An unread event list gets no authoring card: edit, cancel and
                delete act on rows the desk could not read. */}
            <WorkspaceSection name="admin-events">{eventsNeedChapter || eventsUnavailable ? (
              <article id="admin-events" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
                <WorkspaceCardHead title={t("admin.eventsTitle")}><header className="xus-cardhead">
                  <span className="xus-glyph" aria-hidden="true"><CalendarDays size={18} /></span>
                  <div className="xus-cardhead__copy">
                    <h3 className="xus-cardttl">{t("admin.eventsTitle")}</h3>
                  </div>
                </header></WorkspaceCardHead>
                {eventsNeedChapter ? (
                  <div className="xus-cardbody">
                    {noChapterYet ? <>
                      <p className="xus-note">{t("eventsDesk.none")}</p>
                      <NoChapterYetNotice />
                    </> : <>
                      <p className="xus-note">{t("eventsDesk.needsChapter")}</p>
                      {data.member.organizationRoles?.includes("admin") && <ChapterSetupLink />}
                    </>}
                  </div>
                ) : <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("admin.eventsUnavailable")}</p>
                  <button type="button" className="xus-btn admin-panel-retry" onClick={load}>{t("app.tryAgain")}</button>
                </div>}
              </article>
            ) : <EventAuthoringCard renderConnectedActions={renderConnectedEventActions} events={events} api={api} onNotice={onNotice} reload={reloadEvents} chapterName={data.member.chapterName} chapterId={data.member.chapterId} emptyKey="eventsDesk.empty" />}</WorkspaceSection>

            <WorkspaceSection name="admin-form-templates"><AdminFormTemplateEditor api={api} demo={demo} /><AdminOrganizationHtmlForms api={api} demo={demo} /></WorkspaceSection>

            <WorkspaceSection name="admin-governance"><article id="admin-governance" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead"><span className="xus-glyph" aria-hidden="true"><ShieldCheck size={18} /></span><div className="xus-cardhead__copy"><h2 className="xus-cardttl">{t("admin.governanceTitle")}</h2><p className="xus-cardsub">{t("admin.governanceSub")}</p></div></header>
              {governanceUnavailable && <div className="xus-cardbody"><p className="xus-note">{t("admin.governanceUnavailable")}</p></div>}
              {!governanceUnavailable && governance.length === 0 && <div className="xus-cardbody"><p className="xus-note">{t("admin.governanceEmpty")}</p></div>}
              {workspaceListRows(governance, visibleRows.governance, Boolean(workspace)).map((item) => {
                // The Status select starts on the request's own status. A
                // submitted request has no outcome yet, so a written response
                // alone never marks it fulfilled. A closed one
                // stays read-only until an admin reopens it.
                // An unknown or missing status shows the translated "Choose the
                // outcome" placeholder, never a raw key or an uncontrolled select.
                const knownStatus = GOVERNANCE_STATUSES.includes(item.status) ? item.status : "";
                const closed = GOVERNANCE_CLOSED_STATUSES.has(knownStatus);
                const savedDraft = liveGovernanceDraft(governanceDrafts, item);
                const draft = { from: item.status, status: savedDraft?.status ?? knownStatus, response: savedDraft?.response || "", reopened: savedDraft?.reopened === true };
                const editing = !closed || draft.reopened;
                return <div className="xus-cardbody" key={item.id}>
                  {/* The request's status is a chip beside its name, not a word after the date. */}
                  <p className="xus-statushead"><strong>{item.requesterName} · {t(`admin.governanceType.${item.requestType}`)}</strong>{knownStatus && <Chip tone={statusTone(knownStatus)} size="compact" className="xus-chip" data-status={knownStatus}>{t(`admin.governanceStatus.${knownStatus}`)}</Chip>}</p>
                  <p className="xus-note">{item.details}</p>
                  <small>{formatGroupMoment(item.createdAt, lang, organizationTimeZone, regionalFormats)}</small>
                  {item.response && <blockquote>{item.response}</blockquote>}
                  {editing ? <form className="xus-form" onSubmit={(event) => submitGovernance(event, item.id)}>
                    <label className="xus-field">{t("admin.governanceStatus")}<select className="xus-input" required value={draft.status} onChange={(event) => setGovernanceDrafts((current) => ({ ...current, [item.id]: { ...draft, status: event.target.value } }))}>{!GOVERNANCE_OUTCOMES.includes(draft.status) && <option value={draft.status} disabled>{draft.status ? t(`admin.governanceStatus.${draft.status}`) : t("admin.governanceChooseOutcome")}</option>}{GOVERNANCE_OUTCOMES.map((outcome) => <option key={outcome} value={outcome}>{t(`admin.governanceStatus.${outcome}`)}</option>)}</select></label>
                    <label className="xus-field">{t("admin.governanceResponse")}<textarea className="xus-input xus-input--area" maxLength={10000} required value={draft.response} onChange={(event) => setGovernanceDrafts((current) => ({ ...current, [item.id]: { ...draft, response: event.target.value } }))} /></label>
                    <div className="xus-btnrow">
                      <span className="xus-reasoned"><BusyButton className="xus-btn xus-btn--go" type="submit" pending={busy} disabled={!GOVERNANCE_OUTCOMES.includes(draft.status) || !draft.response.trim()} disabledReason={t(GOVERNANCE_OUTCOMES.includes(draft.status) ? "admin.governanceNeedsResponse" : "admin.governanceNeedsOutcome")}>{t("admin.governanceSave")}</BusyButton></span>
                      {closed && <button type="button" className="xus-btn" onClick={() => setGovernanceDrafts((current) => dropGovernanceDraft(current, item.id))}>{t("admin.cancel")}</button>}
                    </div>
                  </form> : <div className="xus-btnrow">
                    <button type="button" className="xus-btn" onClick={() => setGovernanceDrafts((current) => ({ ...current, [item.id]: { from: item.status, status: knownStatus, response: "", reopened: true } }))}>{t("admin.governanceReopen")}</button>
                  </div>}
                </div>;
              })}
              <WorkspaceListPager count={governance.length} end={visibleRows.governance} onChange={(end) => setVisibleRows(current => ({ ...current, governance: end }))}>{governance.length > visibleRows.governance && <button type="button" className="xus-btn xus-show-more" onClick={() => revealMore("governance")}>{t("coordinator.showMore", { count: governance.length - visibleRows.governance })}</button>}</WorkspaceListPager>
            </article>
            {/* The
                claims, the organization audit ledger and job health read through
                private.has_organization_role(org, array['admin']) too. */}
            {!demo && (chapterScopedAdmin
              ? chapterOnlyRefusal("admin-leadership-claims", "leadershipClaims.title")
              : <LeadershipClaimsPanel api={api} onNotice={onNotice} />)}</WorkspaceSection>

            <WorkspaceSection name="admin-audit"><article id="admin-audit" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><ClipboardList size={18} /></span>
                <div className="xus-cardhead__copy">
                  <WorkspaceCardTitle outline as="h3" className="xus-cardttl">{t("admin.auditTitle")}</WorkspaceCardTitle>
                  <p className="xus-cardsub">{t("admin.auditSub")}</p>
                </div>
              </header>
              {auditUnavailable && (
                <div className="xus-cardbody xus-inline">
                  <p className="xus-note">{t("admin.auditUnavailable")}</p>
                  <button type="button" className="xus-btn" onClick={load}>{t("app.tryAgain")}</button>
                </div>
              )}
              {!auditUnavailable && audit.length === 0 && (
                <div className="xus-cardbody">
                  <p className="xus-note">{t("admin.auditEmpty")}</p>
                </div>
              )}
              {workspaceListRows(audit, visibleRows.audit, Boolean(workspace)).map((item) => (
                <div key={item.id} className="xus-arow">
                  <p className="xus-atext" title={t("admin.auditActionCode", { code: item.action })} data-audit-action={item.action}>{auditText(item, t, auditChapterName, auditRewardLabel)}</p>
                  <small className="xus-atime">{formatGroupMoment(item.createdAt, lang, organizationTimeZone, regionalFormats) || t("operations.audit.timeUnavailable")}</small>
                  {auditUnnamedRewardKey(item, auditRewardLabel) && <TemplateKeyDetails summary={t("admin.templates.technicalDetails")} name={t("admin.templates.technicalDetailsAria", { title: auditText(item, t, auditChapterName, auditRewardLabel) })} label={t("admin.auditRewardKeyValue", { key: auditUnnamedRewardKey(item, auditRewardLabel) })} />}
                </div>
              ))}
              <WorkspaceListPager count={audit.length} end={visibleRows.audit} onChange={(end) => setVisibleRows(current => ({ ...current, audit: end }))}>{audit.length > visibleRows.audit && <button type="button" className="xus-btn xus-show-more" onClick={() => revealMore("audit")}>{t("coordinator.showMore", { count: audit.length - visibleRows.audit })}</button>}</WorkspaceListPager>
            </article></WorkspaceSection>

            {chapterScopedAdmin ? <>
              <WorkspaceSection name="admin-organization-audit">{chapterOnlyRefusal("admin-organization-audit", "operations.audit.title")}</WorkspaceSection>
              <WorkspaceSection name="admin-job-health">{chapterOnlyRefusal("admin-job-health", "operations.jobHealth.title")}</WorkspaceSection>
            </> : <WorkspaceSection name={["admin-organization-audit","admin-job-health"]}>{isValidElement(operationsHealth) ? cloneElement(operationsHealth, { heldScope }) : operationsHealth}</WorkspaceSection>}

            <WorkspaceSection name="admin-leadership-reviews"><article id="admin-leadership-reviews" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
              <header className="xus-cardhead">
                <span className="xus-glyph" aria-hidden="true"><CheckCircle2 size={18} /></span>
                <div className="xus-cardhead__copy">
                  <WorkspaceCardTitle outline as="h3" className="xus-cardttl">{t("admin.leadershipReviewsTitle")}</WorkspaceCardTitle>
                  <p className="xus-cardsub">{t("admin.leadershipReviewsSub")}</p>
                </div>
              </header>
              {reviewsUnavailable && <div className="xus-cardbody xus-inline"><p className="xus-note">{t("admin.leadershipReviewsUnavailable")}</p><button type="button" className="xus-btn" onClick={load}>{t("app.tryAgain")}</button></div>}
              {!reviewsUnavailable && leadershipReviews.length === 0 && <div className="xus-cardbody"><p className="xus-note">{t("admin.leadershipReviewsEmpty")}</p></div>}
              {workspaceListRows(leadershipReviews, visibleRows.reviews, Boolean(workspace)).map((item) => (
                <div key={`${item.caseId}:${item.reviewedAt}`} className="xus-arow">
                  {/* An overdue case is named by its reference, never a title or topic. */}
                  <p className="xus-atext">{t("vp.caseReference", { reference: item.caseReference })} — {item.reviewerName ? t("admin.leadershipReviewBy", { name: item.reviewerName }) : t("admin.leadershipReviewNameUnavailable")}</p>
                  <small className="xus-atime">{formatGroupMoment(item.reviewedAt, lang, organizationTimeZone, regionalFormats)}</small>
                </div>
              ))}
              <WorkspaceListPager count={leadershipReviews.length} end={visibleRows.reviews} onChange={(end) => setVisibleRows(current => ({ ...current, reviews: end }))}>{leadershipReviews.length > visibleRows.reviews && <button type="button" className="xus-btn xus-show-more" onClick={() => revealMore("reviews")}>{t("coordinator.showMore", { count: leadershipReviews.length - visibleRows.reviews })}</button>}</WorkspaceListPager>
            </article></WorkspaceSection>
            <WorkspaceSection name="admin-appointments"><ChapterAppointmentsPanel api={api} onNotice={onNotice} chapterId={data.member?.chapterId} /></WorkspaceSection>
          </>
        )}
      </div>
      {reviewTarget && <RosterRemovalReview
        key={JSON.stringify([reviewTarget.userId, confirmingRole.role, reviewTarget.fullName])}
        person={reviewTarget} role={confirmingRole.role} label={t(ROLE_LABEL_KEYS[confirmingRole.role])}
        name={rosterName(reviewTarget)} organizationId={data.member.organizationId} api={api.directoryRoles}
        busy={busy} onClose={() => setConfirmingRole(null)} onApply={removeReviewedRole}
      />}
      {confirmingRole && canManageOrganizationRoles && !requiresRosterPreview(confirmingRole.role) && <ConfirmActionDialog
        title={t("admin.removeRoleConfirm", { name: confirmingRole.person.fullName || memberActionName(confirmingRole.person, t), role: t(ROLE_LABEL_KEYS[confirmingRole.role]) })}
        effects={[t("admin.removeRoleEffect", { role: t(ROLE_LABEL_KEYS[confirmingRole.role]) })]}
        affected={memberActionName(confirmingRole.person, t)}
        confirmLabel={t("admin.removeRoleGo", { role: t(ROLE_LABEL_KEYS[confirmingRole.role]) })}
        destructive
        onClose={() => setConfirmingRole(null)}
        onConfirm={() => {
          const { person, role } = confirmingRole;
          setConfirmingRole(null);
          void revoke(person, role);
        }}
      />}
      {askingGrant && canManageOrganizationRoles && <ConfirmActionDialog
        title={t(assigningUnit ? "access.askAssign" : askingGrant.unit ? "access.askGrant" : "admin.grantAsk", { name: askingGrant.person.fullName || memberActionName(askingGrant.person, t), role: t(ROLE_LABEL_KEYS[askingGrant.role]), unit: askingGrant.unit?.name })}
        effects={[askingGrant.unit ? t("access.askCovers", { scope: `${t("access.unit")}: ${askingGrant.unit.name}${askingGrant.unit.chapterName ? ` (${askingGrant.unit.chapterName})` : ""}` })
            : t("admin.grantAskEffect", { role: t(ROLE_LABEL_KEYS[askingGrant.role]) }),
          assigningUnit && t("admin.grantAskReplacesUnit"),
          askingGrant.role === "admin" && approvalsEnabled && t("access.askApproval")].filter(Boolean)}
        affected={memberActionName(askingGrant.person, t)}
        confirmLabel={t(askingGrant.unit ? "access.assignUnit" : "admin.grantAskGo", { role: t(ROLE_LABEL_KEYS[askingGrant.role]) })}
        onClose={() => setAskingGrant(null)}
        onConfirm={() => { const change = askingGrant; setAskingGrant(null); void grant(change); }}
      />}
      {selectedHoldConversation && <Dialog title={selectedHoldConversation.memberName} onClose={() => setSelectedHoldConversation(null)}>
        <ConversationLegalHoldControls key={selectedHoldConversation.id} conversationId={selectedHoldConversation.id} api={api} onNotice={onNotice} onChange={loadLegalHolds} />
      </Dialog>}
      {confirmingMfa && !isSelf(confirmingMfa) && (
        <Dialog title={t("admin.resetMemberMfa")} onClose={() => setConfirmingMfa(null)} beforeClose={() => !busy} closeBlocked={busy} closeOperationKey={confirmingMfa.userId}>
          <p>{t("admin.resetMfaConfirm", { name: memberActionName(confirmingMfa, t) })}</p>
          <div className="xus-btnrow">
            <BusyButton type="button" className="xus-btn xus-btn--danger" pending={busy}
              aria-label={t("admin.resetMfaGoFor", { name: memberActionName(confirmingMfa, t) })}
              onClick={() => resetMfa(confirmingMfa)}>{t("admin.resetMfaGo")}</BusyButton>
            <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => setConfirmingMfa(null)}>{t("admin.cancel")}</BusyButton>
          </div>
        </Dialog>
      )}
    </div>
  );
}

import { ChannelReplyReader } from '../features/messaging/ReplyThreads.jsx';
import { TrackAsWorkplaceIssue } from "../features/workplaceIssues/TrackAsWorkplaceIssue.jsx";
import { useRoutedTab, RoutedTabLink } from "../components/WorkspacePages.jsx";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "../components/Button.jsx";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { BusyButton, BusyInput } from "../components/BusyControls.jsx";
import { KeptClashes } from "../components/KeptClashes.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { useDropForms, useFormDoubts, useFormSends, useKeptAgain, useKeptForm } from "../lib/keptDrafts.jsx";
import { useKeptFields } from "../lib/keptFields.js";
import { useKeptSharedEdit } from "../lib/keptSharedEdit.js";
import { Bell, BellOff, BookOpen, Bot, ChevronRight, Download, FileText, Handshake, Landmark, MessageSquareText, Pin, Plus, Scale, ShieldCheck, Trash2 } from "lucide-react";
import { Dialog } from "../components/Dialog.jsx";
import { MessageActions } from "../components/MessageActions.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { ChapterSetupLink } from "../components/NoChapterYetNotice.jsx";
import { Pager } from "../components/Pager.jsx";
import { StaffAuthoringHint } from "../components/StaffAuthoringHint.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { EARLIER_HISTORY_RECONCILE_MS, useEarlierHistory } from "../features/messaging/earlierHistory.js";
import { EarlierThreadHistory, usePrependAnchor, withCreatedAt } from "../features/messaging/EarlierThreadHistory.jsx";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { loadOlderChapterDocuments } from "../lib/chapterDocumentHistory.js";
import { loadOlderChapterThreads } from "../lib/chapterThreadHistory.js";
import { usePagedList } from "../lib/usePagedQueue.js";
import { countKey } from "../lib/i18n.js";
import { groupEntryZone, useGroupTimeZones, zoneForGroup, zonePlaceLabel } from "../lib/groupTimeZones.js";
import { UNSET_GROUP_TIME_ZONE, groupTimeZone } from "../lib/zoneTime.js";
import { SharedEditClashes, ignoreHeldKey, ignoreSecondClick, sharedEditDescription, useStopHold } from "../components/SharedEditClashes.jsx";
import { sentFor, stamped } from "../lib/sharedFormEdit.js";
import { SharedEditStop, readStored, sharedEditKeptText, sharedEditStopText, useSharedFormEdit } from "../lib/useSharedFormEdit.js";
import { loadAccessibleKnowledgeArticles } from "../features/knowledge/knowledgeArticlesApi.js";
import { checkDocument, documentValues, readDocumentNow } from "../lib/chapterDocumentEdit.js";
import { postBody, spaceDescription, spaceName, spanishSpaceEdit, spanishValue } from "../lib/bilingualContent.js";
import { isSignInRefusal, rpcErrorKeyStrict, rpcErrorTextAtRender, rpcRefusalKey, sharedDemoAccountRefusalKey, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { isConfirmedRefusal, isOfflineError, isRequestTimeoutError, isUnansweredWrite, isUnconfirmedWrite } from "../lib/outbox.js";
import { STAFF_TOOL_ROLES } from "../lib/staffPlanes.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { KnowledgeWorkspacePanel } from "../features/knowledge/KnowledgeWorkspacePanel.jsx";
import { ArchivedSpacesPanel } from "../features/messaging/ArchivedSpacesPanel.jsx";
import { overlayDemoMessages } from "../features/messaging/demoPractice.js";
import { ChannelMarkUnread } from "../features/messaging/ChannelMarkUnread.jsx";
import { GuideReader } from "../features/knowledge/GuideReader.jsx";
import { useAccessibleKnowledgeArticles } from "../features/knowledge/useAccessibleKnowledgeArticles.js";
import { ChapterFinancePanel } from "../features/finance/ChapterFinancePanel.jsx";
import { ChapterBudgetPanel } from "../components/ChapterBudgetPanel.jsx";
import { RecordPartFocus } from "../components/RecordPartFocus.jsx";
import { OfficerMemberDirectory } from "../components/OfficerMemberDirectory.jsx";
import { InstitutionalRecordsPanel } from "../features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { ChapterAccessPanel } from "../features/chapterAccess/ChapterAccessPanel.jsx";
import { AdminChapterAccess } from "../features/chapterAccess/FormsWithoutSteward.jsx";
import { NoticeGlowControl } from "../features/chapterNotices/NoticeGlow.jsx";
import { ChapterOfficePanel } from "../features/chapterAccess/ChapterOfficePanel.jsx";
import { ChapterOfficeRoleChoice } from "../features/chapterAccess/ChapterOfficeRoleChoice.jsx";
import { RosterOfficeGrants, RosterOfficeSend } from "../features/chapterAccess/RosterOffice.jsx";
import { rosterOfficeEnabled, selectedChapterOfficeRole } from "../lib/chapterOfficeRoles.js";
import { IntakeByTypeCard } from "../components/charts/IntakeByTypeCard.jsx";
import { AppFeedbackEntry } from "../features/appFeedback/AppFeedbackEntry.jsx";
import { useFeedbackOwner } from "../features/appFeedback/useFeedbackOwner.js";
import { readFeedbackDestination, useFeedbackDestination } from "../features/appFeedback/feedbackDestination.js";
import { ChapterLeadershipRecoveryCard } from "../features/governance/ChapterLeadershipRecoveryCard.jsx";
import { minuteInstant } from "../lib/localDateTime.js";
import { typedTimeText } from "../lib/i18n/typedTime.js";
import { GroupClockNote, GroupInstantInput, unresolvedTime } from "../components/GroupTimeInput.jsx";
import { ConnectionSuggestions } from "../features/connectionSuggestions/ConnectionSuggestions.jsx";
import { PartnerOffices } from "../features/connectionSuggestions/PartnerOffices.jsx";
import { createConnectionAdapter } from "../features/connectionSuggestions/adapter.js";
import { UnionNetworkNav } from "../features/unionCatalog/UnionNetworkNav.jsx";
import { unionNetworkCopy } from "../features/unionCatalog/unionNetworkCopy.js";
import { isDeliveredMessage } from "../features/messaging/sourceTask.js";
import { useLandOnMessage } from "../features/messaging/useLandOnMessage.js";
import { ChannelPostModeration, RemovedChannelPost, RemovedTopicTitle, RemoveTopicTitle } from "../features/messaging/ChannelPostModeration.jsx";
import { ReportedPosts } from "../features/messaging/ReportedPosts.jsx";
import { channelPostingErrorKey, channelPostingRefusalKey, isRemovedChannelPost, spacesOpenForPosting } from "../features/messaging/channelModeration.js";
import { useChannelPostRights, useChannelPostingCheck, useChannelRemovals } from "../features/messaging/useChannelModeration.js";
import { BlockedPostLine } from "../features/messaging/BlockedPostLine.jsx";
import { followChannelBlocks, officesUnknown, openWithheldPost, shownChannelPosts } from "../features/messaging/blockedChannelPosts.js";
import { isPermissionRefusal, isSourceGone, mergeLandedMessage } from "../features/connectedWorkflows/landing.js";
import { ContextualPulseSlot } from "../features/engagement/ContextualPulseSlot.jsx";
import { PULSE_HUB_THREAD_KINDS } from "../features/engagement/contextualPulse.js";
import { parseRemindCommand } from "../features/messaging/remindCommand.js";
import { REMIND_HERE_SWITCH, remindHereRefusal } from "../features/messaging/remindHere.js";
import { isFeatureEnabled } from "../lib/featureSwitches.js";
import { DATE_TIME_WITH_ZONE_OPTIONS, formatDateTimeWithZone, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { handshakeCounterparty } from "../lib/handshakeCounterparty.js";
import { channelSettingFor, isChannelControlDisabled, isMuteActive, mentionIdsForBody, nameOnlyMentionsInDraft, appendMentionText, orderThreadsForChannel } from "../features/messaging/channelControls.js";
import { createChannelControlsApi, useChannelControls } from "../features/messaging/channelControlsApi.js";
import { ChannelPostBody, ChannelSettingsDialog, MentionPicker, MentionSearchPanel, PinToggle, channelHasAnyControl } from "../features/messaging/ChannelControls.jsx";
import { ChannelPollCard } from "../components/ChannelPollCard.jsx";
import AltChapterPage from "../alt/record/AltChapterPage.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "../lib/i18n/features/bilingualContentStrings.js";
import "../lib/i18n/features/rightsQuestionsStrings.js";
import "./fern-product-hub.css";
import "./organizeButtons.css";
// A thread's status is a chip (Open blue, Resolved
// green) beside its kind, not a grey word after it.
import { Chip } from "../components/Chip.jsx";
import { statusTone } from "../lib/statusTone.js";
import { duringTypedTextWrite, useStepUpText } from "../lib/stepUpText.js";
import { operationIntent } from "../lib/operationKey.js";
import { failSend, formWords } from "../features/messaging/draftSends.js";

const TAB_ICONS = {
  organize: MessageSquareText,
  voice: Scale,
  library: BookOpen,
  record: Landmark,
  partners: Handshake,
  connections: Handshake,
  governance: ShieldCheck,
};

// Derived, not restated. This was a hand-written Set of the same five role
// names staffPlanes.js already publishes — a second copy of the gate that
// decides who may see a staff affordance, in a file that has no other reason to
// know the role list. Two copies is one copy per way to drift.
const STAFF_ROLES = new Set(STAFF_TOOL_ROLES);
// The roles public.list_channel_mention_candidates treats as staff
// (member_has_role), so the empty picker describes the list the server sends.
const MENTION_STAFF_ROLES = new Set(["steward", "coordinator", "advisor", "admin", "vp"]);

// public.authorize_google_drive_operation refuses list/upload/download unless
// private.has_organization_role(selected org, these five) holds, and that reads
// organization_role_grants only. A chapter-hat steward is staff everywhere else
// in the library, so canStaff alone would offer three controls the server can
// only answer with 42501.
const DRIVE_OPERATION_ROLES = new Set(["steward", "coordinator", "advisor", "admin", "vp"]);

// Chapter tasks have to belong to a workstream on the chapter's OWN list.
// 20260728_..._chapter_tasks_soft_delete_and_workstreams gives chapter_tasks a
// workstream that the prepare trigger case-folds and asserts against
// chapter_workstreams, so a hardcoded "Organizing" is a refused insert for
// every chapter that renamed or never created that entry — and the member sees
// a generic write failure on a button that looked like it would work.
//
// data.workstreams is the chapter's list, name-ordered by the board read. The
// literal survives only as the fallback for a chapter whose list is empty,
// where nothing else can be true.
const FALLBACK_WORKSTREAM = "Organizing";

async function unavailableLifecycleAction() {
  throw new Error("account-lifecycle-unavailable");
}

// Status → chip tone. The prototype's minutes/threads pages carry exactly
// three chip colorways (green = settled, amber = in motion, terra = hot);
// hub statuses across intake/handshakes/governance collapse onto them, with
// a neutral tone for anything unrecognized rather than guessing.
const TONE_BY_STATUS = {
  approved: "green", active: "green", resolved: "green", closed: "green", granted: "green", published: "green", accepted: "green",
  draft: "amber", new: "amber", open: "amber", pending: "amber", proposed: "amber", triaged: "amber", in_review: "amber", requested: "amber",
  urgent: "terra", escalated: "terra", rejected: "terra", blocked: "terra", declined: "terra",
};

function chipTone(status) {
  return TONE_BY_STATUS[String(status || "").toLowerCase()] || "neutral";
}

// UX-UG-WEB-HUB-DIALOG-OPTIONS-AND-LIST-ENUMS-ENGLISH-ONLY-20260920: one
// enum→catalogue-key map per hub enum family. The SAME map renders the dialog
// <option> labels and the list-row echoes, so a given enum value reads
// identically on every surface that shows it (a row can never name a record
// type differently from its own dialog). recordType reuses the records.type.*
// keys the institutional records panel already renders, so the hub and that
// panel name the same record type the same way. An enum the client does not
// know falls back to the raw server value — never a printed catalogue key.
const HUB_ENUM_KEY = {
  visibility: {
    chapter: "hub.visibility.chapter",
    staff: "hub.visibility.staff",
    private: "hub.visibility.private",
    organization: "hub.visibility.organization",
  },
  spaceMemberRole: {
    creator: "hub.spaceMemberRole.creator",
    moderator: "hub.spaceMemberRole.moderator",
    member: "hub.spaceMemberRole.member",
  },
  threadKind: {
    topic: "hub.kind.topic",
    issue: "hub.kind.issue",
    decision: "hub.kind.decision",
  },
  threadStatus: {
    open: "mcases.openChip",
    resolved: "mcases.resolvedChip",
  },
  documentStatus: {
    draft: "records.status.draft",
    published: "records.status.published",
    archived: "records.status.archived",
  },
  knowledgeStatus: {
    draft: "hub.knowledge.draft",
    published: "hub.knowledge.published",
    retired: "hub.knowledge.retiredStatus",
  },
  intakeCategory: {
    workplace_issue: "hub.category.workplace_issue",
    safety: "hub.category.safety",
    question: "hub.category.question",
    app_feedback: "hub.category.app_feedback",
    other: "hub.category.other",
  },
  documentType: {
    contract: "hub.documentType.contract",
    policy: "hub.documentType.policy",
    minutes: "hub.documentType.minutes",
    training: "hub.documentType.training",
    template: "hub.documentType.template",
    other: "hub.documentType.other",
  },
  recordType: {
    minutes: "records.type.minutes",
    decision: "records.type.decision",
    milestone: "records.type.milestone",
    management_contact: "records.type.management_contact",
    member_contact: "records.type.member_contact",
  },
  dataScope: {
    docs_only: "hub.dataScope.docs_only",
    no_member_data: "hub.dataScope.no_member_data",
    aggregate_only: "hub.dataScope.aggregate_only",
  },
  governanceType: {
    access: "admin.governanceType.access",
    correction: "admin.governanceType.correction",
    export: "admin.governanceType.export",
    deletion: "admin.governanceType.deletion",
    retention_question: "admin.governanceType.retention_question",
  },
  governanceStatus: {
    submitted: "admin.governanceStatus.submitted",
    reviewing: "admin.governanceStatus.reviewing",
    fulfilled: "admin.governanceStatus.fulfilled",
    denied: "admin.governanceStatus.denied",
    cancelled: "admin.governanceStatus.cancelled",
  },
};

function hubEnumLabel(t, family, value) {
  const labelKey = HUB_ENUM_KEY[family]?.[value];
  return labelKey ? t(labelKey) : String(value ?? "");
}

// Hub moments (posts, voice items, record entries) show on the open
// chapter's clock: the reader's unit clock when it belongs to that chapter,
// else the chapter's, else the organization's. The hub reads it once and every
// stamp, including those in its dialogs, takes it from here.
const HubClockContext = createContext(undefined);

function useHubClock(chapterId) {
  const zones = useGroupTimeZones()?.zones;
  const memberClock = zones?.memberClock;
  return memberClock && memberClock.chapterId === chapterId
    ? groupTimeZone(memberClock.timeZone) : zoneForGroup(zones, { chapterId });
}

// The clock a time typed in the hub is read on: the one its stamps show, and
// null until it is known. In the dialogs it comes through the same context.
const HubEntryClockContext = createContext(UNSET_GROUP_TIME_ZONE);

function useHubEntryClock(chapterId, shown) {
  return groupEntryZone(useGroupTimeZones(), chapterId ? { chapterId } : null) && shown;
}

function HubTimestamp({ value }) {
  const { lang, regionalFormats } = useLang();
  const text = formatGroupMoment(value, lang, useContext(HubClockContext), regionalFormats);
  return text ? <time dateTime={new Date(value).toISOString()}>{text}</time> : null;
}

// Renders one <option> per known enum value, in catalogue order, keeping the
// submitted value attribute byte-identical to the enum it always carried.
// `omit` hides values a dialog shows conditionally elsewhere on the same line
// (SpaceDialog's organization option, kept only for an existing org-wide row).
function HubEnumOptions({ t, family, omit = [] }) {
  const hidden = new Set(omit);
  return Object.entries(HUB_ENUM_KEY[family])
    .filter(([value]) => !hidden.has(value))
    .map(([value, labelKey]) => (
      <option value={value} key={value}>{t(labelKey)}</option>
    ));
}

function StatusChip({ status, label }) {
  return <span className={`hub2-chip hub2-chip--${chipTone(status)}`}>{label || status}</span>;
}

// Wave 2c: rebuilt to the prototype's minutes + threads visual language
// (pg.minutes 4230–4253, pg.threads 4256–4275 of the design package): an
// in-page `.ph` header (title + one-line sub over a hairline), flush list
// cards with a bold card head and divider rows, standalone thread cards with
// chip + title + meta rows, and the dot-and-connector timeline. The global
// MobileTopBar is mounted by the shell; this view renders no top chrome of
// its own and the Wave-2b `.strip-head` placeholder is gone. onProfile is the
// top bar's avatar and is no longer read here.
// `alt` (REQ-UG-ALT-PORT-MEMBER-PAGES-20261030): under the alternate
// shell the hub draws the prototype's chapter page
// (src/alt/record/AltChapterPage.jsx) around the same sections, staff
// controls and dialogs; the classic page is unchanged.
// Whose question to the server an answer belongs to: another person, union or
// chapter never sees the last one's rights.
const moderationScopeOf = (data) => JSON.stringify([data.member?.id, data.member?.organizationId, data.member?.chapterId, data.roles || []]);

export function ProductHubView({
  recordPartRequest = 0,
  feedbackLogin,
  alt = false,
  onOpenHome = null,
  data,
  chapterSwitch = null,
  chapterWrite = (start) => start(),
  onAssistant,
  onCreateSpace,
  onCreateThread,
  onSendPost,
  practicePosts = null,
  onReadSpace = null,
  onUnreadSpace = null,
  onCreateIntake,
  intakePractice = false,
  intakePracticeVisit = null,
  onTriageIntake,
  onConvertIntake,
  onTrackIntakeAsWorkplaceIssue = null,
  onOpenWorkplaceIssue = null,
  onCreateDocument,
  onSaveKnowledge,
  onRetireKnowledge,
  onCreateRecord,
  onUpdateSpace,
  // The stored space and document, read just before an edit is saved.
  onLoadSpace = null,
  onLoadDocument = null,
  onLoadRecord = null,
  onRestoreArchivedSpace,
  onUpdateDocument,
  onRestoreDocument,
  // Ledger 1142 (3): reads the Library again after a stale-row restore refusal.
  onDocumentsStale = null,
  onUpdateRecord,
  onCreateHandshake,
  onUpdateHandshake = null,
  onCreateGovernance,
  onRetryGovernance = null,
  onRetryIntake = null,
  onGenerateDataExport = unavailableLifecycleAction,
  onDeleteAccount = unavailableLifecycleAction,
  onDeleteIndeterminateClose = () => {},
  deletionPasswordReauth = false,
  onCreateTask,
  onListSpaceMembers,
  onSearchSpaceMembers,
  onSetSpaceMember,
  messagingApi = null,
  renderConnectedActions = null,
  // The member, organization and chapter this page reads for, and the
  // live chapter switch (null, "loading" or "error"), as the events desk gets
  // them. The older-threads list and its pending opening follow both.
  scope = "",
  chapterTransition = null,
  onNotice = () => {},
  notificationOpenIntent = null,
  staffAccess,
  triageAccess,
  groupStepApi = null,
  knowledgeClient = null,
  knowledgeAdminAccess = false,
  knowledgeHealthAccess = false,
  // REQ-UG-ROLE-WORKSPACE-REFUSALS-20261030: the library's staff
  // reads need an organization-wide grant; App says whether the worn role has
  // one. Absent, the library follows the page's staff access as before.
  knowledgeStaffAccess = null,
  // The worn role is a chapter Steward's, without an organization-wide grant.
  knowledgeStewardFiles = false,
  onKnowledgeChanged = null,
  institutionalClient = null,
  leadershipApi = null,
  onOpenSettings = null,
  connectionClient = null,
  connectionActor = null,
  noticePractice = false,
  connectionPreview = false,
  onSelectOfficeRole = null,
  rosterInvite = null,
  preview = false,
  focus = null,
  // REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001: { client,
  // configuration } for the quick check on topic, issue and decision threads.
  pulse = null,
  channelControlsClient = null,
  replyThreadsClient = null,
}) {
  // What this page has sent for each item, for the forms opened again on it.
  const [sentHere] = useState(() => new Map());
  const { t, lang } = useLang();
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const hubClock = useHubClock(data.member?.chapterId || null);
  const hubEntryClock = useHubEntryClock(data.member?.chapterId || null, hubClock);
  const replyScopeKey = JSON.stringify([data.member?.id, data.member?.organizationId, data.member?.chapterId, data.roles, scope]);
  const network = unionNetworkCopy(lang);
  const [tab, setTab] = useRoutedTab("hub", "organize");
  const [knowledgeRefreshEpoch, setKnowledgeRefreshEpoch] = useState(0);
  // Counts saves and archives made from the Library editor, so the Knowledge
  // workspace reloads its separately fetched review list after them.
  const [libraryKnowledgeWrites, setLibraryKnowledgeWrites] = useState(0);
  const [knowledgeReviewScope, setKnowledgeReviewScope] = useState({ scopeKey: "", chapterId: "" });
  // Destructive-operation lock. While this tree's account-deletion request is
  // unresolved (in flight, or returned indeterminate), nothing above the
  // dialog may replace the dialog value: not a deep-link effect refiring on a
  // product object-identity refresh, and not a paired-device hub.dialog
  // application. The dialog's own beforeClose guard covers member-triggered
  // dismissal; this lock covers the parent. A ref, not state — the guard and
  // the effects need the current interval synchronously, and releasing the
  // lock must not re-run the deep-link effects with a dropped replacement.
  const destructiveDialogLockRef = useRef(false);
  // The session-wide face of the lock. The ref protects THIS tree's dialog
  // value synchronously; session.destructiveHold mirrors the same interval
  // through the device-parity bridge so the paired pane's shell can pin its
  // hub view and its mirrored dialog can disarm a duplicate submit
  // (BUG-UG-ACCOUNT-DELETION-SESSION-SCOPE-20260814).
  const [sessionHold, setSessionHold] = useDeviceParityState("session.destructiveHold", false, {
    // A peer that loses a near-simultaneous server race may publish false
    // while THIS tree still owns the request. Keep the shared hold true and
    // reconcile the peer until the local unresolved interval actually ends.
    acceptApplied: (incoming) => !destructiveDialogLockRef.current || incoming === true,
  });
  const setDestructiveDialogLock = useCallback((locked) => {
    if (destructiveDialogLockRef.current === locked) return;
    destructiveDialogLockRef.current = locked;
    setSessionHold(locked);
  }, [setSessionHold]);
  const [dialog, setDialog] = useDeviceParityState("hub.dialog", null, {
    // Local sets pass through (the setter records before dispatching, so
    // incoming === current); foreign values are refused while locked.
    acceptApplied: (incoming, current) => !destructiveDialogLockRef.current || Object.is(incoming, current),
  });
  // Tooling ledger 430: track the active Hub mount and a
  // monotonic dialog visit token so a late write completion or refusal from a
  // departed mount, changed scope, replaced dialog, or reopened same-ID dialog
  // never calls setDialog (which broadcasts its own ref even when unchanged)
  // or announces over the current view.
  const hubMountedRef = useRef(false);
  const dialogVisitRef = useRef(0);
  const lastDialogVisitKeyRef = useRef(null);
  const chapterTransitionRef = useRef(chapterTransition);
  chapterTransitionRef.current = chapterTransition;
  const dialogIdentity = dialog ? `${dialog.type}:${hubDialogTarget(dialog) ?? ""}` : null;
  useLayoutEffect(() => {
    if (lastDialogVisitKeyRef.current !== dialogIdentity) {
      lastDialogVisitKeyRef.current = dialogIdentity;
      dialogVisitRef.current += 1;
    }
  }, [dialogIdentity]);
  // Said after the save, once the dialog has closed.
  const announceKept = (kept) => { if (kept) onNotice(`${t("hub.saved")}. ${kept}`, null, { stay: true }); };
  const closeDialogFor = (opened) => () => {
    if (!hubMountedRef.current || !sameHubDialog(selectionRef.current.dialog, opened)) return;
    dialogVisitRef.current += 1;
    setPinError(null);
    setDialog(null);
  };
  // Every panel-driven open funnels through this guard, so a future opener
  // cannot bypass the lock by construction. The dialogs' own onClose handlers
  // keep the raw setter: while the lock is held the only mounted dialog is
  // the deletion dialog itself, and its close paths are governed by
  // beforeClose plus the lock's release.
  // A link (`?thread=<id>&post=<id>`, or a search hit naming a post) can name a
  // channel thread or post the boot snapshot never loaded: it holds the newest 200
  // threads and 1,000 posts overall, so absence from it proves nothing. When the
  // surface can hydrate (messagingApi.loadChannelLanding) the exact source is read
  // under the member's own row security. `landing` is the one-shot instruction for
  // the open thread dialog, `landed` the hydrated { threadId, thread, post } (kept
  // here, never in the shared dialog value, so no post text enters the parity
  // store), and `landingStatus` how the request stands: null | "loading" |
  // "unavailable" | "failed". A superseded answer (a newer instruction, a manual
  // open, another tab, a different reader, an unmount) is dropped by run number.
  const [landing, setLanding] = useState(null);
  const [landed, setLanded] = useState(null);
  const [landingStatus, setLandingStatus] = useState(null);
  const [dialogNotice, setDialogNotice] = useState(null);
  const [pinError, setPinError] = useState(null);
  const landingRun = useRef(0);
  const landingTarget = useRef(null);
  const channelScope = `${data.member?.id || ""}:${data.member?.organizationId || ""}:${data.member?.chapterId || ""}`;
  const hubScope = scope ? `${scope}\u001f${channelScope}` : channelScope;
  const feedbackKey = JSON.stringify([hubScope, feedbackLogin, connectionActor?.selectedHat || "member"]);
  const feedbackClient = useFeedbackOwner(institutionalClient, data.member?.id, feedbackLogin, tab === "voice" ? feedbackKey : null);
  const readDestination = useCallback(() => readFeedbackDestination(institutionalClient), [institutionalClient]);
  const routed = useFeedbackDestination(tab === "voice" && institutionalClient ? feedbackKey : null, readDestination);
  const { checking, settled, retry } = routed;
  // The fixture preview has no server, so its topic never moves.
  const destination = institutionalClient ? routed.destination : "chapter";
  useEffect(() => {
    if (tab !== "voice") return undefined;
    const active = () => { if (!document.hidden) retry(); };
    window.addEventListener("focus", active);
    window.addEventListener("pageshow", active);
    document.addEventListener("visibilitychange", active);
    return () => {
      window.removeEventListener("focus", active);
      window.removeEventListener("pageshow", active);
      document.removeEventListener("visibilitychange", active);
    };
  }, [tab, retry]);
  const scopeNow = useRef(hubScope);
  scopeNow.current = hubScope;
  const [landingCopy, setLandingCopy] = useState("linkedSource");
  const linkedThreadHandled = useRef(null);
  const cancelLanding = useCallback(() => {
    landingRun.current += 1;
    setLanding(null);
    setLandingStatus(null);
  }, []);
  const openDialog = useCallback((next) => {
    if (destructiveDialogLockRef.current) return;
    cancelLanding();
    dialogVisitRef.current += 1;
    setDialogNotice(null);
    setPinError(null);
    setDialog(next);
  }, [cancelLanding, setDialog]);
  // REQ-UG-CHANNEL-CONTROLS-RESTORED-20261001: per-channel notification
  // choices, pinning, mentions and mention search. No client (preview, or no
  // organization) means no control is offered at all.
  const channelApi = useMemo(() => createChannelControlsApi(channelControlsClient), [channelControlsClient]);
  const { controls: channelControls, applySetting: applyChannelSetting, reload: reloadChannelControls } = useChannelControls(channelApi, channelScope);
  // Server-confirmed pin changes, applied over the loaded snapshot until the
  // next refresh carries them.
  const [pinOverrides, setPinOverrides] = useState({});
  const [pinBusy, setPinBusy] = useState(false);
  const sourceProduct = data.product;
  const product = useMemo(() => {
    if (!sourceProduct) return {};
    const activeSpaces = (sourceProduct.spaces || []).filter((space) => !space.archived_at);
    if (Object.keys(pinOverrides).length === 0 && activeSpaces.length === (sourceProduct.spaces || []).length) return sourceProduct;
    return {
      ...sourceProduct,
      spaces: activeSpaces.map((space) => ({
        ...space,
        threads: (space.threads || []).map((thread) => Object.prototype.hasOwnProperty.call(pinOverrides, thread.id)
          ? { ...thread, pinned_at: pinOverrides[thread.id] }
          : thread),
      })),
    };
  }, [pinOverrides, sourceProduct]);
  const loadedThreads = useMemo(() => (product.spaces || []).flatMap((space) => space.threads || []), [product.spaces]);
  const readerId = data.member?.id ?? null;
  const prevHubScopeRef = useRef({ hubScope, readerId });
  const hubScopeChanged = prevHubScopeRef.current.hubScope !== hubScope;
  const hubScopeFenced = Boolean(chapterTransition) || hubScopeChanged;
  // &: fence thread and document dialogs in the same render as a
  // chapter/scope switch or live chapterTransition, and reconcile non-hydrated
  // threads and documents against fresh product refreshes so omitted rows close
  // cleanly while routine refreshes preserve open dialogs and unsaved input.
  const olderFenced = (stamp) => stamp !== undefined && (Boolean(chapterTransition) || stamp !== hubScope);
  const threadDialogFenced = dialog?.type === "threadDetail" && (hubScopeFenced || olderFenced(dialog.thread?.olderScope));
  const shownLanded = landed && !hubScopeFenced && !olderFenced(landed.olderScope) ? landed : null;
  const rawSpaces = sourceProduct?.spaces ?? null;
  const rawDocuments = sourceProduct?.documents ?? null;
  const itemDialogKey = dialog?.type === "threadDetail"
    ? `thread:${dialog.thread?.id ?? ""}`
    : dialog?.type === "documentDetail"
      ? `documentDetail:${dialog.document?.id ?? ""}`
      : dialog?.type === "documentEdit"
        ? `documentEdit:${dialog.item?.id ?? ""}`
        : null;
  const dialogBaselineRef = useRef({ key: null, spaces: null, documents: null });
  const sameDialogBaseline = itemDialogKey !== null && dialogBaselineRef.current.key === itemDialogKey;
  const liveThread = dialog?.type === "threadDetail" && !threadDialogFenced
    ? loadedThreads.find((thread) => thread.id === dialog.thread?.id) || null
    : null;
  const isHydratedThread = dialog?.type === "threadDetail" && Boolean(shownLanded?.threadId && shownLanded.threadId === dialog.thread?.id);
  const threadOmittedOnRefresh = dialog?.type === "threadDetail"
    && !threadDialogFenced
    && sameDialogBaseline
    && rawSpaces !== dialogBaselineRef.current.spaces
    && !liveThread
    && !isHydratedThread;
  const selectedThread = dialog?.type === "threadDetail" && !threadDialogFenced && !threadOmittedOnRefresh
    ? liveThread || (isHydratedThread ? shownLanded.thread : null) || dialog.thread
    : null;
  const liveDocument = (dialog?.type === "documentDetail" || dialog?.type === "documentEdit") && !hubScopeFenced
    ? (product.documents || []).find((item) => item.id === (dialog.type === "documentDetail" ? dialog.document?.id : dialog.item?.id)) || null
    : null;
  const documentOmittedOnRefresh = (dialog?.type === "documentDetail" || dialog?.type === "documentEdit")
    && !hubScopeFenced
    && sameDialogBaseline
    && rawDocuments !== dialogBaselineRef.current.documents
    && !liveDocument;
  const selectedDocument = (dialog?.type === "documentDetail" || dialog?.type === "documentEdit") && !hubScopeFenced && !documentOmittedOnRefresh
    ? liveDocument || (dialog.type === "documentDetail" ? dialog.document : dialog.item)
    : null;
  const readSpaceId = selectedThread?.space_id;
  useEffect(() => {
    if (readSpaceId && onReadSpace) Promise.resolve(onReadSpace(readSpaceId)).catch(() => {});
    // A changing refresh callback must not write another cursor on each load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readSpaceId]);

  const canStaff = staffAccess ?? (data.roles || []).some((role) => STAFF_ROLES.has(role));
  // A channel that takes nothing from this person is offered nowhere a
  // new topic is started; the thread says why before they type.
  const moderationScope = moderationScopeOf(data);
  const postingCheck = useChannelPostingCheck(messagingApi, product.spaces,
    JSON.stringify([moderationScope, messagingApi?.pollScope]), selectedThread?.space_id);
  const postingRules = postingCheck.rules;
  const openSpaces = spacesOpenForPosting(product.spaces, postingRules);
  // Only the chapter's Admin may send a two-sided handshake request;
  // a President asks the Admin from their own desk page instead.
  const canRequestHandshake = canStaff && (data.roles || []).includes("admin");
  // The insert stamps the current chapter even for a private space.
  const spaceNeedsChapter = data.member?.chapterId === "" || data.member?.chapterId === null;
  const canSetUpChapter = connectionActor?.selectedHat === "admin" && data.member?.organizationRoles?.includes("admin");
  const knowledgeDriveOperationAccess = canStaff
    && (data.member?.organizationRoles || []).some((role) => DRIVE_OPERATION_ROLES.has(role));
  const knowledgeStaff = knowledgeStaffAccess ?? canStaff;
  const knowledgeIdentityScope = `${data.member?.id || ""}:${data.member?.organizationId || ""}:${data.member?.chapterId || ""}:${knowledgeStaff ? "staff" : "member"}`;
  const selectedKnowledgeChapterId = knowledgeReviewScope.scopeKey === knowledgeIdentityScope
    ? knowledgeReviewScope.chapterId
    : "";
  const knowledgeChapterId = knowledgeStaff
    ? selectedKnowledgeChapterId || data.member?.chapterId || ""
    : "";
  const knowledgeScope = `${knowledgeIdentityScope}:${knowledgeChapterId}:${knowledgeRefreshEpoch}`;
  const {
    articles: knowledgeArticles,
    phase: knowledgePhase,
  } = useAccessibleKnowledgeArticles({
    client: knowledgeClient,
    enabled: tab === "library",
    fallbackArticles: product.compassKnowledge,
    publishedOnly: !canStaff,
    chapterId: knowledgeChapterId || null,
    scopeKey: knowledgeScope,
  });
  const invalidateKnowledgeSnapshot = useCallback(() => {
    setKnowledgeRefreshEpoch((current) => current + 1);
  }, []);
  const selectKnowledgeReviewChapter = useCallback((chapterId) => {
    setKnowledgeReviewScope({ scopeKey: knowledgeIdentityScope, chapterId: chapterId || "" });
  }, [knowledgeIdentityScope]);
  const refreshKnowledgeSurfaces = useCallback(async () => {
    // The workspace owns ingestion and revision actions, while this parent
    // owns the complete canonical corpus hook. Advance its request identity
    // as soon as a mutation completes, then refresh the boot snapshot too.
    invalidateKnowledgeSnapshot();
    if (onKnowledgeChanged) await onKnowledgeChanged();
  }, [invalidateKnowledgeSnapshot, onKnowledgeChanged]);
  const libraryProduct = knowledgeArticles === product.compassKnowledge
    ? product
    : { ...product, compassKnowledge: knowledgeArticles };
  const canTriageIntake = triageAccess ?? (data.roles || []).some((role) => ["steward", "coordinator"].includes(role));
  const selectedIntake = dialog?.type === "intakeTriage" && canTriageIntake && !product.intakeUnavailable
    ? (product.intake || []).find((item) => item.id === dialog.reportId)
    : null;
  useEffect(() => {
    if (dialog?.type === "intakeTriage" && !selectedIntake) setDialog(null);
  }, [dialog, selectedIntake, setDialog]);
  const focusDeepLinkHandled = useRef(null);
  const documentDeepLinkHandled = useRef(null);
  const intakeDeepLinkHandled = useRef(null);
  const driveCallbackHandled = useRef(false);
  const [driveOutcome, setDriveOutcome] = useState("");
  const tabs = ["organize", "voice", "library", "record", "partners", ...(canStaff && connectionActor && connectionActor.selectedHat !== "regional_rep" ? ["connections"] : []), "governance"];
  // The handshake screen also lists catalogue offices with no chapter yet.
  const partnerChapterId = connectionActor?.chapterId || null;
  const partnerAdapter = useMemo(() => connectionClient ? createConnectionAdapter(connectionClient, connectionActor?.selectedHat) : null,
    [connectionClient, connectionActor?.selectedHat]);

  // Each deep link applies once per target id. Without the handled refs these
  // effects refired on every product object-identity refresh and replaced
  // whatever dialog was open — including a pending account deletion. A deep
  // link that arrives while the destructive lock is held is consumed and
  // dropped, never deferred: surfacing it after deletion resolves would be a
  // navigation the member no longer expects.
  //
  // BUG-UG-WEB-CHANNEL-FROM-MESSAGES-DOES-NOT-OPEN-THREAD-RECURRENCE-20261009:
  // the handed-over focus is LATCHED here and resolved below, because taking it
  // is what destroys it. The hub normalises its own address to the Topics tab
  // the moment it takes a focus, and App's navigate clears the focus with that
  // move, so a thread the loaded spaces do not carry yet got exactly one look:
  // this effect returned early and the intent was gone for good. A latched
  // intent survives the clear and is resolved by whichever comes first — the
  // snapshot that carries the thread, or the loader asked for that one thread.
  const [pendingFocus, setPendingFocus] = useState(null);
  useEffect(() => {
    if (!focus?.threadId) return;
    // The intent key carries the search nonce when one exists, so picking the
    // same result again is a NEW intent that applies (App's openSearchResult
    // contract: "The nonce lets the same result fire twice in a row"), while
    // a product refresh that only changes object identity is the SAME intent
    // and is skipped.
    const intent = focus.nonce ? `${focus.nonce}:${focus.threadId}` : focus.threadId;
    if (focusDeepLinkHandled.current === intent) return;
    // The latch remembers whose handoff it is and what was open when it came,
    // so a later reader, or a dialog or tab the member then chose by hand,
    // voids it instead of being replaced by it.
    const reader = data.member?.id ?? null;
    setPendingFocus((current) => current?.intent === intent
      ? current
      : { intent, threadId: focus.threadId, postId: focus.postId ?? null, replyRootId: focus.replyRootId ?? null, replyScope: replyScopeKey, readyToReply: Boolean(focus.readyToReply), reader, dialog: selectionRef.current.dialog, tab: selectionRef.current.tab });
  }, [data.member?.id, focus, replyScopeKey]);

  // What is open right now, readable from an async answer: a dialog opened, or a
  // tab chosen, by hand while a hydration was in flight supersedes it.
  const selectionRef = useRef({});
  selectionRef.current = { dialog, tab };
  const landedRef = useRef(null);
  landedRef.current = landed;
  useEffect(() => {
    hubMountedRef.current = true;
    return () => {
      hubMountedRef.current = false;
      dialogVisitRef.current += 1;
      landingRun.current += 1;
    };
  }, []);
  // Hydrated rows and item-bound thread/document dialogs belong to one scope
  // and reader. When the member, organization, or chapter changes, or a live
  // chapterTransition starts, cancel in-flight hydration and close open
  // thread/document dialogs so stale chapter content cannot stay clickable.
  const announceHubDialogClosed = useCallback((key, role = "alert") => {
    setDialogNotice({ key, role });
    onNotice(t(key));
  }, [onNotice, t]);
  const closeDialogOnStaleRefusal = useCallback((visit, startedScope, opened, unavailableKey, permissionKey, cause) => {
    if (
      !hubMountedRef.current
      || dialogVisitRef.current !== visit
      || scopeNow.current !== startedScope
      || Boolean(chapterTransitionRef.current)
      || !sameHubDialog(selectionRef.current.dialog, opened)
    ) return false;
    if (!isStaleScopeRefusal(cause)) return false;
    // The channel's own posting rule refused the post. The person still
    // reads the thread, so it stays open with what they typed.
    if (channelPostingErrorKey(cause)) return false;
    const key = String(cause?.code) === "42501" ? permissionKey : unavailableKey;
    dialogVisitRef.current += 1;
    if (opened?.type === "threadDetail" && landedRef.current?.threadId === opened.thread?.id) {
      setLanded(null);
      setLanding(null);
    }
    setDialog(null);
    announceHubDialogClosed(key, "alert");
    return true;
  }, [announceHubDialogClosed, setDialog]);
  const sendsOf = useFormSends();
  // A new channel, topic, report, document or data request sent again after a
  // lost answer is the same one.
  const createOnce = async (kind, create, fields) => {
    const sends = sendsOf(`hub:${kind}:new`);
    const intent = operationIntent(kind, fields);
    // A channel is found again by its name, a topic by its id, the rest by a key.
    const again = sends.canRepeat(intent);
    const key = sends.begin(intent);
    try {
      const created = await create(fields, kind === "space" ? again : key);
      sends.confirm(intent);
      return created;
    } catch (error) {
      if (failSend(sends, intent, error)) throw Object.assign(error, { sendAgain: true });
      throw error;
    }
  };
  // `keepsWords`: the dialog hears of the refusal too, so what was typed in it
  // is not taken for sent.
  const wrapStaleWrite = (opened, unavailableKey, permissionKey, fn, { keepsWords = false } = {}) => (...args) => {
    const writeVisit = dialogVisitRef.current;
    const startedScope = scopeNow.current;
    try {
      const result = fn(...args);
      if (result && typeof result.then === "function") {
        return result.catch((cause) => {
          if (closeDialogOnStaleRefusal(writeVisit, startedScope, opened, unavailableKey, permissionKey, cause) && !keepsWords) return undefined;
          throw cause;
        });
      }
      return result;
    } catch (cause) {
      if (closeDialogOnStaleRefusal(writeVisit, startedScope, opened, unavailableKey, permissionKey, cause) && !keepsWords) return undefined;
      throw cause;
    }
  };
  // `kept` is said only once the write went through: a refusal that closes the
  // dialog says its own sentence, and nothing was saved.
  const documentWrite = (opened, id, action) => wrapStaleWrite(opened, "hub.documentClosedUnavailable", "hub.documentClosedPermission", async (fields, kept = "") => {
    const saved = await onUpdateDocument(id, fields, action);
    announceKept(kept);
    return saved;
  });
  const toggleThreadPin = useCallback(async (thread, pinned, opened = selectionRef.current.dialog) => {
    if (!channelApi || pinBusy) return;
    const writeVisit = dialogVisitRef.current;
    const startedScope = scopeNow.current;
    setPinBusy(true);
    setPinError(null);
    try {
      const result = await channelApi.setPinned(thread.id, pinned);
      if (!hubMountedRef.current || scopeNow.current !== startedScope) return;
      setPinOverrides((current) => ({ ...current, [thread.id]: result?.pinnedAt ?? null }));
      if (dialogVisitRef.current === writeVisit && sameHubDialog(selectionRef.current.dialog, opened)) {
        onNotice(t(pinned ? "channelControls.pinned" : "channelControls.unpinned"));
      }
    } catch (cause) {
      if (
        !hubMountedRef.current
        || scopeNow.current !== startedScope
        || dialogVisitRef.current !== writeVisit
        || !sameHubDialog(selectionRef.current.dialog, opened)
      ) return;
      if (!isThreadPinServerError(cause)) {
        if (isThreadPinPermissionRefusal(cause)) {
          if (closeDialogOnStaleRefusal(writeVisit, startedScope, opened, "hub.threadClosedUnavailable", "channelControls.pinPermissionClosed", cause)) {
            void reloadChannelControls();
          }
          return;
        }
        if (isThreadPinUnavailableRefusal(cause)) {
          closeDialogOnStaleRefusal(writeVisit, startedScope, opened, "hub.threadClosedUnavailable", "hub.threadClosedUnavailable", { code: "22023" });
          return;
        }
        if (isChannelControlDisabled(cause)) {
          void reloadChannelControls();
        }
      }
      const key = threadPinErrorKey(cause);
      setPinError({ threadId: thread.id, key });
      onNotice(t(key));
    } finally {
      if (hubMountedRef.current) setPinBusy(false);
    }
  }, [channelApi, closeDialogOnStaleRefusal, onNotice, pinBusy, reloadChannelControls, t]);
  const prevTransitionRef = useRef(chapterTransition);
  useEffect(() => {
    const before = prevHubScopeRef.current;
    const prevTransition = prevTransitionRef.current;
    prevHubScopeRef.current = { hubScope, readerId };
    prevTransitionRef.current = chapterTransition;
    const scopeDidChange = before.hubScope !== hubScope;
    const readerDidChange = before.readerId !== readerId;
    const transitionStarted = Boolean(chapterTransition) && prevTransition !== chapterTransition;
    if (!scopeDidChange && !transitionStarted) return;
    dialogVisitRef.current += 1;
    landingRun.current += 1;
    landingTarget.current = null;
    setLanding(null);
    setLanded(null);
    setLandingStatus(null);
    setPinError(null);
    if (scopeDidChange || transitionStarted) setPendingFocus(null);
    const open = selectionRef.current.dialog;
    if (readerDidChange) {
      setDialogNotice(null);
      if (isHubScopedItemDialog(open) && !destructiveDialogLockRef.current) {
        setDialog((current) => (isHubScopedItemDialog(current) ? null : current));
      }
      return;
    }
    if (isHubScopedItemDialog(open) && !destructiveDialogLockRef.current) {
      setDialog((current) => (isHubScopedItemDialog(current) ? null : current));
      announceHubDialogClosed("hub.dialogClosedChapterSwitch", "status");
    }
  }, [announceHubDialogClosed, chapterTransition, hubScope, readerId, setDialog]);
  useEffect(() => {
    if (!itemDialogKey || hubScopeFenced) {
      dialogBaselineRef.current = { key: null, spaces: null, documents: null };
      return;
    }
    if (threadOmittedOnRefresh) {
      if (!destructiveDialogLockRef.current) {
        setDialog((current) => (sameHubDialog(current, dialog) ? null : current));
        announceHubDialogClosed("hub.threadClosedUnavailable", "alert");
      }
      return;
    }
    if (documentOmittedOnRefresh) {
      if (!destructiveDialogLockRef.current) {
        setDialog((current) => (sameHubDialog(current, dialog) ? null : current));
        announceHubDialogClosed("hub.documentClosedUnavailable", "alert");
      }
      return;
    }
    dialogBaselineRef.current = { key: itemDialogKey, spaces: rawSpaces, documents: rawDocuments };
  }, [announceHubDialogClosed, dialog, documentOmittedOnRefresh, hubScopeFenced, itemDialogKey, rawDocuments, rawSpaces, setDialog, threadOmittedOnRefresh]);
  // copy: the notice's wording family. A link names "the linked
  // conversation"; an older thread opened from Organize names "the thread".
  const hydrateThread = useCallback((threadTarget, postTarget, copy = "linkedSource", replyIntent = null) => {
    // An older thread is stamped with the scope it was asked for in.
    const olderScope = copy === "hub.organize.olderThread" ? scopeNow.current : undefined;
    landingTarget.current = { threadId: threadTarget, postId: postTarget, copy, replyIntent };
    setLandingCopy(copy);
    const run = ++landingRun.current;
    const startedWith = selectionRef.current;
    setLandingStatus("loading");
    messagingApi.loadChannelLanding({ threadId: threadTarget, postId: postTarget ?? null }).then((result) => {
      if (run !== landingRun.current) return;
      const now = selectionRef.current;
      if (now.dialog !== startedWith.dialog || now.tab !== startedWith.tab) {
        setLandingStatus(null);
        return;
      }
      // Only the source the link named: an answer for another thread, or one that
      // omits the named post, is not this link's source.
      const thread = result?.thread;
      if (!thread || (threadTarget && thread.id !== threadTarget) || (postTarget && result.post?.id !== postTarget)) {
        setLandingStatus("unavailable");
        return;
      }
      if (destructiveDialogLockRef.current) {
        setLandingStatus(null);
        return;
      }
      setLanded({ threadId: thread.id, thread, post: result.post ?? null, olderScope });
      setLandingStatus(null);
      setTab("organize");
      // The shared dialog value carries only the thread's frame, never its posts.
      setDialog({ type: "threadDetail", replyRootId: replyIntent?.replyRootId, replyScope: replyIntent?.replyScope, readyToReply: replyIntent?.readyToReply, thread: { id: thread.id, space_id: thread.space_id, title: thread.title, kind: thread.kind, status: thread.status,
        ...(olderScope === undefined ? {} : { olderScope }) } });
      if (postTarget) setLanding({ threadId: thread.id, postId: postTarget });
    }).catch((error) => {
      if (run !== landingRun.current) return;
      setLandingStatus(isPermissionRefusal(error) || isSourceGone(error) ? "unavailable" : "failed");
    });
  }, [messagingApi, setDialog, setTab]);
  const retryLanding = useCallback(() => {
    const target = landingTarget.current;
    if (target && messagingApi?.loadChannelLanding) hydrateThread(target.threadId, target.postId, target.copy, target.replyIntent);
  }, [hydrateThread, messagingApi]);
  // The latched handoff, resolved. The snapshot wins when it carries the thread;
  // otherwise the hub asks the server for that one thread, exactly as the
  // `?thread=` link does. With neither — no match and no loader — the intent
  // stays latched for the next snapshot rather than being dropped.
  useEffect(() => {
    if (!pendingFocus) return;
    // A newer handoff arriving in this same render replaces this one first.
    const incoming = focus?.threadId ? (focus.nonce ? `${focus.nonce}:${focus.threadId}` : focus.threadId) : null;
    if (incoming && incoming !== pendingFocus.intent && focusDeepLinkHandled.current !== incoming) return;
    // Another reader's handoff, a lock-time handoff, or one the member has
    // since moved past by hand is consumed and dropped, never deferred. The
    // hub's own move to the Topics tab is not a choice by hand. Re-run on every
    // dialog and tab change, so opening and closing a thread still voids it.
    const now = selectionRef.current;
    const superseded = pendingFocus.reader !== readerId
      || now.dialog !== pendingFocus.dialog
      || (now.tab !== pendingFocus.tab && now.tab !== "organize");
    if (superseded || destructiveDialogLockRef.current) {
      focusDeepLinkHandled.current = pendingFocus.intent;
      setPendingFocus(null);
      return;
    }
    const known = loadedThreads.find((thread) => thread.id === pendingFocus.threadId);
    if (!known && !messagingApi?.loadChannelLanding) return;
    focusDeepLinkHandled.current = pendingFocus.intent;
    setPendingFocus(null);
    if (!known) {
      hydrateThread(pendingFocus.threadId, pendingFocus.postId, "linkedSource", pendingFocus);
      return;
    }
    // This opening supersedes any link still being hydrated.
    cancelLanding();
    setTab("organize");
    setDialog({ type: "threadDetail", thread: known, replyRootId: pendingFocus.replyRootId, replyScope: pendingFocus.replyScope, readyToReply: pendingFocus.readyToReply });
    setLanding(pendingFocus.postId ? { threadId: known.id, postId: pendingFocus.postId } : null);
  }, [cancelLanding, dialog, focus, hydrateThread, loadedThreads, messagingApi, pendingFocus, readerId, setDialog, setTab, tab]);
  // `?thread=<id>&post=<id>` (the channel-post source link) opens that exact
  // thread, hydrating it when the snapshot never carried it. Applied once per
  // intent; a link that arrives while the destructive lock is held is consumed
  // and dropped, like the other deep links; no hat is ever switched.
  // Applied when the hub mounts, and again when the address changes underneath it:
  // the app's navigate() does not remount a view that is already on screen.
  const routeSearch = typeof window === "undefined" ? "" : window.location.search;
  // #9524: React's development check (main.jsx renders under StrictMode)
  // unmounts and remounts the hub in one commit, and that unmount empties the
  // shared hub.dialog value the link just opened. Forget the applied intent on
  // unmount so the remount opens the link again.
  useEffect(() => () => { linkedThreadHandled.current = null; }, []);
  useEffect(() => {
    let params;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const threadParam = params.get("thread");
    const postParam = params.get("post");
    if (!threadParam && !postParam) return;
    const intent = `${threadParam || ""}\u001f${postParam || ""}`;
    if (linkedThreadHandled.current === intent) return;
    const known = threadParam ? loadedThreads.find((thread) => thread.id === threadParam) : null;
    if (known) {
      linkedThreadHandled.current = intent;
      if (destructiveDialogLockRef.current) return;
      cancelLanding();
      // Already on Topics: moving the tab would push a new address without
      // the link's thread and post.
      if (selectionRef.current.tab !== "organize") setTab("organize");
      setDialog({ type: "threadDetail", thread: known });
      setLanding(postParam ? { threadId: known.id, postId: postParam } : null);
      return;
    }
    // Unknown here and no way to ask the server: leave the ordinary surface up and
    // wait for a later refresh, as the other deep links do.
    if (!messagingApi?.loadChannelLanding) return;
    linkedThreadHandled.current = intent;
    if (destructiveDialogLockRef.current) return;
    hydrateThread(threadParam, postParam);
  }, [cancelLanding, hydrateThread, loadedThreads, messagingApi, routeSearch, setDialog, setTab]);

  useEffect(() => {
    const documentId = new URLSearchParams(window.location.search).get("document");
    if (!documentId || documentDeepLinkHandled.current === documentId) return;
    const document = (product.documents || []).find((item) => item.id === documentId);
    if (!document) return;
    documentDeepLinkHandled.current = documentId;
    if (destructiveDialogLockRef.current) return;
    setTab("library");
    setDialog({ type: "documentDetail", document });
  }, [product.documents, setDialog, setTab]);

  useEffect(() => {
    const reportId = new URLSearchParams(window.location.search).get("intake");
    if (!reportId || intakeDeepLinkHandled.current === reportId) return;
    const report = (product.intake || []).find((item) => item.id === reportId);
    if (!report) return;
    intakeDeepLinkHandled.current = reportId;
    if (destructiveDialogLockRef.current) return;
    setTab("voice");
    if (canTriageIntake) setDialog({ type: "intakeTriage", reportId });
  }, [canTriageIntake, product.intake, setDialog, setTab]);

  useEffect(() => {
    if (driveCallbackHandled.current) return;
    try {
      const url = new URL(window.location.href);
      const outcome = url.searchParams.get("drive");
      if (outcome !== "connected" && outcome !== "failed") return;
      driveCallbackHandled.current = true;
      setDriveOutcome(outcome);
      setTab("library");
      url.searchParams.delete("drive");
      const search = url.searchParams.toString();
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${search ? `?${search}` : ""}${url.hash}`,
      );
    } catch {
      // A malformed callback URL leaves the ordinary persisted hub tab intact.
    }
  }, [setTab]);

  const sectionTabs = (
    <>
      {/* aria-pressed, not a tab role — see AuthScreen.jsx. Six section
          switches over one region, with no arrow-key model behind them. */}
      <div className="hub2-tabs" role="group" aria-label={t("hub.sections")}>
        {tabs.map((id) => {
          const Icon = TAB_ICONS[id];
          return <RoutedTabLink group="hub" value={id} type="button" className="hub2-tab" aria-pressed={tab === id} key={id} onClick={() => { setDialogNotice(null); setTab(id); }}><Icon size={15} />{id === "connections" ? network("connections") : t(`hub.tab.${id}`)}</RoutedTabLink>;
        })}
      </div>
    </>
  );
  const sections = (
    <>
      {dialogNotice && (
        <div className="hub2-landing-notice" role={dialogNotice.role}>
          <strong>{t(dialogNotice.key)}</strong>
          <div className="hub2-landing-notice__actions">
            <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => setDialogNotice(null)}>{t("linkedMessage.dismiss")}</button>
          </div>
        </div>
      )}

      {/* A link that names a thread or post this hub cannot show says so, instead
          of leaving the ordinary hub up as if the link had worked. */}
      {landingStatus && (
        <div className="hub2-landing-notice" role={landingStatus === "loading" ? "status" : "alert"}>
          <strong>{t(landingCopy === "linkedSource" ? `linkedSource.${landingStatus}` : `${landingCopy}.${landingStatus}`)}</strong>
          {landingStatus !== "loading" && (
            <div className="hub2-landing-notice__actions">
              {landingStatus === "failed" && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={retryLanding}>{t("linkedMessage.retry")}</button>}
              <button type="button" className="hub2-btn hub2-btn--ghost" onClick={cancelLanding}>{t("linkedMessage.dismiss")}</button>
            </div>
          )}
        </div>
      )}

      <div className="hub2-body">
        {tab === "organize" && channelApi && channelControls.switches.mentionSearch && (
          <MentionSearchPanel timeZone={hubClock} t={t} lang={lang} api={channelApi}
            onRemind={messagingApi?.remind ? (hit, remindAt) => messagingApi.remind("channel", hit.postId, remindAt) : null}
            onOpenPost={(hit) => {
            const known = loadedThreads.find((thread) => thread.id === hit.threadId);
            if (known) {
              openDialog({ type: "threadDetail", thread: known });
              setLanding({ threadId: known.id, postId: hit.postId });
            } else if (messagingApi?.loadChannelLanding) {
              hydrateThread(hit.threadId, hit.postId);
            }
          }} />
        )}
        {tab === "organize" && canStaff && !preview && <ReportedPosts api={messagingApi} scope={moderationScope} onNotice={onNotice} onDecided={() => messagingApi?.refreshChannels?.()} />}
        {tab === "organize" && <>
          {leadershipApi && <ChapterLeadershipRecoveryCard api={leadershipApi} onOpenSettings={onOpenSettings} />}
          <OrganizePanel key={channelScope} product={product} canStaff={canStaff} spaceNeedsChapter={spaceNeedsChapter}
            canSetUpChapter={canSetUpChapter} canCreateThread={canStaff} postingRules={postingRules} t={t} onOpen={openDialog}
            channelControls={channelApi ? channelControls : null} archiveClient={channelControlsClient}
            chapterId={data.member?.chapterId} archivedPreviewRows={preview ? sourceProduct?.archivedSpaces || [] : null}
            onRestoreArchivedSpace={onRestoreArchivedSpace}
            olderThreadScope={chapterTransition ? null : scope}
            onOpenOlderThread={messagingApi?.loadChannelLanding ? (older) => hydrateThread(older.id, null, "hub.organize.olderThread") : null} />
        </>}
        {tab === "voice" && <VoicePanel key={feedbackKey} onRetryIntake={onRetryIntake} product={product} canTriage={canTriageIntake} countClient={institutionalClient} groupStepApi={groupStepApi} t={t} onOpen={openDialog} destination={destination} checking={checking} settled={settled} retry={retry} intakePractice={intakePractice}
          feedbackClient={feedbackClient} feedbackScope={{ organizationId: data.member?.organizationId || null, chapterId: data.member?.chapterId || null, role: connectionActor?.selectedHat || "member" }} />}
        {tab === "library" && <>
          <UnionNetworkNav current="resources" staff={canStaff} admin={connectionActor?.selectedHat === "admin"} />
          <LibraryPanel key={`${channelScope}:${canStaff}:${connectionActor?.selectedHat || ""}`}
            product={libraryProduct} canStaff={canStaff} knowledgePhase={knowledgePhase} t={t} onOpen={openDialog}
            documentClient={knowledgeClient} chapterId={data.member?.chapterId} />
          {(knowledgeClient || preview) && <KnowledgeWorkspacePanel
            key={`knowledge-workspace:${knowledgeIdentityScope}`}
            client={knowledgeClient}
            organizationId={data.member?.organizationId || null}
            canStaff={knowledgeStaff}
            canAdmin={knowledgeAdminAccess}
            canDriveOperate={knowledgeDriveOperationAccess}
            canHealth={knowledgeHealthAccess}
            canReadStewardFiles={knowledgeStewardFiles}
            articles={knowledgeArticles}
            driveOutcome={driveOutcome}
            onKnowledgeChanged={refreshKnowledgeSurfaces}
            libraryWrites={libraryKnowledgeWrites}
            collectionChapterId={knowledgeChapterId}
            reviewChapterId={selectedKnowledgeChapterId}
            onReviewChapterChange={selectKnowledgeReviewChapter}
            onNotice={onNotice}
          />}
        </>}
        {/* /m/organize/record?part=roles or part=budget opens The record at that part. */}
        {tab === "record" && <RecordPartFocus request={recordPartRequest} part={new URLSearchParams(window.location.search).get("part")} />}
        {tab === "record" && (institutionalClient
          ? <>
              <InstitutionalRecordsPanel key={`records:${data.member?.id}:${channelScope}:${connectionActor?.selectedHat}`} client={institutionalClient} fallbackRecords={product.records || []} canStaff={canStaff || ["secretary", "records"].includes(selectedChapterOfficeRole(data.roles, connectionActor?.selectedHat))} chapterWrite={chapterWrite} onNotice={onNotice} openIntent={notificationOpenIntent} timeZone={hubClock} entryZone={hubEntryClock} />
              {/* The Admin's panel also says where forms wait that no Steward can read; a President cannot assign a new one. */}
              {connectionActor?.selectedHat === "admin" && <AdminChapterAccess key={`access:${data.member?.id}:${channelScope}`} client={institutionalClient} chapterId={data.member?.chapterId} chapterName={data.member?.chapterName === data.member?.chapterId ? "" : data.member?.chapterName} chapterWrite={chapterWrite} onNotice={onNotice} />}
              {connectionActor?.selectedHat === "vp" && <ChapterAccessPanel key={`access:${data.member?.id}:${channelScope}`} client={institutionalClient} chapterId={data.member?.chapterId} chapterName={data.member?.chapterName === data.member?.chapterId ? "" : data.member?.chapterName} chapterWrite={chapterWrite} onNotice={onNotice} />}
              {/* The roster officer, only while its held switch is on. Administrators name one; the officer sends roster invitations into this chapter. */}
              {/* Off (held, or turned off by the organization) it shows only people still holding the office, to remove them. */}
              {connectionActor?.selectedHat === "admin" && <RosterOfficeGrants key={`roster-office:${data.member?.id}:${channelScope}`} client={institutionalClient} chapterId={data.member?.chapterId} switchOn={rosterOfficeEnabled(data.organizationConfiguration)} />}
              <ChapterOfficeRoleChoice roles={data.roles} selectedHat={connectionActor?.selectedHat} onSelect={onSelectOfficeRole} configuration={data.organizationConfiguration} />
              {rosterOfficeEnabled(data.organizationConfiguration) && selectedChapterOfficeRole(data.roles, connectionActor?.selectedHat) === "roster" && <RosterOfficeSend key={`roster-send:${data.member?.id}:${channelScope}`} inviteMember={rosterInvite} chapterId={data.member?.chapterId} chapterName={data.member?.chapterName} />}
              {/* REQ-UG-CHAPTER-NOTICE-GLOW-COLOURS-20261113 (#8627): the chapter's notice colour, offered
                  only when the server says this person can publish the chapter's announcements. */}
              {(canStaff || ["secretary", "records"].includes(selectedChapterOfficeRole(data.roles, connectionActor?.selectedHat))) && <NoticeGlowControl key={`notice-glow:${data.member?.id}:${channelScope}:${connectionActor?.selectedHat}`} client={institutionalClient} chapterId={data.member?.chapterId} />}
              {(canStaff || ["secretary", "records"].includes(selectedChapterOfficeRole(data.roles, connectionActor?.selectedHat))) && <ChapterOfficePanel key={`office:${data.member?.id}:${channelScope}:${connectionActor?.selectedHat}`} client={institutionalClient} chapterId={data.member?.chapterId} role={selectedChapterOfficeRole(data.roles, connectionActor?.selectedHat)} practice={noticePractice} chapterWrite={chapterWrite} onNotice={onNotice} />}
              <ChapterFinancePanel key={`finance:${data.member?.id}:${channelScope}:${connectionActor?.selectedHat}`} client={institutionalClient}
                scope={{ organizationId: data.member?.organizationId, chapterId: data.member?.chapterId }} memberId={data.member?.id}
                canAuthor={["admin", "treasurer"].includes(connectionActor?.selectedHat)} />
              <ChapterBudgetPanel key={`budget:${channelScope}:${connectionActor?.selectedHat}`} client={institutionalClient}
                canAuthor={["admin", "vp", "treasurer"].includes(connectionActor?.selectedHat)}
                writerHat={["admin", "treasurer"].includes(connectionActor?.selectedHat)}
                scope={{ organizationId: data.member?.organizationId, chapterId: data.member?.chapterId }} />
              {/* Secretary-Treasurers hold no staff hat: their member directory
                  sits beside the budget their office opens, without the export. Renders nothing unless the database grants the read. */}
              <OfficerMemberDirectory key={`directory:${channelScope}`} client={institutionalClient} rosterOffice={rosterOfficeEnabled(data.organizationConfiguration)} />
            </>
          : <RecordPanel product={product} canStaff={canStaff} t={t} onOpen={openDialog} />)}
        {tab === "partners" && <><UnionNetworkNav current="handshakes" staff={canStaff} admin={connectionActor?.selectedHat === "admin"} /><PartnersPanel product={product} canStaff={canStaff} canRequest={canRequestHandshake} currentChapterId={data.member?.chapterId} preview={preview} t={t} onOpen={openDialog} onUpdateHandshake={onUpdateHandshake} />
          {canStaff && partnerChapterId && (partnerAdapter || connectionPreview) && <PartnerOffices key={partnerChapterId} adapter={partnerAdapter} chapterId={partnerChapterId} selectedHat={connectionActor?.selectedHat} lang={lang} preview={connectionPreview} />}</>}
        {tab === "connections" && canStaff && connectionActor && <ConnectionSuggestions client={connectionClient} actor={connectionActor} preview={connectionPreview} lang={lang} organizationConfiguration={data?.organizationConfiguration ?? null} />}
        {tab === "governance" && <GovernancePanel product={product} preview={preview} t={t} onOpen={openDialog} onGenerateDataExport={onGenerateDataExport} onRetry={onRetryGovernance} />}
      </div>
    </>
  );
  const dialogs = (
    <>
      {dialog?.type === "channelSettings" && channelApi && (
        <ChannelSettingsDialog t={t} lang={lang} space={dialog.space} controls={channelControls} api={channelApi} onSaved={applyChannelSetting} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === "space" && !spaceNeedsChapter && <SpaceDialog t={t} chapterWrite={chapterWrite} onClose={() => setDialog(null)} onSave={(fields) => createOnce("space", onCreateSpace, fields)} />}
      {dialog?.type === "spaceEdit" && <SpaceDialog memory={sentHere} key={dialog.item?.id} t={t} item={dialog.item} chapterWrite={chapterWrite} onLoad={onLoadSpace} onKept={announceKept} onNotice={onNotice} onClose={closeDialogFor(dialog)} onSave={(fields, seen) => onUpdateSpace(dialog.item.id, { ...fields, seen }, false)} onArchive={(fields, seen) => onUpdateSpace(dialog.item.id, { ...fields, seen }, true)} />}
      {dialog?.type === "spaceMembers" && <SpaceMembersOpen t={t} space={dialog.space} onClose={() => setDialog(null)} onList={onListSpaceMembers} onSearch={onSearchSpaceMembers} onSet={onSetSpaceMember} />}
      {dialog?.type === "thread" && <ThreadDialog t={t} spaces={openSpaces} initialSpaceId={dialog.spaceId} onClose={() => setDialog(null)} onSave={(fields) => createOnce("thread", onCreateThread, fields)} onEmptied={() => sendsOf("hub:thread:new").clear()} />}
      {/* onCreateTask is passed only to staff. Chapter tasks are a staff-only
          surface and the insert policy behind it
          is staff-only too, so an ungated button offered every member an action
          the database would refuse — and refused it AFTER they had written a
          thread reply and pressed it. Gating at the prop rather than inside the
          dialog keeps the check in one place with the other five. */}
      {dialog?.type === "threadDetail" && !threadDialogFenced && dialog.replyRootId && replyThreadsClient && selectedThread && !chapterTransition && dialog.replyScope === replyScopeKey && (
        <ChannelReplyReader client={replyThreadsClient}
          scope={replyScopeKey}
          rootId={dialog.replyRootId} channelId={selectedThread.space_id} threadId={selectedThread.id}
          title={selectedThread.title} readyToReply={dialog.readyToReply} practicePosts={practicePosts?.get(selectedThread.id)}
          messagingApi={messagingApi} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === "threadDetail" && !threadDialogFenced && selectedThread && !(dialog.replyRootId && replyThreadsClient) && (
        <ThreadDetail
          key={selectedThread?.id}
          t={t}
          thread={selectedThread}
          practicePosts={practicePosts?.get(selectedThread?.id)}
          currentUserId={data.member?.id}
          onClose={closeDialogFor(dialog)}
          markUnread={<ChannelMarkUnread key={`${scope}:${data.member?.id}`} client={connectionClient} thread={selectedThread} viewerId={data.member?.id}
            refreshToken={product} channelBlocks={product.channelBlocks}
            onMarkUnread={onUnreadSpace} onMarked={() => setDialog((current) => current?.thread?.id === selectedThread?.id ? null : current)} />}
          onSend={onSendPost ? wrapStaleWrite(dialog, "hub.threadClosedUnavailable", "hub.threadClosedPermission", onSendPost, { keepsWords: true }) : onSendPost}
          onCreateTask={canStaff && onCreateTask ? wrapStaleWrite(dialog, "hub.threadClosedUnavailable", "hub.threadClosedPermission", onCreateTask) : null}
          workstream={(data.workstreams || [])[0]?.name || FALLBACK_WORKSTREAM}
          messagingApi={messagingApi}
          moderationScope={moderationScope}
          postingCheck={postingCheck}
          mayRemoveTitle={Boolean(postingRules[selectedThread?.space_id]?.maySet)}
          titleRemoval={postingRules[selectedThread?.space_id]?.removedTitles?.[selectedThread?.id]}
          renderConnectedActions={renderConnectedActions}
          focusPostId={landing?.threadId === selectedThread?.id ? landing.postId : null}
          landedPost={shownLanded?.threadId === selectedThread?.id ? shownLanded.post : null}
          channelBlocks={product.channelBlocks}
          channelBlocksUnknown={Boolean(product.channelBlocksUnknown) || officesUnknown(product.channelBlocks, selectedThread?.chapter_id)}
          onNotice={onNotice}
          actorId={data.member?.id}
          pulse={preview ? null : pulse}
          remindHereHint={canStaff && Boolean(messagingApi?.remindHere) && isFeatureEnabled(data?.organizationConfiguration, REMIND_HERE_SWITCH, true)}
          channelApi={channelApi}
          channelControls={channelControls}
          channelSpace={(product.spaces || []).find((space) => space.id === selectedThread?.space_id)}
          onChannelSetting={applyChannelSetting}
          onTogglePin={channelApi && channelControls.canPin ? (thread, pinned) => toggleThreadPin(thread, pinned, dialog) : null}
          pinBusy={pinBusy}
          pinError={pinError?.threadId === selectedThread?.id ? pinError.key : ""}
          mentionStaffScope={(data.roles || []).some((role) => MENTION_STAFF_ROLES.has(role))}
          membersSpace={canStaff ? (product.spaces || []).find((space) => space.id === selectedThread?.space_id && space.visibility === "private") || null : null}
          onListSpaceMembers={onListSpaceMembers}
          onSearchSpaceMembers={onSearchSpaceMembers}
          onSetSpaceMember={onSetSpaceMember}
        />
      )}
      {dialog?.type === "intake" && <IntakeDialog key={intakePractice ? `practice:${intakePracticeVisit}:${hubScope}:${connectionActor?.selectedHat}` : feedbackKey}
        t={t} practice={intakePractice} onClose={() => { sendsOf("hub:intake:new").clear(); setDialog(null); }} onSave={(fields) => createOnce("intake", onCreateIntake, fields)} onEmptied={() => sendsOf("hub:intake:new").clear()} destination={destination} checking={checking} retry={retry} />}
      {dialog?.type === "intakeTriage" && selectedIntake && (
        <IntakeTriageDialog
          report={selectedIntake}
          owners={data.intakeOwners || []}
          spaces={openSpaces}
          hasSpaces={Boolean(product.spaces?.length)}
          t={t}
          onClose={closeDialogFor(dialog)}
          onTriage={onTriageIntake}
          onConvert={onConvertIntake}
          onTrackWorkplaceIssue={onTrackIntakeAsWorkplaceIssue}
          onOpenWorkplaceIssue={onOpenWorkplaceIssue}
        />
      )}
      {dialog?.type === "document" && <DocumentDialog t={t} chapterWrite={chapterWrite} onClose={() => setDialog(null)} onSave={(fields) => createOnce("document", onCreateDocument, fields)} onEmptied={() => sendsOf("hub:document:new").clear()} />}
      {dialog?.type === "documentDetail" && selectedDocument && <DocumentDetail
        key={selectedDocument.id}
        document={selectedDocument}
        t={t}
        canStaff={canStaff}
        onEdit={() => setDialog({ type: "documentEdit", item: selectedDocument })}
        onRestore={onRestoreDocument ? wrapStaleWrite(dialog, "hub.documentRestoreUnavailable", "hub.documentRestoreForbidden", () => onRestoreDocument(selectedDocument)) : null}
        onStale={onDocumentsStale}
        onClose={closeDialogFor(dialog)}
      />}
      {dialog?.type === "documentEdit" && selectedDocument && <DocumentDialog memory={sentHere}
        key={selectedDocument.id}
        t={t}
        item={selectedDocument}
        chapterWrite={chapterWrite}
        onLoad={onLoadDocument}
        onNotice={onNotice}
        onClose={closeDialogFor(dialog)}
        onSave={documentWrite(dialog, selectedDocument.id, "save")}
        onRepublish={documentWrite(dialog, selectedDocument.id, "republish")}
        onArchive={documentWrite(dialog, selectedDocument.id, "archive")}
      />}
      {dialog?.type === "knowledge" && <KnowledgeDialog memory={sentHere}
        key={dialog.article?.id || "new"}
        article={dialog.article || null}
        chapterId={dialog.article?.chapterId || knowledgeChapterId || null}
        preview={preview}
        t={t}
        onLoad={knowledgeClient ? async (id) => (await loadAccessibleKnowledgeArticles(knowledgeClient, { chapterId: dialog.article?.chapterId || null })).find((article) => article.id === id) ?? null : null}
        onKept={announceKept}
        onNotice={onNotice}
        onClose={closeDialogFor(dialog)}
        onSave={async (fields) => {
          const saved = await onSaveKnowledge(fields);
          invalidateKnowledgeSnapshot();
          setLibraryKnowledgeWrites((count) => count + 1);
          return saved;
        }}
        onRetire={async (articleId, chapterId) => {
          const retired = await onRetireKnowledge(articleId, chapterId);
          invalidateKnowledgeSnapshot();
          setLibraryKnowledgeWrites((count) => count + 1);
          return retired;
        }}
      />}
      {dialog?.type === "record" && <RecordDialog t={t} onClose={() => setDialog(null)} onSave={onCreateRecord} />}
      {dialog?.type === "recordEdit" && <RecordDialog key={dialog.item?.id} t={t} item={dialog.item} onLoad={onLoadRecord} onKept={announceKept} onNotice={onNotice} onClose={closeDialogFor(dialog)} onSave={(fields) => onUpdateRecord(dialog.item.id, fields, false)} onArchive={(fields) => onUpdateRecord(dialog.item.id, fields, true)} />}
      {dialog?.type === "handshake" && <HandshakeDialog t={t} orgs={product.partnerOrgs || []} onClose={() => setDialog(null)} onSave={onCreateHandshake} />}
      {dialog?.type === "governance" && <GovernanceDialog t={t} onClose={() => setDialog(null)} onSave={(fields) => createOnce("data-request", onCreateGovernance, fields)} onEmptied={() => sendsOf("hub:data-request:new").clear()} />}
      {dialog?.type === "guide" && <GuideReader article={dialog.article} onClose={closeDialogFor(dialog)} />}
      {dialog?.type === "deleteAccount" && <DeleteAccountDialog t={t} onClose={() => setDialog(null)} onDelete={onDeleteAccount} passwordReauth={deletionPasswordReauth} onIndeterminateClose={onDeleteIndeterminateClose} onDestructiveLockChange={setDestructiveDialogLock} sessionHold={sessionHold} />}
    </>
  );

  if (alt) {
    const chapterPage = <AltChapterPage
      data={data}
      product={product}
      chapterSwitch={chapterSwitch}
      onOpenThread={(thread) => openDialog({ type: "threadDetail", thread })}
      onOpenDocument={(document) => openDialog({ type: "documentDetail", document })}
      onAssistant={onAssistant}
      onOpenHome={onOpenHome}
      workspace={<div className="hub2 ug-rec-hub">{sectionTabs}{sections}</div>}
      fern={fern}
    />;
    return (
      <HubClockContext.Provider value={hubClock}><HubEntryClockContext.Provider value={hubEntryClock}>
        {fern ? <div className="fern-alt-chapter">{chapterPage}</div> : chapterPage}
        <div className="ug-legacy">{dialogs}</div>
      </HubEntryClockContext.Provider></HubClockContext.Provider>
    );
  }

  return (
    <HubClockContext.Provider value={hubClock}><HubEntryClockContext.Provider value={hubEntryClock}>
    <div className="screen hub2">
      <header className="hub2-ph">
        <div className="hub2-ph__copy">
          {/* #9527: named as the worn hat's rail names it: Organize under a staff
              hat, My chapter (the name an organization can rename) for Member. */}
          <h1 className="hub2-ph__title">{t(staffAccess ? "hub.title" : "nav.myChapter")}</h1>
          <p className="hub2-ph__sub">{t("hub2.sub")}</p>
        </div>
        {onAssistant && (
          <button type="button" className="hub2-ph__assist" aria-label={t("header.assistant")} title={t("header.assistant")} onClick={onAssistant}>
            <Bot size={18} />
          </button>
        )}
      </header>
      {chapterSwitch}
      {sectionTabs}
      {fern && tab === "organize" && product.spaces?.length > 0 && (
        <ChartArrival as="dl" name="fern-hub-topics" className="fern-hub-figures" aria-label={t("hub.fern.figures")}>
          <div><dt>{t("hub.fern.spaces")}</dt><dd><ArrivalCount value={product.spaces.length} /></dd></div>
          <div><dt>{t("hub.fern.threads")}</dt><dd><ArrivalCount value={loadedThreads.length} index={1} /></dd></div>
        </ChartArrival>
      )}
      {sections}
      {dialogs}
    </div>
    </HubEntryClockContext.Provider></HubClockContext.Provider>
  );
}

function PanelHead({ title, sub, action, onAction }) {
  return (
    <div className="hub2-panel-head">
      <div className="hub2-panel-head__copy">
        <h2 className="hub2-panel-head__title">{title}</h2>
        <p className="hub2-panel-head__sub">{sub}</p>
      </div>
      {onAction && <button type="button" className="hub2-btn hub2-btn--primary" onClick={onAction}><Plus size={15} />{action}</button>}
    </div>
  );
}

function OrganizePanel({ product, canStaff, spaceNeedsChapter, canSetUpChapter, canCreateThread, postingRules = {}, t, onOpen, channelControls = null,
  archiveClient, chapterId, archivedPreviewRows, onRestoreArchivedSpace, onOpenOlderThread = null, olderThreadScope = null }) {
  const { lang } = useLang();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const spaces = usePagedList(product.spaces || [], 4);
  const canCreateSpace = canStaff && !spaceNeedsChapter;
  const showChapterGuidance = canStaff && spaceNeedsChapter;
  const hasArchive = canCreateSpace && chapterId && onRestoreArchivedSpace && (archiveClient || archivedPreviewRows);
  const showingArchive = Boolean(hasArchive && archiveOpen);
  return <section className="hub2-panel">
    <PanelHead title={t("hub.organize.title")} sub={t("hub.organize.sub")} action={t("hub.newSpace")} onAction={canCreateSpace && !showingArchive ? () => onOpen({ type: "space" }) : null} />
    {hasArchive && <button type="button" className="hub2-btn hub2-btn--ghost" aria-expanded={showingArchive}
      onClick={() => setArchiveOpen(!archiveOpen)}>{t(showingArchive ? "hub.spaceArchiveBack" : "hub.spaceArchive")}</button>}
    {showingArchive ? <ArchivedSpacesPanel client={archiveClient} chapterId={chapterId} previewRows={archivedPreviewRows}
      onRestore={onRestoreArchivedSpace} t={t} lang={lang} /> : <>
    {showChapterGuidance && <EmptyState>
      <strong>{t("hub.spaceNeedsChapter")}</strong>
      {canSetUpChapter ? <ChapterSetupLink /> : <p>{t("hub.spaceChapterHelp")}</p>}
    </EmptyState>}
    {spaces.total > 0 && product.chapterThreadLimit > 0 && <p className="hub2-panel-head__sub" role="status">{t("hub.organize.threadLimit", { limit: product.chapterThreadLimit })}</p>}
    {/* Hidden while a chapter switch is unresolved, and keyed by the scope and
        every thread of this visit's window, so a switch or any change in the
        window's membership clears the older rows, their cursors and a read
        still on its way. The ids are sorted (a fresh array from map), so a
        reply that only reorders the window keeps the open page. */}
    {spaces.total > 0 && archiveClient && onOpenOlderThread && olderThreadScope !== null && product.chapterThreadWindow?.length > 0
      && <OlderChapterThreads key={`${olderThreadScope}|${product.chapterThreadWindow.map((row) => row.id).sort().join(",")}`}
        client={archiveClient} window={product.chapterThreadWindow} spaces={product.spaces || []} t={t} onOpenThread={onOpenOlderThread} />}
    {/* REQ-UG-FIRST-CLICK-AND-DEAD-CONTROLS-20261030: an officer
        acting as Member saw New space and New thread vanish once spaces
        existed, with no way back; the switch stays offered above the list. */}
    {spaces.total > 0 && !canStaff && <StaffAuthoringHint item="spaces" buttonClassName="hub2-btn hub2-btn--ghost" wearableOnly />}
    {spaces.total === 0 && !showChapterGuidance && (
      <EmptyState><strong>{t("hub.emptySpaces")}</strong>{canStaff ? <p>{t("hub.emptySpacesBody")}</p> : <StaffAuthoringHint item="spaces" buttonClassName="hub2-btn hub2-btn--ghost" />}</EmptyState>
    )}
    {spaces.rows.map((space) => <OrganizeSpace key={space.id} space={space} canStaff={canStaff} canCreateThread={canCreateThread} postingRefusal={channelPostingRefusalKey(postingRules[space.id])} t={t} onOpen={onOpen} channelControls={channelControls} />)}
    {spaces.total > spaces.pageSize && <Pager total={spaces.total} page={spaces.page} pageSize={spaces.pageSize}
      onPageChange={spaces.setPage} labels={{ navigation: t("hub.organize.title") }} />}
    </>}
  </section>;
}

// The inline pinned chip is followed by a space, so the row's
// accessible name reads "Pinned Door lock …", not "PinnedDoor lock …".
export function OrganizeSpace({ space, canStaff, canCreateThread, postingRefusal = "", t, onOpen, channelControls }) {
  const { lang } = useLang();
  const pinningOn = Boolean(channelControls?.switches.channelPinning);
  const topics = usePagedList(orderThreadsForChannel(space.threads || [], pinningOn), 6);
  const name = spaceName(space, lang);
  return <article className="hub2-card hub2-card--flush">
    <div className="hub2-card__head">
      <span className="hub2-card__headtitle">{name}</span>
      <span className="hub2-chip hub2-chip--neutral">{hubEnumLabel(t, "visibility", space.visibility)}</span>
      {channelControls && isMuteActive(channelSettingFor(channelControls, space.id)) && <span className="hub2-chip hub2-chip--neutral"><BellOff size={12} aria-hidden="true" />{t("channelControls.mutedChip")}</span>}
      <span className="hub2-card__headmeta">{t(countKey("hub2.threads", topics.total), { n: topics.total })}</span>
    </div>
    {spaceDescription(space, lang) && <p className="hub2-card__desc">{spaceDescription(space, lang)}</p>}
    {/* A space opens through its threads; an empty one says so instead
        of looking like a card that ignores clicks. */}
    {topics.total === 0 && <p className="hub2-card__desc">{t("hub.spaceNoThreads")}</p>}
    {topics.rows.map((thread) =>
      <button type="button" className="hub2-rowbtn" key={thread.id} onClick={() => onOpen({ type: "threadDetail", thread })}>
        <span className="hub2-rowbtn__main">
          <span className="hub2-rowbtn__title">{pinningOn && thread.pinned_at && <><span className="hub2-chip hub2-chip--amber"><Pin size={11} aria-hidden="true" />{t("channelControls.pinnedChip")}</span>{" "}</>}{thread.title}</span>
          <span className="hub2-rowbtn__meta">{hubEnumLabel(t, "threadKind", thread.kind)} <Chip tone={statusTone(thread.status)} size="compact" data-status={thread.status}>{hubEnumLabel(t, "threadStatus", thread.status)}</Chip></span>
        </span>
        <b className="hub2-rowbtn__count">{shownChannelPosts(thread.posts).length}</b>
      </button>)}
    {topics.total > topics.pageSize && <Pager total={topics.total} page={topics.page} pageSize={topics.pageSize}
      onPageChange={topics.setPage} labels={{ navigation: name }} />}
    {postingRefusal && <p className="hub2-card__desc" role="note">{t(postingRefusal)}</p>}
    <div className="hub2-card__foot">
      {canCreateThread && !postingRefusal && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => onOpen({ type: "thread", spaceId: space.id })}>{t("hub.newThread")}</button>}
      {channelHasAnyControl(channelControls) && <button type="button" className="hub2-btn hub2-btn--ghost" aria-label={t("channelControls.openFor", { name })} onClick={() => onOpen({ type: "channelSettings", space: { id: space.id, name: space.name } })}><Bell size={14} aria-hidden="true" />{t("channelControls.open")}</button>}
      {canStaff && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => onOpen({ type: "spaceEdit", item: space })}>{t("hub.edit")}</button>}
      {canStaff && space.visibility === "private" && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => onOpen({ type: "spaceMembers", space })}>{t("hub.manageMembers")}</button>}
    </div>
  </article>;
}

function intakeOutcome(item, t) {
  if (item.case_id) return t("hub.intake.outcome.case");
  if (item.task_id) return t("hub.intake.outcome.task");
  if (item.thread_id) return t("hub.intake.outcome.thread");
  return "";
}

function VoicePanel({ product, onRetryIntake, canTriage, countClient = null, groupStepApi = null, feedbackClient, feedbackScope = null, destination, checking, settled, retry, intakePractice, t, onOpen }) {
  const clock = useContext(HubClockContext);
  return <section className="hub2-panel">
    <PanelHead title={t("hub.voice.title")} sub={intakePractice ? t("hub.intake.practice") : t("hub.voice.sub")} action={t("hub.report")} onAction={() => onOpen({ type: "intake" })} />
    {/* area 3: App feedback to Union Ground's developers, shown only
        while the server says it is released for this scope. */}
    {feedbackScope?.organizationId && <AppFeedbackEntry key={`${feedbackScope.organizationId}:${feedbackScope.chapterId ?? ""}:${feedbackScope.role}`}
      client={feedbackClient} scope={feedbackScope} timeZone={clock} destination={destination} settled={settled} recheck={retry} />}
    {destination === "unknown" && !checking && <TopicRetry t={t} retry={retry} />}
    {product.intakeUnavailable ? <HubListFailure t={t} onRetry={onRetryIntake} />
      : product.intakePending ? <p className="hub2-panel-head__sub" role="status">{t("app.loading")}</p> : <>
    {/* The chapter desk's reports by type, for the stewards and
        coordinators who triage them; a type under the floor of 25 is Hidden. */}
    {canTriage && (product.intake || []).length > 0 && (
      <article className="hub2-thread">
        <IntakeByTypeCard client={countClient} intake={product.intake} label={(key) => hubEnumLabel(t, "intakeCategory", key)} groupStepApi={groupStepApi} />
      </article>
    )}
    {(product.intake || []).map((item) => <article className={`hub2-thread${chipTone(item.status) === "terra" ? " hub2-thread--hot" : ""}`} key={item.id}>
      <div className="hub2-thread__top">
        <span className={`hub2-chip hub2-chip--${chipTone(item.status)}`}>{t(`hub.intake.status.${item.status}`)}</span>
        <span className="hub2-thread__title">{item.title}</span>
        <span className="hub2-thread__spacer" />
        <span className="hub2-thread__meta">{hubEnumLabel(t, "intakeCategory", item.category)} · <HubTimestamp value={item.created_at} /></span>
      </div>
      <p className="hub2-thread__body">{item.details}</p>
      {(canTriage || intakeOutcome(item, t)) && <div className="hub2-intake__actions">
        {intakeOutcome(item, t) && <span className="hub2-intake__outcome">{intakeOutcome(item, t)}</span>}
        {canTriage && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => onOpen({ type: "intakeTriage", reportId: item.id })}>{t("hub.intake.triage")}</button>}
      </div>}
    </article>)}
    {(product.intake || []).length === 0 && <EmptyState><strong>{t("hub.emptyIntake")}</strong><p>{t("hub.emptyIntakeBody")}</p></EmptyState>}
    </>}
  </section>;
}

// One sentence for every report that already became something else. It
// fits a report a colleague handled meanwhile, so it does not say that a case
// stands behind a report shown without one.
const ALREADY_HANDLED = /intake report already converted to another target$/u;

function IntakeTriageDialog({ report, owners, spaces, hasSpaces = spaces.length > 0, t, onClose, onTriage, onConvert, onTrackWorkplaceIssue = null, onOpenWorkplaceIssue = null }) {
  const [status, setStatus] = useState(report.status || "new");
  const [assignedTo, setAssignedTo] = useState(report.assigned_to || "");
  const [chosenSpaceId, setSpaceId] = useState(spaces[0]?.id || "");
  const spaceId = spaces.some((space) => space.id === chosenSpaceId) ? chosenSpaceId : spaces[0]?.id || "";
  const [busy, setBusy] = useState("");
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  const outcome = intakeOutcome(report, t);
  // A unit steward's owner list omits a current owner outside their
  // units. Keep that owner selectable as itself, so the picker never reads
  // Unassigned while saving would keep the owner.
  const hiddenOwner = report.assigned_to && !owners.some((owner) => owner.id === report.assigned_to) ? report.assigned_to : "";

  useEffect(() => {
    setStatus(report.status || "new");
    setAssignedTo(report.assigned_to || "");
  }, [report.assigned_to, report.status]);

  function save(event) {
    return runBusyWrite(busyWriteRef, "triage", (unlock) => saveNow(event, unlock), event);
  }

  async function saveNow(event, unlock) {
    event.preventDefault();
    setBusy("triage");
    setError("");
    try {
      await onTriage(report.id, { status, assignedTo: assignedTo || null });
    } catch (nextError) {
      setError(isUnconfirmedWrite(nextError) ? "offline.unconfirmed" : rpcErrorKeyStrict(nextError, "hub.intake.error"));
    } finally {
      setBusy("");
      unlock();
    }
  }

  function convert(target) {
    return runBusyWrite(busyWriteRef, "triage", (unlock) => convertNow(target, unlock));
  }

  async function convertNow(target, unlock) {
    setBusy(target);
    setError("");
    try {
      await onConvert(report.id, target, target === "thread" ? spaceId : null);
      onClose();
    } catch (nextError) {
      setError(isUnconfirmedWrite(nextError) ? "offline.unconfirmed" : rpcErrorKeyStrict(nextError, ALREADY_HANDLED.test(nextError?.message) ? "hub.intake.handled" : "hub.intake.error"));
    } finally {
      setBusy("");
      unlock();
    }
  }

  return <Dialog eyebrow={t("hub.intake.eyebrow")} title={report.title} onClose={onClose} wide>
    <p className="hub2-intake__detail">{report.details}</p>
    <form className="stack-form hub2-intake__triage" onSubmit={save}>
      <label>{t("hub.intake.status")}
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          {['new', 'triaged', 'in_progress', 'closed'].map((value) => <option value={value} key={value}>{t(`hub.intake.status.${value}`)}</option>)}
        </select>
      </label>
      <label>{t("hub.intake.owner")}
        <select value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)}>
          <option value="">{t("hub.intake.unassigned")}</option>
          {hiddenOwner && <option value={hiddenOwner}>{t("hub.intake.ownerOutsideScope")}</option>}
          {owners.map((owner) => <option value={owner.id} key={owner.id}>{owner.fullName}</option>)}
        </select>
      </label>
      <BusyButton className="dialog-primary" pending={Boolean(busy)}>{busy === "triage" ? t("hub.intake.saving") : t("hub.intake.saveTriage")}</BusyButton>
    </form>
    <section className="hub2-intake__convert" aria-labelledby="intake-convert-title">
      <h3 id="intake-convert-title">{t("hub.intake.convert")}</h3>
      {outcome ? <p className="hub2-intake__outcome">{outcome}</p> : <>
        <p>{t("hub.intake.convertHelp")}</p>
        <div className="hub2-intake__convert-grid">
          <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={Boolean(busy)} onClick={() => convert("case")}>{busy === "case" ? t("hub.intake.converting") : t("hub.intake.toCase")}</BusyButton>
          <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={Boolean(busy)} onClick={() => convert("task")}>{busy === "task" ? t("hub.intake.converting") : t("hub.intake.toTask")}</BusyButton>
        </div>
        <label className="hub2-intake__space">{t("hub.intake.threadSpace")}
          <select value={spaceId} onChange={(event) => setSpaceId(event.target.value)}>
            {spaces.map((space) => <option value={space.id} key={space.id}>{space.name}</option>)}
          </select>
        </label>
        {/* blocked-control: the hint under it says there is no space to post the thread in */}
        <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={Boolean(busy)} disabled={!spaceId} onClick={() => convert("thread")}>{busy === "thread" ? t("hub.intake.converting") : t("hub.intake.toThread")}</BusyButton>
        {!spaces.length && <p className="hub2-intake__hint">{t(hasSpaces ? "channelModeration.posting.nowhere" : "hub.intake.noSpaces")}</p>}
      </>}
    </section>
    {/* The chapter's workplace issues, linked, not merged. */}
    <TrackAsWorkplaceIssue report={report} onTrack={onTrackWorkplaceIssue}
      onOpenIssue={onOpenWorkplaceIssue ? (issueId) => { onClose(); onOpenWorkplaceIssue(issueId); } : null} />
    {error && <p className="form-error" role="alert">{rpcErrorTextAtRender(t, error)}</p>}
  </Dialog>;
}

// One list of documents, each row a file with its
// type, version and status and an open chevron, filtered by type when the
// chapter has more than one, instead of a full card around every type that
// usually held one document with no sign it opens.
function ChapterDocumentGroups({ documents, chapterId, t, onRead }) {
  const [filter, setFilter] = useState(null);
  if (documents.length === 0) return null;
  const types = [...new Set(documents.map((item) => item.document_type))];
  const shown = types.includes(filter) ? filter : null;
  const rows = shown ? documents.filter((item) => item.document_type === shown) : documents;
  const filterButton = (type, label) => (
    <button type="button" key={type ?? "all"} aria-pressed={shown === type}
      className={`hub2-btn ${shown === type ? "hub2-btn--primary" : "hub2-btn--ghost"}`} onClick={() => setFilter(type)}>{label}</button>
  );
  return <>
    {types.length > 1 && <div className="hub2-docfilter" role="group" aria-label={t("hub.library.filterLabel")}>
      {filterButton(null, t("hub.library.filterAll"))}
      {types.map((type) => filterButton(type, hubEnumLabel(t, "documentType", type)))}
    </div>}
    <article className="hub2-card hub2-card--flush" aria-label={t("hub.library.listLabel")}>
      {rows.map((document) =>
        <button type="button" className="hub2-rowbtn hub2-docrow" key={document.id} onClick={() => onRead(document)}>
          <span className="hub2-docrow__icon" aria-hidden="true"><FileText size={18} /></span>
          <span className="hub2-rowbtn__main">
            <span className="hub2-rowbtn__title">{document.title}</span>
            <span className="hub2-rowbtn__meta">{hubEnumLabel(t, "documentType", document.document_type)} · v{document.version} · {hubEnumLabel(t, "documentStatus", document.status)}</span>
            {chapterId && document.chapter_id && document.chapter_id !== chapterId && <span className="hub2-rowbtn__meta">{document.chapters?.name
              ? t("hub.library.sharedBy", { chapter: document.chapters.name }) : t("hub.library.sharedByOther")}</span>}
            {document.summary && <span className="hub2-rowbtn__sum">{document.summary}</span>}
          </span>
          <ChevronRight className="hub2-docrow__open" size={18} aria-hidden="true" />
        </button>)}
    </article>
  </>;
}

function chapterHistoryFailure(error) {
  if (error?.code === "SESSION_CHANGED" || isSignInRefusal(error)) return "hub.library.historySignIn";
  if (error?.code === "42501") return "hub.library.historyForbidden";
  if (!isRequestTimeoutError(error) && isOfflineError(error)) return "hub.library.historyOffline";
  return "hub.library.historyError";
}

// Organize, Spaces past its newest-threads window, as the phone reads
// every thread. Same toggle, pages and focus as the Library's older documents;
// a thread opens through the hub's thread reader, so it opens with its posts.
function OlderChapterThreads({ client, window: shownWindow, spaces, t, onOpenThread }) {
  const { lang } = useLang();
  const region = useId();
  const status = useRef(null);
  const [request, setRequest] = useState(null);
  const [result, setResult] = useState(null);
  const current = result?.request === request && result.client === client ? result : null;
  const loading = Boolean(request && !current);
  // This visit's window, frozen when the list mounted: the hub rebuilds its
  // product on each render, which must not restart a read.
  const frozenWindow = useRef(shownWindow);

  useEffect(() => {
    if (!request) return undefined;
    const controller = new AbortController();
    withLoadDeadline(loadOlderChapterThreads(client, { window: frozenWindow.current, cursor: request.trail.at(-1) }, { signal: controller.signal }))
      .then((page) => {
        if (!controller.signal.aborted) setResult({ request, client, page });
      }, (error) => {
        if (!controller.signal.aborted) setResult({ request, client, error: chapterThreadHistoryFailure(error) });
        controller.abort();
      });
    return () => controller.abort();
  }, [client, request]);

  function go(trail) {
    if (trail) status.current?.focus();
    setRequest(trail ? { trail } : null);
  }
  const trail = request?.trail ?? [];
  const rows = current?.page?.rows ?? [];
  const next = current?.page?.nextCursor;
  const groups = spaces.map((space) => ({ space, threads: rows.filter((thread) => thread.space_id === space.id) }))
    .filter((group) => group.threads.length > 0);
  return <>
    <div className="xus-btnrow">
      <Button variant="secondary" size="small" aria-expanded={Boolean(request)} aria-controls={region}
        onClick={() => go(request ? null : [null])}>
        {t(request ? "hub.organize.threadHistoryHide" : "hub.organize.threadHistoryOpen")}
      </Button>
    </div>
    <div id={region} hidden={!request}>
      {request && <div className="hub2-panel">
        <p ref={status} tabIndex={-1} role="status">
          {loading ? t("hub.organize.threadHistoryLoading") : t("workspace.pageOrdinal", { page: trail.length })}
        </p>
        {/* The window above ranks by last update; this walk keeps the
            start date so a reply between pages cannot skip or repeat a thread.
            Say so, so the two lists do not read as one chronology. */}
        <p className="hub2-panel-head__sub">{t("hub.organize.threadHistoryOrder")}</p>
        {current?.error && <p className="form-error" role="alert">{t(current.error)}</p>}
        {current?.page && groups.length === 0 && <p>{t("hub.organize.threadHistoryEmpty")}</p>}
        {groups.map(({ space, threads }) => <article className="hub2-card hub2-card--flush" key={space.id}>
          <div className="hub2-card__head"><span className="hub2-card__headtitle">{spaceName(space, lang)}</span></div>
          {threads.map((thread) => <button type="button" className="hub2-rowbtn" key={thread.id} onClick={() => onOpenThread(thread)}>
            <span className="hub2-rowbtn__main">
              <span className="hub2-rowbtn__title">{thread.title}</span>
              <span className="hub2-rowbtn__meta">{hubEnumLabel(t, "threadKind", thread.kind)} <Chip tone={statusTone(thread.status)} size="compact" data-status={thread.status}>{hubEnumLabel(t, "threadStatus", thread.status)}</Chip></span>
            </span>
          </button>)}
        </article>)}
        {current && (trail.length > 1 || next || current.error) && <div className="xus-btnrow">
          {trail.length > 1 && <Button variant="secondary" size="small" onClick={() => go(trail.slice(0, -1))}>{t("workspace.previous")}</Button>}
          {current.error && <Button variant="secondary" size="small" onClick={() => go(trail)}>{t("hub.organize.threadHistoryRetry")}</Button>}
          {next && <Button variant="secondary" size="small" onClick={() => go([...trail, next])}>{t("workspace.next")}</Button>}
        </div>}
      </div>}
    </div>
  </>;
}

function chapterThreadHistoryFailure(error) {
  // The bound client refuses a changed account with WriterSessionChanged
  // (details writer_session_changed, no code); MemberApiError keeps details.
  if (error?.code === "SESSION_CHANGED" || error?.details === "writer_session_changed"
    || isSignInRefusal(error)) return "hub.organize.threadHistorySignIn";
  if (error?.code === "42501") return "hub.organize.threadHistoryForbidden";
  if (!isRequestTimeoutError(error) && isOfflineError(error)) return "hub.organize.threadHistoryOffline";
  return "hub.organize.threadHistoryError";
}

function OlderChapterDocuments({ client, chapterId, boundary, staffAccess, t }) {
  const region = useId();
  const status = useRef(null);
  const [request, setRequest] = useState(null);
  const [result, setResult] = useState(null);
  const [selection, setSelection] = useState(null);
  const current = result?.request === request && result.client === client ? result : null;
  const loading = Boolean(request && !current);

  useEffect(() => {
    if (!request) return undefined;
    const controller = new AbortController();
    withLoadDeadline(loadOlderChapterDocuments(client, chapterId, request.trail.at(-1), { staffAccess, signal: controller.signal }))
      .then((page) => {
        if (!controller.signal.aborted) setResult({ request, client, page });
      }, (error) => {
        if (!controller.signal.aborted) setResult({ request, client, error: chapterHistoryFailure(error) });
        controller.abort();
      });
    return () => controller.abort();
  }, [client, chapterId, request, staffAccess]);

  function go(trail) {
    if (trail) status.current?.focus();
    setSelection(null);
    setRequest(trail ? { trail } : null);
  }
  const trail = request?.trail ?? [];
  const rows = current?.page?.rows ?? [];
  const next = current?.page?.nextCursor;
  return <>
    <div className="xus-btnrow">
      <Button variant="secondary" size="small" aria-expanded={Boolean(request)} aria-controls={region}
        onClick={() => go(request ? null : [boundary])}>
        {t(request ? "hub.library.historyHide" : "hub.library.historyOpen")}
      </Button>
    </div>
    <div id={region} hidden={!request}>
      {request && <div className="hub2-panel">
        <p ref={status} tabIndex={-1} role="status">
          {loading ? t("hub.library.historyLoading") : t("workspace.pageOrdinal", { page: trail.length })}
        </p>
        {current?.error && <p className="form-error" role="alert">{t(current.error)}</p>}
        {current?.page && rows.length === 0 && <p>{t("hub.library.historyEmpty")}</p>}
        {rows.length > 0 && <ChapterDocumentGroups chapterId={chapterId} documents={rows} t={t} onRead={(document) => setSelection({ result: current, document })} />}
        {current && (trail.length > 1 || next || current.error) && <div className="xus-btnrow">
          {trail.length > 1 && <Button variant="secondary" size="small" onClick={() => go(trail.slice(0, -1))}>{t("workspace.previous")}</Button>}
          {current.error && <Button variant="secondary" size="small" onClick={() => go(trail)}>{t("hub.library.historyRetry")}</Button>}
          {next && <Button variant="secondary" size="small" onClick={() => go([...trail, next])}>{t("workspace.next")}</Button>}
        </div>}
        {current?.page && selection?.result === current && <DocumentDetail document={selection.document} t={t}
          canStaff={false} onClose={() => setSelection(null)} />}
      </div>}
    </div>
  </>;
}

function LibraryPanel({ product, canStaff, knowledgePhase = "fallback", t, onOpen, documentClient, chapterId }) {
  const documents = product.documents || [];
  const boundary = documents.at(-1);
  const canBrowse = documentClient && chapterId && product.chapterDocumentLimit > 0
    && documents.length >= product.chapterDocumentLimit && boundary?.updated_at && boundary.id;
  const knowledge = (product.compassKnowledge || []).filter((article) => article.status !== "retired");
  // Archived sources leave
  // the live list but stay here for chapter staff, so whoever can archive a
  // source in this chapter can reopen it and restore it as a draft without
  // the organization-wide Knowledge workspace.
  const archivedKnowledge = canStaff
    ? (product.compassKnowledge || []).filter((article) => article.status === "retired" && !article.isSample)
    : [];
  const knowledgeRow = (article) => {
    const content = <>
      <span className="hub2-rowbtn__main">
        <span className="hub2-rowbtn__title">{article.title}</span>
        <span className="hub2-rowbtn__meta">{article.ref} · {t("hub.version", { n: article.version })}</span>
      </span>
      {article.isSample && <span className="hub2-chip hub2-chip--neutral">{t("hub.knowledge.sample")}</span>}
      <StatusChip status={article.status} label={hubEnumLabel(t, "knowledgeStatus", article.status)} />
    </>;
    // Staff open the editor; a member reads the published text.
    return canStaff || (article.status === "published" && article.body)
      ? <button type="button" className="hub2-rowbtn" key={article.id} onClick={() => onOpen({ type: canStaff ? "knowledge" : "guide", article })}>{content}</button>
      : <div className="hub2-rowbtn hub2-rowbtn--static" key={article.id}>{content}</div>;
  };
  const publishedCount = knowledge.filter((article) => article.status === "published" && !article.isSample).length;
  return <section className="hub2-panel">
    <PanelHead title={t("hub.library.title")} sub={t("hub.library.sub")} action={t("hub.newDocument")} onAction={canStaff ? () => onOpen({ type: "document" }) : null} />
    {documents.length > 0 && product.chapterDocumentLimit > 0 && <p className="hub2-panel-head__sub" role="status">{t("hub.library.documentLimit", { limit: product.chapterDocumentLimit })}</p>}
    {canBrowse && <OlderChapterDocuments key={`${boundary.updated_at}:${boundary.id}`}
      client={documentClient} chapterId={chapterId} boundary={boundary} staffAccess={canStaff} t={t} />}
    <ChapterDocumentGroups chapterId={chapterId} documents={documents} t={t} onRead={(document) => onOpen({ type: "documentDetail", document })} />
    {documents.length === 0 && <EmptyState><strong>{t("hub.emptyLibrary")}</strong>{canStaff ? <p>{t("hub.emptyLibraryBody")}</p> : <StaffAuthoringHint item="library" buttonClassName="hub2-btn hub2-btn--ghost" />}</EmptyState>}
    <div className="hub2-panel-head hub2-knowledge-head">
      <div className="hub2-panel-head__copy">
        <h2 className="hub2-panel-head__title">{t("hub.knowledge.title")}</h2>
        <p className="hub2-panel-head__sub">{t("hub.knowledge.sub")}</p>
      </div>
      {canStaff && <button type="button" className="hub2-btn hub2-btn--primary hub2-knowledge-action" onClick={() => onOpen({ type: "knowledge" })}><Plus size={15} />{t("hub.knowledge.add")}</button>}
    </div>
    {knowledgePhase === "loading" && <p className="hub2-panel-head__sub" role="status">{t("hub.knowledge.loading")}</p>}
    {knowledgePhase === "error" && <p className="form-error" role="alert">{t("hub.knowledge.loadError")}</p>}
    {knowledge.length > 0 && <article className="hub2-card hub2-card--flush">
      <div className="hub2-card__head">
        <span className="hub2-card__headtitle">{t("hub.knowledge.sources")}</span>
        <span className="hub2-card__headmeta">{t("hub.knowledge.publishedCount", { n: publishedCount })}</span>
      </div>
      {knowledge.map(knowledgeRow)}
    </article>}
    {knowledge.length === 0 && knowledgePhase !== "loading" && knowledgePhase !== "error" && <EmptyState><strong>{t("hub.knowledge.empty")}</strong><p>{t(canStaff ? "hub.knowledge.emptyStaff" : "hub.knowledge.emptyMember")}</p></EmptyState>}
    {archivedKnowledge.length > 0 && <details className="hub2-card hub2-card--flush">
      <summary className="hub2-card__head"><span className="hub2-card__headtitle">{t("hub.knowledge.archivedSources", { n: archivedKnowledge.length })}</span></summary>
      <p className="hub2-panel-head__sub">{t("hub.knowledge.archivedSourcesHelp")}</p>
      {archivedKnowledge.map(knowledgeRow)}
    </details>}
  </section>;
}

const HANDSHAKE_ACTIONS = {
  draft: [{ status: "requested", labelKey: "hub.handshake.send" }],
  requested: [
    { status: "accepted", labelKey: "hub.handshake.accept" },
    { status: "declined", labelKey: "hub.handshake.decline", ghost: true },
  ],
  accepted: [{ status: "active", labelKey: "hub.handshake.activate" }],
  active: [{ status: "closed", labelKey: "hub.handshake.close", ghost: true }],
};

function liveHandshakeActions(item, currentChapterId) {
  if (!currentChapterId) return [];
  if (item.status === "requested" && item.receiving_chapter_id === currentChapterId) {
    return HANDSHAKE_ACTIONS.requested;
  }
  if (item.status === "accepted" && item.chapter_id === currentChapterId) {
    return HANDSHAKE_ACTIONS.accepted;
  }
  if (item.status === "active" && [item.chapter_id, item.receiving_chapter_id].includes(currentChapterId)) {
    return HANDSHAKE_ACTIONS.active;
  }
  return [];
}

// UX-UG-WEB-HANDSHAKE-RECEIVING-CHAPTER-SEES-SENDER-WAITING-LINE-20260920:
// the line under a requested handshake is viewer-relative. The chapter whose id
// is receiving_chapter_id is the one liveHandshakeActions hands Accept and
// Decline to, so it must not read that it is waiting on the partner. A preview
// fixture and a session with no chapter of its own keep the sender's line,
// which is what the row's own status says.
function requestedHandshakeLineKey(item, currentChapterId, preview) {
  return !preview && currentChapterId && item.receiving_chapter_id === currentChapterId
    ? "hub.handshake.countersign"
    : "hub.handshake.waiting";
}

// The legacy callback seam remains for preview fixtures and isolated component
// consumers. Live JWT-backed sessions use InstitutionalRecordsPanel above, so
// lifecycle/version/dispatch/contact/export writes cannot bypass its RPCs.
function RecordPanel({ product, canStaff, t, onOpen }) {
  const records = product.records || [];
  return <section className="hub2-panel">
    <PanelHead title={t("hub.record.title")} sub={t("hub.record.sub")} action={t("hub.newRecord")} onAction={canStaff ? () => onOpen({ type: "record" }) : null} />
    {records.length > 0 && <article className="hub2-card">
      <div className="hub2-tl">
        {records.map((item, index) => <div className="hub2-tl__row" key={item.id}>
          <div className="hub2-tl__rail">
            <span className={`hub2-tl__dot${index === 0 ? " hub2-tl__dot--latest" : ""}`} aria-hidden="true" />
            {index < records.length - 1 && <span className="hub2-tl__line" aria-hidden="true" />}
          </div>
          <div className="hub2-tl__cell">
            <div className="hub2-tl__title"><HubTimestamp value={item.occurred_at} /> · {item.title}</div>
            <div className="hub2-tl__type">{hubEnumLabel(t, "recordType", item.record_type)}</div>
            {item.body && <p className="hub2-tl__body">{item.body}</p>}
            {canStaff && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => onOpen({ type: "recordEdit", item })}>{t("hub.edit")}</button>}
          </div>
        </div>)}
      </div>
    </article>}
    {records.length === 0 && <EmptyState><strong>{t("hub.emptyRecord")}</strong><p>{t("hub.emptyRecordBody")}</p></EmptyState>}
  </section>;
}

function PartnersPanel({ product, canStaff, canRequest, currentChapterId, preview, t, onOpen, onUpdateHandshake }) {
  const [busyId, setBusyId] = useState(null);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  function applyStatus(item, status) {
    return runBusyWrite(busyWriteRef, "partner", (unlock) => applyStatusNow(item, status, unlock));
  }

  async function applyStatusNow(item, status, unlock) {
    if (!onUpdateHandshake || busyId) return;
    setBusyId(item.id);
    try {
      await onUpdateHandshake(item.id, status, item.status);
    } catch {
      // Parent mutate() already toasted the failure; swallow so the click
      // handler does not emit an unhandledrejection on the Partners flow.
    } finally {
      setBusyId(null);
      unlock();
    }
  }
  return <section className="hub2-panel">
    <PanelHead title={t("hub.partners.title")} sub={t("hub.partners.sub")} action={t("hub.newHandshake")} onAction={canRequest ? () => onOpen({ type: "handshake" }) : null} />
    {(product.handshakes || []).map((item) => {
      const actions = canStaff && onUpdateHandshake
        ? preview ? (HANDSHAKE_ACTIONS[item.status] || []) : liveHandshakeActions(item, currentChapterId)
        : [];
      return <article className="hub2-thread" key={item.id}>
      <div className="hub2-thread__top">
        <StatusChip status={item.status} label={t(`hub.handshake.status.${item.status}`)} />
        <span className="hub2-thread__title">{item.title}</span>
      </div>
      {/* The partner and data scope sit on their own
          line under the title, not pushed to the far end of the title's line. */}
      <p className="hub2-thread__meta">{handshakeCounterparty(item, currentChapterId)} · {hubEnumLabel(t, "dataScope", item.data_scope)}</p>
      <p className="hub2-thread__body">{item.purpose}</p>
      {item.status === "requested" && <p className="hub2-thread__meta">{t(requestedHandshakeLineKey(item, currentChapterId, preview))}</p>}
      {item.status === "draft" && <p className="hub2-thread__meta">{t("hub.handshake.draftHint")}</p>}
      {actions.length > 0 && <div className="hub2-thread__actions">
        {actions.map((action) => (
          <BusyButton
            type="button"
            key={action.status}
            className={action.ghost ? "hub2-btn hub2-btn--ghost" : "hub2-btn hub2-btn--primary"}
            pending={busyId !== null}
            onClick={() => applyStatus(item, action.status)}
          >{t(action.labelKey)}</BusyButton>
        ))}
      </div>}
    </article>;
    })}
    {(product.handshakes || []).length === 0 && <EmptyState><strong>{t("hub.emptyPartners")}</strong><p>{t("hub.emptyPartnersBody")}</p></EmptyState>}
  </section>;
}

function HubListFailure({ t, onRetry }) {
  const [retrying, setRetrying] = useState(false);
  return <div className="view-error" role="alert">
      <p>{t("app.loadFailed")}</p>
      {onRetry && <BusyButton type="button" className="dialog-primary" pending={retrying} onClick={async () => {
        if (retrying) return;
        setRetrying(true);
        try { await onRetry(); } catch { /* The read's failure state remains visible. */ }
        finally { setRetrying(false); }
      }}>{t(retrying ? "app.loading" : "app.tryAgain")}</BusyButton>}
    </div>;
}

function GovernancePanel({ product, preview, t, onOpen, onGenerateDataExport, onRetry }) {
  const [exporting, setExporting] = useState(false);
  // Record 8435: a synchronous lock for the export, refused before React
  // commits busy. It ends in the same finally as exporting, so a callback that
  // throws at once leaves a ready button that sends.
  const exportWriteRef = useRef(new Set());
  const [exportError, setExportError] = useState("");
  function generateExport() {
    return runBusyWrite(exportWriteRef, "export", (unlock) => generateExportNow(unlock));
  }
  async function generateExportNow(unlock) {
    if (exporting) return;
    setExporting(true);
    setExportError("");
    try { await onGenerateDataExport(); } catch { setExportError(t(preview ? "hub.lifecycle.demoExportFailed" : "hub.lifecycle.exportFailed")); } finally { setExporting(false); unlock(); }
  }
  return <section className="hub2-panel">
    <PanelHead title={t("hub.governance.title")} sub={t("hub.governance.sub")} action={t("hub.newDataRequest")} onAction={() => onOpen({ type: "governance" })} />
    <div className="hub2-lifecycle" aria-label={t("hub.lifecycle.actions")}>
      <article className="hub2-lifecycle__card">
        <Download aria-hidden="true" size={20} />
        <div><h3>{t("hub.lifecycle.exportTitle")}</h3><p>{t(preview ? "hub.lifecycle.demoExportBody" : "hub.lifecycle.exportBody")}</p></div>
        <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={exporting} onClick={generateExport}>{exporting ? t("hub.lifecycle.exporting") : t(preview ? "hub.lifecycle.demoExport" : "hub.lifecycle.export")}</BusyButton>
      </article>
      <article className="hub2-lifecycle__card hub2-lifecycle__card--danger">
        <Trash2 aria-hidden="true" size={20} />
        <div><h3>{t("hub.lifecycle.deleteTitle")}</h3><p>{t("hub.lifecycle.deleteBody")}</p></div>
        <button type="button" className="hub2-btn hub2-btn--danger" onClick={() => onOpen({ type: "deleteAccount" })}>{t("hub.lifecycle.delete")}</button>
      </article>
    </div>
    {exportError && <p className="hub2-lifecycle__error" role="alert">{exportError}</p>}
    {product.governanceUnavailable && <HubListFailure t={t} onRetry={onRetry} />}
    {(product.governance || []).map((item) => <article className="hub2-thread" key={item.id}>
      <div className="hub2-thread__top">
        <StatusChip status={item.status} label={hubEnumLabel(t, "governanceStatus", item.status)} />
        <span className="hub2-thread__title">{hubEnumLabel(t, "governanceType", item.request_type)}</span>
        <span className="hub2-thread__spacer" />
      </div>
      <p className="hub2-thread__body">{item.details}</p>
      {item.response && <blockquote className="hub2-quote">{item.response}</blockquote>}
    </article>)}
    {/* External-in-effect anchors: inside the desktop companion iframe a bare
        same-frame navigation joins TOP-LEVEL browser history, so these open a
        new tab instead. */}
    <div className="hub2-legal">
      <a href="/privacy" target="_blank" rel="noopener">{t("hub.privacy")}</a>
      <a href="/terms" target="_blank" rel="noopener">{t("hub.terms")}</a>
      <a href="/accessibility" target="_blank" rel="noopener">{t("hub.accessibility")}</a>
      <a href="/retention" target="_blank" rel="noopener">{t("hub.retention")}</a>
    </div>
  </section>;
}

// The same hub dialog: the same kind, opened for the same item (a parity copy
// from the paired screen is a different object for the same dialog).
function hubDialogTarget(value) {
  return value?.thread?.id ?? value?.reportId ?? value?.article?.id ?? value?.item?.id ?? value?.document?.id ?? value?.space?.id ?? null;
}

function sameHubDialog(current, opened) {
  return Boolean(current && opened) && current.type === opened.type && hubDialogTarget(current) === hubDialogTarget(opened);
}

function isHubScopedItemDialog(value) {
  return value?.type === "threadDetail" || value?.type === "documentDetail" || value?.type === "documentEdit";
}

function isStaleScopeRefusal(error) {
  const code = error?.code == null ? "" : String(error.code);
  if (code !== "22023" && code !== "42501") return false;
  if (sharedDemoPracticeRefusalKey(error) || sharedDemoAccountRefusalKey(error)) return false;
  if (isSignInRefusal(error)) return false;
  return true;
}

function threadPinMessageTail(error) {
  return typeof error?.message === "string" ? error.message.split(": ").at(-1) : "";
}

function isThreadPinServerError(error) {
  return Number(error?.status) >= 500;
}

function isThreadPinPermissionRefusal(error) {
  if (isUnconfirmedWrite(error) || isRequestTimeoutError(error) || isThreadPinServerError(error)) return false;
  if (String(error?.code ?? "") !== "42501") return false;
  if (isChannelControlDisabled(error)) return false;
  if (sharedDemoPracticeRefusalKey(error) || sharedDemoAccountRefusalKey(error)) return false;
  if (isSignInRefusal(error)) return false;
  return true;
}

function isThreadPinUnavailableRefusal(error) {
  if (isThreadPinServerError(error)) return false;
  const code = String(error?.code ?? "");
  const tail = threadPinMessageTail(error);
  return (code === "P0002" && tail === "thread unavailable")
    || (code === "22023" && tail === "space unavailable");
}

function threadPinErrorKey(error) {
  if (isUnconfirmedWrite(error)) return "offline.unconfirmed";
  if (isThreadPinServerError(error)) return rpcErrorKeyStrict(error, "channelControls.pinFailed");
  if (isChannelControlDisabled(error)) return "channelControls.turnedOff";
  if (isSignInRefusal(error)) return rpcRefusalKey(error, "");
  if (String(error?.code ?? "") === "22023" && threadPinMessageTail(error) === "a channel pins at most 10 threads") {
    return "channelControls.pinLimitReached";
  }
  return rpcErrorKeyStrict(error, "channelControls.pinFailed");
}

// `draft` names what is typed: a menu press keeps it for the next time this
// window opens, and closing the window asks first (keptDrafts.jsx). A window on
// useSharedFormEdit brings its own `shared` keeper (keptSharedEdit.js).
function FormDialog({ t, eyebrow, title, onClose, onSave, children, submitLabel, practice, draft = null, draftLabel = null, shared = null, clashLabel = null, clashShow = undefined, onEmptied = null }) {
  const { lang } = useLang();
  const [running, setBusy] = useState(false);
  const own = useKeptFields(shared ? null : draft, { label: ({ title: typed, name }) => {
    const text = String(typed ?? name ?? "").trim();
    return text ? t("leave.quoted", { text }) : draftLabel ?? t("leave.quoted", { text: title });
  } });
  const kept = shared ?? own;
  useKeptAgain(draft ?? "none", ({ done }) => { if (done) onClose(); });
  const busy = running || kept.saving;
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  // What was sent when no answer came: only that can go again as the same save.
  const [sentAgain, setSentAgain] = useState(null);
  const hold = useStopHold();
  const errorRef = useRef(null);
  const formElRef = useRef(null);
  const hadSubmit = useRef(Boolean(submitLabel));
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // If a colleague published the document, Save leaves the form
  // and focus would fall to document.body; move it to the alert or Publish.
  useEffect(() => {
    const hasSubmit = Boolean(submitLabel);
    if (hadSubmit.current && !hasSubmit && (!document.activeElement || document.activeElement === document.body)) {
      (errorRef.current ?? formElRef.current?.querySelector("button:not(:disabled)"))?.focus();
    }
    hadSubmit.current = hasSubmit;
  }, [submitLabel, error]);
  function submit(event) {
    return runBusyWrite(busyWriteRef, "form", (unlock) => submitNow(event, unlock), event);
  }

  async function submitNow(event, unlock) {
    event.preventDefault();
    // A null onSave/submitLabel means the dialog carries no plain-save action at
    // all (SOL-20260813-03: a published document). The primary button is then
    // not rendered, but a form can still submit implicitly, so the handler
    // refuses as well instead of trusting the absent button.
    if (busy || !onSave || hold.held()) { unlock(); return; }
    const form = event.currentTarget;
    if (practice && !practice.validate(form)) { unlock(); return; }
    const values = Object.fromEntries(new FormData(form));
    const submitted = formWords(form);
    setBusy(true);
    setError("");
    setSentAgain(null);
    try {
      await kept.send(() => onSave(values));
      // A departed form's close callback still writes shared hub parity state.
      // Do not let its late completion dismiss a newer mounted hub's dialog.
      if (mounted.current) onClose();
    } catch (cause) {
      if (cause instanceof SharedEditStop) hold.start();
      if (!mounted.current) return;
      if (cause?.hint === "chapter-feedback-retired") { setError(""); return; }
      if (practice) {
        setError(sharedDemoPracticeRefusalKey(cause) ?? practice.failureKey);
        return;
      }
      const stopped = sharedEditStopText(lang, cause);
      if (stopped) { setError(stopped); return; }
      // The fields stay open while the save is on its way: other words by now
      // are not the ones that were sent.
      if (cause?.sendAgain) { setSentAgain(submitted); setError(formWords(form) === submitted ? "offline.unconfirmedSave" : "offline.unconfirmed"); return; }
      if (isUnconfirmedWrite(cause)) { setError("offline.unconfirmed"); return; }
      // SOL-20260813-03: DocumentDialog remaps a 55000 refusal to this exact
      // catalogue sentence before rethrowing. Preserve that explanation by
      // matching the remapped message only — do not treat every 55000 from
      // other FormDialog callers as a published-document lock.
      setError(cause?.message === t("hub.publishedSaveBlocked")
        ? "hub.publishedSaveBlocked"
        : rpcErrorKeyStrict(cause, "hub.saveFailed"));
    } finally { if (mounted.current) setBusy(false); unlock(); }
  }
  return <Dialog eyebrow={eyebrow} title={title} describedBy={practice?.descriptionId} onClose={onClose} leave={kept.leave} wide>
    <form ref={(node) => { formElRef.current = node; own.formRef.current = node; }} className="stack-form" onKeyDown={ignoreHeldKey} onSubmit={submit} onInput={(event) => {
      // An emptied required field ends that save: the same words are a new one.
      const emptied = event.target.required && !event.target.value.trim();
      if (emptied) onEmptied?.();
      if (!sentAgain) return;
      if (emptied) { setSentAgain(null); setError("offline.unconfirmed"); return; }
      setError(formWords(event.currentTarget) === sentAgain ? "offline.unconfirmedSave" : "offline.unconfirmed");
    }}>
      {children}
      {!shared && clashLabel && <KeptClashes className="tasks-error" kept={own} label={clashLabel} show={clashShow} />}
      {error && <p ref={errorRef} tabIndex={-1} className="tasks-error" role="alert">{rpcErrorTextAtRender(t, error)}</p>}
      {submitLabel && <BusyButton className="dialog-primary" pending={busy} onClick={ignoreSecondClick}>
        {busy ? practice?.busyLabel ?? t("dialogs.saving") : submitLabel}
      </BusyButton>}
    </form>
  </Dialog>;
}

function useMountedRef() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}

function ArchiveButton({ t, onArchive, onDone }) {
  const { lang } = useLang();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const mounted = useMountedRef();
  return <><button type="button" className="outline-pill outline-pill--destructive" onClick={async (event) => {
    if (!confirming) { setConfirming(true); return; }
    setError("");
    try { await onArchive(event); if (mounted.current) onDone(); } catch (cause) { if (mounted.current) setError(sharedEditStopText(lang, cause) ?? (isUnconfirmedWrite(cause) ? "offline.unconfirmed" : rpcErrorKeyStrict(cause, "hub.saveFailed"))); }
  }}>{t(confirming ? "hub.confirmArchive" : "hub.archive")}</button>{error&&<span role="alert">{rpcErrorTextAtRender(t, error)}</span>}</>;
}

// Each refusal says why in place; an unconfirmed write is never shown
// as done.
const DOCUMENT_RESTORE_REFUSALS = { "42501": "hub.documentRestoreForbidden", PT409: "hub.documentRestoreChanged", "55000": "hub.documentRestoreNotArchived", "22023": "hub.documentRestoreUnavailable" };
// restore_chapter_document answers a lapsed session (MFA or PIN)
// with 42501 "authentication required" as well as an out-of-scope document;
// the first asks the person to sign in again. "Not archived any more" and
// "changed" mean the Library's row is stale, so the Library is read again.
const DOCUMENT_RESTORE_STALE = new Set(["55000", "PT409"]);
function documentRestoreRefusalKey(cause) {
  if (isSignInRefusal(cause)) return rpcRefusalKey(cause, "");
  return DOCUMENT_RESTORE_REFUSALS[cause?.code] || rpcErrorKeyStrict(cause, "hub.documentRestoreFailed");
}
function RestoreDocumentButton({ t, onRestore, onDone, onStale = null }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const busyWriteRef = useRef(new Set());
  const mounted = useMountedRef();
  return <><BusyButton type="button" className="outline-pill" pending={busy} onClick={(event)=>runBusyWrite(busyWriteRef,"restore-document",async()=>{setBusy(true);setError("");try{await onRestore(event);if(mounted.current)onDone();}catch(cause){if(!mounted.current)return;setError(isUnconfirmedWrite(cause) ? "offline.unconfirmed" : documentRestoreRefusalKey(cause));if(DOCUMENT_RESTORE_STALE.has(String(cause?.code))&&onStale)Promise.resolve(onStale()).catch(()=>{ /* swallow-ok: the shell reports its own failed read; the refusal is already shown here */ });}finally{if(mounted.current)setBusy(false);}},event)}>{t("hub.documentRestore")}</BusyButton>{error&&<span role="alert">{rpcErrorTextAtRender(t, error)}</span>}</>;
}

function RepublishButton({ t, onRepublish, onDone, entered = 0 }) {
  const { lang } = useLang();
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const mounted = useMountedRef();
  const hold = useStopHold();
  // A stop names who can read what would be published. Once the person changes
  // a field, that is no longer what the next press publishes.
  const enteredNow = useRef(entered);
  enteredNow.current = entered;
  const [erredAt, setErredAt] = useState(0);
  return <><BusyButton type="button" pending={busy} onKeyDown={ignoreHeldKey} onClick={(event)=>event.detail>1||hold.held()?undefined:runBusyWrite(busyWriteRef,"republish",async(unlock)=>{setBusy(true);setError("");try{await onRepublish(event);if(mounted.current)onDone();}catch(cause){if(cause instanceof SharedEditStop)hold.start();if(mounted.current){setErredAt(enteredNow.current);setError(sharedEditStopText(lang, cause) ?? (isUnconfirmedWrite(cause) ? "offline.unconfirmed" : rpcErrorKeyStrict(cause, "hub.saveFailed")));}}finally{if(mounted.current)setBusy(false);unlock();}})}>{t("hub.republish")}</BusyButton>{error&&erredAt===entered&&<span role="alert">{rpcErrorTextAtRender(t, error)}</span>}</>;
}

const spaceValues = (item) => ({ name: item?.name ?? "", description: item?.description ?? "", nameEs: item?.name_es ?? "", descriptionEs: item?.description_es ?? "", visibility: item?.visibility || "chapter", archived: Boolean(item?.archived_at) });
const SPACE_LABELS = { name: "hub.name", description: "hub.description", nameEs: "bilingualContent.spaceNameEs", descriptionEs: "bilingualContent.spaceDescriptionEs", visibility: "hub.visibility" };

const spaceChecked = ({ values: { archived: _archived, ...values }, ...checked }) => ({ ...checked, values });

// update_chapter_space_content replaces the whole space and takes it
// out of the archive. So an edit first reads the stored space, sends the stored
// value of what the person left alone, who can see it included, and stops when
// somebody else archived it. Archiving sends the stored values only.
function SpaceDialog({ memory, t, chapterWrite = (start) => start(), onClose, onSave, onArchive=null, onLoad=null, onKept=()=>{}, onNotice=()=>{}, item=null }) {
  const { lang } = useLang();
  const clashId = useId();
  const read = useMemo(() => spaceValues(item), [item]);
  const edit = useSharedFormEdit(read, { memory, id: item?.id });
  const draft = `hub:space:${item?.id ?? "new"}`;
  const shared = useKeptSharedEdit(draft, edit, ({ name }) => t("leave.quoted", { text: name.trim() || t(item ? "hub.editSpace" : "hub.newSpace") }));
  const done = useDraftDone(draft, onClose);
  const label = (name) => t(SPACE_LABELS[name]);
  const field = (name) => ({ name, value: edit.values[name], onChange: (event) => edit.enter(name, event.target.value), "aria-describedby": sharedEditDescription(edit, clashId, name) });
  // The demo has no stored copy to read, and a new space has none yet.
  const reads = Boolean(item && onLoad);
  const loadNow = async () => {
    const row = await readStored(() => onLoad(item.id));
    return [stamped(spaceValues(row), row.updated_at), row];
  };
  // An archived space stays archived whatever is pressed here and however
  // often. When the person's own Archive got no answer, nobody is named.
  const archivedHere = useRef(false);
  const isOwnArchive = () => (archivedHere.current ||= sentFor(memory, item.id).sent.some(({ values }) => values.archived));
  // `seen`: the stored space, so the database refuses the save when it has changed since.
  const write = (now, seen) => {
    const checked = spaceChecked(edit.check(now, { watch: "archived" }));
    const sent = onSave(item ? spanishSpaceEdit(checked.values, { name_es: spanishValue(checked.stored.nameEs), description_es: spanishValue(checked.stored.descriptionEs) }) : checked.values, seen);
    return Promise.resolve(sent).then(checked.answered).then(() => onKept(sharedEditKeptText(lang, checked.kept, label)));
  };
  const told = (error) => edit.tellIfClosed(error, lang, edit.stored.name, onNotice);
  const save = () => chapterWrite(() => (reads ? loadNow().then(([now, row]) => { if (now.archived) throw new SharedEditStop(isOwnArchive() ? "spaceArchivedNow" : "spaceArchived"); return write(now, row); }) : Promise.resolve(write(edit.stored)))).catch(told);
  const archiveStored = ({ name, description, visibility }, seen) => onArchive({ ...item, name, description, visibility }, seen);
  const archive = () => chapterWrite(() => (reads ? loadNow().then(([now, row]) => { if (now.archived && !isOwnArchive()) throw new SharedEditStop("spaceArchived"); const { answered } = edit.act(now, { archived: true }, "archived", "spaceArchived"); return Promise.resolve(archiveStored(now, row)).then(answered); }) : Promise.resolve(archiveStored(edit.stored)))).catch(told);
  return <FormDialog t={t} eyebrow={t("hub.organize.title")} draft={draft} shared={shared} title={item?t("hub.editSpace"):t("hub.newSpace")} onClose={onClose} onSave={save} submitLabel={t("hub.save")}><label>{t("hub.name")}<input {...field("name")} maxLength="80" required /></label><label>{t("hub.description")}<textarea {...field("description")} maxLength="1000" /></label><fieldset className="hub2-spanish"><legend>{t("bilingualContent.spaceSpanishHint")}</legend><label>{t("bilingualContent.spaceNameEs")}<input {...field("nameEs")} lang="es" maxLength="80" /></label><label>{t("bilingualContent.spaceDescriptionEs")}<textarea {...field("descriptionEs")} lang="es" maxLength="1000" /></label></fieldset><label>{t("hub.visibility")}<select {...field("visibility")}><HubEnumOptions t={t} family="visibility" omit={["organization"]} />{edit.values.visibility === "organization" && <option value="organization">{t(HUB_ENUM_KEY.visibility.organization)}</option>}</select></label><SharedEditClashes edit={edit} id={clashId} label={label} show={(name, value) => (name === "visibility" ? hubEnumLabel(t, "visibility", value) : value)} className="tasks-error" />{onArchive&&<ArchiveButton t={t} onArchive={archive} onDone={done}/>}</FormDialog>;
}

// Record 8435 (slice 10 review): the paired desktop and phone screens can
// replace the open members dialog's space in one update. The dialog is keyed
// by space, so its locks, pending marks, query and change history never carry
// over to another space. This wrapper sits above the key and mounts once per
// open, so it keeps the opener the person pressed (captured as the dialog
// itself does) and focus returns there when the dialog closes, even after the
// paired screen replaced the space. Opened from the paired screen, it keeps
// what was focused here then, as the dialog alone would.
function SpaceMembersOpen({ space, ...props }) {
  const opener = useRef(typeof document === "undefined" ? null : document.activeElement);
  return <SpaceMembersDialog key={space.id} space={space} returnFocusRef={opener} {...props} />;
}

function SpaceMembersDialog({ t, space, onClose, onList, onSearch, onSet, returnFocusRef = null }) {
  const [members,setMembers]=useState([]); const [searched,setSearched]=useState({rows:[],since:0,query:""}); const [query,setQuery]=useState(""); const [searching,setSearching]=useState(false); const [changing,setChanging]=useState(false); const [error,setError]=useState(""); const [searchError,setSearchError]=useState("");
  // Ledger 424: this dialog's own successful membership changes, in order.
  // The shown results are the last search's server rows, less anyone whose
  // latest change here since that search began is an Add. They are worked out
  // again on every render, so a change after the answer offers or hides that
  // person too. The dialog's member list (which can be stale) is never read.
  const changes = useRef([]);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  useEffect(()=>{let live=true;onList(space.id).then(rows=>live&&setMembers(rows||[])).catch(cause=>live&&setError(rpcErrorKeyStrict(cause, "hub.membersError")));return()=>{live=false;};},[onList,space.id,t]);
  // Record 8435 (slice 9 review): the search is a read and a change is a
  // write, each with its own lock and pending mark, so a slow search never
  // holds back a change and each settles only its own control.
  function search(event){event.preventDefault();return runBusyWrite(busyWriteRef,"search",(unlock)=>searchNow(unlock),event);}
  async function searchNow(unlock){if(query.trim().length<2||searching)return;setSearching(true);setSearchError("");setSearched(current=>({...current,query:""}));const since=changes.current.length;try{const rows=await onSearch(space.id,query)||[];setSearched({rows,since,query:query.trim()});}catch(cause){setSearchError(rpcErrorKeyStrict(cause, "hub.membersError"));}finally{setSearching(false);unlock();}}
  function change(person,add){return runBusyWrite(busyWriteRef,"members",(unlock)=>changeNow(person,add,unlock));}
  async function changeNow(person,add,unlock){if(changing)return;setChanging(true);setError("");try{await onSet(space.id,person.userId,add);changes.current.push({userId:person.userId,add});if(add){setMembers(current=>[...current.filter(row=>row.userId!==person.userId), {...person,role:"member"}]);}else setMembers(current=>current.filter(row=>row.userId!==person.userId));}catch(cause){setError(rpcErrorKeyStrict(cause, "hub.membersError"));}finally{setChanging(false);unlock();}}
  const latestChange=new Map(changes.current.slice(searched.since).map(change=>[change.userId,change.add]));
  const results=searched.rows.filter(row=>latestChange.get(row.userId)!==true);
  return <Dialog eyebrow={t("hub.privateSpace")} title={space.name} onClose={onClose} wide returnFocusRef={returnFocusRef}><div className="stack-form"><h3>{t("hub.currentMembers")}</h3>{members.length===0&&<p>{t("hub.membersEmpty")}</p>}{members.map(person=><div className="hub2-rowbtn" key={`member:${person.userId}`}><span>{person.fullName} · {hubEnumLabel(t, "spaceMemberRole", person.role)}</span>{person.role!=="creator"&&<BusyButton type="button" className="hub2-btn--destructive" pending={changing} onClick={()=>change(person,false)}>{t("hub.removeMember")}</BusyButton>}</div>)}<form onSubmit={search}><label>{t("hub.findMember")}<input value={query} onChange={event=>setQuery(event.target.value)} minLength={2} required /></label><BusyButton type="submit" pending={searching} disabled={query.trim().length<2} disabledReason={t("hub.searchMinCharacters")}>{t("hub.searchMembers")}</BusyButton></form>{/* #9923: a search that found no one to add says so (the search leaves out people already in the space), in a status region present before it fills. */}<p className="hub2-search-status" role="status">{searched.query&&searched.rows.length===0?t("hub.membersNoMatch",{query:searched.query}):""}</p>{results.map(person=><div className="hub2-rowbtn" key={`result:${person.userId}`}><span>{person.fullName}</span><BusyButton type="button" pending={changing} onClick={()=>change(person,true)}>{t("hub.addMember")}</BusyButton></div>)}{error&&<p role="alert">{rpcErrorTextAtRender(t, error)}</p>}{searchError&&<p role="alert">{rpcErrorTextAtRender(t, searchError)}</p>}</div></Dialog>;
}

function ThreadDialog({ t, spaces, initialSpaceId, onClose, onSave, onEmptied }) {
  const { lang } = useLang();
  return <FormDialog t={t} eyebrow={t("hub.organize.title")} draft="hub:thread:new" onEmptied={onEmptied} title={t("hub.newThread")} onClose={onClose} onSave={(v) => onSave({ ...v, spaceId: v.spaceId })} submitLabel={t("hub.create")}>{!spaces.length && <p role="note" className="hub2-panel-head__sub">{t("channelModeration.posting.nowhere")}</p>}<label>{t("hub.space")}<select name="spaceId" defaultValue={initialSpaceId} required>{spaces.map((space) => <option key={space.id} value={space.id}>{spaceName(space, lang)}</option>)}</select></label><label>{t("hub.titleField")}<input name="title" maxLength="160" required /></label><label>{t("hub.kind")}<select name="kind"><HubEnumOptions t={t} family="threadKind" /></select></label></FormDialog>;
}

const EMPTY_REPLY = Object.freeze({ draft: "", draftEs: "", spanishOpen: false, picked: [] });
const REPLY_RECEIPT = Object.freeze({ key: "hub.done.replyPosted", values: {} });

// renderConnectedActions(kind, record) gives each post the common connected control
// for that exact row; focusPostId / landedPost are the exact post a link named and,
// when the hub already hydrated it, its row. A post older than the posts the hub
// loaded is asked of the server (messagingApi.loadChannelLanding), once.
function ThreadDetail({ t, thread, practicePosts = null, currentUserId, mentionStaffScope = false, moderationScope = "", postingCheck, mayRemoveTitle = false, titleRemoval = null, onClose, onSend, onCreateTask, workstream, messagingApi, onNotice, actorId, renderConnectedActions = null, focusPostId = null, landedPost: hydratedPost = null, channelBlocks = null, channelBlocksUnknown = false, pulse = null, remindHereHint = false, channelApi = null, channelControls = null, channelSpace = null, onChannelSetting = null, onTogglePin = null, pinBusy = false, pinError = "", membersSpace = null, onListSpaceMembers = null, onSearchSpaceMembers = null, onSetSpaceMember = null, markUnread = null }) {
  const hubClock = useContext(HubClockContext);
  // The same gate as the space card's Manage members button (staff, private
  // space). The members dialog opens over the thread, so a typed reply stays.
  const [membersOpen, setMembersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const canSetAlerts = channelApi && channelSpace && onChannelSetting && channelHasAnyControl(channelControls);
  const canAddPeople = Boolean(membersSpace && onListSpaceMembers && onSearchSpaceMembers && onSetSpaceMember);
  // Closing the members dialog returns the caret to the reply being written.
  const replyBoxRef = useRef(null);
  const { lang } = useLang();
  const threadDomId = useId();
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  // A reply outlives this dialog, as the other boxes of the topic do: its words,
  // the key of a send without an answer, and what became of that send.
  const keptName = `hub:topic:${thread.id}:reply`;
  // The text of the reply that failed. The notice says that text is still in
  // the box, so it shows only while the box holds exactly that text.
  const failed = useFormDoubts(keptName);
  const replyFailure = failed.current;
  const [, redraw] = useState(0);
  const setReplyFailure = (failure) => { failed.current = failure; redraw((count) => count + 1); };
  const replyFormRef = useRef(null);
  const [remindFeedback, setRemindFeedback] = useState("");
  const [remindPractice, setRemindPractice] = useState(false);
  const reminderAttempt = useFormDoubts(`${keptName}:remind`);
  const [draft, setDraft] = useState("");
  // The optional Spanish version stays closed until asked for. Closing it
  // keeps what was typed but sends nothing; a sent reply clears and closes it.
  const [draftEs, setDraftEs] = useState("");
  const [spanishOpen, setSpanishOpen] = useState(false);
  const [picked, setPicked] = useState([]);
  // What the box holds now, for an answer that arrives after more was typed.
  const written = useRef(null);
  written.current = { draft, draftEs, spanishOpen, picked };
  const replyKey = `channel-thread:${thread.id}`;
  // The id a reply gives its post, kept until one is accepted or the box is
  // emptied, so sending again after a lost answer is the same post.
  const sends = useFormSends()(keptName);
  const writeDraft = (value) => { if (!value.trim()) sends.clear(); setDraft(value); };
  // Only what was sent leaves the box: words typed while it was on its way stay.
  const clearSent = (sent = draft) => {
    if (written.current.draft !== sent) return;
    writeDraft("");
    setPicked([]);
  };
  const fillBox = (box) => {
    written.current = box;
    setDraft(box.draft);
    setDraftEs(box.draftEs);
    setSpanishOpen(box.spanishOpen);
    setPicked(box.picked);
  };
  // A channel reminder without an answer, while its command still stands in the box.
  const sayReminderLost = () => {
    if (reminderAttempt.current?.body === written.current.draft.trim()) setRemindFeedback(t("remindHere.unconfirmed"));
  };
  const kept = useKeptForm(keptName, {
    read: () => (written.current.draft.trim() || written.current.draftEs.trim() ? written.current : null),
    restore: (box) => {
      fillBox(box);
      sayReminderLost();
    },
    label: () => t("leave.message"),
    reset: () => { fillBox(EMPTY_REPLY); setRemindFeedback(""); },
    canDiscard: () => !busy,
  });
  const sending = busy || kept.saving;
  // A send whose topic was left ends in the topic opened again.
  useKeptAgain(keptName, ({ stored, answer }) => {
    if (stored && answer?.sent) arrived(answer);
    else if (!stored) sayReminderLost();
  });
  const shownAs = useRef({}).current;
  useEffect(() => {
    failed.shownBy = shownAs;
    return () => { if (failed.shownBy === shownAs) failed.shownBy = null; };
  }, [failed, shownAs]);
  const discardReply = () => {
    kept.gone();
    sends.clear();
    fillBox(EMPTY_REPLY);
    setReplyFailure(null);
    replyBoxRef.current?.focus();
  };
  const postNow = (box = { draft, draftEs, spanishOpen, picked }) => {
    const body = box.draft.trim();
    const mentionIds = channelApi && switches.mentions ? mentionIdsForBody(body, box.picked) : [];
    const spanish = box.spanishOpen ? spanishValue(box.draftEs) : null;
    return { body, mentionIds, spanish, intent: operationIntent("post", { threadId: thread.id, body, mentionIds, spanish }) };
  };
  useStepUpText(replyKey, () => (draft.trim() ? { draft, draftEs, spanishOpen, picked } : null), fillBox);
  const switches = channelControls?.switches || {};
  const highlightKeywords = channelApi && switches.keywordAlerts ? channelSettingFor(channelControls, thread.space_id).keywords : [];
  const highlightHere = Boolean(channelApi && switches.hereMentions);
  const [creatingTask, setCreatingTask] = useState(false);
  const creatingTaskRef = useRef(false);
  // BUG-UG-CREATE-TASK-FROM-THREAD-SKIPS-REVIEW-20261006: the control
  // opens a prefilled draft; nothing exists until the person confirms it.
  const [taskDraft, setTaskDraft] = useState(null);
  const taskTitleRef = useRef(null);
  const taskOpenRef = useRef(null);
  const taskDraftOpen = Boolean(taskDraft);
  const taskDraftWasOpen = useRef(false);
  // Opening the draft unmounts the control that had focus, and closing it
  // unmounts the draft. A failed create re-enables the title, so restore focus
  // then as well; disabled fields cannot receive focus during the request.
  useEffect(() => {
    if (creatingTask) return;
    if (taskDraftOpen) taskTitleRef.current?.focus();
    else if (taskDraftWasOpen.current) taskOpenRef.current?.focus();
    taskDraftWasOpen.current = taskDraftOpen;
  }, [taskDraftOpen, creatingTask]);
  const [posts, setPosts] = useState(thread.posts || []);
  useEffect(() => setPosts(thread.posts || []), [thread.posts]);
  // BUG-UG-WEB-CHANNEL-HIDES-POSTS-PAST-NEWEST-1000-20261110: when the
  // member load's window cut older posts off, the thread carries an earlier
  // cursor and its earlier posts open above the loaded ones, under the native
  // app's rules (features/messaging/earlierHistory.js). This dialog has no
  // reconcile, so opened history is read again every 30 s.
  const loadEarlierPosts = messagingApi?.loadEarlierChannelPosts;
  const loadEarlierRef = useRef(loadEarlierPosts);
  loadEarlierRef.current = loadEarlierPosts;
  const newestPage = useMemo(() => (thread.earlierCursor && loadEarlierPosts
    ? { messages: posts.map(withCreatedAt), earlierCursor: thread.earlierCursor }
    : null), [loadEarlierPosts, posts, thread.earlierCursor]);
  const history = useEarlierHistory({
    scopeKey: JSON.stringify([thread.id, actorId]),
    thread: newestPage,
    load: async (before) => {
      const page = await loadEarlierRef.current({ threadId: thread.id, before });
      return { messages: page.posts.map(withCreatedAt), earlierCursor: page.earlierCursor };
    },
    revalidateMs: EARLIER_HISTORY_RECONCILE_MS,
  });
  // An action on a post shown only from earlier history shows through its own
  // MessageActions copy of the row, like any other; a re-read brings the
  // server's copy.
  const shownPosts = newestPage && history.started ? history.messages : posts;
  // What the reader may do with the posts on screen, as the server says.
  // Removing or reporting one asks again; a removal elsewhere reads the channel
  // again while the thread is open.
  const threadListRef = useRef(null);
  const showEarlier = usePrependAnchor(threadListRef, shownPosts, history);
  // Posts by a person the reader blocked that this visit opened.
  const [openedPosts, setOpenedPosts] = useState(() => new Set());
  const toggleOpenedPost = (id) => setOpenedPosts((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const [fetchedPost, setFetchedPost] = useState(null);
  const [postLanding, setPostLanding] = useState(null);
  const [postRetry, setPostRetry] = useState(0);
  const postRun = useRef(0);
  const requestedPost = useRef(null);
  const landedPost = fetchedPost ?? hydratedPost;
  // The posts on screen: the loaded ones plus the exact post, in chronological
  // position. Same array when the post is already among them.
  // A post the reader removed here is laid over every copy of it: an earlier
  // page still holds its words until that page is read again.
  const [removedHere, setRemovedHere] = useState({});
  const visiblePosts = useMemo(() => {
    // Earlier pages and a linked post come as written: the page's one list puts them away here.
    const landed = mergeLandedMessage(shownPosts, landedPost);
    // A practice post is in no read, so it is laid over each one. The copy on
    // screen stands: it can carry a later change, such as a reaction.
    const merged = overlayDemoMessages(landed, practicePosts?.filter((post) => !landed.some((row) => row.practice && row.id === post.id)));
    const rows = channelBlocks ? followChannelBlocks(merged, channelBlocks) : merged;
    return rows.some((row) => removedHere[row.id] && !isRemovedChannelPost(row))
      ? rows.map((row) => removedHere[row.id] && !isRemovedChannelPost(row) ? { ...row, ...removedHere[row.id] } : row) : rows;
  }, [shownPosts, landedPost, practicePosts, removedHere, channelBlocks]);
  // The title and the actions of a removed post go away with the focus on them.
  const [titleHere, setTitleHere] = useState(null);
  const titleRemoved = Boolean(thread.title_removed_at || titleHere);
  const focusAfterRemoval = useRef("");
  useEffect(() => {
    if (!focusAfterRemoval.current) return;
    const place = document.getElementById(focusAfterRemoval.current);
    if (place) { focusAfterRemoval.current = ""; place.focus(); }
  }, [visiblePosts, titleHere]);
  const noteTitle = (result) => { if (result?.titleRemovedAt) setTitleHere(result.title || thread.title); };
  const [postRights, askRights] = useChannelPostRights(messagingApi, visiblePosts, `${moderationScope}:${thread.id}`);
  const removedCount = visiblePosts.filter(isRemovedChannelPost).length;
  const firstRemovedCount = useRef(removedCount);
  useEffect(() => { if (firstRemovedCount.current !== removedCount) { firstRemovedCount.current = removedCount; askRights(); } }, [removedCount, askRights]);
  const refreshChannels = messagingApi?.refreshChannels;
  useChannelRemovals(messagingApi, thread.chapter_id, thread.id, () => refreshChannels?.());
  const threadClosed = Boolean(thread.status) && thread.status !== "open";
  const rule = postingCheck.rules[thread.space_id];
  const postingRefusal = channelPostingRefusalKey(rule);
  const cannotReply = postingRefusal || (threadClosed ? "channelModeration.posting.closed" : "");
  useEffect(() => () => { postRun.current += 1; }, []);
  // The hydrated copy belongs to the reader it was fetched for.
  const dialogReader = useRef(actorId);
  useEffect(() => {
    if (dialogReader.current === actorId) return;
    dialogReader.current = actorId;
    postRun.current += 1;
    // The previous reader's instruction is void: mark it asked, so the effect
    // below (which runs in this same commit, often with the new reader's api)
    // does not ask for it again as the new reader.
    requestedPost.current = focusPostId;
    setFetchedPost(null);
    setPostLanding(null);
  }, [actorId, focusPostId]);
  useEffect(() => {
    if (!focusPostId || requestedPost.current === focusPostId) return;
    if (visiblePosts.some((post) => post.id === focusPostId)) return;
    if (!messagingApi?.loadChannelLanding) return;
    requestedPost.current = focusPostId;
    const run = ++postRun.current;
    setPostLanding("loading");
    messagingApi.loadChannelLanding({ threadId: thread.id, postId: focusPostId, window: 0 }).then((result) => {
      if (run !== postRun.current) return;
      if (result?.post?.id !== focusPostId || result.thread?.id !== thread.id) {
        setPostLanding("unavailable");
        return;
      }
      setFetchedPost(result.post);
      setPostLanding(null);
    }).catch((error) => {
      if (run !== postRun.current) return;
      setPostLanding(isPermissionRefusal(error) || isSourceGone(error) ? "unavailable" : "failed");
    });
  }, [focusPostId, messagingApi, postRetry, thread.id, visiblePosts]);
  useLandOnMessage(focusPostId, threadDomId, visiblePosts);
  // Keep known ballots during a same-scope refresh. The signed-in scope
  // includes the session generation, so even a new login as the same member
  // starts without a previous session's tally or selected option.
  const [pollRead, setPollRead] = useState(null);
  const [pollRetry, setPollRetry] = useState(0);
  const pollPostKey = visiblePosts.filter((post) => !post.practice).map((post) => post.id).join(",");
  const loadThreadPolls = messagingApi?.loadThreadPolls;
  const loadThreadPollsRef = useRef(loadThreadPolls);
  loadThreadPollsRef.current = loadThreadPolls;
  // App supplies an explicit scope, including null during sign-out. Callers
  // with no session metadata still scope the read to their current member.
  const { pollScope: pollActorScope = currentUserId } = messagingApi ?? {};
  const pollScope = pollActorScope && thread.space_id
    ? JSON.stringify([pollActorScope, thread.id, thread.space_id])
    : null;
  const canLoadPolls = Boolean(loadThreadPolls && pollScope && pollPostKey);
  const pollRequest = JSON.stringify([pollPostKey, pollRetry]);
  const currentPollRead = canLoadPolls && pollRead?.scope === pollScope ? pollRead : null;
  const polls = currentPollRead?.items ?? [];
  const pollPhase = canLoadPolls && (currentPollRead?.request === pollRequest ? currentPollRead.phase : "loading");
  useEffect(() => {
    if (!canLoadPolls) { setPollRead(null); return undefined; }
    let live = true;
    const load = loadThreadPollsRef.current;
    const read = Promise.resolve().then(() => load({ spaceId: thread.space_id, postIds: pollPostKey.split(",") }));
    void withLoadDeadline(read)
      .then((items) => { if (live) setPollRead({ scope: pollScope, request: pollRequest, phase: "ready", items: Array.isArray(items) ? items : [] }); })
      .catch(() => { if (live) setPollRead({ scope: pollScope, request: pollRequest, phase: "failed" }); });
    return () => { live = false; };
  }, [canLoadPolls, pollScope, pollRequest, thread.space_id, pollPostKey]);
  const remindZone = useContext(HubEntryClockContext);
  const mayRemind = Boolean(pollActorScope) && postingCheck.status === "ready"
    && rule?.refusal === null && (rule.mode === "members" || rule.mode === "staff_only");
  const command = !cannotReply && !mayRemind && !messagingApi?.practiceMessageAction && messagingApi?.remindHere
    ? parseRemindCommand(draft.trim(), new Date(), remindZone) : null;
  const needsRule = command?.kind === "reminder" && command.target === "here";
  const replyBlock = cannotReply || (needsRule && (postingCheck.status === "pending"
    ? "channelModeration.posting.checking" : "channelModeration.posting.unconfirmed"));
  // REQ-UG-REMIND-HERE-20261001: a draft that starts with /remind is a
  // command, never a chat post. The server decides who may remind the
  // channel staff; this only parses the time, on the clock the hub shows.
  // Called only from reply, whose lock already covers it.
  async function remind(body, unlock) {
    const now = new Date();
    const key = JSON.stringify([pollActorScope, thread.space_id, body]);
    const attempt = reminderAttempt.current;
    const retryAt = attempt?.key === key ? attempt.remindAt : null;
    // The server coalesces only an exact future time. After it passes, the
    // sender needs to check Reminders before scheduling another.
    if (retryAt && Date.parse(retryAt) <= now.getTime()) {
      setRemindFeedback(t("remindHere.retryExpired"));
      return;
    }
    const parsed = parseRemindCommand(body, now, remindZone);
    if (parsed.kind === "help") {
      setRemindFeedback(`${t("remindHere.usage")} ${remindZone ? typedTimeText(lang, "clock", { zone: zonePlaceLabel(remindZone, lang) }) : typedTimeText(lang, "unavailable")}`);
      return;
    }
    if (parsed.kind === "error") { setRemindFeedback(t(`remindHere.error.${parsed.code}`, { detail: parsed.detail || "" })); return; }
    if (parsed.target !== "here") { setRemindFeedback(t("remindHere.error.me_not_here")); return; }
    if (!messagingApi?.remindHere || !thread.space_id) { setRemindFeedback(t("remindHere.refusal.unavailable")); return; }
    if (messagingApi.practiceMessageAction) {
      if (!remindHereHint) { setRemindFeedback(t("remindHere.refusal.unavailable")); return; }
      reminderAttempt.current = null;
      setRemindFeedback("");
      writeDraft("");
      setPicked([]);
      setRemindPractice(true);
      return;
    }
    if (!mayRemind) return;
    const remindAt = retryAt ?? parsed.remindAt.toISOString();
    setBusy(true);
    try {
      await kept.save(() => messagingApi.remindHere(thread.space_id, remindAt, parsed.note));
      kept.forget((box) => box.draft === draft);
      reminderAttempt.current = null;
      setRemindFeedback("");
      clearSent();
      onNotice?.(t("remindHere.set", { when: formatDateTimeWithZone(remindAt, lang, remindZone ? { ...DATE_TIME_WITH_ZONE_OPTIONS, timeZone: remindZone } : undefined), note: parsed.note }));
    } catch (error) {
      const postingError = channelPostingErrorKey(error);
      if (isConfirmedRefusal(error)) kept.told();
      if (postingError) {
        setRemindFeedback(t(postingError));
        postingCheck.again();
        return;
      }
      const refusal = remindHereRefusal(error);
      const unconfirmed = refusal === "failed" && (!error?.code || isRequestTimeoutError(error) || isUnconfirmedWrite(error));
      reminderAttempt.current = unconfirmed ? { key, remindAt, body } : null;
      setRemindFeedback(t(sharedDemoPracticeRefusalKey(error) ? "rpcError.sharedDemoPracticeOnly" : unconfirmed ? "remindHere.unconfirmed" : `remindHere.refusal.${refusal}`));
    } finally {
      setBusy(false);
      unlock();
    }
  }
  function reply(event) {
    return runBusyWrite(busyWriteRef, "thread", (unlock) => replyNow(event, unlock), event);
  }

  // A stored reply leaves the box of the topic on screen, or the box it was left in.
  function arrived(answer) {
    if (answer.settled) return;
    answer.settled = true;
    const { created, sent } = answer;
    // With other words in the box only this send is over, not the draft: a reply
    // whose answer was lost keeps its key.
    const held = written.current.draft === sent.draft ? "" : written.current.draft.trim();
    if (!held) sends.confirm(sent.intent);
    else if (held === sent.body) sends.arrived(sent.intent);
    else sends.confirmOnly(sent.intent);
    if (created) setPosts((current) => current.some((post) => post.id === created.id) ? current : [...current, created]);
    reminderAttempt.current = null;
    clearSent(sent.draft);
    // The Spanish version goes with its post. An earlier post written again with
    // it, whose answer never came, still needs it to be the same post.
    const now = postNow(written.current);
    const earlier = held !== sent.body && now.spanish && sends.holds(now.intent);
    if (held !== sent.body && !earlier && written.current.draftEs === sent.draftEs && (sent.spanishOpen || !written.current.spanishOpen)) {
      setDraftEs("");
      if (sent.spanishOpen) setSpanishOpen(false);
    }
  }

  async function replyNow(event, unlock) {
    event.preventDefault();
    const { body, mentionIds, spanish, intent } = postNow();
    if (!body || sending || replyBlock) return;
    // Any new attempt, a /remind command included, replaces the old failure.
    setReplyFailure(null);
    setRemindPractice(false);
    if (parseRemindCommand(body)) { await remind(body, unlock); return; }
    setRemindFeedback("");
    setBusy(true);
    try {
      const postId = sends.begin(intent);
      const sent = { draft, draftEs, spanishOpen, body, intent };
      const answer = await kept.save(() => duringTypedTextWrite(replyKey, () => onSend(thread.id, body, mentionIds, spanish, postId),
        { sent: (typed) => typed.draft.trim() === body }).then((created) => ({ sent, created })), { receipt: REPLY_RECEIPT });
      kept.forget((box) => box.draft === draft);
      arrived(answer);
    } catch (error) {
      failSend(sends, intent, error);
      const key = isUnansweredWrite(error) ? "offline.unconfirmed" : channelPostingErrorKey(error) || rpcRefusalKey(error, "");
      if (channelPostingErrorKey(error)) postingCheck.again();
      setReplyFailure({ body, key });
      // Said once: by the topic if it is open again, and a refusal by its reason.
      if (failed.shownBy || isConfirmedRefusal(error)) kept.told();
    } finally {
      setBusy(false);
      unlock();
    }
  }
  // Standard Task quick creation: a title, unassigned, blank dates unless the
  // person picks a due date in the draft. The date input already yields the
  // local calendar day, so no clock arithmetic happens here.
  async function task(event) {
    event.preventDefault();
    if (creatingTaskRef.current || !taskDraft) return;
    const title = taskDraft.title.trim();
    if (!title) return;
    creatingTaskRef.current = true;
    setCreatingTask(true);
    setTaskDraft((current) => ({ ...current, error: "" }));
    try {
      await onCreateTask({ title, description: `Created from organizing thread ${thread.id}`, status: "backlog", priority: "medium", workstream, assigneeId: null, startDate: null, dueDate: taskDraft.dueDate || null, progress: 0, blocked: false, milestone: false });
      setTaskDraft(null);
    } catch (error) {
      const key = isUnconfirmedWrite(error) ? "offline.unconfirmed" : rpcErrorKeyStrict(error, "hub.taskDraftFailed");
      setTaskDraft((current) => current && ({ ...current, error: key }));
    } finally {
      creatingTaskRef.current = false;
      setCreatingTask(false);
    }
  }
  return <><Dialog eyebrow={hubEnumLabel(t, "threadKind", thread.kind)} title={titleHere ?? thread.title} onClose={onClose} wide>
    {titleRemoved && <RemovedTopicTitle id={`${threadDomId}-title-gone`} lang={lang} removedNow={Boolean(titleHere)} removal={titleRemoval} />}
    {mayRemoveTitle && !titleRemoved && messagingApi?.removeChannelTitle && thread.created_by !== currentUserId && <RemoveTopicTitle key={thread.id} lang={lang} thread={thread} api={messagingApi} onNotice={onNotice} onRemoved={(result) => {
      focusAfterRemoval.current = `${threadDomId}-title-gone`;
      noteTitle(result);
      refreshChannels?.();
    }} />}
    {markUnread}
    {/* Case and intake threads carry casework and reports: never a quick check. */}
    <ContextualPulseSlot pulse={pulse} contextKey="issue-thread.detail" active={PULSE_HUB_THREAD_KINDS.includes(thread.kind)} />
    {(canSetAlerts || onTogglePin || (switches.channelPinning && thread.pinned_at)) && (
      <div className="thread-pin-bar">
        {canSetAlerts && <button type="button" className="hub2-btn hub2-btn--ghost" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
          <Bell size={14} aria-hidden="true" />{t("channelControls.openFor", { name: spaceName(channelSpace, lang) })}
        </button>}
        {switches.channelPinning && thread.pinned_at && <span className="hub2-chip hub2-chip--amber"><Pin size={11} aria-hidden="true" />{t("channelControls.pinnedChip")}</span>}
        {onTogglePin && <PinToggle t={t} thread={thread} busy={pinBusy} onToggle={onTogglePin} />}
      </div>
    )}
    {pinError && <p className="hub2-panel-head__sub" role="alert">{t(pinError)}</p>}
    {postLanding && (
      <p className="hub2-panel-head__sub" role={postLanding === "loading" ? "status" : "alert"}>
        {t(`linkedMessage.${postLanding}`)}
        {postLanding === "failed" && <>{" "}<button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => { requestedPost.current = null; setPostLanding(null); setPostRetry((value) => value + 1); }}>{t("linkedMessage.retry")}</button></>}
      </p>
    )}
    {newestPage && <EarlierThreadHistory t={t} history={history} onShowEarlier={showEarlier} />}
    <div aria-live="polite" aria-atomic="true">
      {pollPhase === "loading" && <p className="hub2-panel-head__sub">{t("channelPoll.loading")}</p>}
      {pollPhase === "failed" && <p className="hub2-panel-head__sub">{t("channelPoll.loadFailed")}</p>}
    </div>
    {pollPhase === "failed" && <Button variant="secondary" size="small" onClick={() => setPollRetry((value) => value + 1)}>{t("app.tryAgain")}</Button>}
    {channelBlocksUnknown && <p role="status" className="hub2-panel-head__sub">{t("channelBlocks.unknown")}</p>}
    <div className="thread-list" ref={threadListRef}>{visiblePosts.map((row) => {
      const opened = Boolean(row.withheld) && openedPosts.has(row.id);
      const post = opened ? openWithheldPost(row) : row;
      // The common connected-workflow control for THIS exact post. A callback that
      // returns nothing for it leaves the post on its standalone controls.
      if (isRemovedChannelPost(post)) {
        return <article id={`${threadDomId}-message-${post.id}`} tabIndex={-1} className="thread-message" key={post.id}>
          <RemovedChannelPost lang={lang} post={post} removal={postRights[post.id]?.removal} />
        </article>;
      }
      const connected = renderConnectedActions && isDeliveredMessage(post) ? renderConnectedActions("channel_post", post) : null;
      const mentionsMe = Boolean(currentUserId && Array.isArray(post.mentioned_user_ids) && post.mentioned_user_ids.includes(currentUserId));
      return <article id={`${threadDomId}-message-${post.id}`} tabIndex={post.id === focusPostId ? -1 : undefined} className={`thread-message${currentUserId && post.author_id === currentUserId ? " thread-message--member" : ""}${mentionsMe ? " thread-message--mentioned" : ""}`} key={post.id}>{row.withheld && <BlockedPostLine t={t} open={opened} onToggle={() => toggleOpenedPost(row.id)} />}{(!row.withheld || opened) && <><ChannelPostBody t={t} body={postBody(post, lang)} keywords={highlightKeywords} here={highlightHere} mentionsMe={mentionsMe} />{post.practice && <small>{t("inbox.demoMessageLabel")}</small>}<HubTimestamp value={post.created_at} /><MessageActions sourceKind="channel" conversationId={thread.id} replyRefusal={cannotReply} message={post} actorId={actorId} api={messagingApi} onNotice={onNotice} connectedActions={connected} onMessageChange={(changed) => {
        const next = row.withheld ? { ...changed, withheld: row.withheld } : changed;
        setPosts((rows) => rows.map((item) => item.id === next.id ? next : item));
        // A hydrated post lives outside the loaded posts: keep its own copy current too.
        if (next.id === landedPost?.id) setFetchedPost(next);
      }} onReply={(reply) => setPosts((rows) => [...rows.filter((row) => row.id !== reply.id), reply].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)))} /><ChannelPostModeration lang={lang} post={post} rights={postRights[post.id]} titleRemoved={titleRemoved} ownTitle={!titleRemoved && Boolean(currentUserId) && thread.created_by === currentUserId} api={messagingApi} onNotice={onNotice} onReported={askRights} onRemoved={(next, result) => {
        focusAfterRemoval.current = `${threadDomId}-message-${next.id}`;
        setRemovedHere((rows) => ({ ...rows, [next.id]: { body: next.body, body_es: next.body_es, removed_at: next.removed_at, mentioned_user_ids: [] } }));
        noteTitle(result);
        refreshChannels?.();
      }} />{messagingApi?.voteChannelPoll && polls.filter((poll) => poll.postId === post.id).map((poll) => <ChannelPollCard timeZone={hubClock} key={poll.pollId} poll={poll} onVote={messagingApi.voteChannelPoll} />)}</>}</article>;
    })}</div>{cannotReply && <p role="note" className="hub2-panel-head__sub">{t(cannotReply)}</p>}{(!cannotReply || draft.trim()) && <form ref={replyFormRef} className="thread-composer" onSubmit={reply}><textarea ref={replyBoxRef} name="body" aria-label={t("hub.reply")} maxLength="8000" required value={draft} onChange={(event) => writeDraft(event.target.value)} aria-describedby={remindHereHint || remindFeedback ? `${threadDomId}-remind` : undefined} />{channelApi && switches.mentions && <MentionPicker t={t} api={channelApi} spaceId={thread.space_id} pending={busy} staffScope={mentionStaffScope} onAddPeople={canAddPeople ? () => setMembersOpen(true) : null} onPick={(person) => {
      setPicked((current) => current.some((item) => item.id === person.id) ? current : [...current, person]);
      setDraft((current) => appendMentionText(current, person));
    }} />}{channelApi && switches.mentions && nameOnlyMentionsInDraft(draft, picked).map((person) => (
      <p key={person.id} role="note" className="hub2-panel-head__sub">{t("channelControls.mentionNameOnlyNotice", { name: person.name })}</p>
    ))}<button type="button" className="outline-pill" aria-expanded={spanishOpen} aria-controls={`${threadDomId}-spanish`} onClick={() => setSpanishOpen((open) => !open)}>{t("bilingualContent.postSpanishToggle")}</button>{spanishOpen && <div id={`${threadDomId}-spanish`} className="thread-composer__spanish"><label>{t("bilingualContent.postBodyEs")}<textarea name="bodyEs" lang="es" maxLength="8000" value={draftEs} onChange={(event) => setDraftEs(event.target.value)} aria-describedby={`${threadDomId}-spanish-hint`} /></label><p id={`${threadDomId}-spanish-hint`} className="hub2-panel-head__sub">{t("bilingualContent.postSpanishHint")}</p></div>}<BusyButton className="dialog-primary" pending={sending} disabled={Boolean(replyBlock)} disabledReason={replyBlock ? t(replyBlock) : undefined}>{t("hub.reply")}</BusyButton>
      {needsRule && postingCheck.status !== "pending" && (
        <button type="button" className="outline-pill" onClick={() => { replyBoxRef.current?.focus(); postingCheck.again(); }}>{t("channelModeration.list.retry")}</button>
      )}
    </form>}{replyFailure && !sending && draft.trim() === replyFailure.body && (
      <p role="alert" className="composer-not-sent">
        {replyFailure.key && <span>{t(replyFailure.key === "offline.unconfirmed" && sends.canRepeat(postNow().intent) ? "offline.unconfirmedMessage" : replyFailure.key)} </span>}
        {(replyFailure.key !== "offline.unconfirmed" || sends.canRepeat(postNow().intent)) && <>{replyFailure.key !== "offline.unconfirmed" && `${t("inbox.notSent")} `}<button type="button" className="composer-not-sent__retry" onClick={() => replyFormRef.current?.requestSubmit()}>{t("inbox.notSentRetry")}</button></>}
        <button type="button" className="composer-not-sent__retry" onClick={discardReply}>{t("leave.discardText")}</button>
      </p>
    )}{remindHereHint && messagingApi?.practiceMessageAction && <p aria-live="polite" className={remindPractice ? "hub2-panel-head__sub" : "sr-only"}>{remindPractice && t("rpcError.sharedDemoPracticeOnly")}</p>}
    {(remindHereHint || remindFeedback) && <p id={`${threadDomId}-remind`} className="hub2-panel-head__sub" role={remindFeedback ? "alert" : undefined}>{remindFeedback || t("remindHere.hint")}</p>}{onCreateTask && !taskDraft && <button ref={taskOpenRef} type="button" className="outline-pill" onClick={() => setTaskDraft({ title: [...String(thread.title || "")].slice(0, 160).join(""), dueDate: "", error: "" })}>{t("hub.createTask")}</button>}{onCreateTask && taskDraft && <form className="stack-form" aria-labelledby={`${threadDomId}-task-draft`} onSubmit={task}><h3 id={`${threadDomId}-task-draft`}>{t("hub.taskDraftHeading")}</h3><p className="hub2-panel-head__sub">{t("hub.taskDraftHelp")}</p><label>{t("hub.taskDraftTitle")}<BusyInput ref={taskTitleRef} value={taskDraft.title} required pending={creatingTask} onChange={(event) => setTaskDraft((current) => ({ ...current, title: [...event.target.value].slice(0, 160).join("") }))} /></label><label>{t("hub.taskDraftDue")}<BusyInput type="date" value={taskDraft.dueDate} pending={creatingTask} onChange={(event) => setTaskDraft((current) => ({ ...current, dueDate: event.target.value }))} /></label>{taskDraft.error && <p className="hub2-panel-head__sub" role="alert">{rpcErrorTextAtRender(t, taskDraft.error)}</p>}<BusyButton className="dialog-primary" pending={creatingTask} disabled={!taskDraft.title.trim()} disabledReason={t("hub.taskDraftNeedsTitle")}>{creatingTask ? t("hub.taskDraftCreating") : t("hub.taskDraftCreate")}</BusyButton><BusyButton type="button" className="dialog-secondary" pending={creatingTask} onClick={() => setTaskDraft(null)}>{t("hub.taskDraftCancel")}</BusyButton></form>}</Dialog>
    {settingsOpen && canSetAlerts && (
      <ChannelSettingsDialog key={channelSpace.id} t={t} lang={lang}
        space={{ id: channelSpace.id, name: spaceName(channelSpace, lang) }}
        controls={channelControls} api={channelApi} onSaved={onChannelSetting} onClose={() => setSettingsOpen(false)} />
    )}
    {membersOpen && canAddPeople && <SpaceMembersDialog key={membersSpace.id} t={t} space={membersSpace} returnFocusRef={replyBoxRef} onClose={() => setMembersOpen(false)} onList={onListSpaceMembers} onSearch={onSearchSpaceMembers} onSet={onSetSpaceMember} />}</>;
}

function TopicRetry({ t, retry }) {
  return <p role="status">{t("hub.intake.checkTopic")} <Button type="button" variant="secondary" onClick={retry}>{t("appFeedback.retry")}</Button></p>;
}

function IntakeDialog({ t, onClose, onSave, onEmptied, practice, destination, checking, retry }) {
  const id = useId();
  const [category, setCategory] = useState("workplace_issue");
  // The server refused the topic as retired: that settles it for this dialog,
  // whatever the next read of the destination says.
  const [closed, setClosed] = useState(false);
  const omitFeedback = closed || destination !== "chapter";
  const retired = omitFeedback && category === "app_feedback";
  const [invalid, setInvalid] = useState({});
  const [lengths, setLengths] = useState({});
  const topicField = useRef(null);
  const reportKey = "hub-report-new";
  useStepUpText(practice ? null : reportKey, () => {
    const typed = topicField.current ? Object.fromEntries(new FormData(topicField.current.form)) : {};
    return typed.title?.trim() || typed.details?.trim() ? { ...typed, category } : null;
  }, (kept) => {
    setCategory(kept.category);
    for (const name of ["title", "details"]) topicField.current.form.elements.namedItem(name).value = kept[name];
  });
  async function save(values) {
    if (retired || (omitFeedback && values.category === "app_feedback")) throw new Error();
    try {
      await duringTypedTextWrite(reportKey, () => onSave(values), { sent: (typed) => typed.details === values.details });
    } catch (error) {
      if (error?.hint === "chapter-feedback-retired") { setClosed(true); retry(); }
      throw error;
    }
  }
  // No server validation in practice. Keep the words in the mounted controls only.
  function validate(form) {
    const blank = ["title", "details"].filter((name) => !form.elements.namedItem(name).value.trim());
    if (!blank.length) return true;
    setInvalid(Object.fromEntries(blank.map((name) => [name, true])));
    form.elements.namedItem(blank[0]).focus();
    return false;
  }
  function field(Control, name, label, maxLength) {
    const hint = `${id}-${name}`;
    const practiceProps = practice ? {
      autoComplete: "off",
      "aria-describedby": hint,
      "aria-invalid": Boolean(invalid[name]),
      onBlur: (event) => {
        // An untouched field has no spaces to name; `required` covers it on submit.
        const { value } = event.target;
        setInvalid((current) => ({ ...current, [name]: value !== "" && !value.trim() }));
      },
      onChange: (event) => {
        const { value } = event.target;
        setLengths((current) => ({ ...current, [name]: value.length }));
        if (invalid[name] && value.trim()) setInvalid((current) => ({ ...current, [name]: false }));
      },
    } : {};
    return <>
      <label>{label}<Control name={name} maxLength={maxLength} required {...practiceProps} /></label>
      {practice && <div id={hint}>
        <small>{t("forms.required")} · {t("forms.charCount", { count: lengths[name] ?? 0, max: maxLength })}</small>
        {invalid[name] && <p className="tasks-error" role="alert">{t("hub.intake.blank")}</p>}
      </div>}
    </>;
  }
  return <FormDialog t={t} eyebrow={t("hub.voice.title")} title={t("hub.report")} onEmptied={onEmptied} onClose={onClose} onSave={onSave ? save : null}
    practice={practice ? { validate, descriptionId: id, busyLabel: t("hub.intake.practicing"), failureKey: "hub.intake.practiceFailed" } : null}
    submitLabel={practice ? t("hub.intake.practiceAction") : t("hub.submit")}>
    {practice && <p id={id}>{t("hub.intake.practice")}</p>}
    <label>{t("hub.category")}<select ref={topicField} name="category" autoComplete={practice ? "off" : undefined} required value={retired ? "" : category} onChange={(event) => setCategory(event.target.value)}>
      {retired && <option value="" disabled>{t("hub.intake.chooseTopic")}</option>}
      <HubEnumOptions t={t} family="intakeCategory" omit={omitFeedback ? ["app_feedback"] : []} />
    </select></label>
    {destination === "unknown" && !checking && <TopicRetry t={t} retry={retry} />}
    {retired && (closed || destination === "developers") && <p role="alert">{t("hub.intake.retired")}</p>}
    {field("input", "title", t("hub.titleField"), 160)}
    {field("textarea", "details", t("hub.details"), 10000)}
  </FormDialog>;
}

// SOL-20260813-03: a document with status 'published' is the copy members read
// right now, under its printed version number and publication date. Plain save
// would change that text without moving either field, so the editor for a
// published document offers only the two honest exits — publish a new version,
// or archive — and says why. Drafts and archived documents keep plain save.
// Publishing again and archiving store or end what the window shows.
function useDraftDone(draft, onClose) {
  const dropForms = useDropForms();
  return () => { dropForms(draft); onClose(); };
}

// update_chapter_document_content replaces the whole document, so each
// of the three actions first reads the stored one and sends the stored value of
// what the person left alone, who can read it included. It stops when somebody
// else published or archived the document meanwhile.
export function DocumentDialog({ memory, t, chapterWrite = (start) => start(), onClose, onSave, onRepublish=null, onArchive=null, onLoad=null, onNotice=()=>{}, onEmptied=null, item=null }) {
  const { lang } = useLang();
  const clashId = useId();
  const read = useMemo(() => (item ? documentValues(item) : { ...documentValues(null), documentType: "contract" }), [item]);
  const edit = useSharedFormEdit(read, { memory, id: item?.id });
  const draft = `hub:document:${item?.id ?? "new"}`;
  const shared = useKeptSharedEdit(draft, edit, ({ title }) => t("leave.quoted", { text: title.trim() || t(item ? "hub.editDocument" : "hub.newDocument") }));
  const done = useDraftDone(draft, onClose);
  const published=edit.stored.status==="published";
  const label = (name) => t(DOCUMENT_LABELS[name]);
  const show = (name, value) => name === "documentType" ? hubEnumLabel(t, "documentType", value) : name === "visibility" ? hubEnumLabel(t, "visibility", value) : value;
  const field = (name) => ({ name, value: edit.values[name], onChange: (event) => edit.enter(name, event.target.value), "aria-describedby": sharedEditDescription(edit, clashId, name) });
  const checkedWrite = (write, status = null) => () => {
    const send = (now) => {
      const { values, kept, answered } = checkDocument(edit, now, status);
      const text = sharedEditKeptText(lang, kept, label);
      return Promise.resolve(text ? write?.(values, text) : write?.(values)).then((saved) => { answered(); return saved; });
    };
    return chapterWrite(() => (item && onLoad ? readDocumentNow(onLoad, item.id).then(send) : Promise.resolve(send(edit.stored))))
      .catch((error) => edit.tellIfClosed(error, lang, edit.stored.title, onNotice));
  };
  // The tab that opened this dialog can be older than the row. If the document
  // was published elsewhere since, `published` is stale, Save is still on
  // screen, and the RPC is what stops the write — raising 55000. Translate that
  // one code so the member-facing surface never shows raw Postgres English.
  const save=published?null:async()=>{
    try { return await checkedWrite(onSave)(); }
    catch (cause) { throw cause?.code==="55000" ? new Error(t("hub.publishedSaveBlocked")) : cause; }
  };
  const fields=<><label>{t("hub.titleField")}<input {...field("title")} maxLength="200" required /></label><label>{t("hub.documentType")}<select {...field("documentType")}><HubEnumOptions t={t} family="documentType" /></select></label><label>{t("hub.summary")}<textarea {...field("summary")} maxLength="1000" /></label><label>{t("hub.body")}<textarea {...field("body")} maxLength="100000" required /></label><label>{t("rightsQuestions.documentVisibility")}<select {...field("visibility")}><option value="chapter">{t("hub.visibility.chapter")}</option><option value="staff">{t("hub.visibility.staff")}</option></select></label><p className="hub2-published-note">{t("rightsQuestions.documentVisibilityHelp")}</p><SharedEditClashes edit={edit} id={clashId} label={label} show={show} className="tasks-error" /></>;
  return <FormDialog t={t} eyebrow={t("hub.library.title")} draft={draft} shared={shared} onEmptied={onEmptied} title={item?t("hub.editDocument"):t("hub.newDocument")} onClose={onClose} onSave={save} submitLabel={published?null:t("hub.save")}>{fields}{published&&<p className="hub2-published-note">{t("hub.publishedEditNote")}</p>}{item&&<div className="xus-btnrow"><RepublishButton t={t} entered={edit.entered} onDone={done} onRepublish={checkedWrite(onRepublish, "published")}/><ArchiveButton t={t} onDone={done} onArchive={checkedWrite(onArchive, "archived")}/></div>}</FormDialog>;
}
const DOCUMENT_LABELS = { title: "hub.titleField", documentType: "hub.documentType", summary: "hub.summary", body: "hub.body", visibility: "rightsQuestions.documentVisibility" };

// REQ-UG-RIGHTS-CONTRACT-AND-LIBRARY-CONTENT-20261030: the body keeps
// its paragraph breaks, and a draft (readable by the chapter's stewards,
// coordinators, advisors, admins and presidents under chapter_documents_read)
// offers its ?document= link to share with the committee.
export function documentShareLink(documentId, origin = globalThis.location?.origin ?? "") {
  return `${origin}/m/organize?document=${encodeURIComponent(documentId)}`;
}

export function DocumentDetail({ document, t, onClose, canStaff, onEdit, onRestore = null, onStale = null }) {
  const [shared, setShared] = useState(null);
  const draft = document.status === "draft";
  // An archived document stays in the staff Library; restoring it
  // returns it as a draft at the same version and publishes nothing.
  const restorable = canStaff && document.status === "archived" && onRestore;
  async function share() {
    try {
      await globalThis.navigator.clipboard.writeText(documentShareLink(document.id));
      setShared("ok");
    } catch {
      setShared("failed");
    }
  }
  return <Dialog eyebrow={hubEnumLabel(t, "documentType", document.document_type)} title={document.title} onClose={onClose} wide><article className="hub-document">{draft&&canStaff&&<p className="hub2-published-note">{t("rightsQuestions.documentDraftNote")}</p>}<p style={{ whiteSpace: "pre-wrap" }}>{document.summary}</p><div style={{ whiteSpace: "pre-wrap" }}>{document.body}</div><small>{t("hub.version", { n: document.version })}</small>{restorable&&<p className="hub2-published-note">{t("hub.documentArchivedNote")}</p>}{restorable&&<RestoreDocumentButton t={t} onRestore={onRestore} onDone={onClose} onStale={onStale} />}{canStaff&&<button type="button" className="outline-pill" onClick={onEdit}>{t("hub.edit")}</button>}{draft&&canStaff&&<button type="button" className="outline-pill" onClick={share}>{t("rightsQuestions.documentShare")}</button>}{shared&&<p role="status">{t(shared==="ok"?"rightsQuestions.documentShared":"rightsQuestions.documentShareFailed")}</p>}</article></Dialog>;
}

// `state` is the stored status, which the form shows but does not hold: an
// archived source is saved as a draft.
const sourceValues = (article) => ({ kind: article?.kind || "contract", title: article?.title || "", ref: article?.ref || "", body: article?.body || "", keywords: (article?.keywords || []).join(", "),
  status: article?.status === "published" ? "published" : "draft", state: article?.status ?? "draft" });
const SOURCE_LABELS = { kind: "hub.knowledge.kind", title: "hub.titleField", ref: "hub.knowledge.ref", body: "hub.knowledge.body", keywords: "hub.knowledge.keywords", status: "hub.knowledge.status" };
// The server keeps each keyword once and sorts them.
const SOURCE_PLAIN = { keywords: (text) => [...new Set(text.split(",").map((word) => word.trim()).filter(Boolean))].sort().join(",") };
const SOURCE_KINDS = { contract: "hub.knowledge.kindContract", rights: "hub.knowledge.kindRights", faq: "hub.knowledge.kindFaq" };
const SOURCE_STATE_STOPS = { retired: "sourceArchived", published: "sourcePublished", draft: "sourceDraft" };

// save_chapter_kb_article replaces the whole source and its status, so
// a save first reads the stored one. Publishing says "I verified this source":
// when somebody else changed anything in it, the save stops and asks again.
function KnowledgeDialog({ memory, article, chapterId, preview, t, onClose, onSave, onRetire, onLoad=null, onKept=()=>{}, onNotice=()=>{} }) {
  const { lang } = useLang();
  const clashId = useId();
  const read = useMemo(() => sourceValues(article), [article]);
  const edit = useSharedFormEdit(read, { plain: SOURCE_PLAIN, memory, id: article?.id });
  const archived = edit.stored.state === "retired";
  const status = archived ? "draft" : edit.values.status;
  const label = (name) => t(SOURCE_LABELS[name]);
  const show = (name, value) => name === "kind" ? t(SOURCE_KINDS[value] ?? "hub.knowledge.kindFaq") : name === "status" ? t(value === "published" ? "hub.knowledge.published" : "hub.knowledge.draft") : value;
  const field = (name, formName = name) => ({ name: formName, value: edit.values[name], onChange: (event) => edit.enter(name, event.target.value), "aria-describedby": sharedEditDescription(edit, clashId, name) });
  const [confirmed, setConfirmed] = useState(false);
  const [running, setBusy] = useState(false);
  // The tick that says the text was checked is asked for again.
  const draft = `hub:knowledge:${article?.id ?? "new"}`;
  const kept = useKeptSharedEdit(draft, edit, ({ title }) => (title.trim() ? t("leave.quoted", { text: title.trim() }) : t("leave.article")));
  useKeptAgain(draft, ({ done }) => { if (done) onClose(); });
  const busy = running || kept.saving;
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState(false);
  const hold = useStopHold();

  function submit(event) {
    return runBusyWrite(busyWriteRef, "knowledge", () => submitNow(event), event);
  }

  async function submitNow(event) {
    event.preventDefault();
    if (busy || hold.held() || (status === "published" && !confirmed)) return;
    setBusy(true);
    setError(false);
    try {
      let left;
      await kept.send(async () => {
        let checked, seen = null;
        try {
          if (article?.id && onLoad) seen = await readStored(() => onLoad(article.id));
          checked = edit.check(seen ? stamped(sourceValues(seen), seen.version) : edit.stored, {
            outcome: { state: status },
            watch: "state", stopFor: (state) => SOURCE_STATE_STOPS[state],
            unseen: status === "published" ? ["kind", "title", "ref", "body", "keywords"] : [],
            // The person's own Archive, whose answer never came, is there after all:
            // this save would restore the source, so it stops once to say so.
            lastStop: ({ stored }) => (!archived && stored.state === "retired" ? "unclear" : null),
          });
        } catch (stopped) {
          // What was confirmed is no longer what would be published.
          setConfirmed(false);
          edit.tellIfClosed(stopped, lang, edit.stored.title, onNotice);
        }
        const { values } = checked;
        await onSave({
          articleId: article?.id || null,
          chapterId: chapterId || null,
          kind: values.kind,
          title: values.title,
          articleRef: values.ref,
          body: values.body,
          keywords: values.keywords.split(",").map((keyword) => keyword.trim()).filter(Boolean),
          status: archived ? "draft" : values.status,
          confirmVerified: !archived && values.status === "published" && confirmed,
          ...(seen ? { seenVersion: seen.version } : {}),
        }).catch((stopped) => {
          if (stopped instanceof SharedEditStop) setConfirmed(false);
          edit.tellIfClosed(stopped, lang, edit.stored.title, onNotice);
        });
        checked.answered();
        left = checked.kept;
      });
      onKept(sharedEditKeptText(lang, left.filter((name) => SOURCE_LABELS[name]), label));
      onClose();
    } catch (saveError) {
      if (saveError instanceof SharedEditStop) hold.start();
      setError(sharedEditStopText(lang, saveError) ?? (isUnconfirmedWrite(saveError) ? "offline.unconfirmed" : rpcErrorKeyStrict(saveError, "hub.knowledge.saveFailed")));
    } finally {
      setBusy(false);
    }
  }

  function retire() {
    return runBusyWrite(busyWriteRef, "knowledge", () => retireNow());
  }

  async function retireNow() {
    if (busy || !article || !window.confirm(t("hub.knowledge.retireConfirm"))) return;
    setBusy(true);
    setError("");
    try {
      const { answered } = edit.act(edit.stored, { state: "retired" }, "state", "sourceArchived");
      try { await onRetire(article.id, article.chapterId || chapterId || null); } catch (refused) { throw edit.named(refused); }
      answered();
      kept.gone();
      onClose();
    } catch (retireError) {
      setError(isUnconfirmedWrite(retireError) ? "offline.unconfirmed" : rpcErrorKeyStrict(retireError, "hub.knowledge.retireFailed"));
    } finally {
      setBusy(false);
    }
  }

  const publishBlocked = status === "published" && !confirmed;
  // An archived source restores only as a draft; publishing it again is a
  // separate, verified save after the restore.
  return <Dialog eyebrow={t("hub.knowledge.title")} title={article ? t("hub.knowledge.edit") : t("hub.knowledge.add")} onClose={onClose} leave={kept.leave} wide>
    <form className="stack-form" onKeyDown={ignoreHeldKey} onSubmit={submit}>
      <label>{t("hub.knowledge.kind")}<select {...field("kind")}><option value="contract">{t("hub.knowledge.kindContract")}</option><option value="rights">{t("hub.knowledge.kindRights")}</option><option value="faq">{t("hub.knowledge.kindFaq")}</option></select></label>
      <label>{t("hub.titleField")}<input {...field("title")} maxLength="200" required /></label>
      <label>{t("hub.knowledge.ref")}<input {...field("ref", "articleRef")} maxLength="120" required /></label>
      <label>{t("hub.knowledge.body")}<textarea {...field("body")} maxLength="100000" required /></label>
      <label>{t("hub.knowledge.keywords")}<input {...field("keywords")} maxLength="1000" /></label>
      {archived
        ? <p className="hub2-panel-head__sub" role="note">{t("hub.knowledge.archivedNotice")}</p>
        : <label>{t("hub.knowledge.status")}<select {...field("status")} onChange={(event) => { edit.enter("status", event.target.value); setConfirmed(false); }}><option value="draft">{t("hub.knowledge.draft")}</option><option value="published">{t("hub.knowledge.published")}</option></select></label>}
      {status === "published" && <label className="hub2-knowledge-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />{t(preview ? "hub.knowledge.confirmPreview" : "hub.knowledge.confirm")}</label>}
      <SharedEditClashes edit={edit} id={clashId} label={label} show={show} className="hub2-knowledge-error" />
      {error && <p className="hub2-knowledge-error" role="alert">{rpcErrorTextAtRender(t, error)}</p>}
      <div className="hub2-knowledge-dialog-actions">
        {article && !archived && <BusyButton type="button" className="outline-pill outline-pill--destructive" pending={busy} onClick={retire}>{t("hub.knowledge.retire")}</BusyButton>}
        <BusyButton className="dialog-primary" pending={busy} disabled={publishBlocked} disabledReason={t("hub.knowledge.verifyBeforePublish")} onClick={ignoreSecondClick}>{busy ? t("hub.knowledge.saving") : status === "published" ? t("hub.knowledge.publish") : archived ? t("hub.knowledge.restoreDraft") : t("hub.knowledge.saveDraft")}</BusyButton>
      </div>
    </form>
  </Dialog>;
}

const recordValues = (item) => ({ recordType: item?.record_type || "minutes", title: item?.title ?? "", body: item?.body ?? "", occurredAt: item?.occurred_at ? minuteInstant(item.occurred_at) : "" });
const RECORD_LABELS = { recordType: "hub.recordType", title: "hub.titleField", body: "hub.body", occurredAt: "hub.date" };

// update_chapter_record_content replaces the whole record and takes it
// out of the archive, so this form follows the space's rules (SpaceDialog).
function RecordDialog({ t, onClose, onSave, onArchive=null, onLoad=null, onKept=()=>{}, onNotice=()=>{}, item=null }) {
  const { lang } = useLang();
  const clashId = useId();
  const zone = useContext(HubEntryClockContext);
  const clockNoteId = useId();
  const read = useMemo(() => recordValues(item), [item]);
  const edit = useSharedFormEdit(read);
  // No clock yet: a stored time nobody touched goes back as stored, so other words can be saved.
  const timeKept = !zone && Boolean(read.occurredAt) && edit.values.occurredAt === read.occurredAt;
  const label = (name) => t(RECORD_LABELS[name]);
  const show = (name, value) => name === "recordType" ? hubEnumLabel(t, "recordType", value) : name === "occurredAt" && value && !unresolvedTime(value) ? formatDateTimeWithZone(value, lang, zone ? { ...DATE_TIME_WITH_ZONE_OPTIONS, timeZone: zone } : undefined) : value;
  const field = (name) => ({ name, value: edit.values[name], onChange: (event) => edit.enter(name, event.target.value), "aria-describedby": sharedEditDescription(edit, clashId, name) });
  const draft = `hub:record:${item?.id ?? "new"}`;
  const shared = useKeptSharedEdit(draft, edit, ({ title }) => t("leave.quoted", { text: title.trim() || t(item ? "hub.editRecord" : "hub.newRecord") }));
  const done = useDraftDone(draft, onClose);
  const reads = Boolean(item && onLoad);
  const loadNow = async () => {
    const row = await readStored(() => onLoad(item.id));
    if (row.archived_at) throw new SharedEditStop("recordArchived");
    return row;
  };
  // An untouched time goes back as the instant stored, not cut to the minute.
  const sent = (values, row) => ({ ...values, occurredAt: row?.occurred_at && values.occurredAt === minuteInstant(row.occurred_at) ? row.occurred_at : values.occurredAt });
  const write = (row) => {
    const checked = edit.check(reads ? recordValues(row) : edit.stored);
    return Promise.resolve(onSave(sent(checked.values, row))).then(() => onKept(sharedEditKeptText(lang, checked.kept, label)));
  };
  const told = (error) => edit.tellIfClosed(error, lang, edit.stored.title, onNotice);
  const save = () => (reads ? loadNow().then(write).catch(told) : write(item));
  const archiveStored = (row) => onArchive({ recordType: row.record_type, title: row.title, body: row.body, occurredAt: row.occurred_at });
  const archive = () => (reads ? loadNow().then(archiveStored).catch(told) : archiveStored(item));
  return <FormDialog t={t} eyebrow={t("hub.record.title")} draft={draft} shared={shared} title={item?t("hub.editRecord"):t("hub.newRecord")} onClose={onClose} onSave={save} submitLabel={t("hub.save")}><label>{t("hub.recordType")}<select {...field("recordType")}><HubEnumOptions t={t} family="recordType" /></select></label><label>{t("hub.titleField")}<input {...field("title")} maxLength="200" required /></label><label>{t("hub.body")}<textarea {...field("body")} maxLength="20000" required /></label><label>{t("hub.date")}<GroupInstantInput name="occurredAt" value={edit.values.occurredAt} onChange={(value) => edit.enter("occurredAt", value)} zone={zone} noteId={[clockNoteId, sharedEditDescription(edit, clashId, "occurredAt")].filter(Boolean).join(" ")} disabled={timeKept} required /></label><GroupClockNote id={clockNoteId} zone={zone} kept={timeKept} /><SharedEditClashes edit={edit} id={clashId} label={label} show={show} className="tasks-error" />{onArchive&&<ArchiveButton t={t} onArchive={archive} onDone={done}/>}</FormDialog>;
}

function HandshakeDialog({ t, orgs, onClose, onSave }) {
  return <FormDialog t={t} eyebrow={t("hub.partners.title")} draft="hub:handshake:new" title={t("hub.newHandshake")} onClose={onClose} onSave={onSave} submitLabel={t("hub.sendRequest")}><label>{t("hub.partner")}<select name="partnerOrgId" required><option value="">{t("hub.selectOrganization")}</option>{orgs.map((org) => <option key={org.id} value={org.id}>{org.name} · {org.city}, {org.state}</option>)}</select></label><label>{t("hub.titleField")}<input name="title" maxLength="160" required /></label><label>{t("hub.purpose")}<textarea name="purpose" maxLength="4000" required /></label><label>{t("hub.dataScope")}<select name="dataScope"><HubEnumOptions t={t} family="dataScope" /></select></label></FormDialog>;
}

function GovernanceDialog({ t, onClose, onSave, onEmptied }) {
  return <FormDialog t={t} eyebrow={t("hub.governance.title")} draft="hub:data-request:new" onEmptied={onEmptied} draftLabel={t("leave.dataRequest")} title={t("hub.newDataRequest")} onClose={onClose} onSave={onSave} submitLabel={t("hub.submit")}><label>{t("hub.requestType")}<select name="requestType"><option value="access">{t("hub.request.access")}</option><option value="correction">{t("hub.request.correction")}</option><option value="retention_question">{t("hub.request.retention")}</option></select></label><label>{t("hub.details")}<textarea name="details" maxLength="10000" required /></label></FormDialog>;
}

// BUG-UG-ACCOUNT-DELETION-REQUIRES-TWO-STEP-20261016: a member with
// no second factor confirms it is them with their password here; the route
// turns that into the fresh sign-in the database requires. A member with a
// factor keeps the recent two-step rule.
const DELETE_ERROR_KEYS = {
  indeterminate: ["hub.lifecycle.deleteIndeterminate", "hub.lifecycle.deleteIndeterminate"],
  "not-permitted": ["hub.lifecycle.deleteNotPermitted", "hub.lifecycle.deleteNotPermittedPassword"],
  "reauth-failed": ["hub.lifecycle.deleteReauthFailed", "hub.lifecycle.deleteReauthFailed"],
  "try-later": ["hub.lifecycle.deleteTryLater", "hub.lifecycle.deleteTryLater"],
  "account-lifecycle-unavailable": ["hub.lifecycle.deleteUnavailable", "hub.lifecycle.deleteUnavailable"],
  "deletion-in-progress": ["hub.lifecycle.deleteInProgress", "hub.lifecycle.deleteInProgress"],
  failed: ["hub.lifecycle.deleteFailed", "hub.lifecycle.deleteFailedPassword"],
};

export function DeleteAccountDialog({ t, onClose, onDelete, onIndeterminateClose, onDestructiveLockChange, sessionHold = false, passwordReauth = false }) {
  const [confirmation, setConfirmation] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  const [closeError, setCloseError] = useState(false);
  const confirmed = confirmation === "DELETE MY ACCOUNT";
  const retryBlocked = error === "indeterminate";
  // The protected interval: the irreversible request is unresolved while it
  // is in flight or while its outcome is indeterminate. A definitive failure
  // or a confirmed success resolves it, and the parent may replace or close
  // the dialog normally again. The cleanup releases the lock on unmount so a
  // successful close cannot strand the parent in a locked state.
  const unresolved = busy || retryBlocked;
  useEffect(() => {
    onDestructiveLockChange?.(unresolved);
    return () => onDestructiveLockChange?.(false);
  }, [onDestructiveLockChange, unresolved]);
  // The session already holds an unresolved deletion this dialog did not
  // initiate — the paired pane's mirrored copy of the same surface. One
  // irreversible request per session: this copy disarms instead of racing it.
  const holdElsewhere = sessionHold && !unresolved;
  const errorMessageKey = (DELETE_ERROR_KEYS[error] || DELETE_ERROR_KEYS.failed)[passwordReauth ? 1 : 0];
  function submit(event) {
    return runBusyWrite(busyWriteRef, "delete", () => submitNow(event), event);
  }

  async function submitNow(event) {
    event.preventDefault();
    if (!confirmed || busy || retryBlocked || holdElsewhere) return;
    // Arm the parent's lock synchronously, before the irreversible request is
    // dispatched. The passive effect below re-affirms it after commit, but a
    // parity message already queued behind this click could otherwise apply
    // in the window before the effect flushes and unmount this dialog with
    // the request in flight.
    onDestructiveLockChange?.(true);
    setBusy(true);
    setError("");
    try {
      if (passwordReauth && password) await onDelete(confirmation, { password });
      else await onDelete(confirmation);
      onClose();
    } catch (deleteError) {
      const code = deleteError?.code;
      setError(code === "account-delete-indeterminate"
        ? "indeterminate"
        : ["not-permitted", "reauth-failed", "try-later", "account-lifecycle-unavailable", "deletion-in-progress"].includes(code)
          ? code
          : "failed");
      if (code === "reauth-failed") setPassword("");
      setBusy(false);
    }
  }
  async function beforeClose() {
    if (busy) return false;
    if (error !== "indeterminate") return true;
    setCloseError(false);
    try {
      await onIndeterminateClose();
      return true;
    } catch {
      setCloseError(true);
      return false;
    }
  }
  return <Dialog eyebrow={t("hub.governance.title")} title={t("hub.lifecycle.deleteDialogTitle")} onClose={onClose} beforeClose={beforeClose} closeBlocked={unresolved} wide>
    <form className="stack-form" onSubmit={submit} aria-busy={busy || undefined}>
      <p className="hub2-lifecycle__warning">{t("hub.lifecycle.deleteWarning")}</p>
      <p>{t("hub.lifecycle.deletePreserved")}</p>
      <p>{t("hub.lifecycle.deleteRetained")}</p>
      <p>{t("hub.lifecycle.deleteLeadersTold")}</p>
      <p>{t(passwordReauth ? "hub.lifecycle.deletePasswordIntro" : "hub.lifecycle.deleteMfa")}</p>
      {passwordReauth && <label>{t("hub.lifecycle.deletePassword")}<BusyInput type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" maxLength={256} pending={busy} disabled={retryBlocked} /></label>}
      <label>{t("hub.lifecycle.deleteConfirmation")}<input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck="false" /></label>
      {error && <p className="hub2-lifecycle__error" role="alert">{t(errorMessageKey)}</p>}
      {closeError && <p className="hub2-lifecycle__error" role="alert">{t("toast.signOutCleanupFailed")}</p>}
      {holdElsewhere && <p className="hub2-lifecycle__error" role="alert">{t("hub.lifecycle.deleteHoldElsewhere")}</p>}
      <p className="visually-hidden" role="status" aria-live="polite">{busy ? t("hub.lifecycle.deleting") : ""}</p>
      <BusyButton className="dialog-primary dialog-primary--destructive hub2-lifecycle__delete-confirm" pending={busy} disabled={!confirmed || retryBlocked || holdElsewhere}
        disabledReason={confirmed ? null : t(confirmation ? "hub.lifecycle.deletePhraseMismatch" : "hub.lifecycle.deletePhraseEmpty")}>{busy ? t("hub.lifecycle.deleting") : t("hub.lifecycle.deletePermanent")}</BusyButton>
    </form>
  </Dialog>;
}

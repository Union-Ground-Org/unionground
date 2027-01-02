import { payProofLogEnabled } from "../features/payProofLog/payProofLog.js";
import { CaseHandoffOffers, StewardOwnLoad } from "../features/caseHandoff/CaseHandoffOffers.jsx";
import { NotificationOpenContext, useNotificationOpened } from "../lib/notificationOpenContext.js";
import { adjustedWorkloadPeriod } from "../lib/workloadPeriod.js";
import { ProfilePhoto } from "../features/profilePhoto/ProfilePhoto.jsx";
import { PhotoEditor } from "../features/profilePhoto/PhotoEditor.jsx";
import { conversationItemCopy } from "../features/conversationItems/copy.js";
import { ConversationItemCard, ConversationItemAttach, ConversationItemReadFailure, useConversationItems } from "../features/conversationItems/ConversationItems.jsx";
import { createDraftSends, endedScheduleKey, messageSendIntent, rowSendIntent } from "../features/messaging/draftSends.js";
import { demoConversationPreview, overlayDemoMessages } from "../features/messaging/demoPractice.js";
import { noticeSenderLabel } from "../features/messaging/systemLabels.js";
import { StewardHelpRequest } from "../components/StewardEscalation.jsx";
import { StewardMeetingGuide } from "../components/StewardMeetingGuide.jsx";
import { stewardMeetingGuide } from "../lib/stewardMeetingGuide.js";
import { WorkspaceCardTitle, WorkspaceSection, WorkspaceOverview, useWorkspace, useWorkspaceTitle } from "../components/WorkspacePages.jsx";
import { WorkspaceStatusState } from "../components/WorkspaceStatusState.jsx";
import { StewardOpenIssues } from "../components/StewardOpenIssues.jsx";
import "../lib/i18n/features/workplaceIssueRefusalsStrings.js";
import { ChunkBoundary, OptionalPartBoundary } from "../components/ChunkBoundary.jsx";
import { Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpDown, ClipboardList } from "lucide-react";
import { Dialog } from "../components/Dialog.jsx";
import { OpenWindowNotice } from "../components/OpenWindowNotice.jsx";
import { useCaseDialogCloseGuard } from "../components/CaseDialogCloseGuard.jsx";
import { useTypedTextGuard } from "../features/messaging/useTypedTextGuard.js";
import { usePrependAnchor } from "../features/messaging/EarlierThreadHistory.jsx";
import { BusyButton } from "../components/BusyControls.jsx";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { runBusyWrite, useBusyScope } from "../lib/busyWrite.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { isStepUpRequired } from "../lib/sessionRestriction.js";
import { memberEventTimingLabel } from "../lib/memberEventTiming.js";
import "./stewardRequests.css";
import "./stewardWorkload.css";
import "./fern-steward-desk.css";
import "./fern-steward-tools.css";
import "./stewardCaseload.css";
import "./stewardQueueMotion.css";
import "./stewardDeskButtons.css";
import { FernStewardSummary } from "./FernStewardDesk.jsx";
import { StaffHomeBoard } from "../features/memberHome/StaffHomeBoard.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { useStickySideLayout } from "../lib/stickySideLayout.js";
import { SourceTaskAction } from "../components/SourceTaskAction.jsx";
import { cosignerNamesWithKind, FilerSignatureKindNote, filerSignedText } from "../components/SignatureKindNote.jsx";
import { canShareFormFiling, shareFormFiling, triggerFormFilingDownload } from "../lib/formFilingClient.js";
import { PlaneHeader, PlaneKpi, PlaneKpiGroup } from "../components/PlaneHeader.jsx";
import { QueuePager } from "../components/QueuePager.jsx";
import { MessageActions } from "../components/MessageActions.jsx";
import { MessageEarlierVersions } from "../components/MessageEarlierVersions.jsx";
import { CameraCheckinScanner } from "../components/CameraCheckinScanner.jsx";
import { StewardCaseNoteForm, StewardDeadlineList } from "../features/caseNotes/StewardCaseNotes.jsx";
import { useCaseIntakeHandoff } from "../features/caseIntake/useCaseIntakeHandoff.js";
import "../lib/i18n/features/caseIntakeStrings.js";
import { useCaseIntakeScope } from "../features/caseIntake/useCaseIntakeScope.js";
import { CaseDetailsSummary } from "../features/caseIntake/CaseDetailsFields.jsx";
import { CaseTextLimit } from "../features/caseIntake/CaseTextLimit.jsx";
import { AnnouncementDrafts } from "../components/AnnouncementDrafts.jsx";
import { preparedAnnouncementUsedText } from "../components/preparedAnnouncementText.js";
import { preparedAnnouncementUsed, refusedAsUsed } from "../lib/preparedAnnouncement.js";
import { BroadcastPublishConfirm, broadcastLanguageKey, otherBroadcastLocale } from "../components/BroadcastPublishConfirm.jsx";
import { ConfirmActionDialog } from "../components/ConfirmActionDialog.jsx";
import { caseTypeLabel, stepDeadlineText } from "../lib/caseRowLine.js";
import { caseDeadlineUnread, caseStepDatesUnread } from "../lib/caseBoard.js";
import { withMemberWords } from "../lib/caseMemberName.js";
import { sentenceStart } from "../lib/caseNextDeadline.js";
import { CaseNoteBody } from "../components/CaseMentions.jsx";
import { sharedCaseHandoffContext } from "../features/casework/noteTemplates.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { DESK_FORMS, useAccessEnd } from "../lib/accessEnd.js";
import { createOperationKeys } from "../lib/operationKey.js";
import { useDropForms, useKeptAgain, useKeptDraft, useKeptForm, useKeptNames, useKeptScope, useKeptWaiting } from "../lib/keptDrafts.jsx";
import { useKeptFields } from "../lib/keptFields.js";
import { formatCount } from "../lib/formatCount.js";
import { useGroupEntryZone, useGroupTimeZones, viewerTimeZone, zoneForGroup } from "../lib/groupTimeZones.js";
import { GroupClockNote, GroupTimeInput } from "../components/GroupTimeInput.jsx";
import { groupTimeZone, zoneLabel } from "../lib/zoneTime.js";
import { zonedDateTimeInputToIso, zonedDateTimeInputValue } from "../lib/localDateTime.js";
import { READ_STATES, readResult } from "../lib/readResult.js";
import { messageDraftSession, newMessageDraftId } from "../lib/messageDrafts.js";
import { useDesk } from "../lib/useDesk.js";
import { keepReadCaseload } from "../lib/keepReadCaseload.js";
import { focusNameOf } from "../lib/focusAfterRemoval.js";
import { useCaseDashboardRead } from "../lib/useCaseDashboardRead.js";
import { usePagedQueue } from "../lib/usePagedQueue.js";
import { countKey, localeFor } from "../lib/i18n.js";
import { formatReaderDay } from "../lib/i18n/readerMoment.js";
import { formatCalendarDay, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { templateByKey, templateFromDbRow } from "../lib/formTemplates.js";
import { formIsScoped, templateMatchesForm } from "../lib/formTemplateScope.js";
import { textInLanguage } from "../lib/bilingualContent.js";
import { rightsLessonTopicLabel } from "../data/rightsLabels.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { isConfirmedRefusal, isUnansweredWrite, isUnconfirmedWrite } from "../lib/outbox.js";
import { rpcErrorTextStrict, rpcRefusalKey, sharedDemoAccountRefusalKey, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { messageActionFailureKey } from "../features/messaging/messageActionFailure.js";
import { EventTextCount } from "../components/EventTextCount.jsx";
import { EVENT_FORM_LIMITS, MESSAGE_EVENT_CODE_LIMIT } from "../lib/eventFormLimits.js";
import { keepOneParagraph, oneParagraph } from "../lib/eventSummary.js";
import { ConversationLegalHoldControls } from "../components/ConversationLegalHoldControls.jsx";
import { lazyView } from "../lib/lazyView.js";
import { lazyPanel } from "../components/lazyPanel.jsx";
import { deadlineLookaheadDays } from "../lib/configurableThresholds.js";
import { pruneSelection } from "../lib/caseSelection.js";
import { notePreview } from "../lib/notePreview.js";
import { isRedactedMessage } from "../features/messaging/bodyLifecycle.js";
import { chartReference, messageWords } from "../features/messaging/sharedChart.js";
import { SharedChart } from "../features/pulse/ui/SharedChart.jsx";
import { canOfferSourceTask, isDeliveredMessage } from "../features/messaging/sourceTask.js";
import { useLandOnMessage } from "../features/messaging/useLandOnMessage.js";
import { useNewestInView } from "../features/messaging/useNewestInView.js";
import { useMessageArchive } from "../features/messaging/useMessageArchive.js";
import { ArchivedMessagesPanel } from "../features/messaging/ArchivedMessagesPanel.jsx";
import { isPermissionRefusal, isSourceGone, mergeLandedMessage } from "../features/connectedWorkflows/landing.js";
import { StewardAmbientHint } from "../features/memberHome/StewardAmbientHint.jsx";
import { DeskIssueSignals } from "../features/issueIntelligence/DeskIssueSignals.jsx";
import { AttentionBadge, AttentionPanel, NextActionsPanel, useAttentionVisit, useStewardAttention } from "../features/caseSignals/CaseSignals.jsx";
import { OpenStewardAlerts, RequestAlertNote, StewardAlertLink, StewardAlertStrip, StewardAlertsAnnouncement, alertSituation, stewardAlertsLead } from "../features/memberSupport/StewardAlerts.jsx";
import { useBroadcastAudience } from "../features/notices/useBroadcastAudience.js";
import { useManageableNotices } from "../features/notices/useManageableNotices.js";
import { alertForRequest } from "../features/memberSupport/openStewardAlerts.js";
import { useOpenStewardAlerts } from "../features/memberSupport/useOpenStewardAlerts.js";
import { configuredWorkloadCategories, withConfiguredWorkloadCategories } from "../lib/workloadConfiguration.js";
import { createNoticeDraft, noticeKeyReused } from "../lib/noticePublishKey.js";
import { useLoneLastCard } from "../lib/loneLastCard.js";
import { Chip } from "../components/Chip.jsx";
import { CoordinatorLoadingBody } from "../components/CoordinatorLoading.jsx";

// Same chunk as the coordinator's dashboards tab: the module is imported by
// specifier from both planes, so Rollup emits it once and the second plane to
// open it pays nothing.
const CaseDashboardTiles = lazyView(() => import("../components/CaseDashboards.jsx").then((module) => ({ default: module.CaseDashboardTiles })));

// These tools can finish loading after the case window has opened. Keep
// failures local so a missing panel cannot reload the desk over a draft.
const StewardAway = lazyPanel(() => import("../features/caseNotes/StewardAway.jsx"), "StewardAway");
const DecisionGuideAttach = lazyPanel(() => import("../features/decisionGuides/DecisionGuideAttach.jsx"), "DecisionGuideAttach");
const CaseHandoff = lazyPanel(() => import("../features/caseHandoff/CaseHandoff.jsx"), "CaseHandoff");
const StewardCaseFiles = lazyPanel(() => import("../components/StewardCaseFiles.jsx"), "StewardCaseFiles");
const CaseHistoryTimeline = lazyPanel(() => import("../components/CaseHistoryTimeline.jsx"), "CaseHistoryTimeline");
const StewardPrivateReminders = lazyPanel(() => import("../components/StewardPrivateReminders.jsx"), "StewardPrivateReminders");
const StewardCaseIntake = lazyPanel(() => import("../features/caseIntake/StewardCaseIntake.jsx"), "StewardCaseIntake");
const StewardOpenReports = lazyPanel(() => import("../features/caseIntake/StewardOpenReports.jsx"), "StewardOpenReports");
// A handed-in form's files and signature come with the form. Approve
// waits until they stand on the screen: see FormReviewDialog.
const FormFilingFields = lazyPanel(() => import("../components/FormFilingFields.jsx"), "FormFilingFields");
const MemberContactLog = lazyPanel(() => import("../features/memberContacts/MemberContactLog.jsx"), "MemberContactLog");
const CaseAttachedPayProofPanel = lazyPanel(() => import("../features/payProofLog/PayAndProofSharedPanels.jsx"), "CaseAttachedPayProofPanel");
const StewardSharedPayProofPanel = lazyPanel(() => import("../features/payProofLog/PayAndProofSharedPanels.jsx"), "StewardSharedPayProofPanel");

// Only a desk the shell is already warming should fetch its offline tools.
export function warmCasePanels() {
  return Promise.all([
    StewardAway, CaseHandoff, StewardCaseFiles, CaseHistoryTimeline,
    StewardPrivateReminders, StewardCaseIntake, StewardOpenReports,
    MemberContactLog, CaseAttachedPayProofPanel, StewardSharedPayProofPanel, FormFilingFields,
  ].map((part) => part.preload()));
}

// The panels only the desk's other sections (or an open case) draw
// load with that section, not with the overview every staff visit opens on.
// A section waits for them under StewardPanels; a chunk that will not load
// reaches the app's ChunkBoundary like any other view.
const named = (load, name) => lazyView(() => load().then((module) => ({ default: module[name] })));
const loadBulkActions = () => import("../components/CaseBulkActions.jsx");
const WorkplaceIssuesPage = named(() => import("../features/workplaceIssues/WorkplaceIssuesPage.jsx"), "WorkplaceIssuesPage");
const CaseworkHubPanel = named(() => import("../components/CaseworkHubPanel.jsx"), "CaseworkHubPanel");
const CaseList = named(() => import("../components/CaseList.jsx"), "CaseList");
// CaseBulkActions and CaseSelectBox share one module with assignmentNoticeText.js,
// which an open case note also reaches. A failed shared download must stay inside
// the panel, so it loads through lazyPanel rather than bare lazyView. The bar
// above the list speaks for every row's box: one message, one Try again.
const CaseBulkActions = lazyPanel(loadBulkActions, "CaseBulkActions");
const CaseSelectBox = CaseBulkActions.part("CaseSelectBox");
const StewardAppointmentsPanel = named(() => import("../components/StewardAppointmentsPanel.jsx"), "StewardAppointmentsPanel");
const CaseworkOperationsPanel = lazyPanel(() => import("../components/CaseworkOperationsPanel.jsx"), "CaseworkOperationsPanel");
const loadSeniorityPanel = () => import("../features/seniority/SeniorityPanel.jsx");
const StewardSeniority = lazyPanel(() => loadSeniorityPanel().then(({ BidDeadlines, SeniorityChapterScope, SeniorityPanel, seniorityOrganizationWide }) => ({
  default: function StewardSeniority({ api, member }) {
    return <SeniorityChapterScope api={api} defaultChapterId={member?.chapterId || null} organizationId={member?.organizationId || null} organizationWide={seniorityOrganizationWide(member)}>{(chapterId) => <><BidDeadlines api={api} chapterId={chapterId} /><SeniorityPanel api={api} chapterId={chapterId} /></>}</SeniorityChapterScope>;
  },
})));

function StewardPanels({ children }) {
  const { t } = useLang();
  return <Suspense fallback={<p className="cwk-empty" role="status">{t("steward.loading")}</p>}>{children}</Suspense>;
}

// The charts keep one place in the tree, so their read starts beside the desk's
// and survives navigation, and are drawn wherever this slot stands: under the
// loading line until the desk has answered, then under the case list.
function ChartsSlot({ host }) {
  const ref = useRef(null);
  useLayoutEffect(() => { ref.current?.append(host); }, [host]);
  return <div ref={ref} />;
}

function StewardCaseDashboards({ active, api, accessActor, onNotice, lookaheadDays }) {
  const { t } = useLang();
  // Keep the scoped read through desk navigation. Only the caseload starts it
  // and mounts the tiles, and Suspense does not delay the read.
  const read = useCaseDashboardRead(api, active ? onNotice : null, { enabled: active });
  if (!active) return null;
  // Keep the caseload usable even if the dashboard chunk cannot load.
  return <ChunkBoundary canReload={() => false} fallback={() => (
    <section className="cwk-alert">
      <p role="alert">{t("caseDash.unavailable")}</p>
      <button type="button" className="outline-pill" onClick={() => window.location.reload()}>{t("app.tryAgain")}</button>
    </section>
  )}>
    <Suspense fallback={<p className="cwk-empty" role="status">{t("caseDash.loading")}</p>}>
      <CaseDashboardTiles api={api} accessActor={accessActor} read={read} caseListPath="/m/steward/caseload" lookaheadDays={lookaheadDays} />
    </Suspense>
  </ChunkBoundary>;
}

// The two casework-hub methods the server reserves for a coordinator hat.
// casework_scan_retaliation_patterns demands coordinator/advisor/admin/vp on
// the chapter, and
// casework_review_retaliation_pattern demands the same on the chapter or the
// organization. A steward who does not also wear one of those hats is refused
// with 42501, which the sensitive-content client rewrites into "Sensitive
// content is unavailable" — an outage sentence for a permission that was never
// granted. Withholding the methods is the same treatment caseBulkApi gives
// macros below; the hub hides a control whose method is absent.
const CASEWORK_OVERSIGHT_METHODS = ["scanRetaliationPatterns", "reviewRetaliationPattern"];
const CASEWORK_OVERSIGHT_ROLES = ["coordinator", "advisor", "admin", "vp"];

// A stored email status or routing hold in words. The label is looked
// up first; one with no label reads as unavailable instead of printing its
// translation key.
function emailIntakeLabel(t, key, fallbackKey) {
  const label = t(key);
  return label === key ? t(fallbackKey) : label;
}

// PR7: the steward desk renders in the steward's own language like every other
// member surface — a steward is a member with an extra tab, not a separate
// English-only console. Dates route through the active locale too.
function shortDate(value, lang) {
  return new Intl.DateTimeFormat(localeFor(lang), { month: "short", day: "numeric" }).format(new Date(value));
}

function stewardDeadlineText(item, t, lang) {
  const next = item.nextDeadline;
  const date = formatCalendarDay(next?.dueOn ?? item.deadline, lang);
  if (date) return next?.kind === "step" ? stepDeadlineText(t, next, lang) : date;
  // No open deadline is not the same as a date the desk could not read.
  return t(caseDeadlineUnread(item) ? "steward.caseDeadlineUnreadable" : "steward.caseNoOpenDeadline");
}

// The caseload's deadline cell leads with the date on
// one line and names whose deadline it is underneath, in muted text, instead
// of one long bold phrase that wraps to three lines.
function stewardDeadlineCell(item, t, lang) {
  const next = item.nextDeadline;
  const date = formatCalendarDay(next?.dueOn, lang);
  if (next?.kind === "step" && date) {
    const name = sentenceStart(t("caseSignals.deadline.step", { label: next.label || t("caseSignals.deadline.stepFallback") }));
    return { primary: date, secondary: name };
  }
  // A case-level date needs no second line, unless a step may be due before it: the column is already "Deadline".
  const ownDate = formatCalendarDay(next?.dueOn ?? item.deadline, lang);
  return { primary: stewardDeadlineText(item, t, lang), secondary: ownDate && caseStepDatesUnread(item) ? t("caseBoard.stepDatesUnread") : undefined };
}

// Status → catalogue key. The RPC statuses are stable machine values; the label
// is looked up per render so it follows the steward's language.
const STATUS_KEY = { requested: "steward.statusRequested", acknowledged: "steward.statusAcknowledged", closed: "steward.statusClosed" };

// An explicit null rules out the legacy member-and-time match, even when
// this member also sent a readable alert at exactly the same instant.
function requestAlert(alerts, item) {
  return item.alertId === null ? null : alertForRequest(alerts, item);
}

// English keeps the catalog's wording when available. A raw lesson ID can
// still use the app's known topic label if the catalog read failed.
function requestTopicLabel(item, lang, t) {
  const topic = rightsLessonTopicLabel({ id: item.lessonId, label: item.lessonLabel }, t);
  const fallback = item.lessonLabel === item.lessonId ? topic : item.lessonLabel;
  return textInLanguage(lang, fallback, { [lang]: topic });
}
const FORM_STATUS_KEY = { submitted: "steward.formStatusSubmitted", in_review: "steward.formStatusInReview", approved: "steward.formStatusApproved" };

// Chip tone per machine status. "Needs you" is the amber chip, "in hand" the
// mint one, "settled" the neutral one — the same three tones the prototype's
// stage chips use. Unknown statuses fall through to neutral rather than being
// styled as urgent.
const QUEUE_CHIP = { requested: "cwk-chip--new", acknowledged: "cwk-chip--live", closed: "cwk-chip--rest" };
const FORM_CHIP = { submitted: "cwk-chip--new", in_review: "cwk-chip--live", approved: "cwk-chip--rest" };

// Caseload (UB-CASE-05): the desk lists exactly the cases where this steward
// is the named assignee — the loader's .eq(steward_user_id) mirrors the RLS
// predicate. Same machine-status → catalogue-key + chip-tone treatment as the
// request queue.

// Case machine-status → catalogue key. The shared case list renders the
// label through these so the steward's caseload keeps its localized status
// column (the old card rows used the same keys).
const CASE_STATUS_KEY = { active: "steward.caseStatusActive", resolved: "steward.caseStatusResolved" };

// UB-DESK-01: the four desk queues page server-side (keyset walks with
// search/filter/sort in SQL). These are the params the desk's own first page
// is fetched with — usePagedQueue adopts that page while a queue's controls
// sit on their defaults, and refetches from the server the moment they move.
const REQUEST_DEFAULTS = { status: "all", search: "", sort: "newest" };
const THREAD_DEFAULTS = { filter: "all", search: "" };
const FORM_DEFAULTS = { status: "all", search: "", sort: "oldest" };
const BROADCAST_DEFAULTS = { filter: "all", search: "" };
const BROADCAST_TITLE_MAX = 120;
const NO_BROADCASTS = Object.freeze([]);

// Every steward queue shows its count in the one neutral
// count chip; the forms queue no longer has an amber chip of its own.
function StewardQueueCount({ animation, value }) {
  const className = "cwk-count";
  return animation
    ? <ChartArrival as="span" name={animation} className={className}><ArrivalCount value={value} /></ChartArrival>
    : <span className={className}>{value}</span>;
}

// One compact toolbar per paged queue: a debounced search box, filter chips,
// and (where the server sorts) a sort toggle. The debounce lives here so
// every panel gets it for free; the functional setParams keeps an identical
// value from refiring the hook's fetch effect.
function QueueToolbar({ label, searchPlaceholder, query, chips = null, chipKey = "status", sortLabels = null }) {
  const [text, setText] = useState(query.params.search || "");
  const setParams = query.setParams;
  useEffect(() => {
    const timer = setTimeout(() => {
      setParams((prev) => (prev.search === text ? prev : { ...prev, search: text }));
    }, 250);
    return () => clearTimeout(timer);
  }, [text, setParams]);
  return (
    <div className="cwk-toolbar" role="group" aria-label={label}>
      <input
        type="search"
        className="cwk-toolbar__search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={searchPlaceholder}
        aria-label={searchPlaceholder}
      />
      {chips && chips.map((chip) => (
        <button
          key={chip.value}
          type="button"
          className={`cwk-btn ${query.params[chipKey] === chip.value ? "cwk-btn--green" : "cwk-btn--ghost"}`}
          aria-pressed={query.params[chipKey] === chip.value}
          onClick={() => setParams((prev) => (prev[chipKey] === chip.value ? prev : { ...prev, [chipKey]: chip.value }))}
        >
          {chip.label}
        </button>
      ))}
      {sortLabels && (
        <button
          type="button"
          className="cwk-btn cwk-btn--ghost cwk-toolbar__sort"
          onClick={() => setParams((prev) => ({ ...prev, sort: prev.sort === "newest" ? "oldest" : "newest" }))}
        >
          <ArrowUpDown size={16} aria-hidden="true" />{sortLabels[query.params.sort]}
        </button>
      )}
    </div>
  );
}

// QueuePager — the honest "showing N of M" + Load more tail — moved to
// src/components/QueuePager.jsx when the appointments panel became the fifth
// paged list.

// `get_form_filing_status` reports the ledger verdict for each attachment
// (`scanCurrent`) using the very predicate `approve_form` gates on. Naming the
// files it is refusing for — rather than saying "an attachment" — is what turns
// the refusal into an action the reviewer can take.
function staleFilingAttachments(readiness) {
  return (readiness?.status?.attachments || []).filter((row) => row?.scanCurrent === false);
}

// Wave 2e (pixel-match, prototype pg.casework): the desk adopts the shared
// staff-plane anatomy — PlaneHeader's .ph strip and PlaneKpi's accent-left
// tiles — and the Wave-2b `.strip-head` placeholder retires with it (this was
// its last consumer). The desk keeps its own name in the strip's title and puts
// its two non-identity actions in the strip's trailing slot: Compass, and the
// chapter-work entrance that used to sit in a `.plane-tools` row below it.
// onProfile is the top bar's avatar and is still not read here. Every casework
// callback, busy key and RPC is untouched.
//
// Three renders, one layout: a real steward opens this inside the member shell
// on the desktop AND on a 390px phone, and the demo opens it as a staff plane.
// The two-column prototype grid collapses to one below 900px for the last two.
// The plane header's actions, shared by the desk and the appointments page so
// Compass and Chapter work stay reachable on every steward page.
function StewardHeaderActions({ t, onAssistant, onOpenTasks }) {
  return <>
    {onAssistant && (
      <button type="button" className="cwk-iconbtn phead__btn--assistant" aria-label={t("header.assistant")} title={t("header.assistant")} onClick={onAssistant}>
        <span aria-hidden="true">✦</span>
      </button>
    )}
    {/* The way into the chapter-work staff tool: Tasks left the member tab
        bar, so this button — never an overflow
        item — is its entrance from the plane that runs chapter work. Wave
        2e moves it out of the `.plane-tools` row into the plane header's
        action slot; it is the same callback on the same condition. The
        label rides in its own span because at phone widths it is visually
        hidden — the Case queue action's glyph-pill treatment — so the
        strip title stops competing with however long the label is in the
        active language, while the accessible name never changes. */}
    {onOpenTasks && (
      <button type="button" className="cwk-btn cwk-btn--green cwk-btn--strip" onClick={onOpenTasks}>
        <span className="cwk-btn__ic" aria-hidden="true"><ClipboardList size={16} /></span>
        <span className="cwk-btn__label">{t("staff.chapterWork")}</span>
      </button>
    )}
  </>;
}

// Mounted inside the Broadcasts section, so it leaves with the broadcast form
// (WorkspaceSection unmounts the section while StewardDeskView stays): leaving
// the page closes the open confirmation. Unsaved words are kept and come back
// (src/lib/keptDrafts.jsx), and so does the draft's key with its guide: a
// publish whose answer was lost may be posted already, and the same words sent
// under a new key would be posted twice. With no words kept, the form that
// comes back starts a new notice. Retries inside the same form
// keep the key. A publish still waiting for its answer keeps the key
//: its notice may already be posted, so the same words published
// again from the returning form are the same operation and the server answers
// with the notice it holds. The key still ends on a confirmed publication,
// and on the next departure once nothing is running.
// `base` is what the form held without the person typing: nothing, a loaded
// draft, or the text just published, waiting for its translation.
function BroadcastFormLifetime({ draft, inFlight, composer, base, words, extras, restoreExtras, setPublishConfirm, setConfirmRetract, setActiveDraftId, setTitleLength }) {
  const { t } = useLang();
  const element = useRef(null);
  const broughtBack = useRef(false);
  const typed = useCallback(() => {
    const fields = element.current?.elements;
    const title = fields?.title.value ?? "";
    const body = fields?.body.value ?? "";
    return (title.trim() || body.trim()) && JSON.stringify([title, body]) !== base.current ? { title, body, locale: fields.locale.value } : null;
  }, [base]);
  // Drawn after the form, so the form is there when a kept text comes back.
  useLayoutEffect(() => { element.current = composer.current; }, [composer]);
  const kept = useKeptForm("steward.broadcast", {
    read: () => { const text = typed(); return text && { ...text, base: base.current, draft: draft.current, extras }; },
    restore: (kept) => {
      broughtBack.current = true;
      const { elements } = element.current;
      elements.title.value = kept.title;
      elements.body.value = kept.body;
      elements.locale.value = kept.locale;
      base.current = kept.base;
      draft.current = kept.draft;
      setTitleLength(kept.title.length);
      restoreExtras(kept.extras);
    },
    label: (kept) => (kept.title.trim() ? t("leave.quoted", { text: kept.title.trim() }) : t("leave.broadcast")),
    canDiscard: () => !inFlight.current,
    reset: () => {
      setPublishConfirm(null);
      draft.current.cancel();
      element.current.reset();
      base.current = "";
      setTitleLength(0);
      restoreExtras({ activeDraftId: null, guide: null, heldGuide: null });
    },
  });
  useLayoutEffect(() => { words.current = kept; }, [words, kept]);
  // The key goes with the words: a composer that opens without them is a new notice.
  useLayoutEffect(() => {
    if (!broughtBack.current && !inFlight.current) { draft.current.cancel(); base.current = ""; }
  }, [base, draft, inFlight]);
  useEffect(() => () => {
    setPublishConfirm(null);
    setConfirmRetract(null);
    setActiveDraftId(null);
    setTitleLength(0);
  }, [setPublishConfirm, setConfirmRetract, setActiveDraftId, setTitleLength]);
  return null;
}

// A failure the server answered carries its code (a PostgREST or SQL state).
// A reply that never arrived (a dropped connection, a timeout) reaches the
// client with the empty code supabase-js gives a failed request, and its
// notice may have been posted. A refusal the page made itself has no
// code at all and takes the localized fallback.
function broadcastAnswerLost(error) {
  return error?.code === "";
}

// Whether the server answered and refused this try (a code or a 4xx status),
// matching the officer desk's publishServerAnswered.
function guideTryAnswered(error) {
  if (!error || typeof error !== "object") return false;
  const code = error.code ?? error.cause?.code;
  const status = error.status ?? error.cause?.status;
  return (typeof code === "string" && code !== "") || (typeof status === "number" && status >= 400 && status < 500);
}

function stewardWriteFailureKey(error, fallbackKey) {
  return rpcRefusalKey(error, isUnconfirmedWrite(error) ? "offline.unconfirmed" : fallbackKey);
}

// SQLSTATE 22023 (member/row outside steward visibility) and 42501 (role or
// policy refusal) on a member-scoped dialog write mean the steward cannot act
// on the cached row. Shared-demo practice/account freezes (42501 with explicit
// hints) and known correctable 22023 input/resource validations stay inline so
// the steward can fix the input without losing their draft.
const NON_ACCESS_22023_MESSAGES = new Set([
  "invalid schedule time",
  "resource unavailable",
  "invalid message",
  "message must be between 1 and 4000 characters",
  "no steward assigned",
  "scheduled message unavailable",
]);

function normalizedRpcMessage(error) {
  const raw = typeof error?.message === "string" ? error.message.trim() : "";
  if (!raw) return "";
  const prefix = error?.label ? `${error.label}: ` : "";
  const unprefixed = prefix && raw.startsWith(prefix) ? raw.slice(prefix.length) : raw.replace(/^[^:\r\n]+: /, "");
  return unprefixed.trim().toLowerCase();
}

// send_steward_reply refuses a conversation the steward may
// no longer read with the answer an unknown conversation gets, and names the
// steward-reading rule (assigned-only unless the chapter's Admin opens it) in
// its detail. That refusal keeps the reply typed beside the reason. Since lost coverage also keeps the dialog and the typed reply, and so do a refused contact note and a refused event: each keeps its
// typed text, and clearRefusedThread takes away what may no longer be read.
function isStewardReplyReadingRefusal(error) {
  return String(error?.code ?? "") === "22023" && normalizedRpcMessage(error) === "conversation not found"
    && error?.details === "steward_reading_closed";
}

function isDialogAccessRefusal(error) {
  const code = String(error?.code ?? "");
  if (code !== "22023" && code !== "42501") return false;
  // Writing ended with the request; the conversation is still theirs to read.
  if (error?.details === "steward_request_ended") return false;
  if (sharedDemoPracticeRefusalKey(error) || sharedDemoAccountRefusalKey(error)) return false;
  if (code === "22023" && (error?.details === "no_steward_assigned" || NON_ACCESS_22023_MESSAGES.has(normalizedRpcMessage(error)))) {
    return false;
  }
  return true;
}

function dialogAccessRefusalKey(error, fallbackKey = "steward.dialogAccessUnavailable") {
  const messageKey = messageActionFailureKey(error ?? {}, "");
  if (messageKey === "inbox.sourceUnavailable") return messageKey;
  return stewardWriteFailureKey(error, fallbackKey);
}

function canRetryStewardWrite(key, fallbackKey) {
  return key === fallbackKey || key === "offline.unconfirmedMessage" || key === "error.requestTimedOut" || key === "error.serviceBusy";
}

// Walk remaining default-filter keyset pages (bounded) to verify whether a
// row omitted from a partial page one still exists on a later page or was revoked.
const MAX_REVALIDATE_PAGES = 20;

async function findRowAcrossPages({ id, fetcher, defaults, startCursor, matchRow = (row) => row.id === id, searchHint = "" }) {
  if (!fetcher) return { found: false, row: null };
  let cursor = startCursor;
  const seenCursors = new Set();
  for (let pageIndex = 0; pageIndex < MAX_REVALIDATE_PAGES && cursor; pageIndex += 1) {
    const cursorKey = JSON.stringify(cursor);
    if (seenCursors.has(cursorKey)) break;
    seenCursors.add(cursorKey);
    const page = await fetcher({ ...defaults, cursor });
    const rows = Array.isArray(page?.rows) ? page.rows : [];
    const hit = rows.find(matchRow);
    if (hit) return { found: true, row: hit };
    cursor = page?.nextCursor ?? null;
  }
  if (!cursor) return { found: false, row: null };
  const trimmed = typeof searchHint === "string" ? searchHint.trim() : "";
  if (trimmed) {
    const searched = await fetcher({ ...defaults, search: trimmed, cursor: null });
    const rows = Array.isArray(searched?.rows) ? searched.rows : [];
    const hit = rows.find(matchRow);
    if (hit) return { found: true, row: hit };
  }
  return { found: false, row: null };
}

function DialogAccessVerificationBody({ eyebrow, verifyError, onRetryVerify, onClose }) {
  const { t } = useLang();
  return (
    <Dialog eyebrow={eyebrow} title={t("steward.dialogCheckingTitle")} onClose={onClose} size="detail">
      {verifyError ? (
        <div className="cwk-alert" role="alert">
          <p>{t("steward.dialogVerifyFailed")}</p>
          {onRetryVerify && <button type="button" className="cwk-btn cwk-btn--green" onClick={onRetryVerify}>{t("steward.tryAgain")}</button>}
        </div>
      ) : (
        <p className="cwk-empty" role="status">{t("steward.dialogCheckingAccess")}</p>
      )}
    </Dialog>
  );
}

// Keep an open dialog alive across filter/search changes, while
// dropping its cached row immediately when a complete default-filter desk seed
// omits it, or hiding/disabling the detail while revalidating the ID when a
// partial page (cursor != null) omits it.
function useOpenRowCache({ id, query, seed, seedAuthoritative, isUnfiltered, mountedRef, revalidate = null, matchRow = null, onOmitted }) {
  const cachedRef = useRef(null);
  const seenRef = useRef({ id: null, seed: null, rows: null });
  const verifyGenRef = useRef(0);
  const [verifyState, setVerifyState] = useState({ id: null, status: "idle", cursor: null, staleRows: null });
  const revalidateRef = useRef(revalidate);
  revalidateRef.current = revalidate;
  const onOmittedRef = useRef(onOmitted);
  onOmittedRef.current = onOmitted;

  useEffect(() => () => { verifyGenRef.current += 1; }, []);

  const matches = (item) => (matchRow ? matchRow(item, id) : item.id === id);
  const liveRow = id ? query.rows.find(matches) ?? null : null;
  const seedRow = id && seedAuthoritative ? seed.rows.find(matches) ?? null : null;
  const trackingThis = Boolean(id && seenRef.current.id === id);
  const seedFresh = Boolean(seedAuthoritative && seed !== seenRef.current.seed);
  const adoptedSeedRows = Boolean(seedAuthoritative && query.rows === seed.rows);
  const queryFresh = Boolean(isUnfiltered && !query.loading && !query.error && !adoptedSeedRows && seenRef.current.rows !== null && query.rows !== seenRef.current.rows);

  const seedCompleteOmitted = Boolean(trackingThis && seedFresh && !seedRow && !seed.cursor);
  const queryCompleteOmitted = Boolean(trackingThis && !seedCompleteOmitted && queryFresh && !liveRow && !query.cursor);
  const omitted = seedCompleteOmitted || queryCompleteOmitted;
  const partialCursor = !omitted && trackingThis
    ? (seedFresh && !seedRow && seed.cursor ? seed.cursor : (queryFresh && !liveRow && query.cursor ? query.cursor : null))
    : null;

  const verifyActive = Boolean(id && verifyState.id === id && verifyState.status !== "idle");
  const verifying = !omitted && Boolean(partialCursor || (verifyState.id === id && verifyState.status === "verifying"));
  const verifyError = !omitted && !partialCursor && verifyState.id === id && verifyState.status === "error";

  const startVerify = useCallback((targetId, cursor, staleRows) => {
    const gen = ++verifyGenRef.current;
    setVerifyState({ id: targetId, status: "verifying", cursor, staleRows });
    const runVerify = revalidateRef.current;
    if (!runVerify) {
      cachedRef.current = null;
      seenRef.current = { id: null, seed: null, rows: null };
      setVerifyState({ id: null, status: "idle", cursor: null, staleRows: null });
      if (mountedRef.current) onOmittedRef.current(targetId);
      return;
    }
    Promise.resolve(runVerify(targetId, cursor, cachedRef.current)).then((result) => {
      if (!mountedRef.current || verifyGenRef.current !== gen) return;
      if (result?.found) {
        if (result.row) cachedRef.current = result.row;
        setVerifyState({ id: null, status: "idle", cursor: null, staleRows: null });
        return;
      }
      cachedRef.current = null;
      seenRef.current = { id: null, seed: null, rows: null };
      setVerifyState({ id: null, status: "idle", cursor: null, staleRows: null });
      onOmittedRef.current(targetId);
    }).catch((error) => {
      if (!mountedRef.current || verifyGenRef.current !== gen) return;
      if (isDialogAccessRefusal(error) || isPermissionRefusal(error) || isSourceGone(error)) {
        cachedRef.current = null;
        seenRef.current = { id: null, seed: null, rows: null };
        setVerifyState({ id: null, status: "idle", cursor: null, staleRows: null });
        onOmittedRef.current(targetId);
        return;
      }
      setVerifyState({ id: targetId, status: "error", cursor, staleRows });
    });
  }, [mountedRef]);

  useLayoutEffect(() => {
    if (!id) {
      verifyGenRef.current += 1;
      cachedRef.current = null;
      seenRef.current = { id: null, seed: null, rows: null };
      setVerifyState((prev) => (prev.status === "idle" && prev.id === null ? prev : { id: null, status: "idle", cursor: null, staleRows: null }));
      return;
    }
    if (omitted) {
      verifyGenRef.current += 1;
      cachedRef.current = null;
      seenRef.current = { id: null, seed: null, rows: null };
      setVerifyState({ id: null, status: "idle", cursor: null, staleRows: null });
      onOmittedRef.current(id);
      return;
    }
    const prev = seenRef.current;
    const sameId = prev.id === id;
    if (partialCursor) {
      seenRef.current = {
        id,
        seed: seedAuthoritative ? seed : (sameId ? prev.seed : null),
        rows: isUnfiltered && !query.loading && !query.error ? query.rows : (sameId ? prev.rows : null),
      };
      startVerify(id, partialCursor, query.rows);
      return;
    }
    // While revalidation is active, a retained pre-reload query.rows array
    // (held by usePagedQueue during filtered refetch) is stale and must never
    // cancel the in-flight check. Only a fresh authoritative seed or a settled
    // post-reload query response carrying the row can resolve it early.
    const freshSeedRow = seedFresh ? seedRow : null;
    const freshLiveRow = !query.loading && !query.error && query.rows !== verifyState.staleRows ? liveRow : null;
    const nextRow = verifyActive ? (freshSeedRow ?? freshLiveRow) : (liveRow ?? seedRow);
    if (nextRow) {
      cachedRef.current = nextRow;
      if (verifyActive) {
        verifyGenRef.current += 1;
        setVerifyState({ id: null, status: "idle", cursor: null, staleRows: null });
      }
    }
    seenRef.current = {
      id,
      seed: seedAuthoritative ? seed : (sameId ? prev.seed : null),
      rows: isUnfiltered && !query.loading && !query.error ? query.rows : (sameId ? prev.rows : null),
    };
  }, [id, omitted, partialCursor, verifyActive, seedFresh, liveRow, seedRow, seedAuthoritative, seed, isUnfiltered, query.loading, query.error, query.rows, startVerify, verifyState.staleRows]);

  const clear = useCallback((targetId) => {
    if (targetId === undefined || cachedRef.current?.id === targetId) cachedRef.current = null;
    if (targetId === undefined || seenRef.current.id === targetId) {
      verifyGenRef.current += 1;
      seenRef.current = { id: null, seed: null, rows: null };
      setVerifyState((prev) => (prev.status === "idle" && prev.id === null ? prev : { id: null, status: "idle", cursor: null, staleRows: null }));
    }
  }, []);

  const retryVerify = useCallback(() => {
    if (verifyState.id && verifyState.status === "error") {
      startVerify(verifyState.id, verifyState.cursor, verifyState.staleRows);
    }
  }, [startVerify, verifyState.cursor, verifyState.id, verifyState.staleRows, verifyState.status]);

  const row = omitted ? null : ((!verifyActive ? liveRow : null) ?? (cachedRef.current?.id === id ? cachedRef.current : null));
  return { row, omitted, verifying, verifyError, retryVerify, clear };
}

// Try again leaves with its notice once it has worked: focus goes to the section's name
// then, not back to the top of the page. It waits for the answer, and for
// the code of the case list, which hides the section while it loads. `offered`: the button
// is still there, so focus is too.
function CaseloadRetryFocus({ pressed, pending, offered, section }) {
  useLayoutEffect(() => {
    if (!pressed.current || pending) return;
    pressed.current = false;
    // The section's own ref comes back only after this, when it was hidden.
    if (!offered) queueMicrotask(() => { if (section.current) focusNameOf(section.current); });
  });
  return null;
}

// Only the same page's caseload in the same scope can stay.
function keepDeskCaseload(current, next) {
  if (!current || current.section !== next.section || current.caseloadScope !== next.caseloadScope) return next;
  return { ...next, value: keepReadCaseload(current.value, next.value) };
}

// The newest notice that was opened for this desk; 0 before the first.
function useStewardOpenId() {
  const intent = useContext(NotificationOpenContext);
  return typeof intent?.path === "string" && intent.path.startsWith("/m/steward") ? intent.id : 0;
}

export function StewardView(props) {
  const { t } = useLang();
  const workspace = useWorkspace();
  const title = useWorkspaceTitle(null);
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  // Keep one-shot URL link consumption on the outer shell so remounting
  // StewardDeskView on a member, organization or chapter switch never replays
  // the previous reader's query string.
  const consumedLinkedThreadRef = useRef(null);
  const consumedLinkedCaseRef = useRef(null);
  const member = props.data?.member;
  const deskScope = JSON.stringify([member?.id ?? null, member?.organizationId ?? null, member?.chapterId ?? null]);
  // The cases this reader has closed, for Back. A visit to Steward Home mounts the desk
  // anew, so they stand here; another reader or chapter starts with none.
  const closedCases = useMemo(() => ({ scope: deskScope, ids: new Set() }), [deskScope]);
  const stewardOpenId = useStewardOpenId();
  const latestOpenId = useRef(stewardOpenId);
  useLayoutEffect(() => { latestOpenId.current = stewardOpenId; }, [stewardOpenId]);
  // Back to the address of a case the person has closed since does not open it again,
  // also when another notice of this desk was opened in between, and from a page that
  // draws no desk, as Appointments.
  useEffect(() => {
    const wentBack = () => {
      const id = new URLSearchParams(window.location.search).get("case");
      if (id && closedCases.ids.has(id)) consumedLinkedCaseRef.current = `${latestOpenId.current}\u001f${id}`;
    };
    // Before the app reads the address and draws the desk for it.
    window.addEventListener("popstate", wentBack, true);
    return () => window.removeEventListener("popstate", wentBack, true);
  }, [closedCases]);
  const localIntakeScope = useCaseIntakeScope(JSON.stringify([deskScope, props.accessActor]), {
    standalone: !props.caseIntakeScope, api: props.api,
    isAccessCurrent: props.isIntakeChapterCurrent, blocked: Boolean(props.chapterTransition),
  });
  const { generation: intakeGeneration, isScopeCurrent: isIntakeScopeCurrent, retainedDraft: intakeDraft } = props.caseIntakeScope ?? localIntakeScope;
  // Only a successful Approve & open case can supply this link. Keep IDs
  // through desk navigation, never filing contents, dates or permissions.
  const receiptLinks = useRef(new Map());
  useLayoutEffect(() => { receiptLinks.current.clear(); }, [intakeGeneration]);
  const intakeHandoff = useCaseIntakeHandoff({
    api: props.api, workspace, section: "steward-caseload", generation: intakeGeneration, isScopeCurrent: isIntakeScopeCurrent,
  });
  if (props.chapterTransition) {
    return <div className={`screen cwk-screen${fern ? " cwk-screen--fern" : ""}`}>
      <PlaneHeader title={title || t("nav.casework")} chapterName={member?.chapterName} />
      <div className="cwk-plane">
        {props.chapterTransition === "error" ? (
          <div className="cwk-alert" role="alert">
            <p>{t("steward.chapterRefreshFailed")}</p>
            {props.onRetryChapter && <button className="cwk-btn cwk-btn--green" type="button" onClick={props.onRetryChapter}>{t("app.tryAgain")}</button>}
          </div>
        ) : <CoordinatorLoadingBody label={title ? t("steward.loadingPage", { page: title }) : t("steward.loading")} />}
      </div>
    </div>;
  }
  // This independently authorized reader must not wait for requests, forms,
  // messages and casework to load before a steward can publish weekly hours.
  if (workspace?.section === "steward-appointments") {
    return <div className="screen cwk-screen" data-fern-steward-tool={fern ? workspace.section : undefined}>
      <PlaneHeader title={title} chapterName={props.data?.member?.chapterName}><StewardHeaderActions t={t} onAssistant={props.onAssistant} onOpenTasks={props.onOpenTasks} /></PlaneHeader>
      <div className="cwk-plane"><StewardPanels><StewardAppointmentsPanel key={deskScope} api={props.api} onNotice={props.onNotice} chapterId={props.data?.member?.chapterId} /></StewardPanels></div>
    </div>;
  }
  const linkedTarget = new URLSearchParams(window.location.search);
  const threadLinked = linkedTarget.has("thread");
  const deskLinked = threadLinked || linkedTarget.has("case");
  const section = workspace?.section;
  const overviewOnly = section === "overview" && !deskLinked;
  // The focused caseload already carries the linked case and its details.
  // A conversation still needs the full desk, even on the caseload route.
  const useFocusedRead = section === "steward-caseload" ? !threadLinked : section === "steward-requests" && !deskLinked;
  const focusedSection = useFocusedRead ? section : null;
  // Keep the desk instance through queue navigation so an in-flight
  // broadcast keeps its operation key until its result is known, while
  // remounting the desk whenever member, organization or chapter changes.
  // Steward Home (overviewOnly) renders no member-row dialogs and retires
  // its summary via overviewVisit, so chapter changes keep the running
  // release-time stopwatch card mounted there.
  const deskKey = overviewOnly
    ? JSON.stringify(["overview", member?.id ?? null, member?.organizationId ?? null])
    : JSON.stringify(["desk", member?.id ?? null, member?.organizationId ?? null, member?.chapterId ?? null]);
  return <StewardDeskView
    key={deskKey}
    {...props}
    intakeHandoff={intakeHandoff}
    receiptLinks={receiptLinks}
    intakeGeneration={intakeGeneration}
    intakeDraft={intakeDraft}
    isIntakeScopeCurrent={isIntakeScopeCurrent}
    overviewOnly={overviewOnly}
    focusedSection={focusedSection}
    consumedLinkedThreadRef={consumedLinkedThreadRef}
    consumedLinkedCaseRef={consumedLinkedCaseRef}
    closedCases={closedCases}
  />;
}

// A
// queue whose filter, search or sort changed fades its new rows in once page
// one has settled (fetched, or the seed adopted again on the default filter),
// instead of a hard cut. The parity flips a/b only then, never on Load more
// or a quiet reload of the same filter, which restarts the fade in
// stewardQueueMotion.css; "" until the first change so a seeded list is still.
function useQueueRowsSwap(query) {
  const key = JSON.stringify(query.params ?? null);
  const [swap, setSwap] = useState(() => ({ key, rows: query.rows, parity: "" }));
  if (!query.firstPageLoading && swap.rows !== query.rows) {
    if (swap.key === key) setSwap({ ...swap, rows: query.rows });
    else setSwap({ key, rows: query.rows, parity: query.error ? swap.parity : swap.parity === "a" ? "b" : "a" });
  }
  return swap.parity;
}

function useStewardQueue(seed, fetcher, defaults, reload) {
  const query = usePagedQueue(seed, fetcher, defaults);
  // Older API doubles can only retry the full desk. Production queues own
  // their retry, including the current filter and its request generation.
  return fetcher ? query : { ...query, retry: reload };
}


const STEWARD_REQUEST_SECTIONS = new Set(["overview", "steward-requests"]);
// Desk moments use the steward's open chapter clock (their delivered
// unit clock inside that chapter), with the zone named, never fixed Eastern.
function useStewardZone(chapterId) {
  const zones = useGroupTimeZones()?.zones;
  const memberClock = zones?.memberClock;
  return memberClock && memberClock.chapterId === chapterId
    ? groupTimeZone(memberClock.timeZone) : zoneForGroup(zones, { chapterId });
}

function stewardMoment(value, lang, timeZone) {
  const text = formatGroupMoment(value, lang, timeZone);
  return text ? { dateTime: new Date(value).toISOString(), text } : null;
}

function StewardDeskView({ payProofClient = null, retaliationGuide = null, conversationItemsApi = null, onOpenNamedItem = null, practiceMessages = null, data, accessActor = null, onAssistant, api, onNotice, overviewOnly, focusedSection, consumedLinkedThreadRef, consumedLinkedCaseRef, closedCases, seniorityApi = null, onOpenTasks = null, onCreateTaskFromSource = null, onResolveSourceTask = null, renderConnectedActions = null, onOpenTask = null, canCreateMessageEvent = null, officerQa = null, learningContent = null, issueSignals = null, caseSignals = null, supportAlerts = null, homeLayoutApi = null, workplaceIssues = null, receiptLinks, intakeHandoff, intakeGeneration, intakeDraft, isIntakeScopeCurrent }) {
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const safeNotice = useCallback((message, action) => {
    if (mountedRef.current) onNotice?.(message, ...(action ? [action] : []));
  }, [onNotice]);
  const pageTitle = useWorkspaceTitle(null);
  const workspace = useWorkspace();
  // A task made from a workplace issue links back as
  // /m/steward?workplaceIssue=<id> (slice 1); that link opens the issue on its page.
  const linkedWorkplaceIssue = workspace?.section === "overview" ? new URLSearchParams(globalThis.location?.search ?? "").get("workplaceIssue") : null;
  useEffect(() => {
    if (linkedWorkplaceIssue && workspace) workspace.open(`/m/steward/workplace-issues?issue=${encodeURIComponent(linkedWorkplaceIssue)}`, "steward", true);
  }, [linkedWorkplaceIssue, workspace]);
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const fernTool = fern && workspace?.section !== "overview" ? workspace?.section : undefined;
  // The short column beside a long one stays in
  // view (Issue intelligence on the desk, the composer on Broadcasts).
  const signalsSideRef = useStickySideLayout(".issue-panel");
  const broadcastsSideRef = useStickySideLayout("#steward-broadcasts");
  // The hub can update cases through its own bulk workflow.
  const keepDashboard = workspace?.section !== "steward-casework-hub";
  const [chartsHost] = useState(() => (typeof document === "undefined" ? null : document.createElement("div")));
  const showCharts = Boolean(api.loadCaseDashboards && keepDashboard && chartsHost);
  const { prefill, promoteDraft, startIntake } = intakeHandoff;
  const { t, lang } = useLang();
  const [fullDeskOpened, setFullDeskOpened] = useState(!focusedSection);
  const readSection = fullDeskOpened ? null : focusedSection;
  useEffect(() => {
    if (!focusedSection) setFullDeskOpened(true);
  }, [focusedSection]);
  const caseloadOnly = readSection === "steward-caseload";
  const scope = JSON.stringify([data.member?.id, data.member?.organizationId, data.member?.chapterId]);
  const caseloadScope = caseloadOnly ? scope : null;
  // A stable loader can serve multiple chapters. Retire just the previous
  // Home summary, even on an A → B → A visit; keep the other cards mounted.
  const overviewVisit = useMemo(() => overviewOnly ? { scope } : null, [overviewOnly, scope]);
  // The practice API wrapper changes with language, but this reader's case
  // data does not. Keep the read tied to its own loader and scope.
  const loadCaseload = api.loadDesk;
  const caseloadReader = useMemo(() => ({ loadDesk: loadCaseload }), [loadCaseload]);
  const reader = caseloadOnly ? caseloadReader : api;
  const deskApi = useMemo(() => ({
    loadDesk: async () => {
      const options = readSection === "steward-requests" ? { requestsOnly: true }
        : caseloadOnly ? { caseloadOnly: true } : { overviewOnly };
      return { value: await reader.loadDesk(options), section: readSection, caseloadScope, overviewVisit };
    },
  }), [reader, overviewOnly, readSection, caseloadOnly, caseloadScope, overviewVisit]);
  // The overview reads no cases, so its answer says nothing about them.
  const endDesk = useRef(() => {});
  const access = useAccessEnd("desk:steward", DESK_FORMS, () => endDesk.current(), () => (overviewOnly ? undefined : load()));
  const { desk: loaded, error: deskError, stale: deskStale, refused: deskRefused, pending: deskPending, load, close: closeDesk } = useDesk(
    deskApi, "steward.deskLoadFailed", workspace?.section, undefined, { reloadOnLanguageChange: !caseloadOnly, keep: keepDeskCaseload,
      guard: overviewOnly ? null : access, endedIn: (answer) => answer.value?.caseloadEnded },
  );
  endDesk.current = overviewOnly ? () => {} : closeDesk;
  // A partial desk cannot present another page's queue or scope's cases.
  const desk = loaded?.section && (loaded.section !== focusedSection
    || (loaded.caseloadScope && loaded.caseloadScope !== scope)) ? null : loaded?.value;
  // A write that finishes after navigation refreshes the scope now visible,
  // fenced to this mounted desk instance so an unmounted desk never triggers
  // side effects for a newer scope.
  const latestLoad = useRef(load);
  latestLoad.current = load;
  const reload = useCallback(() => (mountedRef.current ? latestLoad.current() : Promise.resolve()), []);
  useKeptAgain("steward.broadcast", reload);
  const caseloadRetried = useRef(false);
  const caseloadSection = useRef(null);
  const [dashboardRevision, setDashboardRevision] = useState(0);
  const reloadCases = useCallback(() => {
    if (!mountedRef.current) return Promise.resolve();
    setDashboardRevision((revision) => revision + 1);
    return reload();
  }, [reload]);
  // The hub reads one chapter's casework records; without that backing the
  // page says so (APP-STEWARD-12).
  const caseworkHubReady = Boolean(api.loadCaseworkHub && data.member?.chapterId);
  // The request and profile counts belong to the overview and Member requests.
  // On the other desk pages they read as counts of the content on those pages.
  const requestFigures = !workspace || STEWARD_REQUEST_SECTIONS.has(workspace.section);
  // The same two pages lead with the open Steward alerts.
  const alerts = useOpenStewardAlerts(supportAlerts, requestFigures ? workspace?.section ?? "desk" : null);
  const [threadId, setRawThreadId] = useDeviceParityState("steward.threadId", null);
  const setThreadId = useCallback((next) => { if (mountedRef.current) setRawThreadId(next); }, [setRawThreadId]);
  // `?thread=<id>&message=<id>` names one exact message inside the thread. It is
  // a one-shot landing instruction for that thread's dialog, dropped when the
  // steward opens a thread by hand.
  const [landing, setLanding] = useState(null);
  // A thread the paged queue never loaded is hydrated exactly (api.loadSourceLanding)
  // under the steward's own scope: { threadId, thread, message }. `landingStatus`
  // is how that request stands: null | "loading" | "unavailable" | "failed".
  const [landed, setLanded] = useState(null);
  const [landingStatus, setLandingStatus] = useState(null);
  const landingRun = useRef(0);
  const landingTarget = useRef(null);
  const [formId, setRawFormId] = useDeviceParityState("steward.formId", null);
  const [caseId, setRawCaseId] = useDeviceParityState("steward.caseId", null);
  const [requestId, setRawRequestId] = useDeviceParityState("steward.requestId", null);
  const setFormId = useCallback((next) => { if (mountedRef.current) setRawFormId(next); }, [setRawFormId]);
  const setCaseId = useCallback((next) => { if (mountedRef.current) setRawCaseId(next); }, [setRawCaseId]);
  const setRequestId = useCallback((next) => { if (mountedRef.current) setRawRequestId(next); }, [setRawRequestId]);
  const [caseSelection, setCaseSelection] = useState([]);
  const [filingReadiness, setFilingReadiness] = useState({ formId: null, loading: false, status: null, error: "" });
  // The form just approved, or one opened from the Approved list, kept only while its window stays open. This is where the official
  // PDF is offered.
  const [approvedFiling, setApprovedFiling] = useState(null);
  // A case check answers only the window that asked for it. Opening,
  // closing or refusing a window retires the check that still runs for it.
  const receiptRun = useRef(0);
  const approvedItemRef = useRef(null);
  useLayoutEffect(() => { approvedItemRef.current = approvedFiling?.item ?? null; }, [approvedFiling]);
  const showApprovedFiling = (filing) => { receiptRun.current++; setApprovedFiling(filing); };
  // A SET of in-flight keys, not one key. A single string cannot describe two
  // actions at once: acknowledging request A and then closing request B
  // overwrote the first key, and whichever call settled first cleared it — so B's
  // button re-enabled while B was still in flight, and the double-fire this
  // guard exists to prevent was two clicks away.
  const [busyKeys, setBusyKeys] = useState(() => new Set());
  // The controls above stay focusable while their write runs, so
  // each write takes a synchronous lock before React commits its busy state.
  // A lock ends in the same finally that clears its busy key.
  const busyWriteRef = useRef(new Set());
  const [publishBusy, setPublishBusy] = useState(false);
  // REQ-UG-EVENT-AND-POLL-FOLLOW-UPS-20261001: a draft the steward loaded
  // into the composer is marked published once the broadcast goes out.
  const composerRef = useRef(null);
  const broadcastTitleLimitId = useId();
  const [broadcastTitleLength, setBroadcastTitleLength] = useState(0);
  const [activeDraftId, setActiveDraftId] = useState(null);
  // One operation key for the broadcast being written, from its first Publish
  // until it is confirmed posted; another signed-in person, a loaded
  // draft or leaving the Broadcasts page (BroadcastFormLifetime) starts a new one.
  const broadcastDraft = useRef(null);
  broadcastDraft.current ??= createNoticeDraft();
  // What the composer held without anybody typing (BroadcastFormLifetime).
  const broadcastBase = useRef("");
  // The composer's words: dropped once posted, asked about before a draft replaces them.
  const broadcastWords = useRef(/** @type {{forget:(posted:(kept:any)=>boolean)=>void,leave:(go:()=>unknown)=>void}|null} */ (null));
  // True from the moment a broadcast is sent until its answer is in, set
  // before the request so no render gap lets a departure through .
  const broadcastInFlight = useRef(false);
  // While it runs, leaving the Steward desk by a link, a desk switch or Back
  // waits (src/lib/navigationGuard.js), so the attempt's key and the page
  // that reports its outcome stay; closing the tab asks first.
  useEffect(() => {
    const hold = (event) => {
      if (!broadcastInFlight.current) return;
      event.preventDefault();
      safeNotice(t("steward.publishHold"));
    };
    const unload = (event) => {
      if (!broadcastInFlight.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("sg:before-navigate", hold);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("sg:before-navigate", hold);
      window.removeEventListener("beforeunload", unload);
    };
  }, [safeNotice, t]);
  const [publishConfirm, setPublishConfirm] = useState(null);
  // The reviewed decision guide sent with the next broadcast.
  const [broadcastGuide, setBroadcastGuide] = useState(null);
  // Bumped when a broadcast is posted or a saved draft is loaded: the attach
  // panel remounts, so unattached guide work never carries over.
  const [broadcastGuideEpoch, setBroadcastGuideEpoch] = useState(0);
  // After a lost answer the draft key may already have posted. A guided and
  // a plain post keep their receipts apart on the server, so until that key
  // ends, every try must send the same guide state as the try that was lost:
  // the guide is held, and a changed one is
  // refused before anything is sent.
  const [heldGuide, setHeldGuide] = useState(null);
  const heldGuideRef = useRef(null);
  heldGuideRef.current = heldGuide;
  // The language still owed after "publish now and write the other next",
  // tied to the broadcast just published. Loading a saved draft clears it,
  // and the confirmation lets the steward say the next broadcast is a
  // different announcement, so an unrelated draft never closes the pair.
  const [pairPending, setPairPending] = useState(null);
  const [draftsRevision, setDraftsRevision] = useState(0);
  // The prepared announcement in the composer is published or dismissed already.
  // What became of the prepared announcement that was in the composer.
  const [draftUsed, setDraftUsed] = useState(null);
  const leaveUsedDraft = (used) => { setActiveDraftId(null); setDraftUsed(used); };
  const [scanBusy, setScanBusy] = useState(false);
  const [scanReceipt, setScanReceipt] = useState(null);
  const scanBusyRef = useRef(false);
  const scanFormRef = useRef(null);
  const scanTokenRef = useRef(null);
  const cameraScannerRef = useRef(null);
  // The member event feed also carries explicit history. Door check-in must
  // offer only live/upcoming events; a completed event is useful context on
  // the calendar but is never a valid scan destination. The feed also carries
  // organization-wide and region-visible events of other chapters, but
  // scan_event_checkin only accepts an event in the steward's own chapter, so
  // the picker offers only those (as the phone's stewardCanScan does).
  const stewardChapterId = data.member?.chapterId || "";
  const stewardZone = useStewardZone(stewardChapterId || null);
  const upcomingCheckinEvents = useMemo(() => (stewardChapterId ? data.events || [] : [])
    .filter((event) => event.isPast !== true && event.chapterId === stewardChapterId), [data.events, stewardChapterId]);
  const eventNowMs = Date.now();
  const [emailIntakeStatus, setEmailIntakeStatus] = useState("pending");
  const [emailIntakeRead, setEmailIntakeRead] = useState(null);
  const emailIntakeGeneration = useRef(0);
  const refreshVisibleEmailIntakes = useRef(null);
  const currentIntake = emailIntakeRead?.api === api && emailIntakeRead.status === emailIntakeStatus ? emailIntakeRead : null;
  const emailIntakes = currentIntake?.rows ?? [];
  const emailIntakeLoading = Boolean(api.listEmailIntakes) && (!currentIntake || currentIntake.phase === "loading");
  // An empty array is a confirmed zero; null means this filter hasn't loaded.
  const emailIntakeRefreshing = emailIntakeLoading && currentIntake?.rows != null;
  const emailIntakeError = currentIntake?.phase === "error";
  const [emailIntakeFailures, setEmailIntakeFailures] = useState(() => new Map());
  const emailIntakeVisible = !workspace || workspace.section === "steward-email-intake";

  // Paged queues (UB-DESK-01): the desk load carries page one of each list
  // plus its keyset cursor and TRUE filtered total; the hooks own everything
  // after that. Old api doubles without the pager methods degrade to the
  // seeded page (the hook never fetches with a null fetcher).
  const requestSeed = useMemo(() => (desk ? { rows: desk.queue, cursor: desk.queueCursor ?? null, total: desk.queueTotal ?? desk.queue.length, error: desk.requestsUnavailable } : null), [desk]);
  const threadSeed = useMemo(() => (desk ? { rows: desk.threads, cursor: desk.threadsCursor ?? null, total: desk.threadsTotal ?? desk.threads.length, error: desk.threadsUnavailable } : null), [desk]);
  const formSeed = useMemo(() => (desk ? { rows: desk.formsInbox || [], cursor: desk.formsCursor ?? null, total: desk.formsTotal ?? (desk.formsInbox || []).length, error: desk.formsUnavailable } : null), [desk]);
  const broadcastSeed = useMemo(() => (desk ? { rows: desk.broadcasts, cursor: desk.broadcastsCursor ?? null, total: desk.broadcastsTotal ?? desk.broadcasts.length, error: desk.broadcastsUnavailable } : null), [desk]);
  const requestFetch = useCallback((opts) => api.loadRequests(opts), [api]);
  const threadFetch = useCallback((opts) => api.loadThreads(opts), [api]);
  // Whether this server can list approved forms: null until it answered. The choice "Approved" is shown only
  // when it can. A read that failed for another reason keeps the choice, and the list then says that it failed.
  const [approvedListed, setApprovedListed] = useState(null);
  const formFetch = useCallback(async (opts) => {
    if (opts.status !== "approved") return api.loadForms(opts);
    const page = await api.loadApprovedForms(opts);
    if (!page && mountedRef.current) setApprovedListed(false);
    return page ?? { rows: [], nextCursor: null, total: 0 };
  }, [api]);
  const approvedAsked = Boolean(api.loadApprovedForms) && Boolean(desk) && (!workspace || workspace.section === "steward-forms");
  useEffect(() => {
    if (!approvedAsked) return undefined;
    let current = true;
    api.loadApprovedForms({ limit: 1 }).then((page) => Boolean(page), () => true)
      .then((listed) => { if (current) setApprovedListed(listed); });
    return () => { current = false; };
  }, [api, approvedAsked]);
  const broadcastFetch = useCallback((opts) => api.loadBroadcasts(opts), [api]);
  const requestsQ = useStewardQueue(requestSeed, api.loadRequests ? requestFetch : null, REQUEST_DEFAULTS, reload);
  const requestCount = requestsQ.total ?? requestsQ.rows.length;
  const requestCountKey = requestsQ.params.status === "open"
    ? countKey("steward.requestsCountOpen", requestCount)
    : requestsQ.params.status === "closed"
      ? countKey("steward.requestsCountClosed", requestCount)
      : "steward.requestsCountAll";
  const threadsQ = useStewardQueue(threadSeed, api.loadThreads ? threadFetch : null, THREAD_DEFAULTS, reload);
  const threadsSwap = useQueueRowsSwap(threadsQ);
  // A hold placed or released from the open dialog is reflected on its list
  // row immediately; the next page fetch carries the server's own answer.
  const [holdOverrides, setHoldOverrides] = useState({});
  const threadRows = useMemo(
    () => threadsQ.rows.map((row) => demoConversationPreview(
      row.id in holdOverrides ? { ...row, legalHold: holdOverrides[row.id] } : row,
      practiceMessages?.get(row.id), t("inbox.demoMessageLabel"), (date) => shortDate(date, lang),
    )),
    [threadsQ.rows, holdOverrides, practiceMessages, lang, t],
  );
  const formsQ = useStewardQueue(formSeed, api.loadForms ? formFetch : null, FORM_DEFAULTS, reload);
  const broadcastsQ = useStewardQueue(broadcastSeed, api.loadBroadcasts ? broadcastFetch : null, BROADCAST_DEFAULTS, reload);
  // Describe the rows currently shown, never infer
  // a common author from an absent sender or from a previous page.
  const firstBroadcastSender = broadcastsQ.rows[0]?.sender;
  const commonBroadcastSender = !broadcastsQ.firstPageLoading && typeof firstBroadcastSender === "string"
    && firstBroadcastSender.trim() && broadcastsQ.rows.every((row) => row.sender === firstBroadcastSender)
    ? noticeSenderLabel(firstBroadcastSender, t) : null;
  const broadcastAudience = useBroadcastAudience(api.loadAudiences, !workspace || workspace.section === "steward-broadcasts", data.member?.chapterName);
  const manageable = useManageableNotices(api.listMine, broadcastsQ.params.filter === "retracted" ? NO_BROADCASTS : broadcastsQ.rows);
  const [recentReadCounts, setRecentReadCounts] = useState(() => new Map());
  const [readCountsError, setReadCountsError] = useState("");

  useEffect(() => {
    // The live loader and pager already include exact page-scoped counts.
    // Legacy or failed page counts alone need the newest-20 fallback.
    setReadCountsError("");
    if (!api.getBroadcastReadCounts || !broadcastsQ.rows.some((row) => !row.retracted && row.readCount == null)) return undefined;
    let cancelled = false;
    api.getBroadcastReadCounts()
      .then((rows) => {
        if (cancelled) return;
        setRecentReadCounts(new Map((Array.isArray(rows) ? rows : []).map((item) => [item.broadcastId, item.readCount])));
      })
      .catch((error) => {
        if (cancelled) return;
        setRecentReadCounts(new Map());
        setReadCountsError(error?.message || t("steward.readCountsUnavailable"));
      });
    return () => { cancelled = true; };
  }, [api, broadcastsQ.rows, t]);

  const loadEmailIntakes = useCallback(async () => {
    if (!api.listEmailIntakes) return;
    const generation = ++emailIntakeGeneration.current;
    const source = { api, status: emailIntakeStatus };
    setEmailIntakeRead((current) => ({
      ...source,
      phase: "loading",
      rows: current?.api === api && current.status === emailIntakeStatus ? current.rows : null,
    }));
    try {
      const rows = await withLoadDeadline(() => api.listEmailIntakes(emailIntakeStatus));
      if (!Array.isArray(rows)) throw new TypeError("Expected email intake rows");
      if (generation === emailIntakeGeneration.current) {
        setEmailIntakeRead({ ...source, phase: "ready", rows });
      }
    } catch {
      if (generation === emailIntakeGeneration.current) {
        setEmailIntakeRead((current) => ({ ...current, phase: "error" }));
      }
    }
  }, [api, emailIntakeStatus]);

  useEffect(() => {
    if (!emailIntakeVisible) return undefined;
    refreshVisibleEmailIntakes.current = loadEmailIntakes;
    void loadEmailIntakes();
    return () => {
      refreshVisibleEmailIntakes.current = null;
      emailIntakeGeneration.current += 1;
    };
  }, [loadEmailIntakes, emailIntakeVisible]);

  // One lock per intake row: every action on the row reads pending while any
  // of them runs, so a second action on the same row is refused too.
  function reviewEmailIntake(id, action) {
    return runBusyWrite(busyWriteRef, `email-${id}`, () => reviewEmailIntakeNow(id, action));
  }

  async function reviewEmailIntakeNow(id, action) {
    const key = `email-${id}-${action}`;
    setBusyKeys((current) => new Set(current).add(key));
    setEmailIntakeFailures((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    try {
      await api.reviewEmailIntake(id, action);
      if (!mountedRef.current) return;
      await refreshVisibleEmailIntakes.current?.();
      safeNotice(t("steward.emailIntakeUpdated"));
    } catch (error) {
      if (mountedRef.current) {
        setEmailIntakeFailures((current) => new Map(current).set(id, stewardWriteFailureKey(error, "steward.emailIntakeActionFailed")));
      }
    } finally {
      if (mountedRef.current) {
        setBusyKeys((current) => { const next = new Set(current); next.delete(key); return next; });
      }
    }
  }

  // Per-key, not global: the desk marks each triage/retract button pending by
  // its own id, so a second click on the SAME action must be a no-op while a
  // different one stays available. Each caller takes that key's lock
  // (runBusyWrite) before run commits the busy key.
  async function run(work, success, busyKey) {
    setBusyKeys((prev) => new Set(prev).add(busyKey));
    try {
      await work();
      if (!mountedRef.current) return;
      await reload();
      safeNotice(success);
    } catch (error) {
      if (!mountedRef.current) return;
      safeNotice(t(stewardWriteFailureKey(error, "steward.actionFailed")));
    } finally {
      if (mountedRef.current) {
        setBusyKeys((prev) => {
          const next = new Set(prev);
          next.delete(busyKey);
          return next;
        });
      }
    }
  }

  // One triage path for the row and the request detail: the same api call,
  // busy key and confirmation either way.
  // Closing a request and retracting a broadcast change what a member sees,
  // so each opens a confirmation first (APP-STEWARD-11, -14); acknowledging
  // a request stays one tap.
  const [confirmClose, setConfirmClose] = useState(null);
  const [confirmRetract, setConfirmRetract] = useState(null);
  function triageOrConfirm(item, action) {
    if (action === "close") { setConfirmClose(item); return undefined; }
    return triageRequest(item, action);
  }

  // The first message to the member of a request this Steward holds.
  // Answers null once it is stored, or the line that says why it is not.
  const keeperScope = useKeptScope();
  const requestVisit = useMemo(() => ({ scope, keeperScope }), [scope, keeperScope]);
  const currentVisit = useRef(requestVisit);
  useLayoutEffect(() => { currentVisit.current = requestVisit; }, [requestVisit]);
  async function messageRequest(requestId, body, operationId) {
    let result;
    try {
      result = await api.messageRequest(requestId, body, operationId);
    } catch (error) {
      // No answer: the message may have arrived, so it is never called unsent.
      if (isUnansweredWrite(error) || !isConfirmedRefusal(error)) return "steward.requestMessageUnconfirmed";
      if (error?.details === "steward_request_message_unavailable") return "steward.requestMessageRefused";
      return stewardWriteFailureKey(error, "steward.requestMessageFailed");
    }
    // A practice send says so itself and stored nothing.
    if (!result?.practice && currentVisit.current === requestVisit && selectionRef.current.requestId === requestId) {
      safeNotice(t("steward.requestMessageSent"));
      // The new conversation belongs in the desk's own list. The message is
      // stored whatever this read does.
      if (mountedRef.current) void reload();
    }
    return null;
  }

  function triageRequest(item, action) {
    const closing = action === "close";
    const busyKey = `${closing ? "close" : "ack"}-${item.id}`;
    return runBusyWrite(busyWriteRef, busyKey, async () => {
      setBusyKeys((prev) => new Set(prev).add(busyKey));
      try {
        await api.triage(item.id, action);
        if (!mountedRef.current) return;
        // A closed row can leave the Open filter on reload. Dismiss its detail
        // after the confirmed write so the cached row cannot offer stale actions.
        if (closing) {
          clearOpenRequestRef.current?.(item.id);
          setRequestId((current) => current === item.id ? null : current);
        }
        await reload();
        safeNotice(t(closing ? "steward.requestClosed" : "steward.requestAcknowledged"));
      } catch (error) {
        if (!mountedRef.current) return;
        if (isDialogAccessRefusal(error)) {
          clearOpenRequestRef.current?.(item.id);
          setConfirmClose((current) => current?.id === item.id ? null : current);
          setRequestId((current) => current === item.id ? null : current);
          void reload();
          safeNotice(t(dialogAccessRefusalKey(error)));
        } else {
          safeNotice(t(stewardWriteFailureKey(error, "steward.actionFailed")));
        }
      } finally {
        if (mountedRef.current) {
          setBusyKeys((prev) => {
            const next = new Set(prev);
            next.delete(busyKey);
            return next;
          });
        }
      }
    });
  }

  // Submitting the composer only opens the confirmation; the broadcast goes
  // out from there once the steward has stated the bilingual step
  // (BroadcastPublishConfirm, APP-STEWARD-11).
  function requestPublish(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const title = String(formData.get("title") || "").trim();
    const body = String(formData.get("body") || "").trim();
    const locale = formData.get("locale") === "es" ? "es" : "en";
    if (!title || !body || publishBusy) return;
    setPublishConfirm({ form, title, body, locale, guide: api.supportsGuides ? broadcastGuide : null, pairedTitle: pairPending?.locale === locale ? pairPending.title : null });
  }

  function publish(followUp, completedPair = false) {
    return runBusyWrite(busyWriteRef, "publish", () => publishNow(followUp, completedPair));
  }

  async function publishNow(followUp, completedPair) {
    const pending = publishConfirm;
    if (!pending) return;
    const { form, title, body, locale, guide } = pending;
    broadcastInFlight.current = true;
    setPublishBusy(true);
    const words = broadcastWords.current;
    try {
      const leave = (used) => {
        if (!mountedRef.current) return;
        setPublishConfirm(null);
        leaveUsedDraft(used);
        setDraftsRevision((value) => value + 1);
      };
      let used;
      try { used = await preparedAnnouncementUsed(api, activeDraftId); } catch { // swallow-ok: said here, and nothing is published
        if (mountedRef.current) { setPublishConfirm(null); safeNotice(t("steward.draftUnchecked")); }
        return;
      }
      if (used) { leave(used); return; }
      setDraftUsed(null);
      const operationKey = broadcastDraft.current.start(data?.member?.id ?? null);
      const held = heldGuideRef.current;
      if (held && held.key === operationKey && JSON.stringify(held.guide ?? null) !== JSON.stringify(guide ?? null)) {
        setPublishConfirm(null);
        safeNotice(t("decisionGuide.heldAfterLostAnswer"));
        return;
      }
      // A guide is a sixth argument only when one is attached.
      let sent;
      try {
        sent = await (activeDraftId ? api.publish(title, body, locale, undefined, operationKey, guide ?? null, activeDraftId)
          : guide ? api.publish(title, body, locale, undefined, operationKey, guide) : api.publish(title, body, locale, undefined, operationKey));
      } catch (error) {
        // Any try the server did not clearly answer may have posted: no
        // error code and no 4xx status, the officer desk's rule.
        // A clear refusal stored nothing.
        if (!guideTryAnswered(error) && broadcastDraft.current.held() === operationKey) {
          setHeldGuide({ key: operationKey, guide: guide ?? null });
          setBroadcastGuide(guide ?? null);
        }
        throw error;
      }
      if (refusedAsUsed(sent)) { leave(sent.draft); return; }
      broadcastDraft.current.confirm();
      setHeldGuide(null);
      // Posted after the steward left for another page: nothing to bring back.
      words?.forget((kept) => kept.title.trim() === title && kept.body.trim() === body && kept.locale === locale);
      // Also when the page was left meanwhile, or the draft could be used again.
      // The database marks it while it publishes; `sent.draft` says so.
      const resolved = activeDraftId && api.resolveDraft ? Promise.resolve(sent?.draft ?? api.resolveDraft(activeDraftId, "published")).catch(() => null) : null;
      if (!mountedRef.current) return;
      if (resolved) {
        await resolved;
        if (!mountedRef.current) return;
        setActiveDraftId(null);
        setDraftsRevision((value) => value + 1);
      }
      setPublishConfirm(null);
      await reload();
      if (!mountedRef.current) return;
      form.reset();
      broadcastBase.current = "";
      setBroadcastGuide((current) => (current === guide ? null : current));
      setBroadcastGuideEpoch((value) => value + 1);
      // A new "write the other next" owes a fresh pair; a completed pair owes
      // nothing; a different announcement leaves the owed pair as it was.
      setPairPending((current) => followUp ? { locale: otherBroadcastLocale(locale), title } : completedPair ? null : current);
      if (completedPair) {
        safeNotice(t("broadcastConfirm.pairDone"));
      } else if (followUp) {
        // The other language is next: the composer switches to it and keeps
        // the published text beside the steward to translate from.
        form.elements.locale.value = otherBroadcastLocale(locale);
        form.elements.title.value = title;
        form.elements.body.value = body;
        broadcastBase.current = JSON.stringify([title, body]);
        form.elements.title.focus();
        safeNotice(t("broadcastConfirm.writeOther", { other: t(broadcastLanguageKey(otherBroadcastLocale(locale))) }));
      } else {
        safeNotice(t("steward.published"));
      }
      if (form === composerRef.current) setBroadcastTitleLength(form.elements.title.value.length);
    } catch (error) {
      if (noticeKeyReused(error)) {
        // This draft's first version is already posted; the server refused the
        // edited one. Mark that draft published (a 22023 refusal means it
        // already is), then clear the link so the next Publish sends the edit
        // as a new notice instead of hitting the already-used draft guard.
        broadcastDraft.current.cancel();
        if (activeDraftId && api.resolveDraft) {
          try { await api.resolveDraft(activeDraftId, "published"); } catch { /* swallow-ok: the post is confirmed even if draft cleanup fails. */ }
        }
        if (!mountedRef.current) return;
        setActiveDraftId(null);
        setDraftsRevision((value) => value + 1);
        setHeldGuide(null);
        setPublishConfirm(null);
        safeNotice(t("notices.firstVersionPosted"));
        void reload();
        return;
      }
      if (!mountedRef.current) return;
      const limit = error?.code === "54000"
        ? /(?:^|: )broadcast limit reached: (\d+) per steward per day$/u.exec(error.cause?.message ?? error.message)?.[1]
        : null;
      if (error?.code === "decision_guide_invalid") safeNotice(t("decisionGuide.invalidSend"));
      else if (error?.code === "notice_audience_unavailable") safeNotice(t("notices.audienceUnavailable"));
      else if (limit) safeNotice(t("steward.publishLimit", { limit: formatCount(Number(limit), lang) }));
      // A lost answer is not a refusal: the notice may be posted. Say so, and
      // that publishing again is safe: every try carries the draft's key.
      else if (broadcastAnswerLost(error)) safeNotice(t("steward.publishUnconfirmed"));
      else safeNotice(t(stewardWriteFailureKey(error, "steward.publishFailed")));
    } finally {
      broadcastInFlight.current = false;
      if (mountedRef.current) setPublishBusy(false);
    }
  }

  // Scanner: redeem a worker's short-lived check-in code. The receipt says who
  // was checked in, beside the scanner, and never a points total.
  async function redeemCheckin(eventId, token, form) {
    if (!eventId || !token || scanBusyRef.current) return;
    scanBusyRef.current = true;
    setScanBusy(true);
    setScanReceipt(null);
    // Use the submitted event even if the picker changes before the reply.
    const eventTitle = upcomingCheckinEvents.find((item) => item.id === eventId)?.title;
    const prefix = eventTitle ? `${eventTitle} — ` : "";
    try {
      const result = await api.scan(eventId, token);
      // UB-EVT-05, finding 1: lead with WHO. Only a name can surface a code
      // redeemed against the wrong person, which is the one error a committee
      // member at a door needs to catch while the person is still standing
      // there. The name is only omitted when the server genuinely has none.
      const name = typeof result?.memberName === "string" ? result.memberName.trim() : "";
      const statusPart = result?.alreadyCheckedIn ? t("steward.scanAlready") : t("steward.scanCheckedIn");
      setScanReceipt({ role: "status", message: prefix + (name ? `${name} — ${statusPart}` : statusPart) });
      form?.reset();
    } catch (error) {
      setScanReceipt({ role: "alert", message: prefix + rpcErrorTextStrict(t, error, t("steward.scanFailed")) });
    } finally {
      scanBusyRef.current = false;
      setScanBusy(false);
    }
  }

  async function scan(event) {
    event.preventDefault();
    cameraScannerRef.current?.stop();
    const form = event.currentTarget;
    const formData = new FormData(form);
    await redeemCheckin(
      String(formData.get("eventId") || ""),
      String(formData.get("token") || "").trim(),
      form,
    );
  }

  async function scanCameraCode(token) {
    const form = scanFormRef.current;
    if (!form) return;
    if (scanTokenRef.current) scanTokenRef.current.value = token;
    await redeemCheckin(String(new FormData(form).get("eventId") || ""), token, form);
  }

  // Open dialogs survive their row leaving the loaded window:
  // replying under the "Awaiting reply" filter, or a filter change mid-review,
  // must not unmount the dialog under the steward. When a fresh default-filter
  // desk reload (or unfiltered queue refresh) omits the row, the cached row is
  // dropped and the dialog closes so revoked access never leaves stale actions
  // on screen.
  const requestsSeedAuthoritative = Boolean(desk && !overviewOnly && loaded?.section !== "steward-caseload" && requestSeed && !requestSeed.error);
  const fullQueuesSeedAuthoritative = Boolean(desk && !overviewOnly && !loaded?.section);
  const formsSeedAuthoritative = Boolean(fullQueuesSeedAuthoritative && formSeed && !formSeed.error);
  const threadsSeedAuthoritative = Boolean(fullQueuesSeedAuthoritative && threadSeed && !threadSeed.error);
  const broadcastsSeedAuthoritative = Boolean(fullQueuesSeedAuthoritative && broadcastSeed && !broadcastSeed.error);

  // Tooling ledger 279 (2): a review that closes on an approval, a return or a
  // refusal hands focus back to its inbox row, and the re-read after it can
  // drop that row (approved, moved to another page or filter). Focus would
  // then fall to the page, so once the inbox rows next change without the
  // row, and nothing else has taken focus, it moves to the forms inbox.
  const formsInboxRef = useRef(null);
  const formsRowsRef = useRef(formsQ.rows);
  formsRowsRef.current = formsQ.rows;
  const closedReviewRef = useRef(null);
  // BUG-UG-FORMS-REVIEW-LATE-REPLY-CLOSES-ANOTHER-MEMBERS-REVIEW-20261119
  //: the review dialog can be closed while its action runs, so the
  // steward may have another member's form open when the reply lands. A reply
  // closes only the review it came from; the one open now keeps its note.
  const formIdRef = useRef(formId);
  formIdRef.current = formId;
  const closeReview = useCallback((id) => {
    if (formIdRef.current !== id) return;
    closedReviewRef.current = { id, rows: formsRowsRef.current };
    setFormId(null);
  }, [setFormId]);
  // A review sent after its page was left: the inbox is read again, and a
  // window reopened on that form closes, since the form has left the inbox.
  useKeptAgain("form:", ({ name, stored }) => { if (stored) closeReview(name.split(":")[1]); return reload(); });

  const onRequestOmitted = useCallback((id) => {
    if (!mountedRef.current) return;
    setConfirmClose((current) => current?.id === id ? null : current);
    setRequestId((current) => current === id ? null : current);
    safeNotice(t("steward.dialogAccessUnavailable"));
  }, [safeNotice, setRequestId, t]);
  const onFormOmitted = useCallback((id) => {
    if (!mountedRef.current) return;
    closeReview(id);
    safeNotice(t("steward.dialogAccessUnavailable"));
  }, [closeReview, safeNotice, t]);
  const onThreadOmitted = useCallback((id) => {
    if (!mountedRef.current) return;
    setLanded((current) => current?.threadId === id ? null : current);
    setLanding((current) => current?.threadId === id ? null : current);
    setThreadId((current) => current === id ? null : current);
    safeNotice(t("steward.dialogAccessUnavailable"));
  }, [safeNotice, setThreadId, t]);

  const revalidateRequest = useCallback(
    (targetId, startCursor, cachedRow) => findRowAcrossPages({
      id: targetId,
      fetcher: api.loadRequests ? requestFetch : null,
      defaults: REQUEST_DEFAULTS,
      startCursor,
      searchHint: cachedRow?.memberName,
    }),
    [api.loadRequests, requestFetch],
  );
  const revalidateForm = useCallback(
    (targetId, startCursor, cachedRow) => findRowAcrossPages({
      id: targetId,
      fetcher: api.loadForms ? formFetch : null,
      defaults: FORM_DEFAULTS,
      startCursor,
      searchHint: cachedRow?.memberName,
    }),
    [api.loadForms, formFetch],
  );
  const revalidateThread = useCallback(async (targetId, startCursor, cachedRow) => {
    if (api.loadSourceLanding) {
      const result = await api.loadSourceLanding({ conversationId: targetId, messageId: null });
      return result?.thread ? { found: true, row: result.thread } : { found: false, row: null };
    }
    return findRowAcrossPages({
      id: targetId,
      fetcher: api.loadThreads ? threadFetch : null,
      defaults: THREAD_DEFAULTS,
      startCursor,
      searchHint: cachedRow?.memberName,
    });
  }, [api, threadFetch]);
  const revalidateActiveBroadcast = useCallback(
    (targetId, startCursor, cachedRow) => findRowAcrossPages({
      id: targetId,
      fetcher: api.loadBroadcasts ? broadcastFetch : null,
      defaults: BROADCAST_DEFAULTS,
      startCursor,
      matchRow: (row) => row.id === targetId && !row.retracted,
      searchHint: cachedRow?.title,
    }),
    [api.loadBroadcasts, broadcastFetch],
  );

  const requestCache = useOpenRowCache({
    id: requestId,
    query: requestsQ,
    seed: requestSeed,
    seedAuthoritative: requestsSeedAuthoritative,
    isUnfiltered: requestsQ.params.status === "all" && requestsQ.params.search.trim() === "",
    mountedRef,
    revalidate: revalidateRequest,
    onOmitted: onRequestOmitted,
  });
  const clearOpenRequestRef = useRef(null);
  clearOpenRequestRef.current = requestCache.clear;
  const formCache = useOpenRowCache({
    id: formId,
    query: formsQ,
    seed: formSeed,
    seedAuthoritative: formsSeedAuthoritative,
    isUnfiltered: formsQ.params.status === "all" && formsQ.params.search.trim() === "",
    mountedRef,
    revalidate: revalidateForm,
    onOmitted: onFormOmitted,
  });
  const threadCache = useOpenRowCache({
    id: threadId,
    query: threadsQ,
    seed: threadSeed,
    seedAuthoritative: threadsSeedAuthoritative,
    isUnfiltered: threadsQ.params.filter === "all" && threadsQ.params.search.trim() === "",
    mountedRef,
    revalidate: revalidateThread,
    onOmitted: onThreadOmitted,
  });

  const clearFormCache = formCache.clear;
  const clearThreadCache = threadCache.clear;

  // Confirmation dialogs that cache a row use the same omission + partial-page
  // revalidation guard so they hide while checking and clear on revocation.
  const clearConfirmClose = useCallback(() => { if (mountedRef.current) setConfirmClose(null); }, []);
  const clearConfirmRetract = useCallback(() => { if (mountedRef.current) setConfirmRetract(null); }, []);
  const confirmCloseCache = useOpenRowCache({
    id: confirmClose?.id ?? null,
    query: requestsQ,
    seed: requestSeed,
    seedAuthoritative: requestsSeedAuthoritative,
    isUnfiltered: requestsQ.params.status === "all" && requestsQ.params.search.trim() === "",
    mountedRef,
    revalidate: revalidateRequest,
    onOmitted: clearConfirmClose,
  });
  const matchActiveBroadcast = useCallback((row, targetId) => row.id === targetId && !row.retracted, []);
  const confirmRetractCache = useOpenRowCache({
    id: confirmRetract?.id ?? null,
    query: broadcastsQ,
    seed: broadcastSeed,
    seedAuthoritative: broadcastsSeedAuthoritative,
    isUnfiltered: broadcastsQ.params.filter === "all" && broadcastsQ.params.search.trim() === "",
    mountedRef,
    matchRow: matchActiveBroadcast,
    revalidate: revalidateActiveBroadcast,
    onOmitted: clearConfirmRetract,
  });

  const revokeThread = useCallback((id, error) => {
    if (!mountedRef.current) return;
    clearThreadCache(id);
    setLanded((current) => current?.threadId === id ? null : current);
    setLanding((current) => current?.threadId === id ? null : current);
    setThreadId((current) => current === id ? null : current);
    void reload();
    safeNotice(t(dialogAccessRefusalKey(error)));
  }, [clearThreadCache, reload, safeNotice, setThreadId, t]);

  const openRequest = requestCache.row;
  // Keep the request selected and revalidated while its own chat is open.
  // This read never populates the inbox cache or disables its omission guard.
  const [requestChat, setRequestChat] = useState(null);
  const chatKey = openRequest?.heldByMe && openRequest.status === "acknowledged" && openRequest.conversationId
    && !requestCache.verifying && !requestCache.verifyError && !threadId && !caseId && !formId
    ? JSON.stringify([scope, workspace?.section, openRequest.id, openRequest.conversationId]) : null;
  const selectedChat = chatKey && requestChat?.key === chatKey ? requestChat : null;
  useLayoutEffect(() => {
    if (requestChat && !selectedChat) setRequestChat(null);
  }, [requestChat, selectedChat]);

  async function openRequestChat(conversationId) {
    if (!chatKey || conversationId !== openRequest.conversationId) return;
    const pending = { key: chatKey, status: "loading" };
    setRequestChat(pending);
    let next;
    try {
      const result = await api.loadSourceLanding({ conversationId, messageId: null });
      next = result?.thread?.id === conversationId ? { key: chatKey, thread: result.thread }
        : { key: chatKey, status: "unavailable" };
    } catch (error) {
      next = { key: chatKey, status: isPermissionRefusal(error) || isSourceGone(error) ? "unavailable" : "failed" };
    }
    if (mountedRef.current) setRequestChat((current) => current === pending ? next : current);
  }
  const thread = selectedChat?.thread ?? (threadCache.omitted
    ? null
    : (threadCache.row ?? (landed?.threadId === threadId ? landed.thread : null)));
  useEffect(() => {
    const closed = closedReviewRef.current;
    if (!closed) return;
    if (formId) { closedReviewRef.current = null; return; }
    // A desk re-read that failed keeps the old rows, so
    // the move would wait for some later, unrelated change; it is dropped
    // instead. a review note: not when the forms queue itself fails, which empties
    // its rows at once; focus then goes to the inbox, which shows the error
    // and its Try again.
    if (deskError) { closedReviewRef.current = null; return; }
    if (formsQ.loading || formsQ.rows === closed.rows) return;
    closedReviewRef.current = null;
    if (formsQ.rows.some((item) => item.id === closed.id)) return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) formsInboxRef.current?.focus();
  }, [formsQ.rows, formsQ.loading, deskError, formId]);
  // The approved form has left the inbox, so the row that opened its window is
  // gone when the window closes: focus goes to the inbox, not to the page.
  // It also closes with its page: a link in a notice can lead elsewhere.
  useEffect(() => () => setApprovedFiling(null), [workspace?.section, intakeGeneration]);
  const approvedOpenRef = useRef(false);
  useEffect(() => {
    const wasOpen = approvedOpenRef.current;
    approvedOpenRef.current = Boolean(approvedFiling);
    if (!wasOpen || approvedFiling) return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) formsInboxRef.current?.focus();
  }, [approvedFiling]);
  const formsInbox = formsQ.rows;
  const approvedShown = formsQ.params.status === "approved";
  const setFormParams = formsQ.setParams;
  useEffect(() => {
    if (approvedListed === false && approvedShown) setFormParams((prev) => ({ ...prev, status: "all" }));
  }, [approvedListed, approvedShown, setFormParams]);
  // An approved line carries no answers, so it never replaces the open review. The review keeps the row it was opened with.
  const reviewHeldRef = useRef(null);
  const reviewRow = formCache.row;
  if (reviewRow?.status !== "approved") reviewHeldRef.current = reviewRow;
  const reviewForm = reviewRow?.status === "approved" ? reviewHeldRef.current : reviewRow;
  const loadedCaseload = useMemo(() => withMemberWords(desk?.caseload || [], t), [desk?.caseload, t]);
  const caseload = loadedCaseload;
  // REQ-UG-STEWARD-ATTENTION-TREND-20261001: one attention read feeds the
  // overview panel and the caseload badges; the previous visit's count lives
  // on this device only.
  const attention = useStewardAttention(caseSignals, "steward");
  const attentionVisit = useAttentionVisit(attention, {
    userId: data.member?.id || null,
    organizationId: data.member?.organizationId || null,
    hat: "steward",
  });
  // / retired the plane's own active/resolved chip: the shared
  // CaseList owns the status facet now, so the caseload in hand IS the
  // filtered set and there is no separate derivation to prune against.
  // The list reports the ids its current page paints, so select-all-visible
  // still means the rows on screen.
  const caseloadIds = useMemo(() => caseload.map((row) => row.id), [caseload]);
  useEffect(() => { setCaseSelection((current) => pruneSelection(current, caseloadIds)); }, [caseloadIds]);
  const [visibleCaseloadIds, setVisibleCaseloadIds] = useState([]);
  // The action bar stays after the last case has left the caseload: it still says what
  // became of the last action. A desk that never had a case loads no bar.
  const [hadCases, setHadCases] = useState(false);
  if (!hadCases && caseload.length > 0) setHadCases(true);
  // Facet names only, for the export receipt.
  const [caseloadFilterKeys, setCaseloadFilterKeys] = useState([]);
  // Board keeps the desk but unmounts the bar. Retire the write on access loss.
  const statusAccess = useBusyScope(!deskRefused && typeof api?.bulkUpdateCases === "function" ? intakeGeneration : null);
  // Macros are a coordinator tool: casework_apply_macro demands a coordinator,
  // admin or vp role on the organization, and the editor lives on the
  // coordinator plane. Wiring them here would paint a Macros button for every
  // steward that answers a raw 42501 on the first click, so the steward desk
  // gets the bar without them. A steward who also wears the coordinator hat
  // applies macros from the coordinator queue.
  const caseBulkApi = useMemo(() => ({
    bulkUpdateCases: api?.bulkUpdateCases,
    assignCase: api?.assignCase,
    addCaseNote: api?.addCaseNote,
    loadCaseHistory: api?.loadCaseHistory,
    loadAssignmentCandidates: api?.loadAssignmentCandidates,
    recordCaseExport: api?.recordCaseExport,
  }), [api]);
  // Same rule for the casework hub's two coordinator controls: a steward who
  // also holds a coordinator/advisor/admin/vp hat keeps them, everyone else
  // gets a hub without the methods, so the panel renders neither control.
  // A roles read that failed leaves data.roles empty and closes them too.
  const caseworkOversight = (data?.roles || []).some((role) => CASEWORK_OVERSIGHT_ROLES.includes(role));
  const caseworkHubApi = useMemo(() => caseworkOversight
    ? api
    : Object.fromEntries(Object.entries(api || {}).filter(([name]) => !CASEWORK_OVERSIGHT_METHODS.includes(name))), [api, caseworkOversight]);
  const activeCase = caseload.find((item) => item.id === caseId);
  useEffect(() => {
    if (caseId && desk && !overviewOnly && !desk.caseloadUnavailable && !activeCase) {
      setCaseId(null);
    }
  }, [caseId, desk, overviewOnly, activeCase, setCaseId]);
  const recordCaseAccess = useCallback(async (item) => {
    if (!api.recordAccess || !accessActor || !item?.subjectUserId) return false;
    try {
      const recorded = await api.recordAccess(accessActor, {
        subjectUserId: item.subjectUserId,
        action: "viewed_case",
        entityType: "case",
        entityId: item.id,
      });
      // The RPC adapter wraps the audit acknowledgement; direct adapters return it as-is.
      return recorded?.ok === true && (!("value" in recorded) || recorded.value?.ok === true);
    } catch {
      return false; // Neither the receipt nor the desk may open after an unconfirmed audit.
    }
  }, [accessActor, api]);
  const openCase = useCallback(async (item) => {
    // Only the ordinary desk can open synchronously without an audit adapter.
    if (!api.recordAccess || await recordCaseAccess(item)) setCaseId(item.id);
    else safeNotice(t("accessHistory.recordFailed"));
  }, [api.recordAccess, recordCaseAccess, safeNotice, setCaseId, t]);
  // The overview uses the full caseload route to resolve a signal's case.
  // On the full desk, only a loaded row can use the audited open path.
  const caseUnavailableReason = (id) => {
    if (desk?.caseloadUnavailable) return t("steward.caseloadUnavailable");
    return caseloadIds.includes(id) ? null : t("caseSignals.caseNotLoaded");
  };
  const openSignalCase = useCallback((id) => {
    const item = caseload.find((row) => row.id === id);
    if (item) void openCase(item);
    else if (overviewOnly && workspace) workspace.open(`/m/steward/caseload?case=${encodeURIComponent(id)}`);
  }, [caseload, openCase, overviewOnly, workspace]);
  // A case taken over opens from the caseload each time it is asked for;
  // a link is used only while the caseload does not hold it yet.
  const openHandedCase = useCallback((id) => {
    const item = caseload.find((row) => row.id === id);
    if (item) void openCase(item);
    else if (workspace) workspace.open(`/m/steward/caseload?case=${encodeURIComponent(id)}`);
  }, [caseload, openCase, workspace]);
  // A handoff notice opens this page, also when it is the page already shown:
  // the offers and the caseload are read again, as after any reread of the desk.
  const caseloadOpenIntent = useNotificationOpened("/m/steward/caseload");
  const handoffRefresh = useMemo(() => ({ desk, caseloadOpenIntent }), [desk, caseloadOpenIntent]);
  const readIntent = useRef(caseloadOpenIntent);
  useEffect(() => {
    if (readIntent.current === caseloadOpenIntent) return;
    readIntent.current = caseloadOpenIntent;
    if (caseloadOpenIntent) void reloadCases();
  }, [caseloadOpenIntent, reloadCases]);
  // What the steward has open right now, readable from an async answer: a thread,
  // case, form or request opened by hand while a hydration was in flight supersedes it.
  const selectionRef = useRef({});
  selectionRef.current = { threadId, caseId, formId, requestId };
  useEffect(() => () => { landingRun.current += 1; }, []);
  const hydrateThread = useCallback((target, messageId) => {
    landingTarget.current = { threadId: target, messageId };
    const run = ++landingRun.current;
    setLandingStatus("loading");
    api.loadSourceLanding({ conversationId: target, messageId: messageId ?? null }).then((result) => {
      if (run !== landingRun.current) return;
      const open = selectionRef.current;
      if (open.threadId || open.caseId || open.formId || open.requestId) {
        setLandingStatus(null);
        return;
      }
      if (!result?.thread) {
        setLandingStatus("unavailable");
        return;
      }
      setLanded({ threadId: target, thread: result.thread, message: result.message ?? null });
      setLandingStatus(null);
      setThreadId(target);
      if (messageId) setLanding({ threadId: target, messageId });
    }).catch((error) => {
      if (run !== landingRun.current) return;
      setLandingStatus(isPermissionRefusal(error) || isSourceGone(error) ? "unavailable" : "failed");
    });
  }, [api, setThreadId]);
  // Hydrated rows are private content fetched for one steward. When the signed-in
  // steward changes, whatever is in flight is void and nothing hydrated for the
  // previous reader may be shown to the next.
  const readerId = data.member?.id ?? null;
  const readerRef = useRef(readerId);
  useEffect(() => {
    if (readerRef.current === readerId) return;
    readerRef.current = readerId;
    landingRun.current += 1;
    setLanded(null);
    setLanding(null);
    setLandingStatus(null);
  }, [readerId]);
  const dismissLanding = useCallback(() => {
    landingRun.current += 1;
    setLandingStatus(null);
    setLanding(null);
  }, []);
  const retryLanding = useCallback(() => {
    const target = landingTarget.current;
    if (target) hydrateThread(target.threadId, target.messageId);
  }, [hydrateThread]);
  // Queues share a mounted desk. Retire the old selection and outstanding
  // landing only on a committed move, before processing a new thread link.
  const threadSection = useRef(workspace?.section);
  useLayoutEffect(() => {
    if (threadSection.current === workspace?.section) return;
    threadSection.current = workspace?.section;
    dismissLanding();
    setThreadId(null);
    consumedLinkedThreadRef.current = null;
  }, [workspace?.section, dismissLanding, setThreadId, consumedLinkedThreadRef]);
  // Applied when the desk mounts, and again when the address changes underneath it:
  // the app's navigate() does not remount a view that is already on screen.
  const routeSearch = typeof window === "undefined" ? "" : window.location.search;
  // A second notice for the same conversation changes no address, so the link
  // effect would see the key it already consumed. Each opening carries a new id.
  const stewardOpenId = useStewardOpenId();
  const linkedCaseTarget = new URLSearchParams(routeSearch).get("case");
  // The same for a case: two notices about it name the same address.
  const linkedCaseKey = linkedCaseTarget ? `${stewardOpenId}\u001f${linkedCaseTarget}` : null;
  // Which cases the person has closed; StewardView goes by it on Back.
  const shownCase = useRef(null);
  useEffect(() => {
    if (caseId) closedCases.ids.delete(caseId); else if (shownCase.current) closedCases.ids.add(shownCase.current);
    shownCase.current = caseId;
  }, [caseId, closedCases]);
  const linkedCaseReason = linkedCaseTarget && consumedLinkedCaseRef.current !== linkedCaseKey
    && desk && !deskPending && !deskError && !overviewOnly
    ? caseUnavailableReason(linkedCaseTarget) : null;
  useEffect(() => {
    let params;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const linkedThread = params.get("thread");
    const linkedMessage = params.get("message");
    const linkedCase = params.get("case");
    // One instruction per opening, thread and message. A later notice for the
    // same conversation changes no address, so its opening id is what makes the
    // same link apply again.
    const linkedThreadKey = linkedThread ? `${stewardOpenId}\u001f${linkedThread}\u001f${linkedMessage || ""}` : null;
    if (linkedThreadKey && consumedLinkedThreadRef.current !== linkedThreadKey) {
      if (threadsQ.rows.some((item) => item.id === linkedThread)) {
        consumedLinkedThreadRef.current = linkedThreadKey;
        dismissLanding();
        setThreadId(linkedThread);
        if (linkedMessage) setLanding({ threadId: linkedThread, messageId: linkedMessage });
      } else if (api.loadSourceLanding && threadSeed && threadsQ.settled) {
        // The list has settled and does not hold this thread: it is on a later
        // page, older than the window, hidden by the filter or search, or the
        // list is empty. Read exactly it, once. Before the queue has adopted
        // the desk or a fetched page, settled is false and the effect runs
        // again when it settles.
        consumedLinkedThreadRef.current = linkedThreadKey;
        hydrateThread(linkedThread, linkedMessage);
      }
    }
    const linkedKey = `${stewardOpenId}\u001f${linkedCase}`;
    const item = linkedCase && consumedLinkedCaseRef.current !== linkedKey
      ? caseload.find((entry) => entry.id === linkedCase)
      : null;
    if (item) {
      consumedLinkedCaseRef.current = linkedKey;
      void openCase(item);
    }
  }, [api, caseload, consumedLinkedCaseRef, consumedLinkedThreadRef, dismissLanding, hydrateThread, openCase, routeSearch, setThreadId, stewardOpenId, threadSeed, threadsQ.rows, threadsQ.settled, workspace?.section]);

  useEffect(() => {
    let cancelled = false;
    if (!reviewForm?.id || !api.formFilingStatus) {
      setFilingReadiness({ formId: reviewForm?.id || null, loading: false, status: null, error: "" });
      return () => { cancelled = true; };
    }
    setFilingReadiness({ formId: reviewForm.id, loading: true, status: null, error: "" });
    api.formFilingStatus(reviewForm.id).then((status) => {
      if (!cancelled) setFilingReadiness({ formId: reviewForm.id, loading: false, status, error: "" });
    }).catch(() => {
      if (!cancelled) setFilingReadiness({ formId: reviewForm.id, loading: false, status: null, error: t("forms.filing.unavailable") });
    });
    return () => { cancelled = true; };
  }, [api, reviewForm?.id, t]);

  // A submitted form is no longer editable by its filer, so when an
  // attachment's clean verdict ages out past the 24-hour lifetime the reviewer
  // is the only person left who can renew it. The re-check is the ordinary
  // authorized inspection — `{kind: "form", fileId}` and nothing else — and a
  // steward already holds read authorization for a submitted form's confirmed
  // attachments, so no new privilege is introduced. Refreshing the filing
  // status afterwards is what clears the approval gate in the same dialog.
  const recheckFilingAttachment = useCallback(async (row) => {
    // An approved form opened from the list has no review row, so the form
    // being shown is the one whose file is renewed.
    const shownId = reviewForm?.id || approvedFiling?.item?.id;
    if (!api.recheckFormFile || !shownId) throw new Error(t("forms.filing.unavailable"));
    const checkedId = shownId;
    try {
      await api.recheckFormFile(row.id);
      if (!mountedRef.current) return;
      const status = await api.formFilingStatus(checkedId);
      if (!mountedRef.current) return;
      // The steward may have moved to another member's form meanwhile;
      // a late status applies only to the form it was read for.
      if (formIdRef.current === checkedId) setFilingReadiness({ formId: checkedId, loading: false, status, error: "" });
      setApprovedFiling((open) => (open?.item?.id === checkedId ? { ...open, status } : open));
    } catch (error) {
      if (!mountedRef.current) return;
      if (isDialogAccessRefusal(error)) {
        clearFormCache(checkedId);
        closeReview(checkedId);
        // A form opened from the list has no review id, so closeReview does nothing for it.
        if (approvedItemRef.current?.id === checkedId) receiptRun.current++;
        setApprovedFiling((open) => (open?.item?.id === checkedId ? null : open));
        void reload();
        formsQ.retry?.();
        safeNotice(t(dialogAccessRefusalKey(error)));
        return;
      }
      throw error;
    }
  }, [api, approvedFiling?.item?.id, clearFormCache, closeReview, formsQ, reload, reviewForm?.id, safeNotice, setApprovedFiling, t]);

  // Resolve each inbox form against the EXACT registry version it was filed
  // under (frozen schema), falling back to the static template only if the
  // registry row is missing. The registry row carries both locales, so the
  // steward reads each form's labels in their own language.
  const inboxTemplate = useCallback((item) => {
    const row = (desk?.formTemplateVersions || []).find((tpl) => templateMatchesForm(tpl, item));
    // A scoped form never borrows another template of its key.
    return row ? templateFromDbRow(row, lang) : (formIsScoped(item) ? null : templateByKey(item.templateKey));
  }, [desk, lang]);

  // The approval confirms a case, not its owner or its dates. Read
  // those together and only for the returned id. A lost approval reply never
  // reaches this path, even when the filing status confirms approval.
  async function openedCaseReceipt(caseId, current, listedOwner = null) {
    const link = (key, path, view) => (workspace ? { label: t(key), run: () => { if (isIntakeScopeCurrent()) workspace.open(path, view); } } : null);
    let item;
    let unreadable = false;
    try {
      const read = api.readOpenedFormCase ?? (listedOwner ? null : api.readCaseAssignment);
      item = read ? await withLoadDeadline(() => read(caseId)) : null;
      unreadable = item === null;
    } catch {
      // A failed deadline read can still leave useful assignment guidance.
      if (!current()) return null;
      item = !listedOwner && api.readOpenedFormCase && api.readCaseAssignment
        ? await withLoadDeadline(() => api.readCaseAssignment(caseId)).catch(() => null) // swallow-ok: neither read confirmed the assignment
        : null;
    }
    if (!current()) return null;
    const actorId = accessActor?.userId ?? data.member?.id;
    // On return, never use a former association to discover a reassigned,
    // hidden or different member's case through a second reader.
    if (listedOwner && (item?.id !== caseId || item.subjectUserId !== listedOwner || listedOwner === actorId)) {
      return { caseId, deadline: "steward.caseDeadlineUnchecked", retry: true, canAdd: false };
    }
    const mine = Boolean(actorId && actorId === data.member?.id && item?.stewardUserId === actorId);
    const checked = item?.id === caseId && item.status === "active" && item.subjectUserId && item.subjectUserId !== actorId;
    const missing = checked && item.deadlineState === "missing";
    const canAdd = Boolean(missing && mine && accessActor?.userId && api.recordAccess && api.loadCaseworkCase && api.createCaseDeadline);
    const recorded = checked && item.deadlineState === "recorded";
    // A case just opened never had a deadline. On return, one may have been met or waived since: only open ones are read.
    const deadline = recorded ? "steward.caseDeadlineRecorded" : !missing ? "steward.caseDeadlineUnchecked"
      : listedOwner ? (canAdd ? "steward.caseDeadlineNoneOpen" : "steward.caseDeadlineNoneOpenStaff")
        : canAdd ? "steward.caseDeadlineMissing" : "steward.caseDeadlineMissingStaff";
    let assignment;
    let action;
    if (mine) {
      assignment = t("steward.reviewCaseYours");
      action = link("steward.reviewCaseOpenLink", `/m/steward/caseload?case=${encodeURIComponent(caseId)}`, "steward");
    } else if (item?.stewardUserId) {
      assignment = t("steward.reviewCaseOther");
    } else {
      // An assignment-only chapter can hide the new case until it is
      // claimed. Only its presence on the waiting list proves it is free.
      const unassigned = item && (item.stewardUserId === null || item.stewardUserId === "");

      const waiting = (unassigned || unreadable) && api.listUnassignedCases
        ? await withLoadDeadline(() => api.listUnassignedCases()).catch(() => null) // swallow-ok: only a confirmed listing offers Take
        : null;
      if (waiting?.rows?.some((row) => row.id === caseId)) {
        assignment = `${t("steward.reviewCaseNoSteward")} ${t("steward.reviewCaseTake")}`;
        action = link("steward.reviewCaseTakeLink", "/m/steward/caseload", "steward");
      } else if (unassigned) {
        const coordinator = data.roles?.includes("coordinator");
        assignment = `${t("steward.reviewCaseNoSteward")} ${t(coordinator ? "steward.reviewCaseAssign" : "steward.reviewCaseAsk")}`;
        if (coordinator) action = link("steward.reviewCaseQueueLink", "/m/coordinator/cases/queue", "coordinator");
      } else if (data.roles?.includes("coordinator")) {
        assignment = t("steward.caseDeadlineQueue");
        action = link("steward.reviewCaseQueueLink", "/m/coordinator/cases/queue", "coordinator");
      } else {
        assignment = t("steward.caseDeadlineAsk");
        action = link("steward.caseworkHubOpenCaseload", "/m/steward/caseload", "steward");
      }
    }
    return { caseId, assignment, action, deadline, canAdd, retry: !missing && !recorded, item };
  }

  // A new review, a dismissed receipt or another session retires both the
  // reply and any in-flight access record, including on the same chapter.
  useLayoutEffect(() => () => { receiptRun.current++; }, [workspace?.section, intakeGeneration, formId]);
  async function checkReceipt(add = false, filing = approvedFiling) {
    const { caseId } = filing.receipt;
    const run = ++receiptRun.current;
    const current = () => run === receiptRun.current && isIntakeScopeCurrent();
    const show = (fields) => setApprovedFiling((open) => (open?.item === filing.item ? { ...open, ...fields } : open));
    show({ checking: true, auditFailed: false });
    if (filing.listed) {
      const status = await withLoadDeadline(() => api.formFilingStatus(filing.item.id)).catch(() => null); // swallow-ok: no current filing, no case lookup
      if (!current()) return;
      if (!status || status.formId !== filing.item.id || status.status !== "approved") {
        show({ checking: false, loading: false, status: null, withCase: true,
          receipt: { caseId, deadline: "steward.caseDeadlineUnchecked", retry: true, canAdd: false } });
        return;
      }
      show({ status, loading: false, withCase: false });
    }
    const receipt = await openedCaseReceipt(caseId, current, filing.listed ? filing.item.userId : null);
    if (!current()) return;
    const opening = add && receipt.canAdd;
    const editing = opening && await recordCaseAccess(receipt.item);
    if (!current()) return;
    show({ receipt, checking: false, editing, auditFailed: opening && !editing });
  }

  // `words`: the note was sent, or can no longer be sent by this person.
  // `read`: the encrypted answers the window opened, which the list does not hold.
  async function handleFormAction(kind, id, note, words = null, read = null) {
    // What this review showed: the answers, the stored version of a
    // sealed form, the confirmed attachments and the accepted co-signers. The
    // approval refuses, approving nothing, if the filing changed since. It is
    // the form the dialog renders, kept from openFormRef when the row has left
    // the loaded queue (a filter, a later page); never a fresh queue lookup
    // that can come back empty and send an approval with nothing to compare.
    const shown = reviewForm?.id === id ? { ...reviewForm, ...read } : null;
    const approving = kind === "approve" || kind === "approveCase";
    const run = receiptRun.current;
    const current = () => run === receiptRun.current && isIntakeScopeCurrent();
    if (approving && (!shown || shown.answersUnread)) {
      safeNotice(t("steward.reviewUnavailable"));
      return;
    }
    const review = shown ? {
      templateKey: shown.templateKey, answers: shown.answers, dataVersion: shown.dataVersion ?? null,
      attachmentIds: (filingReadiness.formId === id ? filingReadiness.status?.attachments || [] : [])
        .filter((row) => row?.confirmedAt).map((row) => row.id),
      cosignerIds: (shown.cosigners || []).map((row) => row.id),
    } : null;
    // No answer to an approval, or a refusal because the form is no
    // longer waiting, does not say whether it is approved. Only the server's own
    // status does, so it is asked before anything is claimed. The approval on
    // file can be a colleague's, of a version signed after this review was
    // opened: the window then shows the signature just read, and does not let a
    // note typed here pass for a saved one.
    let confirmed = null;
    const approval = async (send) => {
      try {
        return await send();
      } catch (error) {
        const unanswered = isUnansweredWrite(error);
        const status = mountedRef.current && api.formFilingStatus && (unanswered || error?.code === "22023")
          ? await api.formFilingStatus(id).catch(() => null) // swallow-ok: an unread status confirms nothing, so the failure itself is what is shown
          : null;
        if (status?.status !== "approved") throw error;
        confirmed = { status, noteUnsure: !unanswered && Boolean(note?.trim()) };
        return null;
      }
    };
    const work = {
      start: () => api.startFormReview(id),
      approve: () => approval(() => api.approveForm(id, note, review)),
      // Single atomic RPC: if the case-open fails server-side the approval
      // rolls back with it, so the form stays reviewable in the inbox.
      approveCase: () => approval(() => api.approveAndOpenCase(id, note, review)),
      return: () => api.returnForm(id, note),
    }[kind];
    let success = {
      start: t("steward.reviewStarted"),
      approve: t("steward.reviewApproved"),
      approveCase: t("steward.reviewApprovedCase"),
      return: t("steward.reviewReturned"),
    }[kind];
    let written;
    try {
      written = await work();
      if (kind !== "start") words?.sent();
    } catch (error) {
      if (isDialogAccessRefusal(error)) words?.gone();
      if (!mountedRef.current) return "";
      if (approving && isUnansweredWrite(error)) return t("steward.approvalUnconfirmed");
      // The workflow gate refuses in one sentence about "an attachment". The
      // reviewer needs to know WHICH one, because clearing it is a per-file
      // re-check they perform in this same dialog — so the status is re-read,
      // which both names the files and re-arms their re-check buttons.
      if (/current inspection/i.test(error?.message || "") && api.formFilingStatus) {
        const status = await api.formFilingStatus(id).catch(() => null);
        if (!mountedRef.current) return "";
        // Only while this form is still the open review; another
        // member's open review keeps its own filing status.
        if (status && formIdRef.current === id) setFilingReadiness({ formId: id, loading: false, status, error: "" });
        const names = staleFilingAttachments({ status }).map((row) => row.filename).join(", ");
        if (names) {
          safeNotice(t("steward.attachmentsStale", { names }));
          return;
        }
      }
      // The filing changed after this review (a return and resubmission, a
      // co-signer joining or withdrawing): nothing was approved, and never
      // approve on the steward's behalf. a review note: the answers this
      // dialog shows are no longer what is filed, and a form that has left the
      // loaded queue would keep showing them from the dialog's cache, with
      // every Approve refused again. So the dialog closes, its cached copy is
      // dropped, the inbox is read again, and the steward reopens the form to
      // review what is on file now.
      if (error?.details === "form_changed_since_review") {
        // Only this form's cached copy; another member's open review keeps its own.
        formCache.clear(id);
        closeReview(id);
        await reload();
        if (!mountedRef.current) return;
        formsQ.retry?.();
        safeNotice(t("steward.reviewChangedSinceRead"));
        return;
      }
      if (isDialogAccessRefusal(error)) {
        formCache.clear(id);
        closeReview(id);
        await reload();
        if (!mountedRef.current) return;
        formsQ.retry?.();
        safeNotice(t(dialogAccessRefusalKey(error)));
        return;
      }
      // The review stays open. Return the localized refusal to the dialog
      // that owns this write, beside its actions.
      return rpcErrorTextStrict(t, error, t(isUnconfirmedWrite(error) ? "offline.unconfirmed" : "steward.reviewFailed"));
    }
    // A form of a case follows the case: where the chapter keeps cases to the Steward they are assigned to, the one who
    // just opened it cannot read the form any more. The server says so before a copy is offered that it would refuse.
    const caseId = kind === "approveCase" && !confirmed && typeof written === "string" && written ? written : null;
    // The link outlives a window closed before this answer, never the desk's access scope.
    if (caseId && shown?.userId && isIntakeScopeCurrent()) receiptLinks.current.set(id, { caseId, owner: shown.userId });
    if (caseId && !current()) { void reloadCases(); return; }
    const receiptRead = caseId ? openedCaseReceipt(caseId, current) : null;
    let opened = null;
    if (kind === "approveCase" && !confirmed && api.formFilingStatus && api.loadFormFilingCopy) {
      // Within the desk's own time limit too: no answer in time is no refusal, and the news does not wait for it.
      opened = await withLoadDeadline(() => api.formFilingStatus(id)).then((status) => ({ status }), (error) => ({ withCase: error?.code === "22023" }));
    }
    const receipt = await receiptRead;
    if (!mountedRef.current) return;
    if (caseId && !current()) { void reloadCases(); return; }
    if (confirmed) success = t(kind === "approveCase" ? "steward.reviewApprovedConfirmedCase" : "steward.reviewApprovedConfirmed");
    if (kind !== "start") {
      // Only while this review is still the open one: a steward who closed it,
      // or opened another member's form, keeps what is on screen.
      if (kind !== "return" && (api.loadFormFilingCopy || receipt) && formIdRef.current === id) {
        setApprovedFiling({
          item: shown, receipt, message: success, noteUnsure: confirmed?.noteUnsure, withCase: opened?.withCase === true,
          status: confirmed?.status ?? opened?.status ?? (filingReadiness.formId === id ? filingReadiness.status : null),
        });
      }
      formCache.clear(id);
      closeReview(id);
    }
    if (receipt) safeNotice([`${success}.`, receipt.assignment, t(receipt.deadline)].filter(Boolean).join(" "), receipt.action);
    else safeNotice(success);
    await (kind === "approveCase" ? reloadCases() : reload());
  }

  // An approved form opened from the list shows the window an approval ends in. The signature and the files
  // are read now; the list names only their dates.
  const approvedLine = (item) => {
    const date = formatGroupMoment(item.approvedAt, lang, stewardZone) || t("steward.valueDash");
    return item.approvedByName ? t("steward.approvedOnBy", { date, name: item.approvedByName }) : t("steward.approvedOn", { date });
  };
  function openApprovedForm(item) {
    const settle = (fields) => {
      if (mountedRef.current) setApprovedFiling((open) => (open?.item === item ? { ...open, loading: false, ...fields } : open));
    };
    const filing = { item, message: approvedLine(item), status: null, listed: true, loading: Boolean(api.formFilingStatus) };
    const link = receiptLinks.current.get(item.id);
    if (link && link.owner === item.userId && api.formFilingStatus && api.readOpenedFormCase && isIntakeScopeCurrent()) {
      const linked = { ...filing, receipt: { caseId: link.caseId } };
      showApprovedFiling(linked);
      void checkReceipt(false, linked);
      return;
    }
    showApprovedFiling(filing);
    api.formFilingStatus?.(item.id).then((status) => settle({ status }), () => settle({}));
  }

  // The same file, words and refusals as the member's own Download button. A
  // copy that arrives after the desk changed account or chapter is dropped.
  async function downloadApprovedCopy(id) {
    const file = await api.loadFormFilingCopy(id, lang);
    if (!mountedRef.current) return null;
    triggerFormFilingDownload(file);
    return file;
  }
  // An approved line carries no answers, so it never becomes the open review. The review that was open keeps its own.
  const openForm = approvedFiling?.item ?? reviewForm;

  const kpis = overviewOnly && (loaded?.overviewVisit !== overviewVisit || deskPending || deskError) ? null : desk?.kpis;
  const coverageMissing = kpis?.membersCovered == null;
  const coverageLabel = coverageMissing ? "steward.kpiCoveredUnavailable"
    : kpis.membersCoveredIsEstimate ? "steward.kpiCoveredEstimate" : "steward.kpiCovered";
  const coverageForm = kpis?.membersCovered === 1 ? "one" : "many";
  const coverageSummary = coverageMissing ? t(coverageLabel) : t(
    kpis.membersCoveredIsEstimate ? `steward.coveredProfileEstimate.${coverageForm}` : `steward.coveredProfiles.${coverageForm}`,
    { count: formatCount(kpis.membersCovered, lang) },
  );
  const formCount = formsQ.total ?? formsInbox.length;
  const allFormsKey = formCount === 1 ? "steward.formsCountAllOne" : "steward.formsCountAll";
  const formCountLabel = t(formsQ.params.status === "all" || approvedShown ? allFormsKey : "steward.formsWaiting", { n: formCount });
  // A page that shows the desk's figures under its title
  // holds that line while the desk loads, so the title and the page below it
  // do not move when the figures arrive.
  const headerSub = kpis && requestFigures
    ? kpis.unavailable ? t("steward.kpiUnavailable") : t("cwk.deskSub", { open: formatCount(kpis.openRequests, lang), coverage: coverageSummary })
    : requestFigures && !desk && !deskError ? "\u00a0" : null;
  const overviewSignals = <>
    {issueSignals && <DeskIssueSignals issueSignals={issueSignals} hat="steward" onStartIntake={startIntake} />}
    {caseSignals && <AttentionPanel attention={attention} snapshot={attentionVisit} onOpenCase={openSignalCase} caseUnavailableReason={overviewOnly ? null : caseUnavailableReason} />}
    {(caseSignals || supportAlerts) && <NextActionsPanel caseSignals={caseSignals} hat="steward" onOpenCase={openSignalCase} caseUnavailableReason={overviewOnly ? null : caseUnavailableReason} lead={stewardAlertsLead(alerts, stewardZone)} />}
  </>;

  return (
    <div className={`screen cwk-screen${fern ? " cwk-screen--fern" : ""}`} data-fern-steward-tool={fernTool} data-fern-steward-home={fern && !fernTool ? "" : undefined}>
      <PlaneHeader
        chapterName={data.member?.chapterName}
        title={pageTitle || t("nav.casework")}
        sub={headerSub}
      >
        <StewardHeaderActions t={t} onAssistant={onAssistant} onOpenTasks={onOpenTasks} />
      </PlaneHeader>
      <div className="cwk-plane">
        <StewardAlertsAnnouncement alerts={alerts} />
        {workspace?.section === "overview" && <StewardAlertStrip alerts={alerts} timeZone={stewardZone} />}
        {overviewOnly && !deskError && !deskPending && kpis && (kpis.unavailable || coverageMissing) && (
          <button type="button" className="cwk-btn cwk-btn--green" onClick={reload}>{t("steward.tryAgain")}</button>
        )}
        {deskError && (
          <div className="cwk-alert" aria-live="polite">
            <p>{deskError}</p>
            <button className="cwk-btn cwk-btn--green" type="button" onClick={reload}>{t("steward.tryAgain")}</button>
          </div>
        )}
        {!deskError && desk?.caseloadNotReadAgain && (
          <OpenWindowNotice className="cwk-alert" message={t("toast.reloadFailed")}>
            <button className="cwk-btn cwk-btn--green" type="button" onClick={reload}>{t("steward.tryAgain")}</button>
          </OpenWindowNotice>
        )}
        {/* The wait names the page it is
            opening (Member requests said "Loading the Casework desk…") and
            holds the desk's stat row and card space, not one bordered line
            the page then jumps past. */}
        {!desk && !deskError && <CoordinatorLoadingBody label={pageTitle ? t("steward.loadingPage", { page: pageTitle }) : t("steward.loading")} />}
        {/* A desk that failed to load still shows the open alerts. */}
        {deskError && !desk && workspace?.section !== "overview" && <OpenStewardAlerts alerts={alerts} timeZone={stewardZone} />}
        {linkedCaseReason && <div className="cwk-alert" role="status"><p>{linkedCaseReason}</p></div>}
        {/* A link that names a thread this desk cannot show says so, instead of
            leaving the ordinary desk up as if the link had worked. */}
        {landingStatus && (
          <div className="cwk-alert" role={landingStatus === "loading" ? "status" : "alert"} aria-live="polite">
            <p>{t(`linkedMessage.${landingStatus}`)}</p>
            {landingStatus === "failed" && <button className="cwk-btn cwk-btn--green" type="button" onClick={retryLanding}>{t("linkedMessage.retry")}</button>}
            {landingStatus !== "loading" && <button className="cwk-btn cwk-btn--ghost" type="button" onClick={dismissLanding}>{t("linkedMessage.dismiss")}</button>}
          </div>
        )}
        {/* The case list comes before the charts. */}
        {showCharts && createPortal(
          <StewardCaseDashboards
            key={`${scope}:${dashboardRevision}`}
            active={!workspace || workspace.section === "steward-caseload"}
            api={api}
            accessActor={accessActor}
            onNotice={safeNotice}
            lookaheadDays={deadlineLookaheadDays(data?.organizationConfiguration)}
          />, chartsHost)}
        {showCharts && !desk && <ChartsSlot host={chartsHost} />}
        {desk && (
          <>
            {/* slice B2: the steward's Home is this overview, and its
                cards are the steward's to rearrange, as member Home's are. */}
            <WorkspaceSection name="overview"><PhotoEditor invite /><StaffHomeBoard home="steward" api={homeLayoutApi} cards={[
              { key: "steward-home-summary", size: "wide", node: !kpis ? null : fern ? <FernStewardSummary kpis={kpis} coverageLabel={coverageLabel} /> : <PlaneKpiGroup label={t("steward.summaryLabel")} scope={t("steward.kpiScope")}>
                <PlaneKpi label={t("steward.kpiOpen")} value={desk.kpis.openRequests ?? "—"} sub={t("steward.kpiOpenDelta")} tone="green" />
                <PlaneKpi label={t(coverageLabel)} value={kpis.membersCovered ?? "—"} tone="green" />
                <PlaneKpi label={t("steward.kpiAwaiting")} value={desk.kpis.awaitingReply ?? "—"} sub={t("steward.kpiAwaitingDelta")} tone="gold" />
                <PlaneKpi label={t("steward.kpiBroadcasts")} value={desk.kpis.broadcasts30d ?? "—"} sub={t("steward.kpiBroadcastsDelta")} tone="gold" />
              </PlaneKpiGroup> },
              /* REQ-UG-STEWARD-AMBIENT-HINTS-20261001: one quiet hint from the
                 governed learning library the steward already reads. */
              { key: "steward-home-hint", size: "wide", node: <StewardAmbientHint data={data} learningContent={learningContent} /> },
              { key: "steward-home-signals", size: "wide", node: issueSignals || caseSignals || supportAlerts ? (fern ? <div className="fern-desk-signals" ref={signalsSideRef} data-sticky-side-layout="">{overviewSignals}</div> : overviewSignals) : null },
              /* W2B: the Desk pages card leads with the four pages that hold
                 the steward's open work, with the one count the overview
                 already read (open requests). The card is drawn only on the
                 overview of the paged desk, where those are separate pages. */
              { key: "steward-home-pages", size: "wide", node: <>
                {workspace && <StewardOpenIssues openRequests={kpis?.openRequests ?? null} onOpenPage={(path, viewKey) => workspace.open(path, viewKey)} qaAvailable={Boolean(officerQa)} onOpenTasks={onOpenTasks} workplaceIssues={workplaceIssues?.available ? { open: workplaceIssues.open } : null} />}
                <WorkspaceOverview />
              </> },
            ]} /></WorkspaceSection>

            {/* The chapter's workplace issues. A
                direct link opens the page even before the tracker's first read
                has answered; the page says why when the server refuses it. */}
            <WorkspaceSection name="steward-workplace-issues">{!workplaceIssues?.api || !data?.member?.chapterId
              ? <section className="cwk-panel"><p className="cwk-empty" role="status">{t("workplaceIssues.refused.switchOff")}</p></section> : (
              // The desk can commit before this import starts. An automatic
              // reload here would re-arm itself on every failed visit.
              <OptionalPartBoundary fallback={
                <section className="cwk-alert">
                  <p role="alert">{t("app.viewLoadFailedTitle")}</p>
                  <button type="button" className="outline-pill" onClick={() => window.location.reload()}>{t("app.tryAgain")}</button>
                </section>
              }>
                <StewardPanels>
                  <WorkplaceIssuesPage api={workplaceIssues.api} chapterId={data.member.chapterId} searchMembers={api?.searchCaseMembers ? (query) => api.searchCaseMembers(query, { role: "steward", chapterId: data.member.chapterId }) : null}
                    onCounts={workplaceIssues.report}
                    onOpenCase={workspace ? (caseId) => workspace.open(`/m/steward/caseload?case=${encodeURIComponent(caseId)}`) : null}
                    onOpenTask={onOpenTask ? (taskId) => { void onOpenTask({ id: taskId }); } : null} />
                </StewardPanels>
              </OptionalPartBoundary>
            )}</WorkspaceSection>

            <WorkspaceSection name="steward-workload"><WorkloadIntelligencePanel intelligence={desk.workloadIntelligence} configuration={data?.workload?.configuration} lang={lang} t={t} /></WorkspaceSection>

            {caseworkHubReady
              ? <WorkspaceSection name="steward-casework-hub"><StewardPanels><CaseworkHubPanel chapterId={data.member.chapterId} viewerId={data.member.id} caseOptions={caseload} api={caseworkHubApi} onNotice={safeNotice} onPromoteDraft={promoteDraft} caseloadPath="/m/steward/caseload" /></StewardPanels></WorkspaceSection>
              /* A focused page must never mount as a bare heading: when the hub
                 read is unavailable (fixture/demo desks) or the steward has no
                 chapter connection, name the missing backing explicitly and
                 link the chapter-backed steward desk (audit P0 APP-STEWARD-12). */
              : <WorkspaceSection name="steward-casework-hub"><WorkspaceStatusState
                title={t("steward.caseworkHubUnavailable")}
                body={t("steward.caseworkHubUnavailableBody")}
                hint={t("steward.caseworkHubWhoFixes")}
                links={[
                  { label: t("steward.caseworkHubOpenDesk"), path: "/m/steward" },
                  { label: t("steward.caseworkHubOpenCaseload"), path: "/m/steward/caseload" },
                ]}
              /></WorkspaceSection>}

            <div className="cwk-grid">
              <div className="cwk-col">
                {/* Caseload (UB-CASE-05): the
                    steward's assigned cases, active-first by soonest deadline.
                    A failed read renders the explicit unavailable notice —
                    "no cases assigned" must never be the face of an error. */}
                {payProofClient && <WorkspaceSection name="steward-caseload"><CaseHandoffOffers key={scope} client={payProofClient} onAccepted={reloadCases} refreshKey={handoffRefresh}
                  onOpenCase={openHandedCase} /></WorkspaceSection>}
                <WorkspaceSection name="steward-caseload"><StewardPanels><section ref={caseloadSection} id="steward-caseload" className="cwk-panel role-section-target" tabIndex="-1" aria-labelledby="steward-caseload-title">
                  <div className="cwk-panel__head">
                    <div className="cwk-panel__heading">
                      <WorkspaceCardTitle as="span" id="steward-caseload-title" className="cwk-panel__title">{t("steward.caseloadTitle")}</WorkspaceCardTitle>
                      {/* No count chip on a failed read — "0" next to the
                          unavailable notice would still claim an empty
                          caseload. */}
                      {!desk.caseloadUnavailable && <StewardQueueCount animation={fernTool && "fern-steward-caseload"} value={caseload.length} />}
                    </div>
                    <p className="cwk-panel__note">{t("steward.caseloadSub", { desk: t("nav.casework") })}</p>
                    {/* Why a chapter case is not listed, and who can change it. */}
                    <p className="cwk-panel__note steward-caseload__assigned-only">{t("steward.caseloadAssignedOnly")}</p>
                    {payProofClient && <StewardOwnLoad client={payProofClient} refreshKey={desk} />}
                  </div>
                  {/* The all/active/resolved chip group is gone: status is one
                      of the shared list's six facets, and two filter controls
                      over one caseload disagree the moment a saved view is
                      applied. The procedure board layout is left out: Union
                      Ground issues have no grievance steps to deal cards into. */}
                  {desk.caseloadUnavailable && !linkedCaseReason && <p className="cwk-empty">{t("steward.caseloadUnavailable")}
                    {/* The desk's own error line above has its own Try again. */}
                    {!deskError && <>{" "}<button type="button" className="cwk-btn cwk-btn--green" onClick={() => { caseloadRetried.current = true; void reload(); }}>{t("steward.tryAgain")}</button></>}</p>}
                  <CaseloadRetryFocus pressed={caseloadRetried} pending={deskPending} offered={Boolean(desk.caseloadUnavailable && !linkedCaseReason && !deskError)} section={caseloadSection} />
                  {/* A full window is disclosed as a slice, never presented
                      as the whole caseload (same rule as UB-CASE-04). */}
                  {!desk.caseloadUnavailable && desk.caseloadTruncated && (
                    <p className="cwk-empty">{t("steward.caseloadTruncated", { active: desk.caseloadWindow?.active ?? 0, resolved: desk.caseloadWindow?.resolved ?? 0 })}</p>
                  )}
                  {/* Some step deadlines could not be read, so the
                      cases they belong to show their own deadline; the desk
                      says so rather than looking complete. */}
                  {!desk.caseloadUnavailable && desk.caseClocksUnavailable && caseload.length > 0 && (
                    <p className="cwk-empty" data-case-clocks-unavailable="">{t("steward.caseClocksUnavailable")}</p>
                  )}
                  {!desk.caseloadUnavailable && caseload.length === 0 && <p className="cwk-empty">{t("steward.caseloadEmpty")}</p>}
                  {!desk.caseloadUnavailable && hadCases && (
                    <CaseBulkActions statusScope={{ generation: statusAccess.generation, isCurrent: statusAccess.guard(isIntakeScopeCurrent) }}
                      rows={caseload} visibleIds={caseload.length > 0 ? visibleCaseloadIds : caseloadIds} selection={caseSelection} onSelectionChange={setCaseSelection} api={caseBulkApi} t={t} onDone={reloadCases} exportPrefix="steward-caseload" exportFilterKeys={caseloadFilterKeys} canWrite={Boolean(api?.bulkUpdateCases)} />
                  )}
                  {/* The list owns facets, sort, URL state and the saved-view
                      switcher over the whole caseload. */}
                  {!desk.caseloadUnavailable && caseload.length > 0 && (
                    <CaseList
                      plane="steward"
                      rows={caseload}
                      onOpenCase={(item) => { void openCase(item); }}
                      savedViewsApi={api}
                      className="case-list--steward"
                      // Lane 5.6: one select box per row, beside the trigger.
                      renderRowLead={(item) => <><CaseSelectBox id={item.id} selection={caseSelection} onSelectionChange={setCaseSelection} label={t("caseBulk.selectCase", { reference: item.reference })} /><AttentionBadge attention={attention} memberId={item.subjectUserId} /></>}
                      onVisibleRowsChange={setVisibleCaseloadIds}
                      onActiveFiltersChange={setCaseloadFilterKeys}
                      // The desk serves a fixed window; when it is full the
                      // facet counts describe that window, not the caseload.
                      countsWindowed={Boolean(desk.caseloadTruncated)}
                      formatStatus={(status) => (CASE_STATUS_KEY[status] ? t(CASE_STATUS_KEY[status]) : status)}
                      formatDeadline={(item) => stewardDeadlineCell(item, t, lang)}
                    />
                  )}
                </section>
                {showCharts && <ChartsSlot host={chartsHost} />}
                {api.listOpenReports && api.convertReport && api.caseIntakeScope?.chapterId && <StewardOpenReports key={`reports-${intakeGeneration}`} api={api} timeZone={stewardZone} isScopeCurrent={isIntakeScopeCurrent}
                  onNotice={safeNotice} onChanged={() => { void reloadCases(); }} />}
                {api.openCaseForMember && api.searchCaseMembers && <StewardCaseIntake key={intakeGeneration} api={api} prefill={prefill} retainedDraft={intakeDraft} isDeskScopeCurrent={isIntakeScopeCurrent}
                  actorId={accessActor?.userId ?? data.member?.id} onOpenCase={openHandedCase}
                  onNotice={(message) => { if (isIntakeScopeCurrent()) onNotice?.(message); }}
                  onChanged={() => isIntakeScopeCurrent() ? reloadCases() : undefined} />}
                {payProofClient && stewardChapterId && <StewardAway key={scope} client={payProofClient} chapter={stewardChapterId} zone={stewardZone} staff />}
                <StewardDeadlineList load={api.listCaseDeadlines} refreshKey={desk} />
                {api.listPrivateReminders && <StewardPrivateReminders api={api} caseOptions={caseload} onNotice={safeNotice} />}
                {payProofClient && payProofLogEnabled(data?.organizationConfiguration) && <StewardSharedPayProofPanel client={payProofClient} organizationConfiguration={data?.organizationConfiguration ?? null} />}
                {/* REQ-UG-STEWARD-SENIORITY-LIST-AND-BID-TRACKER-20261030:
                    bid deadlines beside the steward's other dated work, then
                    the chapter's seniority list and bids. */}
                {seniorityApi && (data.member?.chapterId || data.member?.organizationId) ? <StewardSeniority api={seniorityApi} member={data.member} /> : null}</StewardPanels></WorkspaceSection>

                <WorkspaceSection name="steward-requests"><section id="steward-requests" className="cwk-panel role-section-target" tabIndex="-1" data-load-state={requestsQ.loading ? "loading" : "ready"}>
                  <div className="cwk-panel__head">
                    <div className="cwk-panel__heading">
                      <WorkspaceCardTitle as="span" className="cwk-panel__title">{t("steward.requestsTitle")}</WorkspaceCardTitle>
                      {/* The chip is the TRUE filtered total from the server,
                          never the loaded slice's length — a chapter past a
                          page must not read as a chapter of one page. */}
                      {!requestsQ.error && !requestsQ.loading && <StewardQueueCount animation={fernTool && "fern-steward-requests"} value={t(requestCountKey, { count: formatCount(requestCount, lang) })} />}
                    </div>
                    <p className="cwk-panel__note">{t("steward.requestsSub")}</p>
                  </div>
                  <OpenStewardAlerts alerts={alerts} timeZone={stewardZone} />
                  <QueueToolbar
                    label={t("steward.requestsToolbarLabel")}
                    searchPlaceholder={t("steward.searchMembersPlaceholder")}
                    query={requestsQ}
                    chips={[
                      { value: "all", label: t("steward.filterAll") },
                      { value: "open", label: t("steward.requestFilterOpen") },
                      { value: "closed", label: t("steward.requestFilterClosed") },
                    ]}
                    sortLabels={{ newest: t("steward.sortNewest"), oldest: t("steward.sortOldest") }}
                  />
                  {requestsQ.loading && requestsQ.rows.length === 0 && !requestsQ.error && <p className="cwk-empty">{t("steward.loadingMore")}</p>}
                  {!requestsQ.loading && !requestsQ.error && requestsQ.rows.length === 0 && (
                    <p className="cwk-empty">
                      {requestsQ.params.status !== "all" || requestsQ.params.search.trim() !== "" ? t("steward.noMatches") : t("steward.requestsEmpty")}
                    </p>
                  )}
                  {requestsQ.rows.map((item) => {
                    const alert = requestAlert(alerts.alerts, item);
                    return <div className="cwk-row cwk-request" key={item.id}>
                      <span className="cwk-av" aria-hidden="true">{item.memberInitials}</span>
                      <div className="cwk-row__main">
                        <div className="cwk-row__top">
                          {/* The member's name opens the request; its hit
                              area covers the row. Acknowledge and Close stay
                              sibling buttons, never controls inside it. */}
                          <button type="button" className="cwk-request__open" aria-haspopup="dialog" onClick={() => setRequestId(item.id)}>
                            <span className="cwk-name">{item.memberName}</span>
                          </button>
                          <span className={`cwk-chip ${QUEUE_CHIP[item.status] || "cwk-chip--rest"}`}>{STATUS_KEY[item.status] ? t(STATUS_KEY[item.status]) : item.status}</span>
                        </div>
                        <div className="cwk-meta">
                          <span className="cwk-time">{formatGroupMoment(item.createdAt, lang, stewardZone) || t("steward.valueDash")}</span>
                          {item.lessonLabel && <span className="cwk-lesson">{requestTopicLabel(item, lang, t)}</span>}
                        </div>
                        {alert && <p className="steward-alerts__source"><span className="cs-severity cs-severity--critical">{t("steward.alertUrgent")}</span>{t("steward.alertRequestFrom", { situation: alertSituation(alert, lang) })}</p>}
                        <RequestTriageActions item={item} busyKeys={busyKeys} onTriage={triageOrConfirm}>
                          {alert && <StewardAlertLink alertId={alert.id} className="cwk-btn cwk-btn--ghost steward-alerts__link" aria-label={t("steward.alertOpenFor", { name: item.memberName, situation: alertSituation(alert, lang) })}>{t("steward.alertOpen")}</StewardAlertLink>}
                        </RequestTriageActions>
                      </div>
                    </div>;
                  })}
                  <QueuePager query={requestsQ} />
                </section></WorkspaceSection>

                {/* Appointments desk (REQ-UG-STEWARD-APPOINTMENTS-20260801):
                    self-loading like the desk itself, so the appointments RPC
                    only fires for stewards who actually render this plane. */}
                <WorkspaceSection name="steward-appointments"><StewardPanels><StewardAppointmentsPanel api={api} onNotice={safeNotice} chapterId={data.member?.chapterId} /></StewardPanels></WorkspaceSection>

                <WorkspaceSection name="steward-forms"><section id="steward-forms" ref={formsInboxRef} className="cwk-panel role-section-target" tabIndex="-1" aria-labelledby="steward-forms-title">
                  <div className="cwk-panel__head">
                    <div className="cwk-panel__heading">
                      {/* a review note: the section focus can move to is named by its title. */}
                      <span className="cwk-panel__title" id="steward-forms-title">{t("steward.formsInboxTitle")}</span>
                      {/* Approved forms are counted only once the last one is on screen. */}
                      {!formsQ.error && !(formsQ.loading && !formsQ.rows.length) && !(approvedShown && formsQ.cursor) && <StewardQueueCount animation={fernTool && "fern-steward-forms"} value={formCountLabel} />}
                    </div>
                  </div>
                  <QueueToolbar
                    label={t("steward.formsToolbarLabel")}
                    searchPlaceholder={t("steward.searchMembersPlaceholder")}
                    query={formsQ}
                    chips={[
                      { value: "all", label: t("steward.filterAll") },
                      { value: "submitted", label: t("steward.formStatusSubmitted") },
                      { value: "in_review", label: t("steward.formStatusInReview") },
                      ...(approvedListed ? [{ value: "approved", label: t("steward.formStatusApproved") }] : []),
                    ]}
                    sortLabels={approvedShown ? null : { newest: t("steward.sortNewest"), oldest: t("steward.sortOldest") }}
                  />
                  {formsQ.loading && formsInbox.length === 0 && !formsQ.error && <p className="cwk-empty">{t("steward.loadingMore")}</p>}
                  {!formsQ.loading && !formsQ.error && formsInbox.length === 0 && (
                    <p className="cwk-empty">
                      {approvedShown && formsQ.cursor ? t("steward.approvedKeepLooking")
                        : approvedShown && formsQ.params.search.trim() === "" ? t("steward.approvedEmpty")
                        : formsQ.params.status !== "all" || formsQ.params.search.trim() !== "" ? t("steward.noMatches") : t("steward.formsEmpty")}
                    </p>
                  )}
                  {formsInbox.map((item) => {
                    const template = inboxTemplate(item);
                    const knownStatus = Object.hasOwn(FORM_STATUS_KEY, item.status);
                    const statusKey = knownStatus ? FORM_STATUS_KEY[item.status] : "steward.formStatusUnavailable";
                    return (
                      <button type="button" className="cwk-row cwk-row--tap cwk-row--review" key={item.id} onClick={() => (item.status === "approved" ? openApprovedForm(item) : setFormId(item.id))}>
                        <span className="cwk-av cwk-av--round" aria-hidden="true">{item.memberInitials}</span>
                        <span className="cwk-row__main">
                          <span className="cwk-row__top">
                            <span className="cwk-name">
                              <span>{item.memberName}</span>
                              <span> · {t(template?.titleKey || "steward.formNameUnavailable")}</span>
                            </span>
                            <span className={`cwk-chip ${knownStatus ? FORM_CHIP[item.status] : "cwk-chip--rest"}`}>{t(statusKey)}</span>
                          </span>
                          <span className="cwk-sub">
                            {item.status === "approved" ? <>
                              {approvedLine(item)}
                              {item.signedAt ? ` · ${t("steward.signedOn", { date: formatGroupMoment(item.signedAt, lang, stewardZone) })}` : ""}
                            </> : <time dateTime={item.submittedAt}>{formatGroupMoment(item.submittedAt, lang, stewardZone) || t("steward.valueDash")}</time>}
                            {item.unitName ? ` · ${item.unitName}` : ""}
                          </span>
                        </span>
                        <span className="cwk-btn cwk-btn--green" aria-hidden="true">{t(item.status === "approved" ? "steward.formsOpen" : "steward.formsReview")}</span>
                      </button>
                    );
                  })}
                  <QueuePager query={formsQ} />
                </section></WorkspaceSection>

                <WorkspaceSection name="steward-messages"><section id="steward-messages" className="cwk-panel role-section-target" tabIndex="-1" aria-busy={threadsQ.firstPageLoading || undefined} data-rows-swap={threadsSwap || undefined}>
                  <div className="cwk-panel__head">
                    <div className="cwk-panel__heading">
                      <span className="cwk-panel__title">{t("steward.messagesTitle")}</span>
                      {!threadsQ.error && !(threadsQ.loading && !threadsQ.rows.length) && <StewardQueueCount animation={fernTool && "fern-steward-threads"} value={threadsQ.total ?? threadsQ.rows.length} />}
                    </div>
                    <p className="cwk-panel__note">{t("steward.messagesSub")}</p>
                  </div>
                  <QueueToolbar
                    label={t("steward.messagesToolbarLabel")}
                    searchPlaceholder={t("steward.searchMembersPlaceholder")}
                    query={threadsQ}
                    chipKey="filter"
                    chips={[
                      { value: "all", label: t("steward.filterAll") },
                      { value: "awaiting", label: t("steward.awaitingReply") },
                    ]}
                  />
                  {threadsQ.loading && threadsQ.rows.length === 0 && !threadsQ.error && <p className="cwk-empty">{t("steward.loadingMore")}</p>}
                  {!threadsQ.loading && !threadsQ.error && threadsQ.rows.length === 0 && (
                    <p className="cwk-empty">
                      {threadsQ.params.filter !== "all" || threadsQ.params.search.trim() !== "" ? t("steward.noMatches") : t("steward.messagesEmpty")}
                    </p>
                  )}
                  {threadRows.map((item) => (
                    <button type="button" className="cwk-row cwk-row--tap" key={item.id} onClick={() => { dismissLanding(); setThreadId(item.id); }}>
                      <span className="cwk-av" aria-hidden="true"><ProfilePhoto inline conversationId={item.id}>{item.memberInitials}</ProfilePhoto></span>
                      <span className="cwk-row__main">
                        <span className="cwk-row__top">
                          <span className="cwk-name">{item.memberName}</span>
                          {item.awaitingReply && <span className="cwk-chip cwk-chip--new">{t("steward.awaitingReply")}</span>}
                          {/* Preservation order marker (legal hold). Only a
                              server-confirmed `true` renders it: an unknown
                              status (failed read) must not read as "not held". */}
                          {item.legalHold === true && <span className="cwk-chip cwk-chip--rest">{t("steward.legalHoldChip")}</span>}
                        </span>
                        <span className="cwk-sub">{item.preview === "" ? t("inbox.redacted.short") : notePreview(messageWords(item.preview, t) ?? t("inbox.noFilterResults.all"))}</span>
                        <span className="cwk-meta"><time className="cwk-time">{shortDate(item.updatedAt, lang)}</time></span>
                      </span>
                    </button>
                  ))}
                  <QueuePager query={threadsQ} />
                </section></WorkspaceSection>

                <WorkspaceSection name="steward-email-intake"><section id="steward-email-intake" className="cwk-panel role-section-target" tabIndex="-1">
                  <div className="cwk-panel__head">
                    <div className="cwk-panel__heading">
                      <span className="cwk-panel__title">{t("steward.emailIntakeTitle")}</span>
                      {(currentIntake?.phase === "ready" || emailIntakeRefreshing) && <StewardQueueCount animation={fernTool && "fern-steward-intake"} value={emailIntakes.length} />}
                    </div>
                    <p className="cwk-panel__note">{t("steward.emailIntakeSub")}</p>
                  </div>
                  <div className="cwk-actions" role="group" aria-label={t("steward.emailIntakeFilter")}>{["pending", "reviewing", "accepted", "rejected"].map((status) => (
                    <button key={status} type="button" className={`cwk-btn ${emailIntakeStatus === status ? "cwk-btn--green" : "cwk-btn--ghost"}`} aria-pressed={emailIntakeStatus === status} onClick={() => setEmailIntakeStatus(status)}>{t(`steward.emailStatus.${status}`)}</button>
                  ))}</div>
                  {emailIntakeLoading && <p className="cwk-empty" role="status">{t(emailIntakeRefreshing ? "steward.emailIntakeRefreshing" : "steward.emailIntakeLoading")}</p>}
                  {emailIntakeError && <div className="cwk-empty"><span role="alert">{t("steward.emailIntakeUnavailable")}</span> <button type="button" className="cwk-btn cwk-btn--ghost" onClick={loadEmailIntakes}>{t("steward.tryAgain")}</button></div>}
                  {currentIntake?.phase === "ready" && emailIntakes.length === 0 && <p className="cwk-empty">{t("steward.emailIntakeEmpty")}</p>}
                  {emailIntakes.map((item) => <article className="cwk-email" key={item.id}>
                    <div className="cwk-row__top"><strong className="cwk-name">{item.textWithheld === true ? t("steward.emailWithheldTitle") : item.subject || t("steward.emailNoSubject")}</strong>{/* The selected tab already names the status; a chip shows only when a row's differs. */}{item.status !== emailIntakeStatus && <span className={`cwk-chip ${item.status === "rejected" ? "cwk-chip--new" : item.status === "accepted" ? "cwk-chip--live" : "cwk-chip--rest"}`}>{emailIntakeLabel(t, `steward.emailStatus.${item.status}`, "steward.emailStatusUnavailable")}</span>}</div>
                    {item.textWithheld !== true && <p className="cwk-email__from">{item.from}</p>}
                    {(item.autoRoutedAt || item.routeHold) && <p className="cwk-panel__note" data-testid="email-intake-route">
                      {item.autoRoutedAt ? [
                        t("steward.emailRouteAuto"),
                        item.routedCase ? t("steward.emailRouteCase", { reference: item.routedCase.reference }) : null,
                        !item.routedCase && item.caseAttached ? t("steward.emailRouteCaseHidden") : null,
                        item.knowledgeDraft ? t("steward.emailRouteKnowledge") : null,
                      ].filter(Boolean).join(" · ") : emailIntakeLabel(t, `steward.emailRouteHold.${item.routeHold}`, "steward.emailRouteHoldUnavailable")}
                    </p>}
                    <p className="cwk-email__body">{item.textWithheld === true ? t("steward.emailWithheld") : item.text}</p>
                    <time className="cwk-time" dateTime={item.receivedAt}>{t("steward.emailReceivedAt", { date: stewardMoment(item.receivedAt, lang, stewardZone)?.text || t("operations.audit.timeUnavailable") })}</time>
                    <div className="cwk-actions">
                      {item.status === "pending" && <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={[...busyKeys].some((key) => key.startsWith(`email-${item.id}-`))} onClick={() => reviewEmailIntake(item.id, "claim")}>{t("steward.emailClaim")}</BusyButton>}
                      {item.status === "reviewing" && <><BusyButton type="button" className="cwk-btn cwk-btn--green" pending={[...busyKeys].some((key) => key.startsWith(`email-${item.id}-`))} onClick={() => reviewEmailIntake(item.id, "accept")}>{t("steward.emailAccept")}</BusyButton><BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={[...busyKeys].some((key) => key.startsWith(`email-${item.id}-`))} onClick={() => reviewEmailIntake(item.id, "reject")}>{t("steward.emailReject")}</BusyButton></>}
                      {["accepted", "rejected"].includes(item.status) && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={[...busyKeys].some((key) => key.startsWith(`email-${item.id}-`))} onClick={() => reviewEmailIntake(item.id, "reopen")}>{t("steward.emailReopen")}</BusyButton>}
                      {/* An accepted email that automatic routing did not already put on a case. */}
                      {item.status === "accepted" && !item.routedCase && !item.caseAttached && startIntake && <button type="button" className="cwk-btn cwk-btn--soft" onClick={() => startIntake({ title: item.subject || "", description: item.text || "" })}>{t("steward.emailOpenCase")}</button>}
                    </div>
                    {emailIntakeFailures.has(item.id) && <p className="composer-not-sent" role="alert">{t(emailIntakeFailures.get(item.id))}</p>}
                  </article>)}
                </section></WorkspaceSection>
              </div>

              <div className="cwk-col" ref={broadcastsSideRef} data-sticky-side-layout="">
                {/* The prototype's dark Compass card, without its invented
                    member question and invented answer: Compass is a real
                    retrieval assistant, so the card says what it can answer
                    and opens it. No seeded Q&A, no chips that do nothing. */}
                {onAssistant && (
                  <WorkspaceSection name="steward-caseload"><div className="cwk-compass">
                    <div className="cwk-compass__head">
                      <span className="cwk-compass__glyph" aria-hidden="true">✦</span>
                      <span className="cwk-compass__eyebrow">{t("cwk.compassEyebrow")}</span>
                    </div>
                    <p className="cwk-compass__body">{t("cwk.compassBody")}</p>
                    <button type="button" className="cwk-btn cwk-btn--gold cwk-btn--wide cwk-compass__cta" onClick={onAssistant}>{t("cwk.compassOpen")}</button>
                  </div></WorkspaceSection>
                )}

                <WorkspaceSection name="steward-checkins"><section id="steward-checkins" className="cwk-card role-section-target" tabIndex="-1">
                  <WorkspaceCardTitle className="cwk-card__title">{t("steward.scanTitle")}</WorkspaceCardTitle>
                  <p className="cwk-card__note">{t("steward.scanSub")}</p>
                  {upcomingCheckinEvents.length === 0 ? (
                    <p className="cwk-empty cwk-empty--inset">{t("steward.scanEmpty")}</p>
                  ) : (
                    <form ref={scanFormRef} className="cwk-form" onSubmit={scan}>
                      <label className="cwk-form__label">{t("steward.scanEventLabel")}
                        <select name="eventId" defaultValue={upcomingCheckinEvents[0]?.id} onChange={() => cameraScannerRef.current?.stop()}>
                          {upcomingCheckinEvents.map((event) => (
                            <option key={event.id} value={event.id}>{[event.title, event.dateLabel, memberEventTimingLabel(event, eventNowMs, t)].filter(Boolean).join(" · ")}</option>
                          ))}
                        </select>
                      </label>
                      <label className="cwk-form__label">{t("steward.scanCodeLabel")}
                        <input ref={scanTokenRef} name="token" className="cwk-input--upper" maxLength="7" autoComplete="off" spellCheck="false" placeholder={t("steward.scanCodePlaceholder")} required />
                      </label>
                      <CameraCheckinScanner ref={cameraScannerRef} pending={scanBusy} onCode={scanCameraCode} />
                      <BusyButton type="submit" className="cwk-btn cwk-btn--green cwk-btn--wide" pending={scanBusy}>{scanBusy ? t("steward.scanning") : t("steward.scanSubmit")}</BusyButton>
                      {scanReceipt && <p role={scanReceipt.role} className={scanReceipt.role === "alert" ? "composer-not-sent" : "cwk-card__note"}>{scanReceipt.message}</p>}
                    </form>
                  )}
                </section></WorkspaceSection>

                <WorkspaceSection name="steward-broadcasts"><section id="steward-broadcasts" className="cwk-card role-section-target" tabIndex="-1">
                  <WorkspaceCardTitle className="cwk-card__title">{t("steward.broadcastsTitle")}</WorkspaceCardTitle>
                  {broadcastAudience.text && <p className="cwk-card__note" role={broadcastAudience.failed ? "alert" : undefined}>{broadcastAudience.text}{broadcastAudience.failed && <> <button type="button" className="cwk-btn cwk-btn--ghost" onClick={broadcastAudience.retry}>{t("steward.tryAgain")}</button></>}</p>}
                  <p className="cwk-card__note">{t("steward.broadcastsSub")}</p>
                  <AnnouncementDrafts api={api} busy={publishBusy} refreshKey={draftsRevision} inUse={activeDraftId} onGone={leaveUsedDraft} onUse={(draft) => broadcastWords.current?.leave(() => {
                    setPairPending(null);
                    const form = composerRef.current;
                    if (!form) return;
                    form.elements.title.value = draft.title;
                    setBroadcastTitleLength(form.elements.title.value.length);
                    form.elements.body.value = draft.body;
                    broadcastBase.current = JSON.stringify([form.elements.title.value, form.elements.body.value]);
                    broadcastDraft.current.cancel();
                    // A new draft: its own key, and no guide from the last one.
                    setHeldGuide(null);
                    setBroadcastGuide(null);
                    setBroadcastGuideEpoch((value) => value + 1);
                    setActiveDraftId(draft.id);
                    setDraftUsed(null);
                    form.elements.title.focus();
                  })} />
                  <form className="cwk-form" onSubmit={requestPublish} ref={composerRef}>
                    <label className="cwk-form__label">{t("steward.broadcastTitleLabel")}
                      <input name="title" maxLength={BROADCAST_TITLE_MAX} aria-describedby={broadcastTitleLimitId} placeholder={t("steward.broadcastTitlePlaceholder")} onChange={(event) => setBroadcastTitleLength(event.target.value.length)} required />
                    </label>
                    <CaseTextLimit id={broadcastTitleLimitId} className="cwk-card__note" count={broadcastTitleLength} max={BROADCAST_TITLE_MAX} pasteHint />
                    <label className="cwk-form__label">{t("steward.broadcastBodyLabel")}<textarea name="body" maxLength="4000" placeholder={t("steward.broadcastBodyPlaceholder")} required /></label>
                    {/* The row carries this to readers of the other language
                        as an "In English / En español" chip — an honest flag
                        beats a silent language switch. */}
                    <label className="cwk-form__label">{t("steward.broadcastLocaleLabel")}
                      <select name="locale" defaultValue={lang}>
                        <option value="en">English</option>
                        <option value="es">Español</option>
                      </select>
                    </label>
                    {api.supportsGuides && <DecisionGuideAttach key={broadcastGuideEpoch} guide={heldGuide && broadcastDraft.current.held() === heldGuide.key ? heldGuide.guide : broadcastGuide} disabled={publishBusy}
                      lockedNote={heldGuide && broadcastDraft.current.held() === heldGuide.key ? "decisionGuide.heldNote" : null} onChange={setBroadcastGuide} />}
                    {draftUsed && <p className="cwk-card__note" role="alert">{preparedAnnouncementUsedText(t, lang, draftUsed, stewardZone)}</p>}
                    <BusyButton type="submit" className="cwk-btn cwk-btn--green cwk-btn--wide" pending={publishBusy}>{publishBusy ? t("steward.publishing") : t("steward.publish")}</BusyButton>
                  </form>
                  <BroadcastFormLifetime draft={broadcastDraft} inFlight={broadcastInFlight} composer={composerRef} base={broadcastBase} words={broadcastWords}
                    extras={{ activeDraftId, guide: broadcastGuide, heldGuide }}
                    restoreExtras={(kept) => { setActiveDraftId(kept.activeDraftId); setDraftUsed(null); setBroadcastGuide(kept.guide); setHeldGuide(kept.heldGuide); setBroadcastGuideEpoch((value) => value + 1); }}
                    setPublishConfirm={setPublishConfirm} setConfirmRetract={setConfirmRetract} setActiveDraftId={setActiveDraftId} setTitleLength={setBroadcastTitleLength} />
                  {confirmRetract && !confirmRetractCache.omitted && !confirmRetractCache.verifying && !confirmRetractCache.verifyError && <ConfirmActionDialog
                    eyebrow={t("steward.retractEyebrow")}
                    title={t("steward.retractConfirmTitle", { title: confirmRetract.title })}
                    effects={[t("steward.retractEffectHidden"), t("steward.retractEffectRead")]}
                    affected={t("steward.retractAffected")}
                    undo={t("steward.retractUndo")}
                    confirmLabel={t("steward.retractConfirm")}
                    busy={busyKeys.has(`retract-${confirmRetract.id}`)}
                    onClose={() => setConfirmRetract(null)}
                    onConfirm={() => { const item = confirmRetract; setConfirmRetract(null); runBusyWrite(busyWriteRef, `retract-${item.id}`, () => run(() => api.retract(item.id), t("steward.retracted.toast"), `retract-${item.id}`)); }}
                  />}
                  {publishConfirm && <BroadcastPublishConfirm title={publishConfirm.title} guideTitle={publishConfirm.guide?.title ?? null} locale={publishConfirm.locale} pairedTitle={publishConfirm.pairedTitle} audience={broadcastAudience.failed ? null : broadcastAudience.text} busy={publishBusy} onPublish={publish} onClose={() => setPublishConfirm(null)} />}
                </section></WorkspaceSection>

                <WorkspaceSection name="steward-broadcasts"><section className="cwk-panel">
                  <div className="cwk-panel__head">
                    <div className="cwk-panel__heading">
                      <span className="cwk-panel__title">{t("steward.recentBroadcasts")}</span>
                      {commonBroadcastSender && <span className="cwk-card__note">{t("steward.broadcastsFrom", { sender: commonBroadcastSender })}</span>}
                      {!broadcastsQ.error && !broadcastsQ.firstPageLoading && <StewardQueueCount animation={fernTool && "fern-steward-broadcasts"} value={broadcastsQ.total ?? broadcastsQ.rows.length} />}
                    </div>
                  </div>
                  <QueueToolbar
                    label={t("steward.broadcastsToolbarLabel")}
                    searchPlaceholder={t("steward.searchBroadcastsPlaceholder")}
                    query={broadcastsQ}
                    chipKey="filter"
                    chips={[
                      { value: "all", label: t("steward.broadcastFilterActive") },
                      { value: "retracted", label: t("steward.broadcastFilterRetracted") },
                    ]}
                  />
                  {broadcastsQ.firstPageLoading && <p className="cwk-empty">{t("steward.loadingMore")}</p>}
                  {!broadcastsQ.loading && !broadcastsQ.error && broadcastsQ.rows.length === 0 && (
                    <p className="cwk-empty">
                      {broadcastsQ.params.filter !== "all" || broadcastsQ.params.search.trim() !== "" ? t("steward.noMatches") : t("steward.broadcastsEmpty")}
                    </p>
                  )}
                  {readCountsError && <p className="cwk-empty" role="status">{t("steward.readCountsUnavailable")}</p>}
                  {manageable.failed && <div className="cwk-empty"><span role="alert">{t("steward.retractUnchecked")}</span> <button type="button" className="cwk-btn cwk-btn--ghost" onClick={manageable.retry}>{t("steward.tryAgain")}</button></div>}
                  {!broadcastsQ.firstPageLoading && broadcastsQ.rows.map((item) => {
                    const readCount = item.readCount != null ? item.readCount : recentReadCounts.get(item.id);
                    const sender = noticeSenderLabel(item.sender, t);
                    return (
                    <div className="cwk-row" key={item.id}>
                      {!commonBroadcastSender && sender?.trim() && <span className="cwk-av" aria-hidden="true">{sender.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join("")}</span>}
                      <div className="cwk-row__main">
                        <div className="cwk-row__top">
                          <span className="cwk-name">{item.title}</span>
                          {item.retracted && <span className="cwk-chip cwk-chip--rest">{t("steward.retracted")}</span>}
                        </div>
                        <p className="cwk-sub">{item.body}</p>
                        <div className="cwk-meta">
                          {!commonBroadcastSender && sender && <span className="cwk-note">{sender}</span>}
                          <span className="cwk-time">{shortDate(item.publishedAt, lang)}</span>
                          {/* readCount null is "not counted", not "nobody read
                              it" — it renders nothing rather than a zero. */}
                          {!item.retracted && readCount != null && (
                            <span className="cwk-note">{readCount === 1 ? t("steward.readByOne", { count: readCount }) : t("steward.readByMany", { count: readCount })}</span>
                          )}
                        </div>
                      </div>
                      {item.retracted && api.restore && (
                        <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={busyKeys.has(`restore-${item.id}`)} aria-label={t("notices.restoreNamed", { title: item.title })} onClick={() => runBusyWrite(busyWriteRef, `restore-${item.id}`, () => run(() => api.restore(item.id), t("notices.restored"), `restore-${item.id}`))}>{t("notices.restore")}</BusyButton>
                      )}
                      {!item.retracted && manageable.has(item.id) && (
                        <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={busyKeys.has(`retract-${item.id}`)} aria-label={t("steward.retractNamed", { title: item.title })} onClick={() => setConfirmRetract(item)}>{t("steward.retract")}</BusyButton>
                      )}
                    </div>
                    );
                  })}
                  <QueuePager query={broadcastsQ} />
                </section></WorkspaceSection>

                {officerQa && (
                  <WorkspaceSection name="steward-qa"><section id="steward-qa" className="cwk-card role-section-target" tabIndex="-1">
                    {officerQa}
                  </section></WorkspaceSection>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      {approvedFiling?.editing ? (
        <OpenedCaseTools caseId={approvedFiling.receipt.caseId} stewardId={data.member.id} api={api} onNotice={safeNotice} onRefresh={reloadCases}
          organizationConfiguration={data.organizationConfiguration} onClose={() => showApprovedFiling(null)} />
      ) : openForm && (
        <FormReviewDialog
          key={openForm.id}
          item={openForm}
          timeZone={stewardZone}
          approved={approvedFiling && { ...approvedFiling, checkReceipt, findable: approvedListed === true }}
          onDownloadApproved={api.loadFormFilingCopy ? () => downloadApprovedCopy(openForm.id) : null}
          recordOpening={api.recordFormOpening}
          openAnswers={api.openFormAnswers}
          template={inboxTemplate(openForm)}
          ownForm={openForm.userId === data.member.id}
          filingReadiness={filingReadiness.formId === openForm.id ? filingReadiness : null}
          filingSupported={Boolean(api.formFilingStatus)}
          verifying={formCache.verifying}
          verifyError={formCache.verifyError}
          onRetryVerify={formCache.retryVerify}
          onRecheckFile={api.recheckFormFile ? recheckFilingAttachment : null}
          leaveReview={(close) => { receiptRun.current++; close(); }}
          onClose={() => {
            if (approvedFiling) showApprovedFiling(null);
            else { receiptRun.current++; setFormId(null); }
          }}
          onAction={handleFormAction}
        />
      )}
      {openRequest && !selectedChat?.thread && (
        <StewardRequestDialog
          key={`${keeperScope}:${scope}:${openRequest.id}`}
          timeZone={stewardZone}
          item={openRequest}
          alerts={alerts}
          linkedCase={caseload.find((row) => openRequest.userId && row.subjectUserId === openRequest.userId && row.status === "active") || null}
          // An old caseload can lack a case opened since, just as a partial one can,
          // whether its own read or the whole desk's got no answer, until a good read.
          activeCaseloadTruncated={deskStale || desk?.caseloadNotReadAgain || (desk?.activeCaseloadTruncated ?? desk?.caseloadTruncated)}
          busyKeys={busyKeys}
          verifying={requestCache.verifying}
          verifyError={requestCache.verifyError}
          onRetryVerify={requestCache.retryVerify}
          onTriage={triageOrConfirm}
          onMessage={api.messageRequest ? messageRequest : undefined}
          onOpenConversation={api.loadSourceLanding ? openRequestChat : undefined}
          chatStatus={selectedChat?.status}
          onOpenCase={(item) => { setRequestId(null); void openCase(item); }}
          onStartIntake={startIntake && !desk?.caseloadUnavailable ? (fields) => {
            if (startIntake(fields)) setRequestId(null);
          } : undefined}
          onClose={() => setRequestId(null)}
        />
      )}
      {confirmClose && !confirmCloseCache.omitted && !confirmCloseCache.verifying && !confirmCloseCache.verifyError && !requestCache.verifying && !requestCache.verifyError && (
        <ConfirmActionDialog
          eyebrow={t("steward.requestEyebrow")}
          title={t("steward.closeConfirmTitle", { name: confirmClose.memberName || t("steward.requestMemberLabel") })}
          effects={[t("steward.closeEffectStatus"), t("steward.closeEffectQueue")]}
          affected={t("steward.closeAffected")}
          undo={t("steward.closeUndo")}
          confirmLabel={t("steward.closeRequest")}
          busy={busyKeys.has(`close-${confirmClose.id}`)}
          onClose={() => setConfirmClose(null)}
          onConfirm={() => { const item = confirmClose; setConfirmClose(null); triageRequest(item, "close"); }}
        />
      )}
      {activeCase && <StewardCaseDialog key={activeCase.id} item={activeCase} actorId={data.member?.id} fileScope={data.member?.organizationId} caseOptions={caseload} api={api} onNotice={safeNotice} updatesUnavailable={desk?.caseUpdatesUnavailable} onClose={() => setCaseId(null)} onCreateTaskFromSource={onCreateTaskFromSource} onResolveSourceTask={onResolveSourceTask} onOpenTask={onOpenTask} onChanged={reloadCases} onRefresh={reloadCases} organizationConfiguration={data?.organizationConfiguration ?? null} payProofClient={payProofClient} retaliationGuide={retaliationGuide} />}
      {thread && <StewardThreadDialog chapterId={stewardChapterId || null} conversationItemsApi={conversationItemsApi} onOpenNamedItem={onOpenNamedItem} key={`${thread.id}:${conversationItemsApi?.scopeKey || ""}`} thread={thread} timeZone={stewardZone} practiceRows={practiceMessages?.get(thread.id)} api={api} actorId={data.member?.id} documents={data.product?.documents || []} canCreateEvent={canCreateMessageEvent ?? (data.roles || []).includes("admin")} onNotice={safeNotice} onClose={() => selectedChat?.thread ? setRequestChat(null) : setThreadId(null)} onAccessRevoked={(id, error) => {
        if (selectedChat?.thread?.id === id) setRequestChat(null);
        revokeThread(id, error);
      }} verifying={threadCache.verifying} verifyError={threadCache.verifyError} onRetryVerify={threadCache.retryVerify} onCreateTaskFromSource={onCreateTaskFromSource} onResolveSourceTask={onResolveSourceTask} renderConnectedActions={renderConnectedActions} onOpenTask={onOpenTask} focusMessageId={landing?.threadId === thread.id ? landing.messageId : null} landedMessage={landed?.threadId === thread.id ? landed.message : null} onLegalHoldChange={(conversationId, held) => setHoldOverrides((current) => ({ ...current, [conversationId]: held }))} onSend={async (conversationId, body, namedItem = null, operationKey = null) => {
        const result = namedItem ? await conversationItemsApi.send(namedItem) : await api.reply(conversationId, body, operationKey);
        if (result?.practice || !mountedRef.current) return result;
        await reload();
        safeNotice(t("steward.replySent"));
        return result;
      }} />}
    </div>
  );
}

function WorkloadIntelligencePanel({ intelligence, configuration, lang, t }) {
  // The last tile of a short row takes
  // the width left over.
  const lastSpanRef = useLoneLastCard();
  if (!intelligence) return null;
  // An applied workload configuration names and hides categories here too.
  const categories = withConfiguredWorkloadCategories(Array.isArray(intelligence.categories) ? intelligence.categories : [], configuredWorkloadCategories(configuration, lang));
  const rebalancing = intelligence.rebalancing || { stewards: [], suggestions: [] };
  const adjusted = adjustedWorkloadPeriod(intelligence, lang);
  const unavailableKey = {
    history_unavailable: "workload.historyUnavailable",
    anonymity_floor: "steward.workloadFloor",
    insufficient_weeks: "steward.workloadWeeks",
    chapter_unavailable: "steward.workloadChapterUnavailable",
    read_error: "steward.workloadReadError",
  }[intelligence.reason] || "steward.workloadReadError";

  return (
    <section className="cwk-panel cwk-workload" aria-labelledby="steward-workload-title">
      <div className="cwk-panel__head">
        <div className="cwk-panel__heading">
          <WorkspaceCardTitle className="cwk-panel__title" id="steward-workload-title">{t("steward.workloadTitle")}</WorkspaceCardTitle>
          {/* The chip names what it counts. */}
          {intelligence.available && <span className="cwk-count">{t(countKey("steward.workloadWeeksCount", intelligence.eligibleWeeks), { count: formatCount(intelligence.eligibleWeeks, lang) })}</span>}
        </div>
        <p className="cwk-panel__note">{t("steward.workloadPrivacy")}</p>
      </div>

      {adjusted && <p className="cwk-panel__note">{t("workload.adjusted", adjusted)}</p>}
      {!intelligence.available && <p className="cwk-empty">{t(unavailableKey)}</p>}
      {intelligence.available && (
        <div className="cwk-workload__body">
          <div className="cwk-workload__trends" ref={lastSpanRef} role="group" aria-label={t("steward.workloadTrends") }>
            {categories.map((category) => (
              <article className="cwk-workload__trend" key={category.key}>
                <strong>{category.name ?? t(`workload.cat.${category.key}`)}</strong>
                {/* The two numbers stay on one line;
                    when they apply is the caption under them. */}
                <span className="cwk-workload__value">{t("steward.workloadForecastValue", { latest: formatCount(category.latest, lang), forecast: formatCount(category.forecast4Weeks, lang) })}</span>
                <small>{t("steward.workloadForecastWhen")}</small>
                {/* The direction is a chip. Each of these
                    is work waiting, so rising is amber, falling green, steady neutral. */}
                <span><Chip tone={category.slope > 0 ? "due" : category.slope < 0 ? "ok" : "neutral"} size="compact" data-trend={category.slope > 0 ? "rising" : category.slope < 0 ? "falling" : "steady"}>{category.slope !== 0 && <span aria-hidden="true">{category.slope > 0 ? "↑ " : "↓ "}</span>}{t(category.slope > 0 ? "steward.workloadRising" : category.slope < 0 ? "steward.workloadFalling" : "steward.workloadSteady", { slope: Math.abs(category.slope) })}</Chip></span>
              </article>
            ))}
          </div>
        </div>
      )}

      {intelligence.available && <div className="cwk-workload__rebalance">
        {/* The panel's most actionable section is
            titled as a section, not in a footnote size. */}
        <h2 className="cwk-workload__section-title">{t("steward.workloadRebalance")}</h2>
        {(rebalancing.stewards || []).length > 0 && (
          <div className="cwk-workload__roster">
            {rebalancing.stewards.map((steward) => (
              <span key={steward.userId || steward.id}>
                {t("steward.workloadStewardCounts", {
                  name: steward.name, active: steward.activeCases,
                  due: steward.dueSoon, overdue: steward.overdue,
                })}
              </span>
            ))}
          </div>
        )}
        {(rebalancing.suggestions || []).length === 0
          ? <p className="cwk-empty">{t("steward.workloadNoSuggestions")}</p>
          : (
            <ul className="cwk-workload__suggestions">
              {rebalancing.suggestions.map((suggestion) => (
                <li key={`${suggestion.fromUserId || suggestion.fromId}-${suggestion.toUserId || suggestion.toId}`}>
                  {t("steward.workloadSuggestion", {
                    count: suggestion.reviewCount,
                    from: suggestion.fromName,
                    to: suggestion.toName,
                  })}
                </li>
              ))}
            </ul>
          )}
      </div>}
    </section>
  );
}

// The first message to the member of a request this Steward holds. The
// words are kept like every other unsaved text (src/lib/keptDrafts.jsx): a
// closed dialog, a check of access or a refusal leaves them, a sign-out asks
// and drops them. The key goes with the words it was sent with, so the same
// words sent again after a lost answer are one message, and changed words are
// a new one.
const EMPTY_REQUEST_MESSAGE = { body: "", attempts: [] };
// The keeper owns each draft. A confirmed send clears the box when it holds the
// sent words, also when they were changed and typed back meanwhile; other words
// and other unresolved sends survive a late answer, even after remount.
const requestSendOutcomes = new WeakMap();
const clearedRequestDrafts = new WeakSet();
function remainingAttempts(draft) {
  return draft.attempts.filter((attempt) => {
    const outcome = requestSendOutcomes.get(attempt);
    return outcome?.pending || outcome?.unconfirmed;
  });
}

function RequestMessageBox({ item, onMessage }) {
  const { t } = useLang();
  const [draft, setDraft] = useState(EMPTY_REQUEST_MESSAGE);
  const body = clearedRequestDrafts.has(draft) ? "" : draft.body;
  const kept = useKeptForm(`request:${item.id}:message`, {
    read: () => body.trim() || remainingAttempts(draft).length ? draft : null,
    label: () => t("steward.leave.requestMessage", { name: item.memberName }),
    reset: () => setDraft(EMPTY_REQUEST_MESSAGE),
    restore: setDraft,
  });
  const [sending, setSending] = useState(false);
  const writeRef = useRef(new Set());
  const labelId = useId();
  const emptyId = useId();
  const words = body.trim();
  const previous = draft.attempts.find((attempt) => attempt.words === words && !requestSendOutcomes.get(attempt)?.confirmed);
  const busy = sending || kept.saving || draft.attempts.some((attempt) => requestSendOutcomes.get(attempt)?.pending);
  const outcome = requestSendOutcomes.get(previous);
  const warning = outcome?.unconfirmed;
  const failure = outcome?.failure;
  let reason = failure && t(failure);
  if (warning && failure) {
    reason = failure === "steward.requestMessageFailed"
      ? t("steward.requestMessageRetryRefused")
      : t("steward.requestMessageRetryResult", { reason });
  }

  function submit(event) {
    event.preventDefault();
    if (!words || busy) return undefined;
    return runBusyWrite(writeRef, "send", async () => {
      const attempt = previous ?? { words, key: createOperationKeys().mint() };
      const others = remainingAttempts(draft).filter((other) => other !== attempt);
      const value = { body, attempts: [...others, attempt] };
      requestSendOutcomes.set(attempt, { pending: true, unconfirmed: warning });
      setDraft(value);
      setSending(true);
      try {
        const failure = await kept.save(() => onMessage(item.id, words, attempt.key));
        if (failure === "steward.requestMessageUnconfirmed") {
          requestSendOutcomes.set(attempt, { unconfirmed: true });
        } else if (failure) {
          requestSendOutcomes.set(attempt, { unconfirmed: warning, failure });
        } else {
          requestSendOutcomes.set(attempt, { confirmed: true });
          clearedRequestDrafts.add(value);
          const sent = (now) => now.body.trim() === words;
          // Asked of the draft as it is now, on this visit or a later one.
          kept.forget((now) => {
            if (sent(now)) clearedRequestDrafts.add(now);
            return sent(now) && !others.length;
          });
          setDraft((now) => sent(now) ? { body: "", attempts: others } : now);
        }
      } finally { setSending(false); }
    });
  }

  return (
    <section className="detail-record" aria-labelledby={labelId}>
      <h3 id={labelId}>{t("steward.requestMessageTitle")}</h3>
      <form className="stack-form" onSubmit={submit}>
        <p>{t("steward.requestMessageHint")}</p>
        <label>{t("steward.requestMessageLabel")}
          <textarea value={body} maxLength={4000} onChange={(event) => { const body = event.target.value; setDraft((now) => ({ ...now, body })); }} />
        </label>
        {(warning || reason) && <p className="composer-not-sent" role="alert">
          {warning && t(failure ? "steward.requestMessageEarlier" : "steward.requestMessageUnconfirmed")} {reason}
        </p>}
        <div className="cwk-actions">
          {/* blocked-control: the line under the box says a message is needed first */}
          <BusyButton className="cwk-btn cwk-btn--green" type="submit" pending={busy} disabled={!words} aria-describedby={!words ? emptyId : undefined}>{t("steward.requestMessageSend")}</BusyButton>
        </div>
        {!words && <p id={emptyId}>{t("steward.requestMessageEmpty")}</p>}
      </form>
    </section>
  );
}

// The request takes no message now: it was closed, or it is not known to be
// this Steward's. Words typed for it, and a send that was never confirmed, stay
// readable here until they are discarded (as KeptLeftover does for a form).
function RequestMessageLeftover({ item }) {
  const { t } = useLang();
  const [draft, setDraft] = useState(EMPTY_REQUEST_MESSAGE);
  const body = clearedRequestDrafts.has(draft) ? "" : draft.body.trim();
  const attempts = remainingAttempts(draft);
  const left = Boolean(body || attempts.length);
  const kept = useKeptForm(`request:${item.id}:message`, {
    read: () => (left ? draft : null),
    label: () => t("steward.leave.requestMessage", { name: item.memberName }),
    reset: () => setDraft(EMPTY_REQUEST_MESSAGE),
    restore: setDraft,
  });
  if (!left) return null;
  const busy = kept.saving || attempts.some((attempt) => requestSendOutcomes.get(attempt)?.pending);
  const unconfirmed = attempts.some((attempt) => requestSendOutcomes.get(attempt)?.unconfirmed);
  const line = unconfirmed ? "steward.requestMessageLeftUnconfirmed"
    : item.status === "closed" ? "steward.leave.closedMeanwhile" : "steward.requestMessageLeft";
  const words = [...new Set([...attempts.map((attempt) => attempt.words), ...(body ? [body] : [])])];
  return (
    <div className="cwk-workspace__guard" role="status">
      {!busy && <p>{t(line)}</p>}
      {words.map((text) => <p key={text} style={{ whiteSpace: "pre-wrap" }}>{text}</p>)}
      <p className="cwk-workspace__guard-actions">
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => { kept.gone(); setDraft(EMPTY_REQUEST_MESSAGE); }}>{t("leave.discard")}</BusyButton>
      </p>
    </div>
  );
}

// In the request detail, Close is named for the request so it is never
// confused with the dialog's own close button.
function RequestTriageActions({ item, busyKeys, onTriage, className = "cwk-actions", closeLabelKey = "steward.close", children }) {
  const { t } = useLang();
  return (
    <div className={className}>
      {item.status === "requested" && (
        <BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={busyKeys.has(`ack-${item.id}`)} onClick={() => onTriage(item, "acknowledge")}>{t("steward.acknowledge")}</BusyButton>
      )}
      {item.status !== "closed" && (
        <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={busyKeys.has(`close-${item.id}`)} onClick={() => onTriage(item, "close")}>{t(closeLabelKey)}</BusyButton>
      )}
      {children}
    </div>
  );
}

// A member request opened from its row: who asked, about what, where it
// stands and when, with the same Acknowledge and Close as the row. The request
// record carries no subject or body of its own; the lesson the member asked
// from is the only topic there is, or the situation of the Steward alert it
// came from, which stays in Member support with the member's words.
function StewardRequestDialog({ item, alerts, timeZone, linkedCase = null, activeCaseloadTruncated = false, busyKeys, verifying = false, verifyError = false, onRetryVerify = null, onTriage, onMessage, onOpenCase, onOpenConversation, chatStatus, onStartIntake, onClose }) {
  const { t, lang } = useLang();
  const partialCaseloadId = useId();
  if (verifying || verifyError) {
    return <DialogAccessVerificationBody eyebrow={t("steward.requestEyebrow")} verifyError={verifyError} onRetryVerify={onRetryVerify} onClose={onClose} />;
  }
  const alert = requestAlert(alerts.alerts, item);
  const topic = requestTopicLabel(item, lang, t) || (alert ? alertSituation(alert, lang) : "");
  return (
    <Dialog eyebrow={t("steward.requestEyebrow")} title={item.memberName} onClose={onClose} size="detail">
      <section className="detail-record">
        {(alert || !topic) && <RequestAlertNote alert={alert} alerts={alerts} closed={item.status === "closed"} linked={Boolean(item.alertId)} onLeave={onClose} />}
        <h3>{t("steward.requestDetailsTitle")}</h3>
        <dl className="detail-facts">
          <div><dt>{t("steward.requestMemberLabel")}</dt><dd>{item.memberName}</dd></div>
          <div><dt>{t("steward.requestTopicLabel")}</dt><dd>{topic || t("steward.valueDash")}</dd></div>
          <div><dt>{t("steward.requestStatusLabel")}</dt><dd>{STATUS_KEY[item.status] ? t(STATUS_KEY[item.status]) : item.status}</dd></div>
          <div><dt>{t("steward.requestCreatedLabel")}</dt><dd>{formatGroupMoment(item.createdAt, lang, timeZone) || t("steward.valueDash")}</dd></div>
        </dl>
        <RequestTriageActions item={item} busyKeys={busyKeys} onTriage={onTriage} className="detail-record__actions" closeLabelKey="steward.closeRequest">
          {!linkedCase && item.status !== "closed" && item.userId && onStartIntake && (
            <>
              {/* blocked-control: the linked text explains why the active caseload must be checked first */}
              <button className="cwk-btn cwk-btn--ghost" type="button" disabled={activeCaseloadTruncated}
                aria-describedby={activeCaseloadTruncated ? partialCaseloadId : undefined} onClick={() => onStartIntake({
                  member: { userId: item.userId, fullName: item.memberName, chapterName: item.chapterName },
                  title: requestTopicLabel(item, lang, t) || "",
                })}>{t("caseIntake.openFromRequest")}</button>
              {activeCaseloadTruncated && <p id={partialCaseloadId} role="status">{t("caseIntake.requestActiveCaseloadPartial")}</p>}
            </>
          )}
          {item.heldByMe && item.status === "acknowledged" && item.conversationId && onOpenConversation && (
            <>
              <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => onOpenConversation(item.conversationId)}>{t("steward.requestOpenChat")}</button>
              {chatStatus && <p role={chatStatus === "loading" ? "status" : "alert"}>{t(`linkedMessage.${chatStatus}`)}</p>}
            </>
          )}
        </RequestTriageActions>
        {linkedCase && (
          <div className="detail-record__actions">
            <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => onOpenCase(linkedCase)}>{t("steward.requestOpenCase", { reference: linkedCase.reference })}</button>
          </div>
        )}
      </section>
      {onMessage && (item.heldByMe && item.status === "acknowledged"
        ? <RequestMessageBox key={item.id} item={item} onMessage={onMessage} />
        : <RequestMessageLeftover key={`left:${item.id}`} item={item} />)}
    </Dialog>
  );
}

// The undated case can fall outside the active caseload window. After the
// same access audit, open its case tools directly, without a synthetic row.
function OpenedCaseTools({ caseId, stewardId, api, onNotice, onRefresh, organizationConfiguration, onClose }) {
  const { t } = useLang();
  const guard = useCaseDialogCloseGuard(onClose, { used: useKeptNames(`case:${caseId}:`).length > 0 });
  return (
    <Dialog eyebrow={t("steward.caseEyebrow")} title={t("casework.workspace.open.deadline")} onClose={onClose} size="detail" {...guard.dialog}>
      {guard.question}
      <StewardPanels>
        <CaseworkOperationsPanel caseId={caseId} api={api} onNotice={onNotice} onChanged={onRefresh} onRefresh={onRefresh}
          organizationConfiguration={organizationConfiguration} deadlineStewardId={stewardId} canManageAccess={false} />
      </StewardPanels>
    </Dialog>
  );
}

// Detail view for one assigned case: the facts the row summarizes, then the
// member's update timeline (read through the same assignee-scoped RLS). The
// facts stay read-only; the steward's writes (title, step, deadlines) live in
// the case tools below, and the facts link straight to the step editor there.
export function StewardCaseDialog({ item, actorId, fileScope, caseOptions = [], api, onNotice, updatesUnavailable = false, onClose, onCreateTaskFromSource = null, onResolveSourceTask = null, onOpenTask = null, onChanged = null, onRefresh = null, organizationConfiguration = null, payProofClient = null, retaliationGuide = null }) {
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const [, setToolsReady] = useState(false);
  const [noteRevision, setNoteRevision] = useState(0);
  // The case tools mount only their selected tab, so the step editor is asked
  // for: the tools open Steps (holding the switch if a form there has unsaved
  // input) and move focus to the editor. (AS2, AS5): what the documents panel shows, for the meeting guide,
  // and its request for the outline of what was agreed.
  const [caseFiles, setCaseFiles] = useState(null);
  const [agreedRequest, setAgreedRequest] = useState(0);
  const closeGuard = useCaseDialogCloseGuard(onClose, { used: useKeptNames(`case:${item.id}:`).length > 0 });
  return (
    <Dialog eyebrow={t("steward.caseEyebrow")} title={`${item.reference} — ${item.title}`} onClose={onClose} size="detail" {...closeGuard.dialog}>
      {closeGuard.question}
      {onCreateTaskFromSource && <SourceTaskAction sourceKind="case" sourceId={item.id} onCreate={onCreateTaskFromSource} onResolve={onResolveSourceTask} onOpenTask={onOpenTask} className="cwk-btn cwk-btn--soft" />}
      {api.loadCaseDetails && <CaseDetailsSummary caseId={item.id} loadDetails={api.loadCaseDetails} />}
      <section className="detail-record">
        <h3>{item.memberName}</h3>
        <dl className="detail-facts">
          <div><dt>{t("steward.caseTypeLabel")}</dt><dd>{caseTypeLabel(item.caseType, t)}</dd></div>
          {/* A case read without its step deadlines never says that it has none. */}
          <div><dt>{t("steward.caseDeadlineLabel")}</dt><dd>{item.stepDeadlinesUnread && item.deadline
            ? [stewardDeadlineText(item, t, lang), stewardMeetingGuide(lang).deadlineUnread].filter(Boolean).join(". ")
            : stewardDeadlineText(item, t, lang)}</dd></div>
          {item.coordinatorName && <div><dt>{t("steward.caseCoordinator")}</dt><dd>{item.coordinatorName}</dd></div>}
          {item.assignedAt && <div><dt>{t("steward.caseAssignedLabel")}</dt><dd>{shortDate(item.assignedAt, lang)}</dd></div>}
        </dl>
        {/* Quiet leadership attribution (SOL-20260813-07): the steward is
            authorized to read the President's review record, so the desk
            where the case is worked says who reviewed it and when. Absent
            covers both "never reviewed" and a failed review read — the
            dialog never asserts either. */}
        {item.review && <p className="detail-record__note cwk-review-note">{t("cases.presidentReviewed", { name: item.review.reviewerName, date: formatReaderDay(item.review.reviewedAt, lang, zones, viewerTimeZone(zones, item.chapterId)) })}</p>}
      </section>
      <StewardHelpRequest item={item} api={api} />
      {payProofClient && <CaseHandoff client={payProofClient} caseId={item.id} />}
      <StewardMeetingGuide item={item} api={api} files={api?.loadCaseFiles ? caseFiles : undefined} updatesUnavailable={updatesUnavailable} retaliationGuide={retaliationGuide}
        deadlineText={item.nextDeadline?.dueOn || item.deadline ? stewardDeadlineText(item, t, lang) : ""}
        onStartAgreed={api?.addStewardCaseNote ? () => setAgreedRequest((value) => value + 1) : null} />
      {api?.loadCaseFiles && <StewardCaseFiles key={JSON.stringify([actorId, fileScope, item.id])} caseId={item.id} ownerId={item.subjectUserId} actorId={actorId} api={api} onChanged={onChanged} onFiles={setCaseFiles} onPanelLoadFailed={() => setCaseFiles("failed")} />}
      {!api?.loadCaseHistory && <section className="detail-record">
        <h3>{t("steward.caseUpdatesTitle")}</h3>
        {/* Three honest timeline states: a failed read says so (never "no
            updates yet"), and a per-case window smaller than the case's
            TRUE total (the RPC reports it) admits exactly how much is
            omitted. Empty genuinely means never updated. */}
        {updatesUnavailable && <p>{t("steward.caseUpdatesUnavailable")}</p>}
        {!updatesUnavailable && item.updates.length === 0 && <p>{t("steward.caseUpdatesEmpty")}</p>}
        {!updatesUnavailable && (item.updatesTotal ?? 0) > item.updates.length && (
          <p><small>{t("steward.caseUpdatesTruncated", { shown: item.updates.length, total: item.updatesTotal })}</small></p>
        )}
        {!updatesUnavailable && item.updates.length > 0 && (
          <ul className="detail-record__list">
            {item.updates.map((update) => (
              <li key={update.id}>
                <small>{item.memberName} · {shortDate(update.createdAt, lang)}</small>
                <CaseNoteBody as="span" className="detail-record__note" body={update.body} mentions={update.mentions || []} />
              </li>
            ))}
          </ul>
        )}
      </section>}
      {api?.loadCaseHistory && !api?.loadCaseworkCase && <CaseHistoryTimeline caseId={item.id} api={api} refreshKey={noteRevision} />}
      {payProofClient && item.id && payProofLogEnabled(organizationConfiguration) && <CaseAttachedPayProofPanel client={payProofClient} caseId={item.id} organizationConfiguration={organizationConfiguration} />}
      {/* A saved steward note also re-reads the case history beside it. */}
      <StewardCaseNoteForm key={item.id} caseId={item.id} caseReference={item.reference} agreedRequest={agreedRequest} handoffContext={sharedCaseHandoffContext(item, "", { updatesUnavailable })}
        onAdd={api.addStewardCaseNote} onSaved={() => { setNoteRevision((value) => value + 1); return onChanged?.(); }} onNotice={onNotice} />
      {/* The member's entries in the chapter Contact Log, and a new one. */}
      {item.subjectUserId && api.loadMemberContacts && <MemberContactLog key={`contacts:${item.id}`} api={api} memberId={item.subjectUserId} caseId={item.id} caseReference={item.reference} />}
      {api?.loadCaseworkCase && <CaseworkOperationsPanel panelStatusId={`casework-step-status-${item.id}`} onPanelLoadFailed={() => setToolsReady(false)} caseId={item.id} caseOptions={caseOptions} api={api} onNotice={onNotice} onChanged={onChanged} onRefresh={onRefresh} onReadyChange={setToolsReady} organizationConfiguration={organizationConfiguration} historyRefreshKey={noteRevision} caseDeadline={item.deadline || null} canManageAccess={false} />}
    </Dialog>
  );
}

// The dialog owns its message history now (UB-DESK-01): the desk list no
// longer hauls a global 600-message fetch, so opening a thread loads its
// newest window through the thread-message pager and "load earlier" walks
// back through history with the thread's TRUE total always on show. Old api
// doubles without the pager fall back to whatever messages the thread row
// carries (the pre-paging shape).
function MessageEventLimitInput({ t, name, label, limit, maxLength, minLength, placeholder }) {
  const helpId = useId();
  const [count, setCount] = useState(0);
  const [rejected, setRejected] = useState(false);
  const rule = t(limit.rule, limit);
  return <>
    <label>{t(label)}
      <input name={name} required pattern={limit.pattern} minLength={minLength} maxLength={maxLength} placeholder={placeholder}
        title={rule} aria-describedby={helpId} aria-invalid={rejected || undefined}
        onInput={({ currentTarget }) => {
          const { value } = currentTarget;
          if (minLength !== undefined) {
            // The save trims the title and the server counts Unicode code points.
            const belowMinimum = value !== "" && Array.from(value.trim()).length < minLength;
            currentTarget.setCustomValidity(belowMinimum ? rule : "");
          }
          setCount(value.length);
          if (currentTarget.validity.valid) setRejected(false);
        }}
        onInvalid={({ currentTarget }) => {
          const { patternMismatch, tooShort, tooLong, customError } = currentTarget.validity;
          setRejected(patternMismatch || tooShort || tooLong || customError);
        }}
      />
    </label>
    <small id={helpId} className="cwk-note">
      {rejected ? <span role="alert">{rule}</span> : rule}
      <EventTextCount t={t} count={count} max={maxLength} />
    </small>
  </>;
}

// What one reply with a task or form says; null without one.
const namedItemIntent = (body, item) => item ? JSON.stringify(["named-item", body, item.kind, item.id]) : null;

function StewardThreadDialog({ conversationItemsApi = null, onOpenNamedItem = null, thread, timeZone, chapterId = null, practiceRows, api = null, actorId = "", documents = [], canCreateEvent = false, onNotice = () => {}, onClose, onAccessRevoked = null, verifying = false, verifyError = false, onRetryVerify = null, onSend, onCreateTaskFromSource = null, onResolveSourceTask = null, renderConnectedActions = null, onOpenTask = null, onLegalHoldChange = null, focusMessageId = null, landedMessage: hydratedMessage = null }) {
  const { t, lang } = useLang();
  const replyKey = `steward-thread:${thread.id}:reply`;
  const noteKey = `steward-thread:${thread.id}:note`;
  const [contactNoteDraft, setContactNoteDraft, noteSavedAs, keptNote] = useKeptDraft(noteKey, "", {
    label: () => t("leave.privateNote"), isEmpty: (text) => !text.trim(),
  });
  const threadDomId = useId();
  // The exact message a link named when it is older than the newest window the
  // pager loaded: the desk's hydration may already carry it (an unknown thread),
  // otherwise this dialog fetches it once its own window has arrived.
  const [fetchedMessage, setFetchedMessage] = useState(null);
  const [historyRefused, setHistoryRefused] = useState(false);
  // A write that started before a parallel write was refused
  // reads the refusal when it lands, not the state it started with.
  const historyRefusedRef = useRef(false);
  historyRefusedRef.current = historyRefused;
  // The refusal an event's Create met; Create then says why it is
  // unavailable instead of being refused again.
  const [eventRefusedKey, setEventRefusedKey] = useState(null);
  const [messageLanding, setMessageLanding] = useState(null);
  const [messageRetry, setMessageRetry] = useState(0);
  const messageRun = useRef(0);
  const requestedMessage = useRef(null);
  const [sendingHere, setBusy] = useState(false);
  const [history, setHistory] = useState({ messages: [], earlierCursor: null, total: 0, loading: true, error: false });
  const [contactNotes, setContactNotes] = useState([]);
  const [contactNotesLoading, setContactNotesLoading] = useState(Boolean(api?.listContactNotes));
  const [contactNotesError, setContactNotesError] = useState(false);
  const [noteBusy, setNoteBusy] = useState(false);
  // A reply or private note that failed says so beside its box until the next
  // attempt; the text stays in the box either way.
  const [sendFailureKey, setSendFailureKey] = useState(null);
  // This draft's sends. A reply that comes back brings its own.
  const [sends, setSends] = useState(createDraftSends);
  // A reply refused for lost access offers no Retry; nothing changes by pressing it.
  const [sendAccessRefused, setSendAccessRefused] = useState(false);
  const [noteFailureKey, setNoteFailureKey] = useState(null);
  // A note refused for lost access offers no Try again; nothing changes by pressing it.
  const [noteAccessRefused, setNoteAccessRefused] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const sendFormRef = useRef(null);
  const noteFormRef = useRef(null);
  const [eventSource, setEventSource] = useState(null);
  // The meeting is this chapter's, so its time is on the chapter's clock.
  const eventZone = useGroupEntryZone({ chapterId });
  const eventClockId = useId();
  const eventPrefix = `steward-thread:${thread.id}:event:`;
  const eventKey = eventSource ? eventPrefix + eventSource.id : null;
  // A wall minute, even one typed before the clock arrived, belongs to
  // this message's draft. A late answer may retire only the revision sent.
  const [eventTime, setEventTime] = useState(null);
  const latestEventTime = useRef(null);
  function rememberEventTime(value) {
    latestEventTime.current = value;
    setEventTime(value);
  }
  const visibleTime = eventTime?.key === eventKey ? eventTime : null;
  const keptEvent = useKeptFields(eventKey, {
    label: () => t("leave.newEvent"),
    except: ["startsAt"],
    also: {
      read: () => latestEventTime.current?.key === eventKey ? latestEventTime.current : null,
      restore: rememberEventTime,
      reset: () => rememberEventTime(null),
    },
  });
  function changeEventTime(event) {
    const wall = event.target.value;
    rememberEventTime(wall ? { key: eventKey, wall, zone: eventZone, revision: newMessageDraftId() } : null);
  }
  function reviseEvent(event) {
    if (event.target.name !== "startsAt" && latestEventTime.current?.key === eventKey) {
      rememberEventTime({ ...latestEventTime.current, revision: newMessageDraftId() });
    }
  }
  // One in-memory revision owns the words and the item. Replacing it, even with
  // the same words, keeps an older answer from emptying the box.
  const [reply, setReply] = useState(null);
  const replyDraft = reply?.text ?? "";
  const attachedItem = reply?.item ?? null;
  // Invalidate a pending Put back synchronously, even before React commits
  // the change. A reply can go from empty to sent and back to empty.
  const replyChange = useRef(0);
  const editReply = (changes) => {
    replyChange.current += 1;
    const revision = newMessageDraftId();
    setReply((current) => ({ text: current?.text ?? "", item: current?.item ?? null, ...changes, revision, sends }));
  };
  const setReplyDraft = (text) => editReply({ text });
  const setAttachedItem = (item) => editReply({ item });
  const hasReply = Boolean(replyDraft.trim() || attachedItem);
  const restoredRevision = useRef(null);
  const keptReply = useKeptForm(replyKey, {
    read: () => hasReply ? reply : null,
    restore: (value) => { replyChange.current += 1; restoredRevision.current = value.revision; if (value.sends) setSends(value.sends); setReply(value); },
    reset: () => { replyChange.current += 1; setReply(null); setSends(createDraftSends()); setSendFailureKey(null); },
    canDiscard: () => !sendingHere,
    label: () => t("leave.message"),
  });
  // If the window was replaced mid-send, hold that submission here too.
  // Editing the reopened draft starts a separate revision.
  const busy = sendingHere || (keptReply.saving && reply?.revision === restoredRevision.current);
  const eventSummaryHelpId = useId();
  const [eventBusy, setEventBusy] = useState(false);
  // Send and cancel-scheduled share `busy`, so they share one
  // lock; the contact note and the event each have their own.
  const threadWriteRef = useRef(new Set());
  const [scheduleFor, setScheduleFor] = useState("");
  const [resourceId, setResourceId] = useState("");
  // Only what was sent when no answer came can go again as the same message.
  const shownFailureKey = sendFailureKey === "offline.unconfirmed" && !attachedItem
    && sends.canRepeat(messageSendIntent(replyDraft.trim(), resourceId, scheduleFor ? zonedDateTimeInputToIso(scheduleFor, timeZone) : null))
    ? "offline.unconfirmedMessage" : sendFailureKey;
  // Nothing left in the box: that message is over, and so is what was said of it.
  const draftsEnded = useRef(0);
  const endDraft = () => {
    draftsEnded.current += 1;
    sends.clear();
    if (sendFailureKey === "offline.unconfirmed" || sendFailureKey?.startsWith("inbox.scheduleAlready")) setSendFailureKey(null);
  };
  const [scheduled, setScheduled] = useState([]);
  const [scheduledFailed, setScheduledFailed] = useState(false);
  const [cancelledScheduled, setCancelledScheduled] = useState([]);
  const [cancelledFailed, setCancelledFailed] = useState(false);
  const cancelledRequest = useRef(0);
  const contactNotesGen = useRef(0);
  const scheduledGen = useRef(0);
  const scheduledOpen = useRef(false);
  const gen = useRef(0);

  const loadNewest = useCallback(async () => {
    const g = ++gen.current;
    if (!api?.loadThreadMessages) {
      const fallback = thread.messages || [];
      setHistory({ messages: fallback, earlierCursor: null, total: fallback.length, loading: false, error: false });
      return;
    }
    setHistory((prev) => ({ ...prev, loading: true, error: false }));
    try {
      const page = await api.loadThreadMessages(thread.id);
      if (gen.current !== g) return;
      setHistory({ messages: page.messages, earlierCursor: page.earlierCursor, total: page.total ?? page.messages.length, loading: false, error: false });
    } catch {
      if (gen.current === g) setHistory((prev) => ({ ...prev, loading: false, error: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, thread.id]);

  useEffect(() => {
    loadNewest();
    return () => { gen.current += 1; };
  }, [loadNewest]);

  // After a send with no answer: a failed read here changes nothing on screen,
  // the line beside the reply box already says what is not known.
  async function readNewestQuietly() {
    if (!api?.loadThreadMessages) return;
    const g = gen.current;
    const { state, value: page } = await readResult(() => api.loadThreadMessages(thread.id));
    if (state === READ_STATES.failed || gen.current !== g || !page?.messages) return;
    setHistory((current) => {
      const known = new Set(page.messages.map((row) => row.id));
      return { ...current, messages: [...current.messages.filter((row) => !known.has(row.id)), ...page.messages], total: page.total ?? current.total };
    });
  }

  const landedMessage = fetchedMessage ?? hydratedMessage;
  // The visible history: the pager's window plus the exact message, in
  // chronological position. The pager's own cursor and total are untouched, so
  // "load earlier" walks on as usual and dedupes the message when its page comes.
  // After a refused reply the steward may no longer read this thread,
  // so the linked message and the demo practice rows leave with the history.
  const messages = useMemo(() => (historyRefused ? [] : overlayDemoMessages(mergeLandedMessage(history.messages, landedMessage), practiceRows)),
    [historyRefused, history.messages, landedMessage, practiceRows]);
  const itemRead = useConversationItems(conversationItemsApi, "private", messages.filter((row) => row.body !== "" && !isRedactedMessage(row)).map((row) => row.id));
  // Staff see each conversation's newest 25 (the server answers the
  // size), plus member messages awaiting a confirmed steward reply.
  // Older answered messages return from Archived; archiving by hand
  // is for members, so this desk offers no Archive.
  const archive = useMessageArchive({ api, messages, scopeKey: `${actorId}:${thread.id}`, focusMessageId, readerPerspective: "steward" });
  useEffect(() => () => { messageRun.current += 1; }, []);
  // The dialog's own hydrated copy belongs to the reader it was fetched for.
  const dialogReader = useRef(actorId);
  useEffect(() => {
    if (dialogReader.current === actorId) return;
    dialogReader.current = actorId;
    messageRun.current += 1;
    // The previous reader's instruction is void: mark it asked, so the effect
    // below (which runs in this same commit, often with the new reader's api)
    // does not ask for it again as the new reader.
    requestedMessage.current = focusMessageId;
    setFetchedMessage(null);
    setMessageLanding(null);
  }, [actorId, focusMessageId]);
  useEffect(() => {
    // After a refusal the linked message is not read again (the
    // empty list would otherwise look like it still has to be fetched).
    if (!focusMessageId || historyRefused || history.loading || history.error) return;
    if (requestedMessage.current === focusMessageId) return;
    if (messages.some((message) => message.id === focusMessageId)) return;
    if (!api?.loadSourceLanding) return;
    requestedMessage.current = focusMessageId;
    const run = ++messageRun.current;
    setMessageLanding("loading");
    api.loadSourceLanding({ conversationId: thread.id, messageId: focusMessageId }).then((result) => {
      if (run !== messageRun.current) return;
      if (!result?.message) {
        setMessageLanding("unavailable");
        return;
      }
      setFetchedMessage(result.message);
      setMessageLanding(null);
    }).catch((error) => {
      if (run !== messageRun.current) return;
      setMessageLanding(isPermissionRefusal(error) || isSourceGone(error) ? "unavailable" : "failed");
    });
  }, [api, focusMessageId, history.error, history.loading, historyRefused, messages, messageRetry, thread.id]);
  useLandOnMessage(focusMessageId, threadDomId, messages);
  // The desk opens at the newest message with the reply box under it.
  // A failed send's line is the end while it shows, so it is never pushed out
  // of view by a reply that did arrive.
  const threadListRef = useRef(null);
  const sendAlertRef = useRef(null);
  const [sendEnd] = useState(() => ({ get current() { return sendAlertRef.current ?? sendFormRef.current; } }));
  const expectOwnMessage = useNewestInView(threadListRef, archive.visible, { focusMessageId, endRef: sendEnd });
  const showEarlier = usePrependAnchor(threadListRef, messages, { status: history.loading ? "loading" : "idle", loadEarlier });

  const loadContactNotes = useCallback(async () => {
    if (!api?.listContactNotes) return;
    const g = ++contactNotesGen.current;
    setContactNotesLoading(true);
    setContactNotesError(false);
    try {
      const rows = await api.listContactNotes(thread.id);
      if (contactNotesGen.current !== g) return;
      setContactNotes(Array.isArray(rows) ? rows : []);
    } catch {
      if (contactNotesGen.current !== g) return;
      setContactNotesError(true);
    } finally {
      if (contactNotesGen.current === g) setContactNotesLoading(false);
    }
  }, [api, thread.id]);

  useEffect(() => {
    loadContactNotes();
    return () => { contactNotesGen.current += 1; };
  }, [loadContactNotes]);

  const loadScheduled = useCallback(async () => {
    if (!api?.listScheduled) return;
    const g = ++scheduledGen.current;
    scheduledOpen.current = true;
    // A failed read says so: an empty list would tell the steward nothing is
    // scheduled, and they could schedule the same message twice
    // (SYS-UG-SHARED-SWALLOWED-ERROR-GUARD-20261113).
    const result = await readResult(() => api.listScheduled(thread.id));
    if (scheduledGen.current !== g) return;
    scheduledOpen.current = false;
    setScheduledFailed(result.state === READ_STATES.failed);
    setScheduled(Array.isArray(result.value) ? result.value : []);
  }, [api, thread.id]);
  useEffect(() => {
    loadScheduled();
    return () => { scheduledGen.current += 1; };
  }, [loadScheduled]);

  // The steward's own
  // cancelled sends in this thread that still have text, newest first, read
  // from the server on open, after a cancel and on retry (never on an
  // unrelated parent render: the read method comes from a ref), ready to go
  // back in the reply box. Putting one back never sends or schedules it. A
  // failed read says so; rows already shown keep their count and times but
  // not their text or Put back. Only the newest read publishes rows.
  const cancelledReadRef = useRef(null);
  cancelledReadRef.current = api?.listCancelledScheduled || null;
  const threadMountedRef = useRef(false);
  const threadIdRef = useRef(thread.id);
  threadIdRef.current = thread.id;
  useEffect(() => {
    threadMountedRef.current = true;
    return () => { threadMountedRef.current = false; };
  }, []);
  const hasCancelledRead = Boolean(api?.listCancelledScheduled);
  const loadCancelledScheduled = useCallback(async () => {
    const read = cancelledReadRef.current;
    if (!read) return;
    const request = cancelledRequest.current + 1;
    cancelledRequest.current = request;
    // Steward replies only: the same person's member-hat sends in their own
    // conversation are not this desk's archive.
    const result = await readResult(() => read(thread.id, { senderKind: "steward" }));
    if (request !== cancelledRequest.current) return null;
    if (result.state === READ_STATES.failed) { setCancelledFailed(true); return null; }
    const rows = (Array.isArray(result.value) ? result.value : [])
      .filter((row) => row.status === "cancelled" && row.sender_kind === "steward" && !row.redacted_at && row.body?.trim());
    setCancelledFailed(false);
    setCancelledScheduled(rows);
    return rows;
  }, [thread.id]);
  useEffect(() => { if (hasCancelledRead) loadCancelledScheduled(); }, [loadCancelledScheduled, hasCancelledRead]);

  // Put back re-reads first and copies only text the server still returns for
  // that row (a retention sweep or a scope change may have removed it since
  // the list was shown). It waits for no write: while a reply or schedule is
  // being sent, the form's own reset could erase what was put back.
  // A read that answers after this thread closed or switched, or after the
  // session ended (App advances it before React unmounts the route), applies
  // nothing and says nothing.
  async function putCancelledBack(item) {
    if (busy || threadWriteRef.current.size || cancelledFailed) return;
    const threadId = thread.id;
    const session = messageDraftSession();
    const startedAt = replyChange.current;
    const stillHere = () => replyChange.current === startedAt && threadMountedRef.current && threadIdRef.current === threadId
      && messageDraftSession() === session && Boolean(sendFormRef.current);
    const rows = await loadCancelledScheduled();
    if (!rows || !stillHere()) return;
    const fresh = rows.find((row) => row.id === item.id);
    if (!fresh) { onNotice(t("steward.cancelledScheduledGone")); return; }
    const box = sendFormRef.current?.elements?.message;
    if (!box || threadWriteRef.current.size) return;
    if (box.value.trim() && box.value !== fresh.body && !window.confirm(t("steward.cancelledScheduledReplace"))) return;
    if (!stillHere()) return;
    setReplyDraft(fresh.body);
    setScheduleFor("");
    onNotice(t("steward.cancelledScheduledRestored"));
    box.focus();
  }

  async function loadEarlier() {
    if (!history.earlierCursor || history.loading || !api?.loadThreadMessages) return;
    const g = gen.current;
    setHistory((prev) => ({ ...prev, loading: true }));
    try {
      const page = await api.loadThreadMessages(thread.id, { cursor: history.earlierCursor });
      if (gen.current !== g) return;
      setHistory((prev) => {
        const messages = [...page.messages, ...prev.messages];
        const total = page.total ?? prev.total;
        return {
          messages,
          // Accumulated window covers the thread — no phantom earlier page
          // on an exact boundary.
          earlierCursor: total != null && messages.length >= total ? null : page.earlierCursor,
          total,
          loading: false,
          error: false,
        };
      });
    } catch {
      if (gen.current === g) setHistory((prev) => ({ ...prev, loading: false, error: true }));
    }
  }

  // A refused reply leaves only the typed reply and the refusal line:
  // the history, the linked message and the scheduled and cancelled-scheduled
  // rows the steward may no longer read all leave the dialog.
  // Every read still in flight is retired with them, so none lands
  // afterwards and puts rows back, and their failed lines go too; the staff-only
  // notes leave as well, whichever write was refused.
  function clearRefusedThread() {
    historyRefusedRef.current = true;
    gen.current += 1;
    messageRun.current += 1;
    scheduledGen.current += 1;
    scheduledOpen.current = false;
    cancelledRequest.current += 1;
    contactNotesGen.current += 1;
    setHistory((current) => ({ ...current, messages: [], earlierCursor: null, total: 0, loading: false, error: false }));
    setHistoryRefused(true);
    setFetchedMessage(null);
    setMessageLanding(null);
    setScheduled([]);
    setScheduledFailed(false);
    setCancelledScheduled([]);
    setCancelledFailed(false);
    setContactNotes([]);
    setContactNotesLoading(false);
    setContactNotesError(false);
  }

  // A write that succeeds after a refusal shows the thread is readable
  // again: the refused state ends and the history, the scheduled and cancelled
  // rows and the notes are read again (the linked message too).
  function reloadAfterRefusal() {
    if (!historyRefusedRef.current) return;
    historyRefusedRef.current = false;
    setHistoryRefused(false);
    setEventRefusedKey(null);
    requestedMessage.current = null;
    void loadNewest();
    void loadScheduled();
    if (hasCancelledRead) void loadCancelledScheduled();
    void loadContactNotes();
  }

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    return runBusyWrite(threadWriteRef, "send", () => keptReply.save(() => submitNow(event.currentTarget)), event);
  }

  async function submitNow(form) {
    const body = String(new FormData(form).get("message") || "").trim();
    if (!body && !resourceId) return;
    setSendAccessRefused(false);
    // The time typed is read in the zone the scheduled list shows;
    // one that zone does not have is refused before anything is saved.
    const scheduledAt = scheduleFor ? zonedDateTimeInputToIso(scheduleFor, timeZone) : null;
    if (scheduleFor && api?.schedule && !scheduledAt) {
      setSendFailureKey("inbox.scheduleTimeInvalid");
      return;
    }
    replyChange.current += 1;
    setBusy(true);
    // A practice send never reaches the server, so it proves nothing about
    // whether the thread can be read again.
    let practice = false;
    const sent = reply;
    const intent = messageSendIntent(body, resourceId, scheduledAt);
    const operationKey = attachedItem ? null : sends.begin(intent);
    // The same words with the same item are the same reply while no answer came:
    // they go under one key, so the member gets them once.
    const itemIntent = namedItemIntent(body, attachedItem);
    const draft = draftsEnded.current;
    try {
      if (scheduleFor && api?.schedule) {
        const result = await api.schedule(thread.id, body, scheduledAt, operationKey);
        const ended = endedScheduleKey(result);
        if (ended) {
          // The first one is over, so nothing is scheduled. The words stay, and
          // sent again they are a new reply.
          sends.end(intent);
          setSendFailureKey(ended);
          await loadScheduled();
          if (hasCancelledRead) void loadCancelledScheduled();
          void readNewestQuietly();
          return;
        }
        setScheduleFor("");
        practice = Boolean(result?.practice);
        if (!result?.practice) {
          await loadScheduled();
          onNotice(t("inbox.scheduled"));
        }
      } else if (resourceId && api?.sendResource) {
        expectOwnMessage();
        const result = await api.sendResource(thread.id, resourceId, body, operationKey);
        setResourceId("");
        practice = Boolean(result?.practice);
        if (practice) expectOwnMessage(false);
        if (!result?.practice) {
          await loadNewest();
          onNotice(t("inbox.resourceShared"));
        }
      } else if (attachedItem && conversationItemsApi) {
        const operationId = sends.begin(itemIntent);
        expectOwnMessage();
        const result = await onSend(thread.id, body, { kind: "private", conversationId: thread.id, body, item: attachedItem, operationId });
        if (!result?.message?.id) throw new Error("Message not confirmed");
        setHistory((current) => ({ ...current, messages: [...current.messages.filter((row) => row.id !== result.message.id), result.message] }));
        itemRead.reload();
        await loadNewest();
      } else {
        expectOwnMessage();
        const result = await onSend(thread.id, body, null, operationKey);
        practice = Boolean(result?.practice);
        if (!result?.practice) await loadNewest();
      }
      let held = null;
      keptReply.forget((current) => { held = current; return current.revision === sent?.revision; });
      // Written again before this answer, the same reply still waits in the box:
      // its key stays, or the next press would send the member a second one.
      const heldIntent = held && held.revision !== sent?.revision ? namedItemIntent(held.text.trim(), held.item) ?? held.text.trim() : null;
      if (heldIntent === (itemIntent ?? intent)) sends.arrived(heldIntent);
      // Other words stay in the box: only this send is over, not the draft.
      else if (heldIntent) sends.confirmOnly(itemIntent ?? intent);
      else sends.confirm(itemIntent ?? intent);
      setReply((current) => current?.revision === sent?.revision ? null : current);
      setSendFailureKey(null);
      if (!practice) reloadAfterRefusal();
    } catch (error) {
      expectOwnMessage(false);
      if (isUnansweredWrite(error)) {
        // With no answer the reply may have gone through. Say it could
        // not be confirmed, and read the conversation so a reply that did
        // arrive shows above the text still in the box. Send again goes under
        // the key above, which keeps it one reply.
        // An attached send has another key: it may be stored, so the plain words
        // are no longer safe to call a repeat. Other words written after the
        // box was emptied are another reply.
        sends.lose(itemIntent ?? intent);
        if (!operationKey) sends.wentWithoutKey(draftsEnded.current === draft ? null : body);
        setSendFailureKey("offline.unconfirmed");
        void readNewestQuietly();
        // A scheduled send that did arrive shows in the scheduled list.
        if (scheduleFor) void loadScheduled();
        return;
      }
      sends.refuse(itemIntent ?? intent);
      if (isStewardReplyReadingRefusal(error)) {
        // The thread is no longer readable: its history leaves the dialog, the reply stays.
        clearRefusedThread();
        setSendFailureKey("steward.replyNotAvailable");
        return;
      }
      if (isDialogAccessRefusal(error)) {
        // Any other refused reply (the steward no longer covers the
        // member, or the thread is gone) also keeps the dialog open with the
        // typed reply, as the honesty contract asks; only the history the
        // steward can no longer read leaves it. The refusal keeps Main's
        // wording; where Main's lost-access line says the item "was closed",
        // which is no longer true, the refused-send line is shown instead.
        // The cause wording waits on the owner's question Q48.
        clearRefusedThread();
        setSendAccessRefused(true);
        setSendFailureKey(dialogAccessRefusalKey(error, "inbox.notSent"));
        return;
      }
      const rpcMessage = normalizedRpcMessage(error);
      if (String(error?.code ?? "") === "22023" && rpcMessage === "invalid schedule time") {
        setSendFailureKey("inbox.scheduleTimeInvalid");
        return;
      }
      if (String(error?.code ?? "") === "22023" && rpcMessage === "resource unavailable") {
        setSendFailureKey("steward.resourceUnavailable");
        return;
      }
      // Keep the draft beside the reason the send was refused.
      setSendFailureKey(messageActionFailureKey(error ?? {}, "inbox.notSent"));
    } finally { setBusy(false); }
  }

  function addContactNote(event) {
    event.preventDefault();
    return runBusyWrite(threadWriteRef, "note", () => addContactNoteNow(event.currentTarget), event);
  }

  async function addContactNoteNow(form) {
    const note = String(new FormData(form).get("note") || "").trim();
    if (!note || !api?.createContactNote) return;
    setNoteBusy(true);
    setNoteFailureKey(null);
    setNoteAccessRefused(false);
    setNoteSaved(false);
    try {
      await keptNote.save(() => api.createContactNote(thread.id, note, null));
      noteSavedAs(contactNoteDraft);
      if (historyRefusedRef.current) reloadAfterRefusal();
      else await loadContactNotes();
      if (form.isConnected && !form.closest('.dialog-backdrop[data-state="closing"]')) setNoteSaved(true);
      else onNotice(t("steward.contactNoteSaved"));
    } catch (error) {
      if (isDialogAccessRefusal(error)) {
        // The dialog stays open with the typed note and the refusal
        // beside it (visible-control honesty); the notes the steward may no
        // longer read leave it. Main's wording is kept where it stays true;
        // where its lost-access line says the item "was closed", the note's
        // own not-saved line is shown.
        clearRefusedThread();
        setNoteAccessRefused(true);
        setNoteFailureKey(dialogAccessRefusalKey(error, "steward.contactNoteNotSaved"));
        return;
      }
      const formVisible = form.isConnected && !form.closest('.dialog-backdrop[data-state="closing"]');
      const key = stewardWriteFailureKey(error, formVisible ? "steward.contactNoteNotSaved" : "steward.contactNoteFailed");
      if (formVisible) setNoteFailureKey(key);
      else onNotice(t(key));
    } finally {
      setNoteBusy(false);
    }
  }

  function createEvent(event) {
    event.preventDefault();
    // Enter in a field submits too: a refused event is not sent again.
    if (eventRefusedKey) return undefined;
    return runBusyWrite(threadWriteRef, "event", () => createEventNow(event.currentTarget), event);
  }

  async function createEventNow(form) {
    if (!eventSource || !api?.createEventFromMessage) return;
    const fields = Object.fromEntries(new FormData(form));
    const sent = latestEventTime.current;
    if (!sent || sent.key !== eventKey || sent.wall !== fields.startsAt || sent.zone !== eventZone) {
      form.reportValidity();
      return;
    }
    fields.startsAt = zonedDateTimeInputToIso(sent.wall, sent.zone);
    if (!fields.startsAt) { form.reportValidity(); return; }
    fields.summary = oneParagraph(fields.summary);
    setEventBusy(true);
    try {
      await keptEvent.send(() => api.createEventFromMessage(eventSource.id, fields));
      if (latestEventTime.current?.revision === sent.revision) {
        setEventSource(current => current?.id === eventSource.id ? null : current);
      }
      reloadAfterRefusal();
      onNotice(t("steward.messageEventCreated"));
    } catch (error) {
      // An access refusal keeps the dialog and the typed event form
      // open, with the refusal said; Main's wording is kept where it stays true.
      if (isDialogAccessRefusal(error)) {
        // The thread's rows the steward may no longer read leave the dialog.
        clearRefusedThread();
        const key = dialogAccessRefusalKey(error, "steward.messageEventFailed");
        setEventRefusedKey(key);
        onNotice(t(key));
        return;
      }
      onNotice(t(stewardWriteFailureKey(error, "steward.messageEventFailed")));
    } finally {
      setEventBusy(false);
    }
  }

  // Again when the newest message changes: on a small screen a reply that did
  // arrive and this line do not both fit, and the line is what stops a second send.
  const newestShown = messages.at(-1)?.id ?? null;
  useEffect(() => { if (sendFailureKey && !busy) sendAlertRef.current?.scrollIntoView?.({ block: "nearest" }); }, [sendFailureKey, busy, newestShown]);

  // Only the selected message's event has a form in the window. Include
  // this thread's other events on explicit discard, never on menu navigation.
  const waiting = useKeptWaiting();
  const drop = useDropForms();
  const closeGuard = useTypedTextGuard(() => { drop(eventPrefix); onClose(); }, {
    hasHiddenDraft: () => waiting(eventPrefix).some((name) => name !== eventKey),
  });

  if (verifying || verifyError) {
    return <DialogAccessVerificationBody eyebrow={t("steward.threadEyebrow")} verifyError={verifyError} onRetryVerify={onRetryVerify} onClose={onClose} />;
  }

  const handleEmbeddedAccessRefusal = onAccessRevoked
    ? (error) => {
      if (!isDialogAccessRefusal(error)) return false;
      onAccessRevoked(thread.id, error);
      return true;
    }
    : null;

  return (
    <Dialog eyebrow={t("steward.threadEyebrow")} title={thread.memberName} onClose={onClose} {...closeGuard.dialog} size="detail">
      {closeGuard.question}
      <ProfilePhoto conversationId={thread.id} name={thread.memberName} />
      <ConversationLegalHoldControls conversationId={thread.id} api={api} onNotice={onNotice} onChange={onLegalHoldChange} />
      {history.error && (
        <p className="cwk-empty">
          {t("steward.threadHistoryUnavailable")}{" "}
          <button className="cwk-btn cwk-btn--ghost" type="button" onClick={loadNewest}>{t("steward.tryAgain")}</button>
        </p>
      )}
      {!history.error && history.loading && history.messages.length === 0 && <p className="cwk-empty">{t("steward.threadLoadingMessages")}</p>}
      {!history.error && history.earlierCursor && (
        // blocked-control: the button's own label reads "Loading more…" while earlier messages load
        <button type="button" className="cwk-btn cwk-btn--soft cwk-more" disabled={history.loading} onClick={showEarlier}>
          {history.loading ? t("steward.loadingMore") : t("steward.threadEarlier")}
        </button>
      )}
      {!history.error && history.total > history.messages.length && history.messages.length > 0 && (
        <p className="cwk-empty cwk-toolbar__count">{t("steward.threadShowingOf", { shown: history.messages.length, total: history.total })}</p>
      )}
      {messageLanding && (
        <p className="cwk-empty" role={messageLanding === "loading" ? "status" : "alert"}>
          {t(`linkedMessage.${messageLanding}`)}
          {messageLanding === "failed" && <>{" "}<button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => { requestedMessage.current = null; setMessageLanding(null); setMessageRetry((value) => value + 1); }}>{t("linkedMessage.retry")}</button></>}
        </p>
      )}
      <ConversationItemReadFailure read={itemRead} />
      <ArchivedMessagesPanel archive={archive} t={t} formatTime={(value) => stewardMoment(value, lang, timeZone)?.text || t("operations.audit.timeUnavailable")} senderName={(message) => message.sender_kind === "steward" ? message.sender_name : thread.memberName} />
      <div ref={threadListRef} className="thread-list">{archive.visible.map((message) => {
        const timestamp = stewardMoment(message.created_at, lang, timeZone);
        // The paged RPC returns the tombstone's empty body without its metadata.
        const removed = message.body === "" || isRedactedMessage(message);
        // The common connected-workflow control for THIS exact row. A callback
        // that returns nothing for it leaves the row on its standalone controls.
        const connected = renderConnectedActions && isDeliveredMessage(message) ? renderConnectedActions("private_message", message) : null;
        // In the steward's view the steward is "me": reuse the member-side
        // bubble styles with the roles swapped so the steward's own replies
        // sit on the sending side.
        return (
        <article key={message.id} id={`${threadDomId}-message-${message.id}`} tabIndex={message.id === focusMessageId ? -1 : undefined} className={`thread-message thread-message--${message.sender_kind === "steward" ? "member" : "steward"}`}>
          <strong>{message.sender_kind === "steward" ? message.sender_name : thread.memberName}</strong>
          {!removed && chartReference(message.body) ? <SharedChart id={chartReference(message.body)} />
            : <p className="thread-message__text">{removed ? t("inbox.redacted.short") : message.body}</p>}
          {!removed && (itemRead.cards.get(message.id) || []).map((item) => <ConversationItemCard key={`${item.kind}:${item.id}`} item={item} onOpen={onOpenNamedItem} />)}
          {message.practice && <small>{t("inbox.demoMessageLabel")}</small>}
          {!removed && message.resource && <a className="inbox-resource" href={`/m/organize?document=${encodeURIComponent(message.resource.documentId)}`}><span><strong>{message.resource.title}</strong><small>{message.resource.documentType}</small></span></a>}
          <time id={`${threadDomId}-sent-${message.id}`} dateTime={timestamp?.dateTime}>{timestamp?.text || t("operations.audit.timeUnavailable")}</time>
          {!removed && <MessageEarlierVersions message={message} api={api} timeZone={timeZone} />}
          <MessageActions sourceKind="private" conversationId={thread.id} message={api?.practiceMessageAction ? { ...message, conversation_id: thread.id } : message} actorId={actorId} api={api} onNotice={onNotice} onAccessRefusal={handleEmbeddedAccessRefusal} connectedActions={connected}
            onMessageChange={(next) => {
              if (next.redacted_at || next.body !== message.body) sends.end(rowSendIntent(message));
              setHistory((current) => ({ ...current, messages: current.messages.map((row) => row.id === next.id ? next : row) }));
              // A removal can clear scheduled copies too: drop the shown
              // archive and read it again, as Messages does.
              if (next.redacted_at) { setCancelledScheduled([]); void loadCancelledScheduled(); }
              // A hydrated message lives outside the pager's window: keep its own
              // copy current too, or a removal would leave the original text behind.
              if (next.id === landedMessage?.id) setFetchedMessage(next);
            }}
            onReply={(reply) => setHistory((current) => ({ ...current, messages: [...current.messages.filter((row) => row.id !== reply.id), reply].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) }))} />
          {/* The task belongs to this exact message, not to whichever one is newest.
              The desk hands onCreateTaskFromSource only to an authorized staff hat;
              the server still requires a staff role and visibility of the member.
              Shown only while no common connected control (which carries the task
              shortcut) is offered for this row. */}
          {!connected && onCreateTaskFromSource && canOfferSourceTask(message) && (
            <SourceTaskAction
              variant="message"
              sourceKind="message"
              sourceId={message.id}
              describedBy={`${threadDomId}-sent-${message.id}`}
              className="cwk-btn cwk-btn--ghost"
              onCreate={onCreateTaskFromSource}
              onResolve={onResolveSourceTask}
              onOpenTask={onOpenTask ? (task) => onOpenTask(task, { sourceKind: "message", sourceId: message.id, conversationId: thread.id }) : null}
            />
          )}
          {canCreateEvent && message.sender_kind === "member" && <button type="button" className="cwk-btn cwk-btn--ghost cwk-message-event" onClick={() => setEventSource(message)}>{t("steward.messageToEvent")}</button>}
        </article>
        );
      })}</div>
      {scheduledFailed && <p className="inbox-scheduled" role="alert">{t("inbox.scheduledLoadFailed")} <button type="button" className="cwk-btn cwk-btn--ghost" onClick={loadScheduled}>{t("inbox.scheduledRetry")}</button></p>}
      {scheduled.length > 0 && <section className="inbox-scheduled" aria-label={t("inbox.scheduledMessages")}><div><strong>{t("inbox.scheduledMessages")}</strong>{scheduled.map((item) => (
        <div className="inbox-scheduled__row" key={item.id}>
          <p>{stewardMoment(item.scheduled_for, lang, timeZone)?.text || t("operations.audit.timeUnavailable")} · {item.body}</p>
          {api?.cancelScheduled && (
            <BusyButton
              type="button"
              className="cwk-btn cwk-btn--ghost"
              pending={busy}
              onClick={(event) => runBusyWrite(threadWriteRef, "send", async () => {
                setBusy(true);
                try {
                  await api.cancelScheduled(item.id);
                  // cancelled, it no longer answers for the same words.
                  sends.end(rowSendIntent(item));
                  setScheduled((current) => current.filter((row) => row.id !== item.id));
                  // A list still being read was asked for before this: ask again.
                  if (scheduledOpen.current) void loadScheduled();
                  onNotice(t("inbox.scheduledCancelled"));
                  void loadCancelledScheduled();
                } catch (error) {
                  if (String(error?.code ?? "") === "42501" && isDialogAccessRefusal(error) && onAccessRevoked) {
                    onAccessRevoked(thread.id, error);
                    return;
                  }
                  const fallback = error?.code === "22023" ? "inbox.scheduledUnavailable" : "inbox.actionFailed";
                  onNotice(t(stewardWriteFailureKey(error, fallback)));
                } finally {
                  setBusy(false);
                }
              }, event)}
            >
              {t("inbox.cancelScheduled")}
            </BusyButton>
          )}
        </div>
      ))}</div></section>}
      {cancelledFailed && <p className="inbox-scheduled" role="alert">{t("steward.cancelledScheduledLoadFailed")} <button type="button" className="cwk-btn cwk-btn--ghost" onClick={loadCancelledScheduled}>{t("inbox.scheduledRetry")}</button></p>}
      {cancelledScheduled.length > 0 && <details className="steward-cancelled">
        <summary>{t("steward.cancelledScheduled", { count: cancelledScheduled.length })}</summary>
        <p className="steward-cancelled__help">{t("steward.cancelledScheduledHelp")}</p>
        {cancelledScheduled.map((item) => <div className="steward-cancelled__row" key={item.id}>
          <p>{stewardMoment(item.scheduled_for, lang, timeZone)?.text || t("operations.audit.timeUnavailable")}{cancelledFailed ? "" : ` · ${item.body}`}</p>
          {!cancelledFailed && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => { void putCancelledBack(item); }}>{t("steward.cancelledScheduledPutBack")}</BusyButton>}
        </div>)}
      </details>}
      {eventSource && <form key={eventKey} ref={keptEvent.formRef} data-kept={eventKey} className="stack-form cwk-event-from-message" data-sending={eventBusy} onSubmit={createEvent} onChange={reviseEvent}>
        <div><strong>{t("steward.messageEventTitle")}</strong><p>{t("steward.messageEventSub")}</p></div>
        <MessageEventLimitInput t={t} name="id" label="steward.messageEventId" limit={EVENT_FORM_LIMITS.id} maxLength={EVENT_FORM_LIMITS.id.max} />
        <MessageEventLimitInput t={t} name="title" label="steward.messageEventName" limit={EVENT_FORM_LIMITS.title}
          minLength={EVENT_FORM_LIMITS.title.min} maxLength={EVENT_FORM_LIMITS.title.max} />
        <label>{t("steward.messageEventStarts")}<GroupTimeInput name="startsAt" zone={eventZone} noteId={eventClockId} required data-unsaved={Boolean(visibleTime)}
          value={visibleTime?.wall ?? ""} onChange={changeEventTime} unresolved={Boolean(visibleTime && visibleTime.zone !== eventZone)} /></label>
        <GroupClockNote id={eventClockId} zone={eventZone} />
        <label>{t("steward.messageEventLocation")}<input name="location" maxLength="120" required /></label>
        <label>{t("steward.messageEventSummary")}<textarea name="summary" maxLength="500" required onKeyDown={keepOneParagraph} onInput={(event) => { const text = oneParagraph(event.currentTarget.value); if (text !== event.currentTarget.value) event.currentTarget.value = text; }} aria-describedby={eventSummaryHelpId} /></label>
        <small id={eventSummaryHelpId} className="cwk-note">{t("admin.fieldSummaryHelp")}</small>
        <MessageEventLimitInput t={t} name="checkInCode" label="steward.messageEventCode" limit={MESSAGE_EVENT_CODE_LIMIT}
          maxLength={MESSAGE_EVENT_CODE_LIMIT.maxLength} placeholder="SG-ABC123" />
        <div className="cwk-actions"><BusyButton type="submit" className="cwk-btn cwk-btn--green" pending={eventBusy} disabled={Boolean(eventRefusedKey)} disabledReason={eventRefusedKey ? t(eventRefusedKey) : null}>{eventBusy ? t("steward.messageEventCreating") : t("steward.messageEventCreate")}</BusyButton><button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => { keptEvent.gone(); setEventSource(null); }}>{t("tasks.cancel")}</button></div>
      </form>}
      <form data-kept={replyKey} ref={sendFormRef} className="thread-composer" onSubmit={submit}><textarea name="message" data-sending={busy} data-unsaved={hasReply} value={replyDraft} onChange={(event) => { if (!event.target.value.trim()) endDraft(); setReplyDraft(event.target.value); }} placeholder={t("steward.threadPlaceholder")} maxLength="4000" required={!resourceId} /><div className="inbox-composer-tools">{!resourceId && !scheduleFor && <ConversationItemAttach api={conversationItemsApi} item={attachedItem} onChange={setAttachedItem} staffAccess pending={busy} />}{attachedItem && <p role="status">{conversationItemCopy(lang).sendsNow}</p>}<label><span>{t("inbox.shareResource")}</span><select value={resourceId} onChange={(event) => { setResourceId(event.target.value); if (sendFailureKey === "steward.resourceUnavailable") setSendFailureKey(null); if (!event.target.value && !replyDraft.trim()) endDraft(); }} disabled={Boolean(scheduleFor || attachedItem)} aria-label={t("inbox.shareResource")}><option value="">{t("inbox.none")}</option>{documents.filter((document) => document.status === "published" && document.visibility === "chapter").map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}</select></label><label><span>{t("inbox.scheduleForZone", { zone: zoneLabel((scheduleFor && zonedDateTimeInputToIso(scheduleFor, timeZone)) || Date.now(), timeZone) || timeZone })}</span><input type="datetime-local" aria-label={t("inbox.scheduleForZone", { zone: zoneLabel((scheduleFor && zonedDateTimeInputToIso(scheduleFor, timeZone)) || Date.now(), timeZone) || timeZone })} value={scheduleFor} onChange={(event) => { setScheduleFor(event.target.value); if (sendFailureKey === "inbox.scheduleTimeInvalid") setSendFailureKey(null); }} disabled={Boolean(resourceId || attachedItem)} min={zonedDateTimeInputValue(Date.now() + 60_000, timeZone)} /></label></div><BusyButton type="submit" className="dialog-primary" pending={busy}>{busy ? t("steward.threadSending") : t("steward.threadSend")}</BusyButton></form>
      {sendFailureKey && !busy && (
        <p ref={sendAlertRef} role="alert" className="composer-not-sent">
          {t(shownFailureKey)}
          {!sendAccessRefused && canRetryStewardWrite(shownFailureKey, "inbox.notSent") && (
            <button type="button" className="composer-not-sent__retry" onClick={() => sendFormRef.current?.requestSubmit()}>{t("inbox.notSentRetry")}</button>
          )}
        </p>
      )}
      <section className="cwk-contact-notes" aria-labelledby={`contact-notes-${thread.id}`}>
        <div><strong id={`contact-notes-${thread.id}`}>{t("steward.contactNotesTitle")}</strong><p>{t("steward.contactNotesPrivate")}</p></div>
        {contactNotesLoading && <p>{t("steward.contactNotesLoading")}</p>}
        {contactNotesError && <p>{t("steward.contactNotesUnavailable")} <button type="button" className="cwk-btn cwk-btn--ghost" onClick={loadContactNotes}>{t("steward.tryAgain")}</button></p>}
        {!noteAccessRefused && !historyRefused && !contactNotesLoading && !contactNotesError && contactNotes.length === 0 && <p>{t("steward.contactNotesEmpty")}</p>}
        {contactNotes.map((note) => {
          const timestamp = stewardMoment(note.createdAt, lang, timeZone);
          return <article key={note.id}><p>{note.note}</p><time dateTime={timestamp?.dateTime}>{timestamp?.text || t("operations.audit.timeUnavailable")}</time></article>;
        })}
        <form data-kept={noteKey} ref={noteFormRef} className="thread-composer" onSubmit={addContactNote}>
          <textarea name="note" data-sending={noteBusy} data-unsaved={Boolean(contactNoteDraft.trim())} value={contactNoteDraft} onChange={(event) => { setContactNoteDraft(event.target.value); setNoteSaved(false); }} placeholder={t("steward.contactNotePlaceholder")} maxLength="2000" required />
          <BusyButton type="submit" className="dialog-primary" pending={noteBusy}>{noteBusy ? t("steward.contactNoteSaving") : t("steward.contactNoteSave")}</BusyButton>
        </form>
        <div className="cwk-note" aria-live="polite" aria-atomic="true">{noteSaved ? t("steward.contactNoteSaved") : ""}</div>
        {noteFailureKey && !noteBusy && <p role="alert" className="composer-not-sent">
          {t(noteFailureKey)}
          {!noteAccessRefused && canRetryStewardWrite(noteFailureKey, "steward.contactNoteNotSaved") && <> <button type="button" className="composer-not-sent__retry" onClick={() => noteFormRef.current?.requestSubmit()}>{t("steward.tryAgain")}</button></>}
        </p>}
      </section>
    </Dialog>
  );
}

// What the review window becomes once the server has answered that the form is
// approved: the word, the signature, and the official PDF.
function ApprovedFormBody({ item, approved, timeZone, onDownload, onRecheckFile = null }) {
  const { t, lang } = useLang();
  const headingRef = useRef(null);
  // The pressed Approve button is gone; the result takes focus and is read.
  useEffect(() => { headingRef.current?.focus(); }, []);
  const { status, message, noteUnsure, withCase, listed, loading, findable, receipt, checking, checkReceipt, auditFailed } = approved;
  const afterId = useId();
  // What follows the result belongs to it: a screen reader hears it with the result, where focus lands.
  const after = noteUnsure || !listed || Boolean(receipt?.deadline);
  return (
    <>
      <p ref={headingRef} tabIndex="-1" className="form-filing__success" aria-describedby={after ? afterId : undefined}>{message}</p>
      {after && <div id={afterId} className="form-filing__after">
        {receipt && <>
          <div role="status">
            <p>{t(receipt.deadline)}</p>
            {receipt.assignment && <p className="form-filing__hint">{receipt.assignment}</p>}
          </div>
          {auditFailed && <p role="alert">{t("accessHistory.recordFailed")}</p>}
          {(receipt.canAdd || receipt.retry) && <div className="cwk-actions"><BusyButton className="cwk-btn cwk-btn--green" type="button" pending={Boolean(checking)}
            onClick={() => checkReceipt(receipt.canAdd)}>{t(receipt.canAdd ? "steward.caseDeadlineAdd" : "app.tryAgain")}</BusyButton></div>}
        </>}
        {noteUnsure && <p className="form-filing__hint">{t("steward.approvedNoteUnsure")}</p>}
        {!listed && (withCase || onDownload) && <p className="form-filing__hint">{t(withCase ? "steward.approvedCopyWithCase" : findable ? "steward.approvedFindAgain" : "steward.approvedCopyNow")}</p>}
      </div>}
      {loading ? <p className="form-filing__hint" role="status">{t("forms.filing.loading")}</p> : <>
      {!withCase && onDownload && <FormFilingFields
        t={(key, vars) => t(`forms.filing.${key}`, vars)}
        approved
        files={status?.attachments || []}
        filesUnavailable={!status}
        signatureCurrent={status?.filerSigned === true}
        signedText={filerSignedText(status, item.memberName, stewardMoment(status?.filerSignedAt, lang, timeZone)?.text, t)}
        onDownload={onDownload}
        onRecheckFile={onRecheckFile}
        canShare={canShareFormFiling}
        onShare={shareFormFiling}
      />}
      {/* A drawn signature is seen in the copy, which this Steward cannot open here. */}
      {!withCase && <FilerSignatureKindNote status={status} accountName={item.memberName} t={t} />}
      </>}
    </>
  );
}

// A handed-in form shows only once the opening stands in the member's
// access history. It asks once for each window, also for one that a reload
// opened again; the server keeps repeats within ten minutes as one entry.
function useFormOpening(record, formId, own) {
  const needed = Boolean(record) && !own;
  const recordRef = useRef(record);
  recordRef.current = record;
  const [state, setState] = useState("pending");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needed) return undefined;
    let current = true;
    setState("pending");
    withLoadDeadline(() => recordRef.current(formId)).then(
      () => { if (current) setState("open"); },
      (error) => { if (current) setState(isStepUpRequired(error) ? "stepUp" : ["refused", "unionless"].includes(error?.reason) ? error.reason : "unrecorded"); },
    );
    return () => { current = false; };
  }, [attempt, formId, needed]);
  return { state: needed ? state : "open", retry: () => setAttempt((count) => count + 1) };
}
// The inbox holds no answers of an encrypted form. They are read here once the
// entry above is written, and again only when the list names a newer version.
function useListedAnswers(open, form, ready) {
  const { id, templateKey, answersVersion = null } = form;
  const needed = Boolean(form.answersUnread) && ready;
  const openRef = useRef(open);
  openRef.current = open;
  const [read, setRead] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needed) return undefined;
    let current = true;
    const done = (value) => { if (current) setRead({ id, answersVersion, value: { ...value, answersUnread: false } }); };
    setRead(null);
    withLoadDeadline(async () => openRef.current({ id, templateKey })).then(done, () => done({ answers: {}, answersUnavailable: true }));
    return () => { current = false; };
  }, [answersVersion, attempt, id, needed, templateKey]);
  const value = needed && read?.id === id && read.answersVersion === answersVersion ? read.value : null;
  return { value, pending: needed && !value, retry: () => setAttempt((count) => count + 1) };
}
const FORM_OPENING_KEYS = { stepUp: "stepUp.notice", refused: "steward.formOpeningRefused", unionless: "steward.formOpeningUnionless", unrecorded: "steward.formOpeningUnrecorded" };

function FormReviewDialog({ approved = null, leaveReview, onDownloadApproved, recordOpening = null, openAnswers = null, timeZone, item: listed, template: templateProp, ownForm, filingReadiness, filingSupported, verifying = false, verifyError = false, onRetryVerify = null, onRecheckFile = null, onClose, onAction }) {
  const { t, lang } = useLang();
  const [note, setNote, noteSaved, kept] = useKeptDraft(`form:${listed.id}:review`, "", {
    label: () => t("steward.leave.formNote", { name: listed.memberName }),
    isEmpty: (value) => !value.trim(),
  });
  const [acting, setBusy] = useState("");
  const busy = acting || (kept.saving ? "earlier" : "");
  const [actionError, setActionError] = useState("");
  // The files and the signature are fetched with the form, so they can arrive
  // after the buttons, or not at all. Nobody approves what is not on the screen.
  const [filingShown, setFilingShown] = useState(false);
  const [filingFailed, setFilingFailed] = useState(false);
  useEffect(() => { if (filingSupported) void FormFilingFields.preload(); }, [filingSupported]);
  const reviewWriteRef = useRef(new Set());
  const opening = useFormOpening(recordOpening, listed.id, ownForm);
  const opened = useListedAnswers(openAnswers, listed, !approved && opening.state === "open");
  const item = opened.value ? { ...listed, ...opened.value } : listed;
  if (!approved && (verifying || verifyError)) {
    return <DialogAccessVerificationBody eyebrow={t("steward.reviewEyebrow")} verifyError={verifyError} onRetryVerify={onRetryVerify} onClose={onClose} />;
  }
  const template = templateProp || (formIsScoped(item) ? null : templateByKey(item.templateKey));
  const dialogTitle = `${item.memberName} — ${t(template?.titleKey || "steward.formNameUnavailable")}`;
  if (opening.state !== "open" || opened.pending) {
    return (
      <Dialog eyebrow={t("steward.reviewEyebrow")} title={dialogTitle} onClose={onClose} leave={leaveReview} size="detail">
        {opening.state === "pending" || opened.pending ? <p className="cwk-empty" role="status">{t("steward.formOpening")}</p> : (
          <div className="cwk-alert" role="alert">
            <p>{t(FORM_OPENING_KEYS[opening.state])}</p>
            {opening.state === "unrecorded" && <button type="button" className="cwk-btn cwk-btn--green" onClick={opening.retry}>{t("steward.tryAgain")}</button>}
          </div>
        )}
      </Dialog>
    );
  }
  if (approved) {
    return (
      <Dialog eyebrow={t("steward.reviewEyebrow")} title={dialogTitle} onClose={onClose} leave={leaveReview} size="detail">
        <ApprovedFormBody item={item} approved={approved} timeZone={timeZone} onDownload={onDownloadApproved} onRecheckFile={onRecheckFile} />
      </Dialog>
    );
  }
  const grievance = item.templateKey === "grievance" || item.templateKey === "alliance_grievance";
  // A template that is not a signed statement is approved without a filer
  // signature (REQ-UG-FORMS-DISCARD-DRAFT-AND-TEMPLATE-SIGNATURE-20261111);
  // an older server that does not say so is read as requiring one.
  const filingReady = !filingSupported || filingReadiness?.status?.filerSigned === true
    || filingReadiness?.status?.signatureRequired === false;
  // The same gate `approve_form` applies, evaluated here so the reviewer reads
  // it as a list of files with a re-check button rather than as a refusal
  // sentence after the fact.
  const staleAttachments = staleFilingAttachments(filingReadiness);
  // Sealed FMLA answers that could not be opened, and a scoped form
  // whose exact template cannot be read, are never approved unseen.
  const templateMissing = !template && formIsScoped(item);
  const filingBlocked = Boolean(item.answersUnavailable) || templateMissing || (filingSupported
    && (filingReadiness?.loading || filingReadiness?.error || !filingShown || !filingReady || staleAttachments.length > 0));
  const filingBlockReason = !filingBlocked ? null
    : item.answersUnavailable ? t("steward.approvalAnswersUnavailable")
    : templateMissing ? t("forms.submissionUnavailable")
    : !filingReadiness || filingReadiness.loading ? t("steward.approvalLoading")
    : filingReadiness.error || !filingReadiness.status || (!filingShown && filingFailed) ? t("steward.approvalReadFailed")
    : !filingShown ? t("steward.approvalLoading")
    : staleAttachments.length ? t("steward.approvalRecheckFiles")
    : t("steward.approvalSignatureRequired");

  // One lock for the dialog, as every action reads pending while
  // any of them runs.
  function run(kind) {
    return runBusyWrite(reviewWriteRef, "review", async () => {
      setBusy(kind);
      setActionError("");
      // Start review sends no note, so the note stays unsaved and unsent.
      const sendReview = () => onAction(kind, item.id, note.trim(), { sent: () => noteSaved(note), gone: kept.gone }, opened.value);
      try { setActionError(await (kind === "start" ? sendReview() : kept.save(sendReview))); } finally { setBusy(""); }
    });
  }

  function renderValue(field) {
    const value = item.answers[field.key];
    // A choice answer reads as its option's label, as the member's copy and the
    // filing PDF already show it; a stored value with no option shows as is.
    // Only a field with a list of options is looked up; any other list reads
    // exactly as before.
    const hasOptions = Array.isArray(field.options);
    const optionLabel = (stored) => {
      const option = field.options.find((entry) => entry.value === stored);
      return option ? t(option.labelKey) : String(stored);
    };
    if (Array.isArray(value)) {
      if (!value.length) return t("steward.valueDash");
      return hasOptions ? value.map(optionLabel).join(", ") : value.join(", ");
    }
    if (value === true) return t("steward.valueYes");
    // Tooling ledger 934: a stored false reads as No, never the raw word.
    if (value === false) return t("steward.valueNo");
    if (value == null || String(value).trim() === "") return t("steward.valueDash");
    // A date answer reads as a date in the language on screen; a stored value that is not a date shows as is.
    if (field.type === "date") return formatCalendarDay(String(value), lang) || String(value);
    if (hasOptions && (field.type === "select" || field.type === "radio")) return optionLabel(value);
    return String(value);
  }

  return (
    <Dialog eyebrow={t("steward.reviewEyebrow")} title={dialogTitle} onClose={onClose} size="detail" leave={acting ? leaveReview : kept.leave}>
      {item.answersUnavailable && <p role="alert">{t("forms.sealedAnswersUnavailable")}</p>}
      {opened.value?.answersUnavailable && <button type="button" className="cwk-btn cwk-btn--green" onClick={opened.retry}>{t("steward.tryAgain")}</button>}
      {!item.answersUnavailable && !template && <p role="status">{t("forms.submissionUnavailable")}</p>}
      {(template && !item.answersUnavailable ? template.steps : []).map((step) => (
        <section key={step.titleKey} className="detail-record">
          <h3>{t(step.titleKey)}</h3>
          <dl className="detail-facts">
            {step.fields.map((field) => (
              <div key={field.key}><dt>{t(field.labelKey)}</dt><dd>{renderValue(field)}</dd></div>
            ))}
          </dl>
        </section>
      ))}
      {item.cosigners?.length > 0 && (
        <p role="note">{t("steward.cosignedBy", { names: cosignerNamesWithKind(item.cosigners, filingReadiness?.status, t) })}</p>
      )}
      {filingSupported && filingReadiness?.loading && <p className="form-filing__hint" role="status">{t("forms.filing.loading")}</p>}
      {filingSupported && filingReadiness?.error && <p className="form-filing__status form-filing__status--error" role="alert">{filingReadiness.error}</p>}
      {filingSupported && filingReadiness?.status && (
        <>
          <FormFilingFields
            t={(key, vars) => t(`forms.filing.${key}`, vars)}
            files={filingReadiness.status.attachments || []}
            signatureCurrent={filingReadiness.status.filerSigned === true}
            signedText={filerSignedText(filingReadiness.status, item.memberName, stewardMoment(filingReadiness.status.filerSignedAt, lang, timeZone)?.text, t)}
            onRecheckFile={onRecheckFile}
            onShown={setFilingShown}
            onPanelLoadFailed={() => setFilingFailed(true)}
          />
          {staleAttachments.length > 0 && (
            <p className="form-filing__status form-filing__status--error" role="alert">
              {t("steward.attachmentsStale", { names: staleAttachments.map((row) => row.filename).join(", ") })}
            </p>
          )}
          <FilerSignatureKindNote status={filingReadiness.status} accountName={item.memberName} t={t} />
          {!filingReadiness.status.filerSigned && filingReadiness.status.signatureRequired !== false && <p className="form-filing__warning" role="note">{t("steward.signatureMissing")}</p>}
        </>
      )}
      {ownForm ? (
        <p role="note">{t("steward.ownForm")}</p>
      ) : (
        <form className="stack-form" onSubmit={(event) => event.preventDefault()}>
          <label>{t("steward.noteLabel")}
            <textarea value={note} maxLength="4000" onChange={(event) => setNote(event.target.value)} placeholder={t("steward.notePlaceholder")} />
          </label>
          {actionError && <p className="composer-not-sent" role="alert">{actionError}</p>}
          <div className="cwk-actions">
            {item.status === "submitted" && (
              <BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={busy !== ""} onClick={() => run("start")}>{t("steward.startReview")}</BusyButton>
            )}
            <div>
              <BusyButton className="cwk-btn cwk-btn--green" type="button" pending={busy !== ""} disabled={filingBlocked} disabledReason={filingBlockReason} onClick={() => run("approve")}>{t("steward.approve")}</BusyButton>
            </div>
            {grievance && (
              <div>
                <BusyButton className="cwk-btn cwk-btn--green" type="button" pending={busy !== ""} disabled={filingBlocked} disabledReason={filingBlockReason} onClick={() => run("approveCase")}>{t("steward.approveCase")}</BusyButton>
              </div>
            )}
            <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={busy !== ""} disabled={note.trim() === ""} disabledReason={t("steward.returnNeedsNote")} onClick={() => run("return")}>{t("steward.returnWithNote")}</BusyButton>
          </div>
        </form>
      )}
    </Dialog>
  );
}

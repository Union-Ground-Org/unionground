import { CaseHandoff } from "../features/caseHandoff/CaseHandoff.jsx";
import { CaseAttachedPayProofPanel } from "../features/payProofLog/PayAndProofSharedPanels.jsx";
import { caseDeadlineUnread, caseStepDatesUnread } from "../lib/caseBoard.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { withMemberWords } from "../lib/caseMemberName.js";
import { assignmentNoticeText, assignmentUnknownText } from "../lib/assignmentNoticeText.js";
import { closingNoticeText } from "../lib/closingNoticeText.js";
import { caseIsNewer } from "../lib/versionedRpc.js";
import { platformRandomUUID } from "../lib/requestIds.js";
import { ignoreHeldKey, ignoreSecondClick, useStopHold } from "../components/SharedEditClashes.jsx";
import { SeniorityChapterScope, SeniorityPanel, seniorityOrganizationWide } from "../features/seniority/SeniorityPanel.jsx";
import { EvidenceUpload } from "../components/EvidenceUpload.jsx";
import { ArchivedFilesPanel } from "../components/ArchivedFilesPanel.jsx";
import { useRoutedTab, RoutedTabLink } from "../components/WorkspacePages.jsx";
import { WorkspaceCardTitle, WorkspaceSection, WorkspaceOverview, useWorkspace, useWorkspaceTitle, workspaceHref } from "../components/WorkspacePages.jsx";
import { WorkspaceStatusState } from "../components/WorkspaceStatusState.jsx";
import { CoordinatorLoadingBody } from "../components/CoordinatorLoading.jsx";
import { Suspense, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../components/BusyControls.jsx";
import { SnapshotReadError } from "../components/SnapshotReadError.jsx";
import { runBusyWrite, useBusyScope } from "../lib/busyWrite.js";
import { ChartColumnBig, ChevronRight, Clock3, ListChecks, MessageSquareText, Search, Sparkles } from "lucide-react";
import { CaseworkOperationsPanel } from "../components/CaseworkOperationsPanel.jsx";
import { CaseHistoryTimeline } from "../components/CaseHistoryTimeline.jsx";
import { CaseworkHubPanel } from "../components/CaseworkHubPanel.jsx";
import { CoordinatorPeopleWorkspace } from "../features/organizerPeople/CoordinatorPeopleWorkspace.jsx";
import { EmptyState } from "../components/Primitives.jsx";
import { CaseworkSectionHeader, CaseworkTag } from "../components/CaseworkSystem.jsx";
import { PlaneHeader, useFernStaffHome } from "../components/PlaneHeader.jsx";
import { StaffHomeBoard } from "../features/memberHome/StaffHomeBoard.jsx";
import { DeskTrendsFigures } from "../components/staffDesk/DeskTrendsFigures.jsx";
import { staffDeskT } from "../lib/i18n/staffDeskFigures.js";
import { resolutionPeriod } from "../components/staffDesk/deskTrends.js";

// Which desk figure opens which breakdown (the old KPI tiles' focus).
const COORDINATOR_FIGURE_FOCUS = { openCases: "open", dueThisWeek: "due", resolutionRate: "resolution" };import { SourceTaskAction } from "../components/SourceTaskAction.jsx";
import { queueHeaderLine, releasedQueueCounts } from "../lib/coordinatorQueueCounts.js";
import { ChapterAppointmentsPanel } from "../components/ChapterAppointmentsPanel.jsx";
import { CaseList } from "../components/CaseList.jsx";
import { CaseBulkActions, CaseSelectBox } from "../components/CaseBulkActions.jsx";
import { CaseMacroEditor } from "../components/CaseMacroEditor.jsx";
import { CaseNoteBody, CaseNoteComposer } from "../components/CaseMentions.jsx";
import { CaseNoteReaders } from "../components/CaseNoteReaders.jsx";
import { CaseNoteTemplatePicker } from "../components/CaseNoteTemplatePicker.jsx";
import { CASE_NOTE_MAX_LENGTH, sharedCaseHandoffContext } from "../features/casework/noteTemplates.js";
import { StewardCaseIntake } from "../features/caseIntake/StewardCaseIntake.jsx";
import { CaseDetailsSummary } from "../features/caseIntake/CaseDetailsFields.jsx";
import { useCaseIntakeHandoff } from "../features/caseIntake/useCaseIntakeHandoff.js";
import { useCaseIntakeScope } from "../features/caseIntake/useCaseIntakeScope.js";
import { useEscalationFlags } from "../features/caseIntake/useEscalationFlags.js";
import { calendarDaysUntil } from "../features/memberHome/whatMattersNow.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { countKey } from "../lib/i18n.js";
import { StewardCaseloadPanel } from "../features/coordinatorCaseload/StewardCaseloadPanel.jsx";
import { useUnlistedCaseCount } from "../features/coordinatorCaseload/useUnlistedCaseCount.js";
import { coordinatorOutcomeT, outcomeAuthorText } from "../lib/i18n/coordinatorOutcome.js";
import { coordinatorAssignmentFailureText, coordinatorAssignmentText } from "../lib/i18n/coordinatorAssignment.js";
import { assigneeRefusal, nobodyAssignableText, refusedAssigneeLabel, refusedAssigneesLabel, refusedAssignmentRole, refusedAssignmentText } from "../lib/caseAssigneeRefusals.js";
import { ASSIGN_LEAVE_UNCHANGED } from "../lib/memberApi.js";
import { isConflictRefusalCode } from "../lib/memberApiError.js";
import { SharedEditStop, changedFields, checkBeforeSave, isServerRefusal, newerFields, savedEdit, sentFor, stamped, storedToName } from "../lib/sharedFormEdit.js";
import { readStored, sharedEditStopText } from "../lib/useSharedFormEdit.js";
import { KeptClashes } from "../components/KeptClashes.jsx";
import { useKeptRecordEdit } from "../features/casework/useKeptRecordEdit.js";
import { sharedEditText } from "../lib/i18n/sharedFormEdit.js";
import { formatReaderDay } from "../lib/i18n/readerMoment.js";
import { formatCalendarDay, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { groupTimeZone, isTimeZone, wallClockMillis, zoneDay, zoneLabel, zoneWallClockInstant } from "../lib/zoneTime.js";
import { useGroupTimeZones } from "../lib/groupTimeZones.js";
import { parseChapterDateTimeInput, resolveCaseworkChapterZone, zonedFieldHelp } from "../lib/caseworkClock.js";
import { escalationFlagText } from "../lib/i18n/escalationFlags.js";
import { homeViewerTimeZone } from "../lib/homeFeed.js";
import { stepDeadlineText } from "../lib/caseRowLine.js";
import { coordinatorClocksFromCases } from "../lib/caseworkApi.js";
import { isStepUpRequired } from "../lib/sessionRestriction.js";
import { rpcErrorKeyStrict, rpcErrorTextAtRender, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { withObjectUrl } from "../lib/privateFileAccess.js";
import { useDesk } from "../lib/useDesk.js";
import { useCoordinatorStickyClearance } from "../lib/coordinatorStickyClearance.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { lazyView } from "../lib/lazyView.js";
import { pruneSelection } from "../lib/caseSelection.js";
import { notePreview } from "../lib/notePreview.js";
import {
  DEFAULT_DEADLINE_COLORS, DEFAULT_DEADLINE_LOOKAHEAD, DEFAULT_DEADLINE_RISK, deadlineColorThresholds, deadlineColorTier,
  deadlineLookaheadDays, deadlineRiskSeverity, deadlineRiskThresholds,
} from "../lib/configurableThresholds.js";
import { NextActionsPanel } from "../features/caseSignals/CaseSignals.jsx";
import { coordinatorDashboardsOnly, coordinatorKpisOnly } from "../lib/deskPrefetch.js";
import { useCaseDashboardRead } from "../lib/useCaseDashboardRead.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "../lib/i18n/features/caseNotesStrings.js";
import { Dialog } from "../components/Dialog.jsx";
import { useCaseDialogCloseGuard } from "../components/CaseDialogCloseGuard.jsx";
import { markSave, savedAsSent } from "../components/CaseworkWriteDisclosure.jsx";
import { DESK_FORMS, useAccessEnd } from "../lib/accessEnd.js";
import { useFormDoubts, useKeptAgain, useKeptDraft } from "../lib/keptDrafts.jsx";
import { useKeptFields } from "../lib/keptFields.js";
import { useCaseLeaveQuestion } from "../features/casework/useCaseLeaveQuestion.jsx";
import { coordinatorIntakeFollowUpActions } from "../features/caseIntake/coordinatorIntakeFollowUpActions.js";
import "./fern-coordinator-tools.css";
import "./coordinatorButtons.css";
import { prefersReducedMotion } from "../lib/reducedMotion.js";
import { searchFinds } from "../lib/nameSearch.js";
import { earlierNoteKey, otherNotes, sendNote, storedAgainKey, unansweredNoteKey } from "../features/caseNotes/unansweredNote.js";
import { saveMayHaveLanded, settleLostSave } from "../lib/lostReply.js";
import { EarlierDeadlineConfirm } from "../features/caseCorrections/EarlierDeadlineConfirm.jsx";
import { deadlineRefusalKey } from "../features/caseCorrections/api.js";

// Keep the chart bundle off the queue's first paint. The visit owns the
// aggregate read so it can start before Suspense and survive a warm return.
const CaseDashboardTiles = lazyView(() => import("../components/CaseDashboards.jsx").then((module) => ({ default: module.CaseDashboardTiles })));

const CASELESS_SECTIONS = new Set(["coordinator-people", "coordinator-settings", "coordinator-macros"]);

export const COORDINATOR_KPI_READY_MARK = "ug:coordinator-kpi-ready";
export const COORDINATOR_ACTIONABLE_READY_MARK = "ug:coordinator-actionable-ready";

function CoordinatorDashboardVisit({ active, api, accessActor, onNotice, lookaheadDays }) {
  const { t } = useLang();
  const read = useCaseDashboardRead(api, active ? onNotice : null, {
    enabled: active && Boolean(api.loadCaseDashboards),
  });
  if (!active) return null;
  if (!api.loadCaseDashboards) return (
    <section className="cdash">
      <p className="cdash__status" role="status">{t("caseDash.unavailable")}</p>
      <p className="cdash__status cdash__status--quiet">{t("caseDash.unavailableBody")}</p>
    </section>
  );
  return <Suspense fallback={<p className="gq-empty-note" role="status">{t("caseDash.loading")}</p>}>
    <CaseDashboardTiles api={api} accessActor={accessActor} caseListPath="/m/coordinator/cases/queue"
      dashboardPath="/m/coordinator/cases/dashboards" read={read} lookaheadDays={lookaheadDays} sectionIndex="05" />
  </Suspense>;
}

const EMPTY_CLOCKS = { rows: [], failed: false };
const QUEUE_PAGE_SIZE = 30;
const TIMELINE_PAGE_SIZE = 40;
const DEADLINE_PAGE_SIZE = 10;
const EMPTY_PLAIN_NOTE = Object.freeze({ body: "", request: null });
const BREAKDOWN_PAGE_SIZE = 30;
const CONTACT_TYPE_KEYS = {
  phone: "coordinator.contactPhone",
  email: "coordinator.contactEmail",
  meeting: "coordinator.contactMeeting",
  letter: "coordinator.contactLetter",
  other: "coordinator.contactOther",
};
const CONTACT_DIRECTION_KEYS = {
  outbound: "coordinator.contactOutbound",
  inbound: "coordinator.contactInbound",
  internal: "coordinator.contactInternal",
};
const OUTCOME_KIND_KEYS = {
  upheld: "coordinator.outcomeUpheld",
  settled: "coordinator.outcomeSettled",
  withdrawn: "coordinator.outcomeWithdrawn",
  denied: "coordinator.outcomeDenied",
  other: "coordinator.outcomeOther",
};

function coordinatorTokenLabel(t, table, value, fallbackKey) {
  const token = String(value || "").trim().toLowerCase();
  return t(table[token] || fallbackKey);
}
const DAY_MS = 86400000;
const STALE_UPDATE_DAYS = 7;
const DATE_ONLY_DEADLINE = /^\d{4}-\d{2}-\d{2}$/;

function dateValue(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : null;
}

// member_cases.deadline is a date-only column (see isOverdue in memberApi):
// parse it at local noon so the day never shifts across timezones. Bare
// Date.parse would read "YYYY-MM-DD" as UTC midnight — the previous local day
// everywhere west of Greenwich.
function deadlineValue(value) {
  if (!value) return null;
  return dateValue(DATE_ONLY_DEADLINE.test(value) ? `${value}T12:00:00` : value);
}

function deadlineDay(value, zone) {
  if (!DATE_ONLY_DEADLINE.test(value)) return zoneDay(value, zone);
  const parsed = dateValue(value);
  return parsed !== null && new Date(parsed).toISOString().startsWith(value) ? value : null;
}

// Date-only deadlines sort at the end of their own day. The UTC parse encodes
// the wall-clock fields for the zone converter.
function deadlineSortValue(value, instant, zone) {
  return DATE_ONLY_DEADLINE.test(value)
    ? zoneWallClockInstant(Date.parse(`${value}T23:59:59.999Z`), zone).getTime() : instant;
}

// Grievance steps are left out of this edition: no coordinator surface shows
// a stored step (tests/coordinator-view.test.jsx).

function latestUpdate(item) {
  return [...(item.updates || [])]
    .filter((update) => dateValue(update.createdAtValue) !== null)
    .sort((a, b) => dateValue(b.createdAtValue) - dateValue(a.createdAtValue))[0] || null;
}

// REQ-UG-CONFIGURABLE-THRESHOLDS-20261001: the queue ranking reads the
// organization's deadline risk windows and lookahead, and the deadline chips
// read its red/amber thresholds (old defaults: risk 0/7/14, lookahead 7,
// red 5, amber 14). Labels stay calendar-true; only rank and colour move.
const DEFAULT_DEADLINE_THRESHOLDS = Object.freeze({
  colors: DEFAULT_DEADLINE_COLORS, risk: DEFAULT_DEADLINE_RISK, lookahead: DEFAULT_DEADLINE_LOOKAHEAD,
});

function deadlineThresholdsFor(configuration) {
  return {
    colors: deadlineColorThresholds(configuration),
    risk: deadlineRiskThresholds(configuration),
    lookahead: deadlineLookaheadDays(configuration),
  };
}

function caseDeadlineDays(item, now, requireStoredZone = false) {
  const next = item.nextDeadline;
  const storedZone = requireStoredZone && next?.kind === "case" ? item.deadlineTimeZone : next?.timeZone ?? item.deadlineTimeZone;
  if (requireStoredZone && (!isTimeZone(storedZone) || (next?.kind === "step" && Array.isArray(item.openStepDeadlines)
    && !item.openStepDeadlines.some((row) => row.time_zone === storedZone && deadlineDay(row.due_at, storedZone) === next.dueOn)))) return null;
  const zone = requireStoredZone ? storedZone : groupTimeZone(storedZone);
  const dueDay = deadlineDay(next?.dueOn ?? item.deadline, zone);
  return calendarDaysUntil(dueDay, now, zone);
}

function usePendingExtensions({ read, cases, enabled, allowed, scope, isScopeCurrent }) {
  const [answer, setAnswer] = useState(null);
  const request = useMemo(() => ({ read, cases, enabled, allowed, scope }), [read, cases, enabled, allowed, scope]);
  useEffect(() => {
    if (!enabled || !read || !allowed) return undefined;
    let live = true;
    const settle = (ids) => {
      if (live && isScopeCurrent(scope)) setAnswer({ request, ids });
    };
    void withLoadDeadline(Promise.resolve().then(() => {
      if (!live || !isScopeCurrent(scope)) return null;
      return read(cases);
    })).then((ids) => settle(ids instanceof Set ? ids : null), () => settle(null));
    return () => { live = false; };
  }, [request, enabled, allowed, read, cases, scope, isScopeCurrent]);
  return {
    ids: enabled && allowed && answer?.request === request ? answer.ids : null,
    loading: enabled && Boolean(read) && allowed && answer?.request !== request,
  };
}

function CoordinatorTriageRadar({ matches, facetedRows, selected, onSelect, deadlineLoading, retryDeadlines, extensionsLoading, retryExtensions, t }) {
  const labelId = useId();
  return (
    <div className="gq-triage" role="group" aria-labelledby={labelId}>
      <strong id={labelId}>{t("casework.triage.title")}</strong>
      <p className="gq-empty-note">{t("casework.triage.scope")}</p>
      <div className="gq-triage__filters">
        <button className="outline-pill" type="button" aria-pressed={selected === "all"} onClick={() => onSelect("all")}>{t("casework.triage.all")}</button>
        {Object.entries(matches).map(([key, ids]) => ids && (
          <button key={key} className="outline-pill" type="button" aria-pressed={selected === key} onClick={() => onSelect(key)}>
            {t(`casework.triage.${key}`, { count: facetedRows.filter((item) => ids.has(item.id)).length })}
          </button>
        ))}
        {!matches.overdue && <span role="status">{t(deadlineLoading ? "casework.triage.deadlinesLoading" : "casework.triage.deadlinesUnavailable")}</span>}
        {!matches.overdue && !deadlineLoading && (
          <button className="outline-pill" type="button" onClick={retryDeadlines}>{t("casework.triage.retryDeadlines")}</button>
        )}
        {retryExtensions && !matches.pending && <span role="status">{t(extensionsLoading ? "casework.triage.loading" : "casework.triage.unavailable")}</span>}
        {!matches.pending && !extensionsLoading && retryExtensions && (
          <button className="outline-pill" type="button" onClick={retryExtensions}>{t("casework.triage.retry")}</button>
        )}
      </div>
    </div>
  );
}

function urgencyFor(item, now, t, thresholds = DEFAULT_DEADLINE_THRESHOLDS) {
  const days = caseDeadlineDays(item, now);
  const recent = latestUpdate(item);
  const updateAge = recent ? Math.floor((now.getTime() - dateValue(recent.createdAtValue)) / DAY_MS) : null;

  if (days !== null && days < 0) return { score: 5000 + Math.abs(days), tone: "danger", label: t("coordinator.priorityOverdue") };
  if (days !== null && days <= thresholds.lookahead) {
    const severity = deadlineRiskSeverity(days, thresholds.risk);
    const label = days === 0 ? t("coordinator.priorityToday")
      : days === 1 ? t("coordinator.priorityTomorrow")
        : days <= 7 ? t("coordinator.priorityWeek") : t("coordinator.priorityDueIn", { count: days });
    if (severity === "critical") return { score: 4500 - days, tone: "danger", label };
    if (severity === "high") return { score: 4200 - days, tone: "gold", label };
    if (severity === "medium") return { score: 3500 - days, tone: "gold", label };
  }
  if (!recent) return { score: 3000, tone: "purple", label: t("coordinator.priorityNoUpdate") };
  if (updateAge > STALE_UPDATE_DAYS) return { score: 2000 + updateAge, tone: "purple", label: t("coordinator.priorityFollowUp") };
  return { score: 1000, tone: "green", label: t("coordinator.priorityActive") };
}

// Clock kinds with catalogue names. Union Ground has no grievance
// procedure, so there is no step clock; any
// other kind the inert database still returns (a legacy procedure clock)
// reads as a plain deadline, never as its raw key.
const CLOCK_KINDS = new Set(["response", "follow_up"]);

function clockSource(row, t) {
  const kind = CLOCK_KINDS.has(row.kind) ? t(`caseHistory.value.kind.${row.kind}`) : t("caseList.deadline");
  return row.label ? `${kind} · ${row.label}` : kind;
}

// The desk reads the coordinator's open chapter clock
// (their delivered unit clock inside that chapter), with the zone named, and a
// date-only deadline keeps its year: "Nov 15, 2026, 10:43 PM EST" beside
// "Nov 19, 2026". A procedural clock also shows the zone where it was set
// when that differs. While group zones are held the desk reads Eastern.
const CoordinatorClockContext = createContext(null);

function useCoordinatorClock() {
  const { lang, regionalFormats } = useLang();
  const { zone, released, groupClock, chapterId, readerId } = useContext(CoordinatorClockContext);
  return useMemo(() => ({ lang, zone, released, regionalFormats, groupClock, chapterId, readerId }), [lang, zone, released, regionalFormats, groupClock, chapterId, readerId]);
}

function CoordinatorClock({ chapterId, readerId = null, children }) {
  const groupClock = useGroupTimeZones();
  const zones = groupClock?.zones;
  const value = useMemo(() => ({
    zone: homeViewerTimeZone(zones, chapterId || null),
    released: zones?.released === true,
    groupClock: groupClock ?? null,
    chapterId: chapterId || null,
    readerId: readerId || null,
  }), [zones, chapterId, readerId, groupClock]);
  return <CoordinatorClockContext.Provider value={value}>{children}</CoordinatorClockContext.Provider>;
}

function coordinatorMoment(value, clock, zone = clock.zone) {
  return formatGroupMoment(value, clock.lang, zone, clock.regionalFormats);
}

function clockDateLabel(value, clock) {
  if (deadlineValue(value) === null) return "";
  // A timed clock shows its time: "due today" alone hides whether it passed.
  return DATE_ONLY_DEADLINE.test(value) ? formatCalendarDay(value, clock.lang) : coordinatorMoment(value, clock);
}

// A deadline chip breaks its label once, after the day
// ("Dec 12, 2026," over "10:00 AM EST"), instead of wherever the narrow chip ran
// out. The text itself is unchanged. The day is the viewer's calendar day of
// that moment; a label that does not start with it (a regional date format)
// stays whole.
function deadlineChipParts(label, value, clock) {
  const whole = { day: label, sep: "", time: "" };
  if (!label || DATE_ONLY_DEADLINE.test(value)) return whole;
  const day = formatCalendarDay(deadlineDay(value, clock.zone), clock.lang);
  if (!day || !label.startsWith(day)) return whole;
  const rest = label.slice(day.length);
  const sep = /^[,\s]*/u.exec(rest)[0];
  const time = rest.slice(sep.length);
  return time ? { day, sep, time } : whole;
}

function updateTimeLabel(update, clock) {
  return coordinatorMoment(update.createdAtValue, clock) || update.createdAt;
}

function queueDeadlineLabel(item, clock, t) {
  const date = formatCalendarDay(item.nextDeadline?.dueOn, clock.lang) || clockDateLabel(item.deadline, clock);
  if (date) return date;
  // A date the queue could not read is not a case with no open deadline.
  return t(caseDeadlineUnread(item) ? "coordinator.deadlineUnreadable" : "coordinator.noOpenDeadline");
}

// The case's own date is shown, but its step dates were not read, so a
// nearer one may exist. Said beside that date wherever it stands for the case.
function queueDeadlineWarning(item, clock, t) {
  return caseStepDatesUnread(item) && clockDateLabel(item.deadline, clock) ? t("caseBoard.stepDatesUnread") : "";
}

function queueDeadlineText(item, clock, t) {
  const warning = queueDeadlineWarning(item, clock, t);
  const label = queueDeadlineLabel(item, clock, t);
  return warning ? `${label}. ${warning}` : label;
}

function queueDeadlineCell(item, clock, t) {
  const secondary = queueDeadlineWarning(item, clock, t);
  const primary = queueDeadlineLabel(item, clock, t);
  return secondary ? { primary, secondary } : primary;
}

// A case listed for a step's deadline shows that day, not its own later one. When step deadlines failed to load (openStepDeadlines === null),
// the due-this-week row labels the case's own date instead of presenting it as
// the step date.
function miniCaseDate(item, clock, t, focus) {
  if (focus === "due" && item.openStepDeadlines === null) {
    const own = clockDateLabel(item.deadline, clock);
    return own ? t("coordinator.dueCaseDateFallback", { date: own }) : t("coordinator.dueStepDateUnavailable");
  }
  const stepDay = item.nextDeadline?.kind === "step" && formatCalendarDay(item.nextDeadline.dueOn, clock.lang);
  return stepDay || clockDateLabel(item.deadline, clock);
}

function deadlineStatus(days, t, thresholds = DEFAULT_DEADLINE_THRESHOLDS) {
  if (days === null) return { tone: "quiet", label: t("coordinator.noDeadline"), days };
  const tier = deadlineColorTier(days, thresholds.colors);
  const tone = tier === "overdue" || tier === "red" ? "danger" : tier === "amber" ? "gold" : "quiet";
  if (days < 0) return { tone, label: t("coordinator.deadlineOverdue"), days };
  if (days === 0) return { tone, label: t("coordinator.deadlineToday"), days };
  if (days === 1) return { tone, label: t("coordinator.deadlineTomorrow"), days };
  if (days <= 7) return { tone, label: t("coordinator.deadlineWeek"), days };
  return { tone, label: tier === "green" ? t("coordinator.deadlineScheduled") : t("coordinator.deadlineDueIn", { count: days }), days };
}

function useReactiveCaseworkDepth(containerRef) {
  const activeRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const reduced = prefersReducedMotion();
    const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
    if (reduced || coarse) return undefined;

    let frame = 0;
    const reset = (node) => {
      if (!node) return;
      node.style.setProperty("--gq-depth-x", "0");
      node.style.setProperty("--gq-depth-y", "0");
    };
    const onPointerMove = (event) => {
      const target = event.target.closest?.("[data-reactive-depth]");
      if (!target || !container.contains(target)) {
        reset(activeRef.current);
        activeRef.current = null;
        return;
      }
      if (activeRef.current && activeRef.current !== target) reset(activeRef.current);
      activeRef.current = target;
      const rect = target.getBoundingClientRect();
      const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width - 0.5) * 2));
      const y = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height - 0.5) * 2));
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        target.style.setProperty("--gq-depth-x", x.toFixed(3));
        target.style.setProperty("--gq-depth-y", y.toFixed(3));
      });
    };
    const onPointerLeave = () => {
      reset(activeRef.current);
      activeRef.current = null;
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const depth = Math.min(1, window.scrollY / 180);
        container.style.setProperty("--gq-scroll-depth", depth.toFixed(3));
      });
    };

    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("scroll", onScroll);
      reset(activeRef.current);
    };
  }, [containerRef]);
}

// The case panels below are not remounted per case (the
// upload control keeps each case's write lock across a switch). So each
// message is stored with the case it was written for and shown only while that
// case is on screen: never in the next case's first frame, never from a write
// that finished after the switch, and still there when the coordinator comes
// back to the case it belongs to. `set(caseId, value)` writes one.
// One value per case, so a late write for case A never
// replaces the message case B is showing.
// A message that stays on screen is stored as what to say, a wording key or
// `inWords((t, lang) => …)`, and put into words as it is drawn. A finished sentence
// would stay in the language it was made in when the reader changes theirs.
const inWords = (say) => ({ say });
const wordsOf = (message, t, lang) => (typeof message?.say === "function" ? message.say(t, lang) : rpcErrorTextAtRender(t, message));

function useCaseMessage(caseId, empty = "") {
  const [stored, setStored] = useState(() => new Map());
  const set = useCallback((forCase, value) => setStored((current) => new Map(current).set(forCase, value)), []);
  return [stored.has(caseId) ? stored.get(caseId) : empty, set];
}

function CaseAssignment({ item, api, loadCandidates, afterWrite, onWritten, onNotice = null, stewardCaseload, t }) {
  const [candidates, setCandidates] = useState(null);
  // What this page has sent for each item, for the forms opened again on it.
  const [sentHere] = useState(() => new Map());
  const [loadError, setLoadError] = useCaseMessage(item.id, "");
  // A refused save stays with its case until the next save, as `saved` does:
  // opening another case and coming back must not take it away.
  const [error, setError] = useCaseMessage(item.id, "");
  const [saved, setSaved] = useCaseMessage(item.id, false);
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let live = true;
    const caseId = item.id;
    setCandidates(null);
    setLoadError(caseId, "");
    const request = loadCandidates ? loadCandidates(caseId) : api.loadAssignmentCandidates(caseId);
    request
      .then((rows) => { if (live) setCandidates(rows); })
      .catch(() => { if (live) setLoadError(caseId, "coordinator.assignmentLoadError"); });
    return () => { live = false; };
  }, [api, loadCandidates, item.id, retryKey, setLoadError]);
  // The save refused somebody this list still offered. The list is read
  // again in place, past the copy the opened case shares, so the form and the
  // choice in it stay.
  const caseIdRef = useRef(item.id);
  useLayoutEffect(() => { caseIdRef.current = item.id; return () => { caseIdRef.current = null; }; }, [item.id]);
  const rereadCandidates = () => {
    const caseId = item.id;
    api.loadAssignmentCandidates(caseId)
      .then((rows) => { if (caseIdRef.current === caseId) setCandidates(rows); })
      .catch(() => {}); // swallow-ok: the refusal on screen already says why; the list shown before stays.
  };

  if (loadError && candidates === null) return <div className="gq-assignment"><p role="alert" className="gq-assignment__error">{rpcErrorTextAtRender(t, loadError)}</p><button type="button" onClick={() => setRetryKey((key) => key + 1)}>{t("app.tryAgain")}</button></div>;
  if (candidates === null) return <p className="gq-empty-note" role="status">{t("coordinator.assignmentLoading")}</p>;
  // The fields belong to one case: another case starts its own form, while the
  // messages and the write lock above stay with this panel.
  return <CaseAssignmentForm key={item.id} sentBefore={sentFor(sentHere, item.id)} {...{ item, api, afterWrite, onWritten, onNotice, stewardCaseload, t, candidates, rereadCandidates, busy, setBusy, busyWriteRef, error, setError, saved, setSaved }} />;
}

const ASSIGNMENT_LABELS = { steward: "coordinator.assignmentSteward", coordinator: "coordinator.assignmentCoordinator" };
const assignmentIds = (row) => stamped({ steward: row.stewardUserId || "", coordinator: row.coordinatorUserId || "" }, row.updatedAt);
const assignmentNames = (row) => [[row.stewardUserId, row.stewardName], [row.coordinatorUserId, row.coordinatorName]].filter(([id, name]) => id && name);

// A save writes only the role the person changed, reads who is assigned
// just before it, and stops when somebody else changed that same role: it says
// so, shows their choice and keeps the person's own to save again. The database
// checks both once more as it writes (assignMemberCase; the Coordinator from
// migration 20261221067273 on).
function CaseAssignmentForm({ sentBefore, item, api, afterWrite, onWritten, onNotice, stewardCaseload, t, candidates, rereadCandidates, busy: running, setBusy, busyWriteRef, error, setError, saved, setSaved }) {
  const { lang } = useLang();
  const sliceNoteId = useId();
  const clashId = useId();
  const nobodyId = useId();
  const read = useMemo(() => assignmentIds({ stewardUserId: item.stewardUserId, coordinatorUserId: item.coordinatorUserId }), [item.stewardUserId, item.coordinatorUserId]);
  // What this form has sent without an answer is never somebody else's change.
  const kept = useKeptRecordEdit(`case:${item.id}:coordinatorAssignment`, read, sentBefore, { label: () => t("coordinator.leaveAssignment", { reference: item.reference }) });
  const { edit, setEdit, sent } = kept;
  const busy = running || kept.saving;
  const [readNames, setReadNames] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const openRef = useRef(false);
  const awayRef = useRef(null);
  useLayoutEffect(() => { openRef.current = true; return () => { openRef.current = false; }; }, []);
  const clashes = newerFields(edit), theirs = storedToName(edit);
  // Something new to decide: the confirmation given before it does not cover it,
  // and a double press of Save cannot replace a choice nobody has read yet. In
  // the commit that shows the message, so the box is never seen checked beside it.
  const clashKey = clashes.map((name) => `${name}:${theirs[name]}`).join();
  useLayoutEffect(() => { if (clashKey) setConfirmed(false); }, [clashKey]);

  const inRole = (role) => candidates.filter((person) => person.roles?.includes(role));
  // Only who the save accepts can be picked. Everybody else stays on the
  // list, closed, with the reason. A database that gives no reasons closes nobody.
  const stewards = inRole("steward").filter((person) => !assigneeRefusal(person, "steward"));
  const coordinators = inRole("coordinator").filter((person) => !assigneeRefusal(person, "coordinator"));
  const nobody = { steward: nobodyAssignableText(lang, candidates, "steward"), coordinator: nobodyAssignableText(lang, candidates, "coordinator") };
  const nameIn = (say, language, id, justRead = readNames) => {
    if (!id) return say("coordinator.assignmentUnassigned");
    const names = new Map([...assignmentNames(item), ...justRead, ...candidates.map((person) => [person.userId, person.fullName])]);
    return names.get(id) || coordinatorAssignmentText(language, "notListed");
  };
  const nameOf = (id, justRead) => nameIn(t, lang, id, justRead);
  // The stored holder stays on the list when the candidates leave them out, so
  // the field never reads Unassigned over somebody who is assigned.
  const heldBy = (id, people) => (id && !people.some((person) => person.userId === id) ? <option value={id}>{nameOf(id)}</option> : null);
  const choose = (name) => (event) => kept.enter(name, event.target.value);
  // Whoever has the case now can stay on it, so their reason stands beside the
  // field, whole, and not in an option a narrow screen cuts off.
  const heldRefusal = (role) => assigneeRefusal(inRole(role).find((person) => person.userId === edit.stored[role]), role);
  const notes = ["steward", "coordinator"].flatMap((role) => [
    heldRefusal(role) && [`held-${role}`, refusedAssigneeLabel(lang, nameOf(edit.stored[role]), heldRefusal(role))], nobody[role] && [role, nobody[role]],
  ].filter(Boolean));
  const closedTo = (role) => {
    const refused = inRole(role).filter((person) => assigneeRefusal(person, role) && person.userId !== edit.stored[role]);
    return refused.length > 0 && <optgroup label={refusedAssigneesLabel(lang)}>
      {refused.map((person) => <option key={person.userId} value={person.userId} disabled>{refusedAssigneeLabel(lang, person.fullName, assigneeRefusal(person, role))}</option>)}
    </optgroup>;
  };
  const field = (name) => ({
    name, value: edit.draft[name], onChange: choose(name), pending: busy,
    "data-unsaved": edit.draft[name] !== edit.stored[name],
  });
  const describedBy = (name, note = "") => [note, heldRefusal(name) ? `${nobodyId}-held-${name}` : "", nobody[name] ? `${nobodyId}-${name}` : "", clashes.includes(name) ? `${clashId}-${name}` : ""].filter(Boolean).join(" ") || undefined;

  const save = async () => {
    const caseId = item.id;
    // Nothing was saved. When the person has moved on, the form that would show
    // it is gone with their choice: the desk says so at once, by the case's
    // reference, and the case still says so when it is opened again.
    const refuse = (message) => {
      setError(caseId, message);
      if (!openRef.current) awayRef.current = () => onNotice?.([item.reference, wordsOf(message, t, lang)].filter(Boolean).join(": "), null, { failure: true });
    };
    const assignmentWords = (key) => inWords((_say, language) => coordinatorAssignmentText(language, key));
    const clashed = () => { if (!openRef.current) refuse(assignmentWords("changedAway")); };
    const readNow = async () => {
      const row = await api.readCaseAssignment(caseId);
      if (row) setReadNames(assignmentNames(row));
      return row;
    };
    setBusy(true); setError(caseId, ""); setSaved(caseId, false);
    try {
      let row = null;
      if (api.readCaseAssignment) {
        try { row = await readNow(); } catch (failure) {
          refuse(sharedDemoPracticeRefusalKey(failure) ?? assignmentWords("unchecked"));
          return;
        }
        if (!row) { refuse(assignmentWords("missing")); return; }
      }
      let now = row ? assignmentIds(row) : {};
      const back = sent.changedBack(now);
      const known = sent.own(edit, now);
      let arrived = known !== edit;
      let checked = checkBeforeSave(known, now);
      setEdit(sent.take(now));
      if (back) { sent.clear(); refuse(inWords((_say, language) => sharedEditText(language, "unclear"))); return; }
      if (checked.clashes.length) { clashed(); return; }
      const changed = changedFields(checked.edit);
      let answer;
      const write = async () => {
        const value = (name) => (changedFields(checked.edit).includes(name) ? checked.edit.draft[name] || null : ASSIGN_LEAVE_UNCHANGED);
        sent.add(checked.edit, now, checked.edit.draft);
        // One object, also for a form opened again while this runs.
        const { lost } = sentBefore;
        Object.assign(lost, { running: changedFields(checked.edit), seen: false });
        try {
          answer = await api.assignCase(caseId, { stewardId: value("steward"), coordinatorId: value("coordinator"), expectedStewardId: checked.edit.stored.steward || null, expectedCoordinatorId: checked.edit.stored.coordinator || null });
        } catch (failure) {
          sent.refused(failure);
          // Refused is not stored, whatever a read showed meanwhile.
          if (!isServerRefusal(failure)) Object.assign(lost, { open: true, arrived: lost.arrived || lost.seen });
          Object.assign(lost, { running: [], seen: false });
          throw failure;
        }
      };
      try { await write(); } catch (failure) {
        if (!row || !isConflictRefusalCode(failure?.code)) throw failure;
        // Refused as it was written: show who is there now, and keep the choice.
        const latest = await readNow().catch(() => null); // swallow-ok: the refusal itself is then what the form shows.
        now = latest ? assignmentIds(latest) : {};
        const own = sent.own(checked.edit, now);
        const again = checkBeforeSave(own, now);
        arrived ||= own !== checked.edit;
        setEdit(sent.take(now));
        if (again.clashes.length) { clashed(); return; }
        // From migration 20261221067273 on, a change of one role is refused also when
        // a colleague changed the other one. Theirs is shown, the choice stays, and the
        // confirmation, which covers both, is asked again. Only the person sends it again.
        const [theirRole] = again.kept, [mine] = changedFields(again.edit);
        if (latest && own === checked.edit && theirRole && mine) {
          setConfirmed(false);
          refuse(openRef.current ? inWords((say, language) => coordinatorAssignmentText(language, "otherRole", {
            role: say(ASSIGNMENT_LABELS[theirRole]), now: nameIn(say, language, now[theirRole], assignmentNames(latest)),
            own: say(ASSIGNMENT_LABELS[mine]), yours: nameIn(say, language, again.edit.draft[mine], assignmentNames(latest)),
          })) : assignmentWords("changedAway"));
          return;
        }
        // Not the person's own earlier save, arrived this moment: said as it is.
        if (!latest || own === checked.edit) throw failure;
        checked = again;
        if (changedFields(checked.edit).length) await write();
      }
      sent.confirmed();
      const { lost } = sentBefore;
      const earlier = { ...lost };
      Object.assign(lost, { open: false, arrived: false, running: [], seen: false });
      kept.forget(checked.edit.draft);
      setEdit((current) => savedEdit(current, checked.edit.draft));
      onWritten?.();
      await afterWrite();
      const left = (say, language) => checked.kept.map((name) => coordinatorAssignmentText(language, "kept", {
        role: say(ASSIGNMENT_LABELS[name]), now: nameIn(say, language, checked.edit.stored[name], assignmentNames(row)),
      }));
      // Who was told, from the server's answer, never a guess. An earlier save
      // whose answer was lost told whoever it told: nobody can say who.
      const wrote = changedFields(checked.edit).length > 0;
      const told = (language) => (wrote ? assignmentNoticeText(language, answer) : "");
      const unknown = earlier.open && (arrived || earlier.arrived || !wrote || (answer && !Object.keys(answer).length));
      setSaved(caseId, {
        text: inWords((say, language) => (checked.kept.length
          ? [...(changed.length ? [say("coordinator.assignmentSaved")] : []), ...left(say, language)].join(" ") : say("coordinator.assignmentSaved"))),
        told: inWords((_say, language) => [told(language), unknown && assignmentUnknownText(language)].filter(Boolean).join(" ")),
      });
    } catch (failure) {
      const reason = (say, language) => refusedAssignmentText(language, failure, nameIn(say, language, edit.draft[refusedAssignmentRole(failure)]));
      refuse(sharedDemoPracticeRefusalKey(failure) ?? inWords((say, language) => reason(say, language) || rpcErrorTextAtRender(say, coordinatorAssignmentFailureText(language, failure))));
      if (reason(t, lang)) rereadCandidates();
    } finally { setBusy(false); }
  };

  return (
    <form className="gq-assignment" data-kept={`case:${item.id}:coordinatorAssignment`} onSubmit={(event) => {
      event.preventDefault();
      if (busy) return undefined;
      // The keeper knows of the save from its first read on: whoever leaves the desk
      // meanwhile is told how it ended. An open desk then says why it was refused.
      return runBusyWrite(busyWriteRef, "assignment", async () => {
        await kept.save(save);
        if (awayRef.current) setTimeout(awayRef.current);
        awayRef.current = null;
      }, event);
    }}>
      <h3 className="gq-panel__title">{t("coordinator.assignmentTitle")}</h3>
      <div className="gq-assignment__grid">
        <div>
          <label>{t("coordinator.assignmentSteward")}
            <BusySelect {...field("steward")} aria-describedby={describedBy("steward", sliceNoteId)}>
              <option value="">{t("coordinator.assignmentUnassigned")}</option>
              {heldBy(edit.stored.steward, stewards)}
              {stewards.map((person) => {
                const { open = 0, overdue = 0 } = stewardCaseload.counts.get(person.userId) ?? {};
                const vars = { name: person.fullName, open: t(countKey("coordinator.assignmentOpenCases", open), { count: open }), overdue };
                return <option key={person.userId} value={person.userId}>{t(overdue ? "coordinator.assignmentCaseloadOverdue" : "coordinator.assignmentCaseload", vars)}</option>;
              })}
              {closedTo("steward")}
            </BusySelect>
          </label>
          <p className="gq-empty-note" id={sliceNoteId}>
            {t("coordinator.assignmentVisibleCases")}{stewardCaseload.partial && ` ${t("coordinator.assignmentLoadedCases")}`}
          </p>
        </div>
        <label>{t("coordinator.assignmentCoordinator")}<BusySelect {...field("coordinator")} aria-describedby={describedBy("coordinator")}><option value="">{t("coordinator.assignmentUnassigned")}</option>{heldBy(edit.stored.coordinator, coordinators)}{coordinators.map((person) => <option key={person.userId} value={person.userId}>{person.fullName}</option>)}{closedTo("coordinator")}</BusySelect></label>
      </div>
      {notes.map(([key, text]) => <p key={key} className="gq-empty-note" id={`${nobodyId}-${key}`}>{text}</p>)}
      {clashes.length > 0 && <div role="alert">{clashes.map((name) => <p key={name} id={`${clashId}-${name}`} className="gq-assignment__error">{coordinatorAssignmentText(lang, "clash", {
        role: t(ASSIGNMENT_LABELS[name]), now: nameOf(theirs[name]), yours: nameOf(edit.draft[name]),
      })}</p>)}</div>}
      <label className="gq-assignment__confirm"><BusyInput type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} pending={busy} />{t("coordinator.assignmentConfirm")}</label>
      <BusyButton type="submit" pending={busy}>{busy ? t("coordinator.assignmentSaving") : t("coordinator.assignmentSave")}</BusyButton>
      {error && <p role="alert" className="gq-assignment__error">{wordsOf(error, t, lang)}</p>}
      {saved && <div role="status"><p className="gq-assignment__saved">{wordsOf(saved.text, t, lang)}</p>{wordsOf(saved.told, t, lang) && <p className="gq-empty-note">{wordsOf(saved.told, t, lang)}</p>}</div>}
    </form>
  );
}

// This try was refused, or stopped before it was sent, but an earlier one of the
// same entry got no answer and may be stored. The page never calls that "not saved".
const afterLost = (cause, earlierLost = true) => Object.assign(cause, { earlierLost });

class OutcomeUnconfirmed extends Error {}
// After a press without an answer another outcome is stored than this person has
// seen. Nothing was sent now; the earlier press may have been stored and then replaced.
class OutcomeUnseen extends Error {}
// The panel had not shown what is stored. The press read it: the read failed, or it
// found an outcome, which is shown now. Nothing was sent.
class OutcomeUnchecked extends Error {}
class OutcomeFound extends Error {}

function CoordinatorCaseWrites({ item, api, toolWrites = 0, shownOutcome = null, onOutcomeRead = null, readOutcome = null, afterWrite, onWritten, onNotice, onOpenClosedCase = null, reload = async () => {}, t }) {
  // The confirm line says the member will see the outcome (#7195).
  const { lang } = useLang();
  const clock = useCoordinatorClock();
  const contactZone = resolveCaseworkChapterZone(
    clock.groupClock,
    item.chapterId || item.chapter_id || clock.chapterId || null,
    item.deadlineTimeZone || item.timeZone || item.time_zone,
  );
  const contactZoneHelp = zonedFieldHelp(contactZone, lang, t);
  const contactZoneId = useId();
  const [busy, setBusy] = useState("");
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  // The form each of the two lines belongs to: it stands in that form.
  const [linesOf, setLinesOf] = useState({ error: "", saved: "" });
  const errorFrom = (kind) => setLinesOf((known) => ({ ...known, error: kind }));
  // Status, deadline and articles by the rules for a record several people
  // change: a save sends only what was changed here, after a look at
  // what is stored now, and never puts an older value back unseen.
  const stored = useMemo(() => ({ status: item.status, deadline: item.deadline || "", articles: item.articles || "" }), [item.status, item.deadline, item.articles]);
  const [sentHere] = useState(() => ({ sent: [], ids: [] }));
  // Keep the unanswered status with the reason, even when a menu return
  // matches it and consumes the ordinary field-by-field send history.
  const statusCheck = useRef({ attempt: null });
  const change = useKeptRecordEdit(`case:${item.id}:coordinatorChange`, stored, sentHere, { pending: statusCheck, label: () => t("coordinator.leaveChange", { reference: item.reference }) });
  const { edit: changing, setEdit: setChanging } = change;
  // An earlier deadline is asked about once, with both dates.
  const [earlier, setEarlier] = useState(null);
  // Right after a stop that brought a newer value, a press was meant for the older one.
  const stopHold = useStopHold();
  const changeField = (name) => ({ name, value: changing.draft[name], "data-unsaved": changing.draft[name] !== changing.stored[name], onChange: (event) => {
    if (name === "status") statusCheck.current.attempt = null;
    change.enter(name, event.target.value);
  }, pending });
  const changeLabel = (name) => t({ status: "coordinator.factStatus", deadline: "coordinator.clockCase", articles: "cases.contractArticles" }[name]);
  const changeShown = (name, value) => (name === "status" ? t(value === "resolved" ? "coordinator.statusResolved" : "coordinator.statusActive") : name === "deadline" ? formatCalendarDay(value, lang) || value : value);
  // The mention audience is whoever may already be assigned this case, so it
  // is the one list the server will accept. Loading it is what turns the note
  // box into a mention composer; without it the plain box stays.
  const [mentionPeople, setMentionPeople] = useState(null);
  const [mentionsFailed, setMentionsFailed] = useState(false);
  const plainNoteRef = useRef(null);
  const live = useRef(false);
  // A refused outcome whose case is read again: closed by now, it leaves the list, and
  // this form goes with its words. Then the page says them, whenever that is drawn. The
  // newer version arriving in a form that stays ends it.
  const refused = useRef(null);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; refused.current?.(); refused.current = null; }; }, []);
  // A save in the case tools goes on from it too, and has its own line.
  useEffect(() => { refused.current = null; }, [item.updatedAt, toolWrites]);
  const onScreen = useRef({});
  useLayoutEffect(() => {
    onScreen.current = { read: item.loadOutcome, shown: shownOutcome };
    // The outcome that could not be checked is on screen now.
    if (shownOutcome && shownOutcome.read === item.loadOutcome) setError((key) => key === "coordinatorOutcome.unchecked" ? "" : key);
  }, [item.loadOutcome, shownOutcome]);
  const handoffContext = sharedCaseHandoffContext(item, "");
  const canMention = Boolean(api?.addCaseNoteWithMentions && api?.loadMentionCandidates);
  // A menu press keeps the note, the contact and the outcome, and the
  // case shows them again. The outcome's confirmation is given anew. One name
  // belongs to one form: with mentions the composer below holds the note.
  const noteName = `case:${item.id}:coordinatorNote`;
  const noteLabel = t("steward.leave.caseNote", { reference: item.reference });
  // `request` is the last send's key with its words: the same note sent again
  // after a lost answer goes under the same key and is stored once.
  const [plainNote, setPlainNote, noteStored, keptNote] = useKeptDraft(canMention ? "" : noteName, EMPTY_PLAIN_NOTE, { label: () => noteLabel, isEmpty: (note) => note.body === "" });
  const noteDoubts = useFormDoubts(noteName);
  const plainNoteDraft = plainNote.body;
  const setPlainNoteDraft = (body) => setPlainNote((note) => ({ ...note, body }));
  // After a lost contact reply the next press reads before sending, also
  // when the case was left and opened again in between.
  const contactSent = useRef({ lost: [] });
  const keptContact = useKeptFields(`case:${item.id}:coordinatorContact`, {
    label: () => t("coordinator.leaveContact", { reference: item.reference }),
    carry: { read: () => contactSent.current, restore: (held) => { contactSent.current = held; } },
  });
  // Carry the uncertainty with these fields, including an answer lost after
  // a menu press. The unnamed confirmation is never part of the draft.
  const outcomeCheck = useRef({ attempt: null });
  // The person's own outcome closes the case. While it has no answer, a new
  // status is not called somebody else's change.
  const notOwnClosing = (names) => (outcomeCheck.current.attempt ? names?.filter((name) => name !== "status") : names);
  const outcomeConfirm = useRef(null);
  const keptOutcome = useKeptFields(`case:${item.id}:coordinatorOutcome`, {
    label: () => t("coordinator.leaveOutcome", { reference: item.reference }),
    carry: {
      read: () => outcomeCheck.current,
      restore: (held) => {
        outcomeCheck.current = held;
        if (held.attempt) setError("coordinatorOutcome.unconfirmed");
      },
    },
    also: {
      read: () => null, restore: () => {},
      reset: () => {
        if (outcomeCheck.current.attempt) setError((key) => key === "coordinatorOutcome.unconfirmed" ? "" : key);
        outcomeCheck.current = { attempt: null };
        if (outcomeConfirm.current) outcomeConfirm.current.checked = false;
      },
    },
  });
  // A save from an earlier visit still runs: the next one waits for its answer.
  const pending = Boolean(busy) || change.saving || keptNote.saving || keptContact.saving || keptOutcome.saving;
  // Stored after the case was left: the desk and the history show it now.
  useKeptAgain(`case:${item.id}:coordinator`, ({ stored }) => { if (stored) { onWritten?.("case"); afterWrite().catch(() => {}); } }); // swallow-ok: the desk's own reread shows its failure.
  useEffect(() => {
    if (!canMention) return undefined;
    let live = true;
    setMentionsFailed(false);
    api.loadMentionCandidates(item.id)
      .then((people) => { if (live) setMentionPeople(people); })
      .catch(() => {
        if (live) {
          setMentionPeople([]);
          setMentionsFailed(true);
        }
      });
    return () => { live = false; };
  }, [api, canMention, item.id]);
  if (!api?.updateCase) return null;
  const submit = (kind, operation, form) => runBusyWrite(busyWriteRef, "case", () => submitNow(kind, operation, form));
  // The contact the database stored: the one with this key. A database that keeps
  // no keys only leaves the look for the same type, direction, summary and time.
  // The database answers the time as `2026-08-13T14:30:00+00:00` and the page
  // sends `2026-08-13T14:30:00.000Z`; they are the same moment, so the times are
  // compared as moments, not as text.
  const sameWords = (row, sent) => row?.type === sent.type && row.direction === sent.direction
    && row.summary?.trim() === sent.summary.trim() && Date.parse(row.contactedAtValue ?? row.contactedAt) === Date.parse(sent.contactedAt);
  const contactLanded = (row, sent) => (row.requestKey === undefined ? sameWords(row, sent) : row.requestKey === sent.requestKey);
  // The contact log and the outcome live on the case, not the desk api. A case from a
  // later queue page or the Case Board carries the log it was loaded with, which never
  // shows a contact stored since: that case is read again. null: not readable.
  const readContacts = async () => {
    const source = typeof item.loadContacts === "function" || !api.loadCoordinatorCase ? item : await api.loadCoordinatorCase(item.id);
    if (typeof source?.loadContacts === "function") return source.loadContacts();
    return source ? source.contacts ?? [] : null;
  };
  // A read that fails stops the next press instead of logging the contact again.
  const findContact = (sent) => readContacts().then((rows) => rows && (rows.some((row) => contactLanded(row, sent)) ? sent : false));
  // One contact, once. A lost answer is read back: a contact already
  // stored is reported saved, and a second press sends nothing again. The same contact
  // keeps its key, so the database stores it once too.
  const sendContact = async (entered) => {
    const held = contactSent.current;
    const earlier = held.lost.find((one) => one.with === entered.with && sameWords(one, entered));
    const again = Boolean(earlier);
    const sent = { ...entered, requestKey: earlier?.requestKey ?? platformRandomUUID() };
    let out = false;
    try {
      const saved = await settleLostSave(async () => {
        const found = held.lost.length ? await findContact(sent) : false;
        if (found === null) throw new Error("the contacts of this case could not be read");
        if (found) return found;
        out = true;
        return api.logCaseContact(item.id, sent);
      }, async () => out && findContact(sent));
      held.lost = held.lost.filter((one) => one.requestKey !== sent.requestKey);
      return saved;
    } catch (error) {
      // Not found when looked for, it may still be on its way (lostReply.js).
      if (!again && (saveMayHaveLanded(error) || error?.checkedNotSaved)) {
        // Only the look got no answer: this contact never went out.
        if (!out) throw new Error("the contact was not sent", { cause: error });
        held.lost = [...held.lost, sent];
      }
      throw again ? afterLost(error) : error;
    }
  };
  // An outcome survives reopening. Check it between two matching
  // case versions, never against the displayed queue or its eager snapshot.
  const checkOutcome = async (sent, attempt) => {
    const before = await api.readCaseChange?.(item.id);
    if (!before?.updatedAt || !["active", "resolved"].includes(before.status)) return null;
    const source = item.loadOutcome ? item : await api.loadCoordinatorCase?.(item.id);
    if (source?.id !== item.id || typeof source.loadOutcome !== "function") return null;
    if (source !== item && (source.status !== before.status || source.updatedAt !== before.updatedAt)) return null;
    const row = await source.loadOutcome();
    const now = await api.readCaseChange(item.id);
    if (now?.status !== before.status || now.updatedAt !== before.updatedAt) return null;
    const version = Date.parse(now.updatedAt);
    const recorded = Date.parse(row?.updatedAtValue ?? row?.recordedAtValue);
    if (!Number.isFinite(version) || !Number.isFinite(attempt.since) || version < attempt.since) return null;
    // Whose outcome is stored decides. One that was there when the press was
    // made, or that this very press stored, is known to the person. Any other is not:
    // it is shown and asked about first.
    const holds = (entered) => row?.kind === entered.outcome && row.summary?.trim() === entered.summary.trim();
    const own = Boolean(row?.recordedBy) && row.recordedBy === clock.readerId;
    const known = recorded <= attempt.since || (own && holds(attempt));
    if (now.status === "active") {
      // An empty record or a resolution older than this open case allows
      // another explicit close. A newer outcome and an older status disagree.
      if (row !== null && !(recorded < version)) return null;
      return row === null || known ? { since: version, seen: now.updatedAt } : { unseen: version };
    }
    // Closed without an outcome: none is stored, so the earlier press stored nothing.
    if (row === null) return { since: version, seen: now.updatedAt };
    if (!row || !Number.isFinite(recorded) || recorded > version) return null;
    // The earlier press did store it: saved, once, and nothing is sent again.
    if (own && holds(sent) && recorded > attempt.since) return { stored: { caseId: item.id, outcome: row.kind, summary: row.summary } };
    if (!known) return { unseen: version };
    // The person knows what is stored, and it is not from the earlier press: that one stored
    // nothing, so these words go out again, the same ones too. The save names this
    // version of the case, and the same outcome stored twice tells the member once.
    return { since: version, seen: now.updatedAt };
  };
  const sendOutcome = async (sent) => {
    const held = outcomeCheck.current;
    // An outcome found before is not shown yet while this is still the older case: its read failed.
    if (held.found && !(Date.parse(item.updatedAt) >= held.found)) throw new OutcomeUnseen();
    held.found = null;
    // After a press without an answer the case is read below, before anything is sent.
    if (!held.attempt && item.loadOutcome && shownOutcome?.read !== item.loadOutcome) {
      const answer = await withLoadDeadline(item.loadOutcome()).catch(() => undefined); // swallow-ok: said below, and nothing is sent
      const { read, shown } = onScreen.current;
      const drawn = shown?.read === read ? shown : null;
      // This read failed, but the case has shown its outcome meanwhile: that one counts.
      const stored = answer === undefined && drawn ? drawn.outcome : answer;
      if (stored === undefined || !live.current) throw new OutcomeUnchecked();
      if (stored) {
        // The case was read again meanwhile: this answer is not drawn any more. Only an
        // outcome that is on screen can be read there.
        if (read === item.loadOutcome) onOutcomeRead?.({ read, outcome: stored });
        else if (!drawn) throw new OutcomeUnchecked();
        throw new OutcomeFound();
      }
    }
    let since = Date.parse(item.updatedAt);
    let seen = item.updatedAt;
    if (held.attempt) {
      // Only the reads race the clock. A late answer must never start a write.
      const result = await withLoadDeadline(checkOutcome(sent, held.attempt)).catch(() => null); // swallow-ok: keep the unconfirmed draft below
      if (!result || !live.current || held !== outcomeCheck.current) throw new OutcomeUnconfirmed();
      if (result.stored) { held.attempt = null; return result.stored; }
      if (result.unseen) { Object.assign(held, { attempt: null, found: result.unseen }); throw new OutcomeUnseen(); }
      // This press may itself lose its reply after a later reopening.
      ({ since, seen } = result);
    }
    // A fresh match can belong to somebody else: above, only the person's own
    // record counts as saved. Otherwise only this call can acknowledge the draft.
    let answer;
    try {
      answer = await api.recordCaseOutcome(item.id, seen ? { ...sent, expectedUpdatedAt: seen } : sent);
    } catch (cause) {
      if (!saveMayHaveLanded(cause)) throw held.attempt ? afterLost(cause) : cause;
    }
    const summary = typeof answer?.summary === "string" ? answer.summary.trim() : "";
    if (!summary || answer.caseId !== item.id || answer.outcome !== sent.outcome || summary !== sent.summary.trim()) {
      held.attempt = { ...sent, since };
      throw new OutcomeUnconfirmed();
    }
    held.attempt = null;
    return answer;
  };

  const submitNow = async (kind, operation, form) => {
    if (pending) return;
    refused.current = null;
    setLinesOf({ error: kind, saved: kind }); setBusy(kind); setError(""); setSaved("");
    markSave(form, "sending");
    try {
      const result = await operation();
      markSave(form, "saved");
      onWritten?.(kind);
      await afterWrite();
      if (savedAsSent(form)) form.reset();
      // The queue drops a closed case, and this form with its Saved line.
      const closed = kind === "outcome" || (kind === "case" && result?.status === "resolved" && changing.draft.status === "resolved" && changing.stored.status !== "resolved");
      const reopened = kind === "case" && result?.status === "active" && changing.stored.status === "resolved";
      const toldIn = (language) => (closed || reopened ? closingNoticeText(language, result?.told) : "");
      const told = toldIn(lang);
      if (closed) onNotice?.([t("coordinator.closedCaseSaved", { reference: item.reference }), told].filter(Boolean).join(" "),
        // The way back, while the desk can open a case that is not in its queue.
        ...(onOpenClosedCase ? [{ label: t("coordinator.openClosedCase", { reference: item.reference }), run: () => onOpenClosedCase(item.id) }, { ofRole: true }] : []));
      // Reopening this same window does not confirm the outcome.
      // Keep the unconfirmed summary and ask for the confirmation again.
      if (kind === "case" && result?.status === "active" && outcomeCheck.current.attempt) {
        if (outcomeConfirm.current) outcomeConfirm.current.checked = false;
        setError("coordinatorOutcome.unconfirmed");
      }
      setSaved(inWords((say, language) => [say("coordinator.writeSaved"), toldIn(language), kind === "note" && result?.again && say(result.again)].filter(Boolean).join(" ")));
    }
    catch (cause) {
      // Stopped before it was sent. When the person has moved on, the keeper says
      // that nothing is confirmed, and an open desk then says why.
      const stopped = sharedEditStopText(lang, cause);
      if (stopped && !live.current) setTimeout(() => onNotice?.(`${item.reference}: ${stopped}`, null, { failure: true }));
      const deadlineKey = deadlineRefusalKey(cause);
      if (cause instanceof OutcomeUnconfirmed) { setError("coordinatorOutcome.unconfirmed"); return; }
      if (cause instanceof OutcomeUnchecked) { setError("coordinatorOutcome.unchecked"); return; }
      if (cause instanceof OutcomeFound) {
        if (outcomeConfirm.current) outcomeConfirm.current.checked = false;
        setError("coordinatorOutcome.found");
        return;
      }
      // The outcome was for an older version of the case. The newer one is
      // shown, the summary stays and the confirmation is given again.
      if (kind === "outcome" && (cause instanceof OutcomeUnseen || caseIsNewer(cause))) {
        if (outcomeConfirm.current) outcomeConfirm.current.checked = false;
        // After an earlier press without an answer, that newer version may be the person's own save.
        setError(cause instanceof OutcomeUnseen || outcomeCheck.current.attempt ? "coordinatorOutcome.unconfirmed" : "coordinatorOutcome.changed");
        const tell = () => setTimeout(() => onNotice?.(coordinatorOutcomeT(lang, "coordinatorOutcome.notSavedThisTime", { reference: item.reference }),
          onOpenClosedCase ? { label: t("coordinator.openClosedCase", { reference: item.reference }), run: () => onOpenClosedCase(item.id) } : null, {
            failure: true,
            ...(onOpenClosedCase ? { ofRole: true } : {}),
          }));
        if (live.current) refused.current = tell; else tell();
        await reload();
        return;
      }
      // A contact has no key: not found yet, it can still arrive and be stored twice.
      const lostKey = kind === "contact" && (saveMayHaveLanded(cause) || cause?.checkedNotSaved) ? "offline.unconfirmed" : "";
      const key = unansweredNoteKey(cause) || lostKey || rpcErrorKeyStrict(cause, deadlineKey ?? "coordinator.writeFailed");
      // The reason for this refusal stays; "could not be saved" gives way to the doubt.
      const doubt = !lostKey && cause?.earlierLost
        ? { contact: "offline.unconfirmed", outcome: "coordinatorOutcome.unconfirmed", note: cause.earlierLost }[kind] ?? inWords((_say, language) => sharedEditText(language, "caseReplyLost")) : "";
      setError(stopped ? inWords((_say, language) => sharedEditStopText(language, cause)) : (!doubt ? key : key === "coordinator.writeFailed" ? doubt : [key, doubt]));
      // Somebody else changed the deadline between the look and the save: show
      // the one now on the case. What was typed stays in the form.
      if (deadlineKey) await reload();
      if (kind === "case" && (deadlineKey || (cause instanceof SharedEditStop && ["changed", "unclear"].includes(cause.reason)))) stopHold.start();
    }
    finally { markSave(form, null); setBusy(""); }
  };
  const saveChange = async (confirmedFrom) => {
    const reason = change.words;
    const held = statusCheck.current;
    const attempt = held.attempt;
    // The earlier saves without an answer, as sent. They outlive `attempt`, which ends
    // when another status is chosen.
    const lost = held.lost ?? [];
    // Nothing is sent now, but the earlier save may be stored: then never "nothing was saved".
    const unread = () => new SharedEditStop(attempt || lost.length ? "caseReplyLost" : "unchecked");
    const look = () => readStored(() => withLoadDeadline(() => api.readCaseChange(item.id))).catch((cause) => {
      if (!attempt && !lost.length) throw cause;
      throw cause instanceof SharedEditStop ? unread() : afterLost(cause);
    });
    const row = api.readCaseChange ? await look() : null;
    if (!live.current || held !== statusCheck.current) throw unread();
    if (row && !["active", "resolved"].includes(row.status)) throw unread();
    if (attempt) {
      // Only the original, unchanged version permits retrying a status.
      // Matching a later status permits other edits, never a receipt by itself.
      const same = row && row.status === attempt.before && row.updatedAt === attempt.stamp
        && Number.isFinite(Date.parse(attempt.stamp));
      if (!same) attempt.moved = true;
      if (attempt.moved && !(row?.status === attempt.target && Date.parse(row.updatedAt) > Date.parse(attempt.stamp))) {
        throw new SharedEditStop("caseStatusCheck");
      }
    }
    const now = row ? stamped({ status: row.status, deadline: row.deadline, articles: row.articles }, row.updatedAt) : {};
    const landed = lost.filter((one) => now.stamp !== one.stamp && Object.entries(one.fields).every(([name, value]) => now[name]?.trim() === value.trim()));
    const back = change.sent.changedBack(now);
    const checked = checkBeforeSave(change.sent.own(changing, now), now);
    setChanging(change.sent.take(now));
    if (back) { change.sent.clear(); throw new SharedEditStop("unclear"); }
    if (checked.clashes.length) throw new SharedEditStop(lost.length ? "unclear" : "changed");
    const sending = checked.edit.draft;
    const fields = Object.fromEntries(changedFields(checked.edit).map((name) => [name, sending[name]]));
    if (!Object.keys(fields).length) throw new SharedEditStop(attempt ? "caseReasonCheck" : landed.length ? landed.length < lost.length ? "caseChangeCheckOther" : "caseChangeCheck" : lost.length ? "caseReplyLost" : "noCaseChange");
    // Moved earlier only from the very date the person confirmed. A colleague's
    // date has stopped above: another one here is this person's own lost save.
    const isEarlier = Boolean(fields.deadline) && fields.deadline < checked.edit.stored.deadline;
    if (isEarlier && checked.edit.stored.deadline !== confirmedFrom) throw new SharedEditStop("unclear");
    const statusIntent = Boolean(attempt || fields.status || changing.draft.status !== changing.stored.status);
    if (statusIntent && !attempt) {
      held.attempt = { field: "status", target: sending.status, before: now.status, stamp: now.stamp };
    }
    change.sent.add(checked.edit, now, sending);
    let result;
    try { result = await api.updateCase(item.id, { ...fields, reason, ...(row?.updatedAt ? { expectedUpdatedAt: row.updatedAt } : {}), ...(isEarlier ? { deadlineFrom: confirmedFrom } : fields.deadline ? { deadlineSeen: checked.edit.stored.deadline } : {}) }); }
    catch (failure) {
      if (saveMayHaveLanded(failure)) {
        held.lost = [...lost, { fields, stamp: now.stamp }];
        throw new SharedEditStop("caseReplyLost");
      }
      held.attempt = attempt;
      change.sent.refused(failure);
      // Somebody saved between the look above and this save. Nothing was
      // written; the newer version is shown and what was entered here stays.
      // The same for a later deadline when somebody moved the day meanwhile.
      if (caseIsNewer(failure) || (row && !isEarlier && deadlineRefusalKey(failure))) {
        // An earlier press without an answer, here or for the outcome, may be what changed it: nobody else is named then.
        const unanswered = Boolean(attempt || lost.length || outcomeCheck.current.attempt) || sentHere.sent.some((copy) => !copy.confirmed);
        const newer = await look();
        if (newer && live.current) setChanging(change.sent.take(stamped({ status: newer.status, deadline: newer.deadline, articles: newer.articles }, newer.updatedAt)));
        throw new SharedEditStop(unanswered ? "unclear" : "changed");
      }
      // A different date or text that is refused was not saved: the doubt is that of a lost one.
      const same = lost.some((one) => !landed.includes(one) && Object.entries(one.fields).some(([name, value]) => fields[name] === value));
      throw attempt || same ? afterLost(failure) : failure;
    }
    if (statusIntent && result?.status !== sending.status) {
      held.attempt.moved = true;
      throw new SharedEditStop("caseStatusCheck");
    }
    held.attempt = null;
    held.lost = null;
    change.sent.confirmed();
    change.forget(sending, reason);
    change.setWords((words) => (words === reason ? "" : words));
    // The server may store a value in its own way.
    const answered = Object.fromEntries(Object.keys(sending).filter((name) => result && Object.hasOwn(result, name)).map((name) => [name, result[name] ?? ""]));
    setChanging((current) => ({ ...savedEdit(current, { ...sending, ...answered }), draft: { ...current.draft, ...answered } }));
    return result;
  };
  const sendChange = (form, confirmedFrom) => submit("case", () => change.save(() => saveChange(confirmedFrom)), form);
  const askOrSend = (form) => {
    if (pending || stopHold.held()) return;
    const from = changing.stored.deadline, to = changing.draft.deadline;
    if (from && !to) { setSaved(""); errorFrom("case"); setError("caseCorrection.deadlineNotCleared"); return; }
    if (from && to < from) { setEarlier({ from, to, form }); return; }
    sendChange(form);
  };
  // The case tools are several screens long. What became of a press is said right above
  // the button that was pressed, not at their top, where nobody sees it.
  const errors = [error].flat().filter(Boolean);
  const ofOutcome = (line) => typeof line === "string" && line.startsWith("coordinatorOutcome.");
  const errorOf = ofOutcome(errors[0]) ? "outcome" : linesOf.error;
  const linesIn = (kind) => <>
    {errorOf === kind && errors.map((line, index) => <p key={index} className="gq-write__error" role="alert">{ofOutcome(line) ? coordinatorOutcomeT(lang, line) : wordsOf(line, t, lang)}</p>)}
    {kind === "outcome" && error === "coordinatorOutcome.found" && <CoordinatorCaseOutcome outcome={readOutcome} t={t} />}
    {linesOf.saved === kind && saved && <p className="gq-write__saved" role="status">{wordsOf(saved, t, lang)}</p>}
  </>;
  return (
    <section className="gq-panel gq-write" aria-labelledby={`gq-write-${item.id}`}>
      <strong className="gq-panel__title" id={`gq-write-${item.id}`}>{t("coordinator.caseActions")}</strong>
      <form className="gq-write__form" data-kept={`case:${item.id}:coordinatorChange`} data-waits={pending && busy !== "case" && !change.saving} onKeyDown={ignoreHeldKey} onSubmit={(event) => { event.preventDefault(); askOrSend(event.currentTarget); }}>
        <h3>{t("coordinator.updateCase")}</h3>
        <label>{t("coordinator.factStatus")}<BusySelect {...changeField("status")}><option value="active">{t("coordinator.statusActive")}</option><option value="resolved">{t("coordinator.statusResolved")}</option></BusySelect></label>
        <label>{t("coordinator.clockCase")}<BusyInput {...changeField("deadline")} type="date" /></label>
        <KeptClashes className="gq-write__error" kept={{ clashes: notOwnClosing(newerFields(changing)), stored: storedToName(changing), taken: notOwnClosing(changing.kept) }} label={changeLabel} show={changeShown} />
        <label>{t("coordinator.changeReason")}<BusyTextarea name="reason" value={change.words} data-unsaved={change.words !== ""} onChange={(event) => change.setWords(event.target.value)} maxLength={1000} required pending={pending} /></label>{linesIn("case")}<BusyButton type="submit" pending={pending} onClick={ignoreSecondClick}>{busy === "case" ? t("coordinator.saving") : t("coordinator.saveChanges")}</BusyButton>
      </form>
      {earlier && <EarlierDeadlineConfirm from={earlier.from} to={earlier.to} onClose={() => setEarlier(null)}
        onConfirm={() => { setEarlier(null); sendChange(earlier.form, earlier.from); }} />}
      {canMention
        ? <div className="gq-write__form"><h3>{t("coordinator.addNote")}</h3>{/* Stable slot: toggling mentionsFailed must not remount the composer. */}<div>{mentionsFailed ? <p role="status" className="gq-write__error">{t("coordinator.mentionsUnavailable")}</p> : null}</div><CaseNoteComposer caseId={item.id} keptName={noteName} keptLabel={noteLabel} candidates={mentionPeople || []} busy={pending} t={t} lang={lang} enableTemplates handoffContext={handoffContext} onSubmit={(caseId, body, mentionIds, requestKey) => api.addCaseNoteWithMentions(caseId, body, mentionIds, requestKey)} onStored={async (again) => { onWritten?.(); await afterWrite(); setLinesOf((known) => ({ ...known, saved: "note" })); setSaved(inWords((say) => [say("coordinator.writeSaved"), again && say(again)].filter(Boolean).join(" "))); }} />{linesIn("note")}</div>
        : <form className="gq-write__form" data-kept={noteName} data-waits={pending && busy !== "note" && !keptNote.saving} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const sent = { body: plainNoteDraft, request: sendNote(noteDoubts, plainNote.request, [plainNoteDraft]) }; submit("note", async () => { setPlainNote(sent); let answer; await keptNote.save(async () => { answer = await api.addCaseNote(item.id, sent.body, sent.request.key); return answer; }).catch((cause) => { const earlier = earlierNoteKey(sent.request, cause); throw earlier ? afterLost(cause, earlier) : cause; }); const again = storedAgainKey(sent.request, answer); noteDoubts.current = otherNotes(sent.request); noteStored(sent, { ...EMPTY_PLAIN_NOTE, request: noteDoubts.current }); return { again }; }, form); }}><h3>{t("coordinator.addNote")}</h3><label>{t("caseNotes.staffNoteLabel")}<BusyTextarea name="note" ref={plainNoteRef} value={plainNoteDraft} data-unsaved={plainNoteDraft !== ""}
            onChange={(event) => setPlainNoteDraft(event.target.value)} maxLength={CASE_NOTE_MAX_LENGTH} required pending={pending} /></label>
          <CaseNoteTemplatePicker draft={plainNoteDraft} onDraftChange={setPlainNoteDraft} inputRef={plainNoteRef}
            maxLength={CASE_NOTE_MAX_LENGTH} lang={lang} pending={pending} handoffContext={handoffContext} />
          <CaseNoteReaders t={t} />
          {linesIn("note")}<BusyButton type="submit" pending={pending}>{busy === "note" ? t("coordinator.saving") : t("coordinator.addNote")}</BusyButton></form>}
      <form ref={keptContact.formRef} data-kept={`case:${item.id}:coordinatorContact`} className="gq-write__form" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const f = new FormData(form); const parsed = parseChapterDateTimeInput(f.get("contactedAt"), contactZone, { required: true, groupClock: clock.groupClock }); if (!parsed.ok) { setSaved(""); errorFrom("contact"); setError(parsed.errorKey); return; } const sent = { with: String(f.get("with")), type: String(f.get("type")), direction: String(f.get("direction")), summary: String(f.get("summary")), contactedAt: parsed.iso }; const missing = !sent.with ? "coordinator.contactWithMissing" : sent.with === "member" && sent.direction === "internal" ? "coordinator.contactInternalWithMember" : ""; if (missing) { setSaved(""); errorFrom("contact"); setError(missing); return; } submit("contact", () => keptContact.send(() => sendContact(sent)), form); }}><h3>{t("coordinator.logContact")}</h3><div className="gq-write__grid"><label>{t("coordinator.contactWith")}<BusySelect name="with" required pending={keptContact.saving}><option value="">{t("coordinator.contactWithChoose")}</option><option value="member">{t("coordinator.contactWithMember")}</option><option value="management">{t("coordinator.contactWithManagement")}</option><option value="other">{t("coordinator.contactWithOther")}</option></BusySelect></label><label>{t("coordinator.contactType")}<BusySelect name="type" pending={keptContact.saving}><option value="phone">{t("coordinator.contactPhone")}</option><option value="email">{t("coordinator.contactEmail")}</option><option value="meeting">{t("coordinator.contactMeeting")}</option><option value="letter">{t("coordinator.contactLetter")}</option><option value="other">{t("coordinator.contactOther")}</option></BusySelect></label><label>{t("coordinator.contactDirection")}<BusySelect name="direction" pending={keptContact.saving}><option value="outbound">{t("coordinator.contactOutbound")}</option><option value="inbound">{t("coordinator.contactInbound")}</option><option value="internal">{t("coordinator.contactInternal")}</option></BusySelect></label><div className="cwk-zoned-field"><label>{t("coordinator.contactTime")}<BusyInput name="contactedAt" type="datetime-local" required aria-describedby={contactZoneHelp ? contactZoneId : undefined} pending={keptContact.saving} /></label>{contactZoneHelp && <small id={contactZoneId}>{contactZoneHelp}</small>}</div></div><label>{t("coordinator.contactSummary")}<BusyTextarea name="summary" maxLength={2000} required pending={keptContact.saving} /></label>{linesIn("contact")}<BusyButton type="submit" pending={pending}>{busy === "contact" ? t("coordinator.saving") : t("coordinator.logContact")}</BusyButton></form>
      <form ref={keptOutcome.formRef} data-kept={`case:${item.id}:coordinatorOutcome`} className="gq-write__form gq-write__form--outcome" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const f = new FormData(form); const sent = { outcome: String(f.get("outcome")), summary: String(f.get("summary")) }; submit("outcome", () => keptOutcome.send(() => sendOutcome(sent)), form); }}><h3>{t("coordinator.recordOutcome")}</h3><label>{t("coordinator.outcomeType")}<BusySelect name="outcome" pending={keptOutcome.saving}><option value="upheld">{t("coordinator.outcomeUpheld")}</option><option value="settled">{t("coordinator.outcomeSettled")}</option><option value="withdrawn">{t("coordinator.outcomeWithdrawn")}</option><option value="denied">{t("coordinator.outcomeDenied")}</option><option value="other">{t("coordinator.outcomeOther")}</option></BusySelect></label><label>{t("coordinator.outcomeSummary")}<BusyTextarea name="summary" maxLength={4000} required pending={keptOutcome.saving} /></label><label className="gq-write__confirm"><input ref={outcomeConfirm} type="checkbox" required />{coordinatorOutcomeT(lang, "coordinatorOutcome.confirm")}</label>{linesIn("outcome")}<BusyButton type="submit" pending={pending}>{busy === "outcome" ? t("coordinator.saving") : t("coordinator.recordOutcome")}</BusyButton></form>
    </section>
  );
}

function CoordinatorCaseFiles({ item, api, reload, afterWrite, onWritten, t }) {
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (record 8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [failure, setFailure] = useCaseMessage(item.id, "");
  // `checking` says the bytes are uploaded but not yet attached; `staleFileId`
  // marks the one file whose clean verdict aged out, which one re-check fixes.
  const [phase, setPhase] = useCaseMessage(item.id, "");
  const [staleFileId, setStaleFileId] = useState("");
  // The file whose opening could not be recorded: the message offers it again.
  const [unrecordedFile, setUnrecordedFile] = useState(null);
  // An open Archived files list re-reads after a removal here.
  const [archiveRefresh, setArchiveRefresh] = useState(0);
  if (!api?.openCaseFile) return null;
  // A rejection is a decision about these bytes: permanent, and never dressed
  // up as something the coordinator can retry.
  const describe = (error) => {
    if (isStepUpRequired(error)) return "stepUp.notice";
    const code = error?.privateFileCode || "";
    if (code === "rejected") return "uploads.rejected";
    if (code === "rate-limited") return "uploads.rateLimited";
    if (code === "pending-check") return "uploads.pendingCheck";
    if (code === "unsupported-format") return "uploads.unsupportedFormat";
    if (code === "stale") return "uploads.stale";
    if (code === "popup-blocked") return "uploads.popupBlocked";
    if (code === "recheck-failed") return "uploads.recheckFailed";
    return rpcErrorKeyStrict(error, "cases.fileFailed");
  };
  const run = (operation, recordsUpdate = false) => runBusyWrite(busyWriteRef, "files", () => runNow(operation, recordsUpdate));
  // A restored file goes back on the case; the case record is updated
  // as after any other file change. The panel shows a refused restore itself.
  const restoreArchivedFile = async (file) => {
    const restored = await api.restoreCaseFile(file);
    onWritten?.();
    await afterWrite();
    return restored;
  };
  const runNow = async (operation, recordsUpdate = false) => {
    if (busy) return;
    const caseId = item.id;
    setBusy(true); setFailure(caseId, ""); setPhase(caseId, ""); setStaleFileId(""); setUnrecordedFile(null);
    try {
      await operation(caseId);
      if (recordsUpdate) {
        onWritten?.();
        await afterWrite();
      } else await reload();
    }
    catch (error) { setFailure(caseId, describe(error)); }
    finally { setBusy(false); setPhase(caseId, ""); }
  };
  const addFile = async (file, options) => {
    const caseId = item.id;
    setFailure(caseId, ""); setPhase(caseId, ""); setStaleFileId(""); setUnrecordedFile(null);
    // Let the selection control retain the file on upload failure. Once the
    // upload succeeds, a refresh failure must not invite a duplicate upload.
    const result = await api.addCaseFile(caseId, file, options);
    onWritten?.();
    try {
      await afterWrite();
    } catch (error) { setFailure(caseId, describe(error)); }
    return result;
  };
  // Open the tab synchronously on the tap so Safari/iOS keep the transient
  // user-activation window; awaiting the bytes first (the old code) consumes
  // activation and window.open silently opens nothing there.
  const openFile = (file) => run(async () => {
    // Passing `noopener` can make Safari return null even when it opened the
    // tab. Keep the WindowProxy long enough to navigate it, but sever the
    // opener synchronously before the authenticated read starts.
    const popup = window.open("", "_blank");
    if (!popup) throw Object.assign(new Error("popup-blocked"), { privateFileCode: "popup-blocked" });
    popup.opener = null;
    try {
      const blob = await api.openCaseFile(file, item.subjectUserId);
      // withObjectUrl defers the revoke: the new tab has not fetched the
      // object URL yet when this returns.
      withObjectUrl(blob, (url) => { popup.location = url; });
    } catch (error) {
      popup.close();
      if (error?.privateFileCode === "opening-unrecorded") setUnrecordedFile({ caseId: item.id, file });
      if (error?.privateFileCode === "stale" && api.recheckCaseFile) {
        setStaleFileId(file.id);
        throw error;
      }
      throw error;
    }
  });
  const recheckFile = (file) => run(async (caseId) => {
    setPhase(caseId, "checking");
    try {
      await api.recheckCaseFile(file);
      setStaleFileId("");
    } catch (error) {
      // Keep the affordance: a failed re-check is exactly the state where the
      // coordinator most needs the button to still be there.
      if (error?.privateFileCode !== "rejected") setStaleFileId(file.id);
      // The hourly limit is said as it is: "in a moment" would be refused again.
      throw ["rejected", "rate-limited"].includes(error?.privateFileCode)
        ? error
        : Object.assign(new Error("recheck-failed", { cause: error }), { privateFileCode: "recheck-failed" });
    }
  });
  const renderFiles = (files) => files.length ? <ul className="case-files__list">{files.map((file) => <li key={file.id}><span><b>{file.filename}</b><small>{Math.ceil(file.sizeBytes / 1024)} KB</small></span><span className="case-files__actions"><BusyButton type="button" pending={busy} aria-label={`${t("cases.openDocument")}: ${file.filename}`} onClick={() => openFile(file)}>{t("cases.openDocument")}</BusyButton>{staleFileId === file.id && api.recheckCaseFile && <BusyButton type="button" pending={busy} aria-label={`${busy ? t("uploads.rechecking") : t("uploads.recheck")}: ${file.filename}`} onClick={() => recheckFile(file)}>{busy ? t("uploads.rechecking") : t("uploads.recheck")}</BusyButton>}{api.removeCaseFile && <BusyButton type="button" pending={busy} aria-label={`${t("cases.removeDocument")}: ${file.filename}`} onClick={() => run(async () => { await api.removeCaseFile(file); setArchiveRefresh((turn) => turn + 1); }, true)}>{t("cases.removeDocument")}</BusyButton>}</span></li>)}</ul> : <p className="case-files__empty">{t("cases.noDocuments")}</p>;
  const title = t("cases.documents");
  return <div className="gq-panel case-files" role="region" aria-label={title}>
    <strong className="gq-panel__title">{title}</strong><p className="gq-empty-note">{t("caseNotes.staffDocumentsHelp")}</p>{api.addCaseFile && <EvidenceUpload scopeKey={item.id} label={t("cases.addDocument")} disabled={busy} onBusyChange={setBusy} onUpload={addFile} />}{phase === "checking" && <p className="case-files__checking" role="status" aria-live="polite">{t("uploads.checking")}</p>}{failure && <p className="case-files__error" role="alert">{rpcErrorTextAtRender(t, failure)}{unrecordedFile?.caseId === item.id && <> <BusyButton className="outline-pill" type="button" pending={busy} aria-label={`${t("app.tryAgain")}: ${unrecordedFile.file.filename}`} onClick={() => openFile(unrecordedFile.file)}>{t("app.tryAgain")}</BusyButton></>}</p>}
    {/* Only the list reader resets when changing cases. Late upload notices
        still belong to their original case and must survive the switch. */}
    {item.loadFiles ? <CoordinatorDeferredCasePanel key={item.id} read={item.loadFiles} t={t}>{renderFiles}</CoordinatorDeferredCasePanel> : renderFiles(item.files ?? [])}
    {api.listArchivedCaseFiles && api.restoreCaseFile && <ArchivedFilesPanel key={`archived-files-${item.id}`} disabled={busy} refreshKey={archiveRefresh} onLoad={(cursor) => api.listArchivedCaseFiles(item.id, cursor)} onRestore={restoreArchivedFile} />}
  </div>;
}

function CoordinatorContactLog({ contacts, t }) {
  const clock = useCoordinatorClock();
  if (contacts.length === 0) return null;
  return <div className="gq-panel" role="region" aria-label={t("coordinator.contactLog")}><strong className="gq-panel__title">{t("coordinator.contactLog")}</strong>{contacts.map((entry) => <div className="gq-tl" key={entry.id}><span className="gq-tl__dot" aria-hidden="true" /><div><p>{entry.summary}</p><small>{coordinatorTokenLabel(t, CONTACT_TYPE_KEYS, entry.type, "coordinator.contactOther")} · {coordinatorTokenLabel(t, CONTACT_DIRECTION_KEYS, entry.direction, "coordinator.contactOther")} · {(entry.contactedAtValue ? coordinatorMoment(entry.contactedAtValue, clock) : "") || entry.contactedAt}</small></div></div>)}</div>;
}

function CoordinatorDeferredCasePanel({ read, title, t, children }) {
  const reader = useMemo(() => ({ loadDesk: read }), [read]);
  const { desk, error, pending, load } = useDesk(reader);
  if (!pending && !error) return children(desk);
  const status = pending ? <p className="gq-empty-note" role="status">{t("app.loading")}</p> : <>
    <p className="gq-write__error" role="alert">{error}</p>
    <button className="outline-pill" type="button" onClick={load}>{t("app.tryAgain")}</button>
  </>;
  if (!title) return status;
  return (
    <div className="gq-panel" role="region" aria-label={title}>
      <strong className="gq-panel__title">{title}</strong>
      {status}
    </div>
  );
}

// `onShown` hears the read whose answer is on screen, with that answer, an empty one included.
function CoordinatorCaseOutcome({ outcome, read = null, onShown = null, t }) {
  const clock = useCoordinatorClock();
  useLayoutEffect(() => {
    if (!onShown) return undefined;
    onShown({ read, outcome: outcome ?? null });
    return () => onShown(null);
  }, [read, outcome, onShown]);
  const at = outcome?.updatedAtValue || outcome?.recordedAtValue;
  return outcome ? <div className="gq-panel"><strong className="gq-panel__title">{t("coordinator.outcomeRecorded")}</strong><p>{outcome.summary}</p><small>{[coordinatorTokenLabel(t, OUTCOME_KIND_KEYS, outcome.kind, "coordinator.outcomeOther"), outcomeAuthorText(clock.lang, outcome, clock.readerId), (at ? coordinatorMoment(at, clock) : "") || outcome.recordedAt].filter(Boolean).join(" · ")}</small></div> : null;
}

function CaseDetail({ item, t, api = null, onNotice = null, onOpenClosedCase = null, loadCandidates, caseOptions, stewardCaseload, reload = async () => {}, afterWrite = async () => {}, onCreateTaskFromSource = null, onOpenTask = null, organizationConfiguration = null, payProofClient = null }) {
  const clock = useCoordinatorClock();
  const { loadReview } = item;
  const [reviewResult, setReviewResult] = useState(null);
  useEffect(() => {
    if (!loadReview) return undefined;
    let current = true;
    loadReview().then((review) => { if (current) setReviewResult({ loadReview, review }); });
    return () => { current = false; };
  }, [loadReview]);
  const review = loadReview && reviewResult?.loadReview === loadReview ? reviewResult.review : item.review;
  // The case tools notice belongs to the case it was written for.
  const [caseworkNotice, setCaseworkNotice] = useCaseMessage(item.id, "");
  const [historyRevision, setHistoryRevision] = useState(0);
  // What a press read because the panel could not: it takes the panel's place until the case is read again.
  const [shownOutcome, setShownOutcome] = useState(null);
  const [readOutcome, setReadOutcome] = useState(null);
  // Any write to the case here, a restriction too, can end an open offer between Stewards.
  const [toolWrites, setToolWrites] = useState(0);
  // These change what the case tools show. The tools read the case again, and
  // the history with it.
  const [caseRevision, setCaseRevision] = useState(0);
  const invalidateHistory = (kind) => {
    if (api?.loadCaseworkCase && ["case", "outcome", "assignment"].includes(kind)) setCaseRevision((revision) => revision + 1);
    else setHistoryRevision((revision) => revision + 1);
  };
  const facts = [
    [t("coordinator.factMember"), item.memberName],
    [t("coordinator.factReference"), item.reference],
    [t("caseList.filterChapter"), item.chapterId && item.chapterId !== clock.chapterId ? item.chapterName : ""],
    // Nothing is due on a closed case: its date stays, under its own name.
    item.status === "resolved" ? [t("coordinator.clockCase"), clockDateLabel(item.deadline, clock)]
      : [t("coordinator.factDeadline"), item.nextDeadline?.kind === "step" && formatCalendarDay(item.nextDeadline.dueOn, clock.lang)
        ? stepDeadlineText(t, item.nextDeadline, clock.lang) : queueDeadlineText(item, clock, t)],
    [t("coordinator.factStatus"), item.status === "resolved" ? t("coordinator.statusResolved") : t("coordinator.statusActive")],
    // Contract articles are left out of this edition: no field and no picker. Text
    // an issue already stores stays readable here, for the campaign lead.
    [t("cases.contractArticles"), item.articles?.trim()],
  ].filter(([, value]) => value);
  return (
    <div className="gq-detail" data-case-id={item.id} tabIndex={-1} role="group" aria-label={item.reference}>
      {onCreateTaskFromSource && <SourceTaskAction sourceKind="case" sourceId={item.id} onCreate={onCreateTaskFromSource} onOpenTask={onOpenTask} className="outline-pill" />}
      <CaseDetailsSummary caseId={item.id} loadDetails={api?.loadCaseDetails} />
      <div className="gq-panel">
        <strong className="gq-panel__title">{t("coordinator.facts")}</strong>
        {facts.map(([label, value]) => (
          <div key={label} className="gq-fact">
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
        {/* Quiet leadership attribution (SOL-20260813-07). Absent when no
            President review exists — and absent, not "not reviewed", is also
            what a failed review read renders. */}
        {review && <p className="gq-review-note">{t("cases.presidentReviewed", { name: review.reviewerName, date: formatReaderDay(review.reviewedAt, clock.lang, clock.groupClock?.zones, clock.zone) })}</p>}
      </div>
      <div className="gq-panel">
        <strong className="gq-panel__title">{t("coordinator.timeline")}</strong>
        {item.updates.length === 0 && <p className="gq-empty-note">{t("coordinator.noUpdates")}</p>}
        {item.updates.map((update) => (
          <div key={update.id} className="gq-tl">
            <span className="gq-tl__dot" aria-hidden="true" />
            <div>
              <CaseNoteBody body={update.body} mentions={update.mentions || []} />
              <small>{updateTimeLabel(update, clock)}</small>
            </div>
          </div>
        ))}
        {item.totalUpdates > item.updates.length && (
          <p className="gq-empty-note">{t("coordinator.updatesShowingRecent", { shown: item.updates.length, total: item.totalUpdates })}</p>
        )}
      </div>
      {item.loadContacts
        ? <CoordinatorDeferredCasePanel key={`contacts:${item.id}`} read={item.loadContacts} title={t("coordinator.contactLog")} t={t}>{(contacts) => <CoordinatorContactLog contacts={contacts} t={t} />}</CoordinatorDeferredCasePanel>
        : <CoordinatorContactLog contacts={item.contacts ?? []} t={t} />}
      {item.loadOutcome && readOutcome?.read === item.loadOutcome
        ? <CoordinatorCaseOutcome outcome={readOutcome.outcome} read={item.loadOutcome} onShown={setShownOutcome} t={t} />
        : item.loadOutcome
        ? <CoordinatorDeferredCasePanel key={`outcome:${item.id}`} read={item.loadOutcome} title={t("caseHistory.field.outcome")} t={t}>{(outcome) => <CoordinatorCaseOutcome outcome={outcome} read={item.loadOutcome} onShown={setShownOutcome} t={t} />}</CoordinatorDeferredCasePanel>
        : <CoordinatorCaseOutcome outcome={item.outcome} t={t} />}
      {api?.assignCase && api?.loadAssignmentCandidates && <CaseAssignment item={item} api={api} loadCandidates={loadCandidates} afterWrite={afterWrite} onWritten={() => invalidateHistory("assignment")} onNotice={onNotice} stewardCaseload={stewardCaseload} t={t} />}
      {/* An open offer between Stewards and the notes they left. */}
      {payProofClient && <CaseHandoff key={`handoff:${item.id}`} client={payProofClient} caseId={item.id} refreshKey={`${item.stewardUserId}:${item.status}:${historyRevision}:${caseRevision}:${toolWrites}`} />}
      <CoordinatorCaseWrites key={item.id} item={item} api={api} toolWrites={toolWrites} shownOutcome={shownOutcome} onOutcomeRead={setReadOutcome} readOutcome={readOutcome?.read === item.loadOutcome ? readOutcome?.outcome : null} afterWrite={afterWrite} onWritten={invalidateHistory} onNotice={onNotice} onOpenClosedCase={onOpenClosedCase} reload={reload} t={t} />
      <CoordinatorCaseFiles item={item} api={api} reload={reload} afterWrite={afterWrite} onWritten={invalidateHistory} t={t} />
      <CaseAttachedPayProofPanel client={payProofClient} caseId={item.id} organizationConfiguration={organizationConfiguration} />
      {/* The actions come before the long case tools and their whole history, so
          writing a note does not take a scroll past all of it. */}
      {caseworkNotice && <p role="status">{caseworkNotice}</p>}
      {/* onChanged is the desk's after-write reread only: each case tools
          write records its own access-history entry in its transaction, so there is no separate entry write here that could fail
          after the panel's saved notice. */}
      {api?.loadCaseworkCase && <CaseworkOperationsPanel caseId={item.id} caseOptions={caseOptions} api={api} loadAccessCandidates={loadCandidates} organizationConfiguration={organizationConfiguration} historyRefreshKey={historyRevision} caseRefreshKey={caseRevision} onNotice={(message) => setCaseworkNotice(item.id, message)} onChanged={() => { setToolWrites((writes) => writes + 1); return afterWrite(); }} onRefresh={() => reload()} caseDeadline={item.deadline || null} />}
      {api?.loadCaseHistory && !api?.loadCaseworkCase && <CaseHistoryTimeline caseId={item.id} api={api} refreshKey={historyRevision} />}
    </div>
  );
}

// Open and overdue cases per steward among the active rows on hand, for the
// assignment panel's caseload line.
function countStewardCaseloads(activeCases, now) {
  const counts = new Map();
  for (const item of activeCases) {
    if (!item.stewardUserId) continue;
    const caseload = counts.get(item.stewardUserId) ?? { open: 0, overdue: 0 };
    caseload.open += 1;
    const days = caseDeadlineDays(item, now);
    if (days !== null && days < 0) caseload.overdue += 1;
    counts.set(item.stewardUserId, caseload);
  }
  return counts;
}

// The same case detail in a dialog, for a surface that lists the coordinator's
// cases outside this desk (the alternate shell's Case Board). `cases` are the
// rows that surface has loaded and `partial` says more exist on the server;
// `afterWrite` refreshes after a completed write and `reload` is a read only;
// the write itself records the member's access-history entry.
export function CoordinatorCaseDialog({ chapterId = null, readerId = null, ...props }) {
  return <CoordinatorClock chapterId={chapterId} readerId={readerId}><CoordinatorCaseDialogBody {...props} /></CoordinatorClock>;
}

function CoordinatorCaseDialogBody({ item, cases = [], partial = false, notReadAgain = false, onClose, ...detail }) {
  const { t } = useLang();
  const closeGuard = useCaseDialogCloseGuard(onClose);
  const [now] = useState(() => new Date());
  const stewardCaseload = useMemo(() => ({
    counts: countStewardCaseloads(cases.filter((row) => row.status === "active"), now), partial,
  }), [cases, now, partial]);
  return (
    <Dialog eyebrow={t("coordinator.title")} title={[item.reference, item.title].filter(Boolean).join(" — ")} onClose={onClose} size="detail" {...closeGuard.dialog}>
      {closeGuard.question}
      {notReadAgain && <SnapshotReadError message="coordinator.caseNotReadAgain" onRetry={detail.reload} />}
      <CaseDetail item={item} t={t} caseOptions={cases} stewardCaseload={stewardCaseload} {...detail} />
    </Dialog>
  );
}

// List drilldowns are server pages now: the focus predicates live in
// list_coordinator_cases beside the KPI aggregate, so a tile's count and the
// rows below it are two reads of one definition — no client re-derivation.
// The Resolution rate breakdown speaks for the tile's period.
function periodRateText(period, lang) {
  const rate = period?.rate;
  if (!rate) return "—";
  if (typeof rate.value === "number") return `${rate.value}%`;
  return staffDeskT(lang, rate.reason === "history_unavailable" ? "deskFigures.unavailable" : "deskFigures.hidden");
}

function periodBasisText(period, lang) {
  const { resolved, open, unit, floor } = period;
  if (typeof resolved.value === "number" && typeof open.value === "number") {
    return staffDeskT(lang, `deskFigures.resolutionBasis_${unit}`, { resolved: resolved.value, total: resolved.value + open.value });
  }
  if (resolved.reason === "history_unavailable" || open.reason === "history_unavailable") return staffDeskT(lang, "deskFigures.unavailableReason");
  return staffDeskT(lang, "deskFigures.hiddenReason", { floor });
}

const NO_CASES = [];
const NO_CASE_IDS = [];
const COORDINATOR_QUEUE_SECTIONS = new Set(["overview", "coordinator-cases", "coordinator-deadlines"]);

function KpiBreakdown({ focus, focusState, showChapter, queueStatus, kpis, period, periodScope, lang, onOpenCase, onLoadMore, onClose, t }) {
  const clock = useCoordinatorClock();
  const focusedCases = useMemo(() => withMemberWords(focusState?.cases || NO_CASES, t), [focusState?.cases, t]);
  if (!focus) return null;
  const title = t(`coordinator.breakdown.${focus}`);
  return (
    <section id="coordinator-kpi-breakdown" className="gq-breakdown" aria-label={title} data-reactive-depth="panel">
      <header className="gq-breakdown__head">
        <div>
          <span className="gq-eyebrow"><Sparkles size={14} aria-hidden="true" />{t("coordinator.breakdownLabel")}</span>
          <h2>{title}</h2>
        </div>
        <button type="button" className="gq-close" onClick={onClose}>{t("coordinator.closeBreakdown")}</button>
      </header>
      {focus === "resolution" ? (
        <div className="gq-resolution">
          {/* The tile's own period, never the all-time read. */}
          <strong>{periodRateText(period, lang)}</strong>
          <p>{periodScope} {staffDeskT(lang, "deskFigures.resolutionContext")}</p>
          {period && <p>{periodBasisText(period, lang)}</p>}
          {kpis && <div className="gq-resolution__facts">
            <span>{t("coordinator.queueNow")}</span>
          </div>}
        </div>
      ) : queueStatus ? (
        <p className="gq-empty-note" role="status">{queueStatus}</p>
      ) : (
        <div className="gq-breakdown__list">
          {focus === "due" && kpis.countsStepDeadlines !== true && <p className="gq-empty-note">{t("coordinator.dueOwnDate")}</p>}
          {focus === "due" && focusedCases.some((item) => item.openStepDeadlines === null) && (
            <p className="gq-empty-note" role="status">{t("coordinator.dueStepDeadlinesUnavailable")}</p>
          )}
          {focusState?.error && <p className="gq-empty-note">{t("coordinator.breakdownError")}</p>}
          {focusedCases.map((item) => (
            <button key={item.id} type="button" className="gq-mini-case" onClick={() => onOpenCase(item.id, item)}>
              <span><strong>{item.memberName}</strong><small>{[item.title, item.reference, showChapter && item.chapterName].filter(Boolean).join(" · ")}</small>
                {focus !== "due" && queueDeadlineWarning(item, clock, t) && <small className="gq-mini-case__unread">{queueDeadlineWarning(item, clock, t)}</small>}</span>
              <span>{miniCaseDate(item, clock, t, focus) || t("coordinator.noDeadline")}</span>
            </button>
          ))}
          {focusState?.loading && <p className="gq-empty-note">{t("coordinator.loading")}</p>}
          {!focusState?.loading && !focusState?.error && focusedCases.length === 0 && <p className="gq-empty-note">{t("coordinator.breakdownEmpty")}</p>}
          {focusState?.cursor && !focusState?.loading && (
            <button type="button" className="outline-pill gq-more" onClick={onLoadMore}>{t("coordinator.loadMoreCases")}</button>
          )}
        </div>
      )}
    </section>
  );
}

function ViewTabs({ value, counts, onChange, t, dashboards }) {
  const { lang } = useLang();
  const reasonId = useId();
  // A missing KPI has no badge. Only an explicit hold needs a reason.
  const dashboardHidden = dashboards && counts.dashboards === null;
  const dashboardBadge = dashboardHidden ? staffDeskT(lang, "deskFigures.hidden") : counts.dashboards;
  const views = [
    // No procedure board: Union Ground issues have no grievance steps to
    // deal into columns.
    ["queue", "01", ListChecks, t("coordinator.viewQueue"), counts.queue],
    ["timeline", "02", Clock3, t("coordinator.viewTimeline"), counts.timeline],
    ["outreach", "03", MessageSquareText, t("coordinator.viewOutreach"), counts.outreach],
    // The dashboards tab is offered only by a plane that can actually read the
    // aggregates. The fixture SAMPLE desk serves cases from a seed file and has
    // no chapter-wide aggregate to read, so it keeps the four tabs it has
    // always had rather than advertising a fifth that could only say "no data".
    ...(dashboards ? [["dashboards", "04", ChartColumnBig, t("caseDash.tab"), dashboardBadge]] : []),
  ];
  return (
    // The bar has as many equal columns as it has tabs, so a
    // fifth tab (Dashboards) shares the row instead of wrapping under the first.
    <>
      <nav className="gq-views" aria-label={t("coordinator.viewsLabel")} style={{ "--gq-view-count": views.length }}>
        {views.map(([id, index, Icon, label, count]) => (
          <RoutedTabLink group="coordinator" value={id} key={id} type="button" aria-pressed={value === id}
            aria-describedby={id === "dashboards" && dashboardHidden ? reasonId : undefined} onClick={() => onChange(id)}>
            <span className="gq-view__index" aria-hidden="true">{index}</span>
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
            {count != null && <strong>{count}</strong>}
          </RoutedTabLink>
        ))}
      </nav>
      {dashboardHidden && <p id={reasonId} className="gq-empty-note">{t("gq.headerHiddenReason")}</p>}
    </>
  );
}

function LoadedSliceNotice({ loaded, loading, error, onLoadMore, t }) {
  return (
    <aside className="gq-slice" aria-label={t("coordinator.sliceTitle")}>
      <p>{t("coordinator.sliceBody", { count: loaded })}</p>
      {error && <p role="alert">{t("coordinator.sliceError")}</p>}
      {/* blocked-control: the button's own label reads "Loading…" while the next cases load */}
      <button type="button" className="outline-pill" onClick={onLoadMore} disabled={loading}>
        {loading ? t("coordinator.loading") : error ? t("coordinator.sliceRetry") : t("coordinator.sliceLoadMore")}
      </button>
    </aside>
  );
}

function FocusDocket({ cases, showChapter, urgencyOf, onOpenCase, t }) {
  const clock = useCoordinatorClock();
  const priorities = cases.slice(0, 3);
  return (
    <section className="gq-docket" aria-labelledby="gq-docket-title" data-reactive-depth="panel">
      <header className="gq-docket__head">
        <div>
          <span className="gq-docket__eyebrow"><Clock3 size={14} aria-hidden="true" />{t("coordinator.docketEyebrow")}</span>
          <h2 id="gq-docket-title">{t("coordinator.docketTitle")}</h2>
        </div>
        <div>
          <p>{t("coordinator.docketSub")}</p>
          <CaseworkTag>{t("coordinator.docketMethod")}</CaseworkTag>
        </div>
      </header>
      {priorities.length > 0 ? (
        <ol className="gq-docket__list">
          {priorities.map((item, index) => {
            const reason = urgencyOf(item);
            return (
              <li key={item.id}>
                <button type="button" className="gq-docket__case" onClick={() => onOpenCase(item.id)}>
                  <span className="gq-docket__index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                  <span className="gq-docket__content">
                    <span className={`gq-reason gq-reason--${reason.tone}`}>{reason.label}</span>
                    <strong>{item.title}</strong>
                    <small>{[item.memberName, item.reference, showChapter && item.chapterName].filter(Boolean).join(" · ")}</small>
                    <span className="gq-docket__due">{queueDeadlineText(item, clock, t)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : <p className="gq-docket__empty">{t("coordinator.docketEmpty")}</p>}
    </section>
  );
}


// A row never shows a note's text before its case was opened: the member's
// access history says that only a summary goes unrecorded. The Case Board
// seals its notes the same way, in the same words.
function TimelineView({ entries, showChapter, visibleCount, onMore, selectedId, onSelect, notesReadable, t }) {
  return (
    <section className="gq-workspace gq-workspace--timeline" aria-labelledby="gq-practical-timeline-title" data-reactive-depth="panel">
      <CaseworkSectionHeader id="gq-practical-timeline-title" index="02" eyebrow={t("coordinator.systemEyebrow")} title={t("coordinator.practicalTimelineTitle")} description={t("coordinator.practicalTimelineSub")} />
      <div className="gq-master-timeline">
        {entries.slice(0, visibleCount).map((entry) => (
          <button key={entry.key} type="button" className="gq-master-event" aria-pressed={selectedId === entry.item.id} onClick={() => onSelect(entry.item.id)}>
            <span className={`gq-master-event__dot gq-master-event__dot--${entry.type}`} aria-hidden="true" />
            <span className="gq-master-event__date">{entry.label}</span>
            <span><strong>{entry.type === "update" && !notesReadable(entry.item.id) ? t("coordinator.timelineNoteSealed") : entry.title}</strong><small>{[entry.item.memberName, entry.item.reference, showChapter && entry.item.chapterName].filter(Boolean).join(" · ")}</small></span>
          </button>
        ))}
        {entries.length === 0 && <p className="gq-empty">{t("coordinator.timelineEmpty")}</p>}
      </div>
      {entries.length > visibleCount && <button type="button" className="outline-pill gq-more" onClick={onMore}>{t("coordinator.showMore", { count: entries.length - visibleCount })}</button>}
    </section>
  );
}

function OutreachView({ rows, showChapter, selectedId, onSelect, now, t }) {
  return (
    <section className="gq-workspace" aria-labelledby="gq-outreach-title">
      <CaseworkSectionHeader id="gq-outreach-title" index="03" eyebrow={t("coordinator.systemEyebrow")} title={t("coordinator.outreachTitle")} description={t("coordinator.outreachSub")} meta={<CaseworkTag>{t("coordinator.outreachHonesty")}</CaseworkTag>} />
      <div className="gq-outreach-grid">
        {rows.map((item) => {
          const recent = latestUpdate(item);
          const age = recent ? Math.max(0, Math.floor((now.getTime() - dateValue(recent.createdAtValue)) / DAY_MS)) : null;
          return (
            <button key={item.id} type="button" className="gq-outreach-card" aria-pressed={selectedId === item.id} onClick={() => onSelect(item.id)} data-reactive-depth="card">
              <span className="gq-outreach-card__person"><span className="gq-av" aria-hidden="true">{item.memberInitials}</span><span><strong>{item.memberName}</strong><small>{[item.reference, showChapter && item.chapterName].filter(Boolean).join(" · ")}</small></span></span>
              <span className="gq-outreach-card__reason">{recent ? t("coordinator.outreachStale", { count: age }) : t("coordinator.outreachNoUpdate")}</span>
              <span className="gq-outreach-card__title">{item.title}</span>
              {/* The card says what pressing it does. */}
              <span className="gq-outreach-card__open">{t(selectedId === item.id ? "coordinator.outreachHide" : "coordinator.outreachOpen")}<ChevronRight size={14} aria-hidden="true" /></span>
            </button>
          );
        })}
        {rows.length === 0 && <p className="gq-empty">{t("coordinator.outreachEmpty")}</p>}
      </div>
    </section>
  );
}


export function CoordinatorView(props) {
  const { id, organizationId, chapterId } = props.data?.member || {};
  // Scope the readers themselves so a late result cannot cross into another
  // member, chapter or access context, even when a visitor switches back.
  const scope = JSON.stringify([id, organizationId, chapterId, props.accessActor, props.peopleScopeKey]);
  return <CoordinatorQueueVisit key={scope} {...props} />;
}

const NO_DESK_READ = { loadDesk: () => null };

function CoordinatorQueueVisit(props) {
  const workspace = useWorkspace();
  const localIntakeScope = useCaseIntakeScope(props.peopleScopeKey, {
    standalone: !props.caseIntakeScope, api: props.api,
    isAccessCurrent: props.isIntakeChapterCurrent, blocked: Boolean(props.chapterTransition || props.radarSigningOut),
  });
  const { generation: intakeGeneration, isScopeCurrent: isIntakeScopeCurrent, retainedDraft: intakeDraft } = props.caseIntakeScope ?? localIntakeScope;
  const section = workspace?.section;
  const { lang } = useLang();
  const funnelOnly = coordinatorKpisOnly(section, window.location.search);
  const dashboardOnly = coordinatorDashboardsOnly(workspace?.page, window.location.search);
  const peopleOnly = section === "coordinator-people";
  const [visit, setVisit] = useState({ lang, lastFullSection: null });
  const newLanguage = lang !== visit.lang;
  const lastFullSection = funnelOnly || dashboardOnly || peopleOnly ? (newLanguage ? null : visit.lastFullSection) : section;
  // useDesk reads again in the new language. The desk stays mounted meanwhile,
  // so an open case and what is typed in it stay.
  if (newLanguage || lastFullSection !== visit.lastFullSection) {
    setVisit({ lang, lastFullSection });
  }
  const kpisOnly = funnelOnly && !COORDINATOR_QUEUE_SECTIONS.has(lastFullSection);
  // Opening a dashboard or People link does not need a desk read. Once a full
  // page has requested the desk, keep it across tab changes for a warm return.
  const readDesk = (!dashboardOnly && !peopleOnly) || Boolean(lastFullSection);
  return <CoordinatorClock chapterId={props.data?.member?.chapterId} readerId={props.data?.member?.id}>
    <CoordinatorDesk key={kpisOnly ? "funnel" : "desk"} {...props} intakeGeneration={intakeGeneration} intakeDraft={intakeDraft} isIntakeScopeCurrent={isIntakeScopeCurrent}
      kpisOnly={kpisOnly} funnelOnly={funnelOnly} dashboardOnly={dashboardOnly} peopleOnly={peopleOnly} readDesk={readDesk} />
  </CoordinatorClock>;
}

function CoordinatorDesk({ caseRequest = null, payProofClient = null, data, api, seniorityApi = null, peopleApi = null, peopleScopeKey = null, accessActor = null, onNotice, onProfile, onAssistant, onOpenTasks = null, onCreateTaskFromSource = null, onOpenTask = null, caseSignals = null, homeLayoutApi = null, kpisOnly, funnelOnly, dashboardOnly, peopleOnly = false, readDesk, chapterTransition, intakeGeneration, intakeDraft, isIntakeScopeCurrent, intakePractice, verifyIntakeChapter, radarSigningOut = false, radarFixture = false }) {
  const pageTitle = useWorkspaceTitle(null);
  const fernHome = useFernStaffHome();
  const theme = useContext(WorkspaceThemeContext);
  const workspace = useWorkspace();
  const { t, lang } = useLang();
  const clock = useCoordinatorClock();
  const organizationConfiguration = data?.organizationConfiguration ?? null;
  const deadlineThresholds = useMemo(() => deadlineThresholdsFor(organizationConfiguration), [organizationConfiguration]);
  // Keep the full desk on the same two readers when moving between its
  // pages, so opening Active cases still uses the page already in hand.
  const splitKpis = readDesk && !kpisOnly && Boolean(api.loadKpis);
  const deskApi = useMemo(() => {
    if (!readDesk) return NO_DESK_READ;
    if (kpisOnly) return { loadDesk: () => api.loadDesk({ kpisOnly: true }) };
    return splitKpis ? { loadDesk: () => api.loadDesk({ casesOnly: true }) } : api;
  }, [api, kpisOnly, readDesk, splitKpis]);
  const kpiReader = useMemo(() => splitKpis ? { loadDesk: api.loadKpis } : NO_DESK_READ, [api.loadKpis, splitKpis]);
  const section = workspace?.section;
  const [deskPage, setDeskPage] = useState({ section, funnelOnly, waiting: false, retryKey: 0 });
  const changingPage = deskPage.section !== section || deskPage.funnelOnly !== funnelOnly;
  // useDesk retries failures when its page key advances. Only a full page
  // should retry the case reader.
  const retryKey = deskPage.retryKey + Number(changingPage && !funnelOnly && !dashboardOnly && !peopleOnly);
  // Only a read of the cases says something about the forms in them.
  const readsCases = readDesk && !kpisOnly;
  const endDesk = useRef(() => {});
  const access = useAccessEnd("desk:coordinator", DESK_FORMS, () => endDesk.current(), () => (readsCases ? reloadDesk() : undefined));
  const { desk, error, lost: deskLost, refused: deskRefused, pending: deskPending, load: reloadDesk, close: closeDesk } = useDesk(deskApi, "app.loadFailed", retryKey, undefined, { guard: readsCases ? access : null });
  // A case opened by its own number stands beside the queue, with the same forms.
  endDesk.current = readsCases ? () => { closeDesk(); closeCaseWindow(); } : () => {};
  const { desk: kpiDesk, error: kpiError, pending: kpiPending, load: reloadKpis } = useDesk(kpiReader, "app.loadFailed", funnelOnly);
  const overview = !workspace || workspace.section === "overview";
  const fernTool = usesFernLayout(theme) && !overview ? section : undefined;
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const [refreshingAfterWrites, setRefreshingAfterWrites] = useState(0);
  const [bulkNeedsRefresh, setBulkNeedsRefresh] = useState(false);
  const [dashboardRevision, setDashboardRevision] = useState(0);
  const caseWriteNeedsRefresh = refreshingAfterWrites > 0 || bulkNeedsRefresh;
  const refreshing = caseWriteNeedsRefresh || Boolean(desk && deskPending) || Boolean(kpiDesk && kpiPending);
  // A newly opened page waits for a pending write refresh. The editor on
  // the page that started it can stay mounted with its busy controls.
  if (changingPage || (deskPage.waiting && !refreshing)) {
    setDeskPage({ section, funnelOnly, waiting: refreshing, retryKey });
  }
  const [caseReadFailed, setCaseReadFailed] = useState(false);
  // A read that only failed keeps the last queue, with the open case and what is
  // typed in it, on the page the person is on. A page opened after it waits for
  // a good read instead of bringing the old rows back.
  const queueLost = deskLost || (Boolean(error) && (caseReadFailed || changingPage || deskPage.waiting || funnelOnly));
  if (!deskPending && caseReadFailed !== queueLost) setCaseReadFailed(queueLost);
  // Active cases gets its rows and rank from the case reader. The independent
  // KPI reader can fill in the chapter figures after the rows are usable.
  const caseDeskReady = !funnelOnly && !queueLost && !(caseReadFailed && deskPending) && Boolean(desk) && !deskPage.waiting
    && (overview || section === "coordinator-cases" || !splitKpis || !kpiPending || Boolean(kpiDesk));
  // The reader retains its last successful desk during a refresh failure.
  // Keep the draft and the unconfirmed-write lock while the queue shows the error.
  const intakeDeskReady = !chapterTransition && !radarSigningOut && !funnelOnly && Boolean(desk);
  // A save can answer after the person signed out or changed desk: its line
  // names a case and stays with the desk that sent it.
  const deskNotice = useCallback((...notice) => { if (isIntakeScopeCurrent()) onNotice?.(...notice); }, [isIntakeScopeCurrent, onNotice]);
  const intakeFollowUp = coordinatorIntakeFollowUpActions(api, { practice: intakePractice, verifyChapter: verifyIntakeChapter });
  const { prefill, promoteDraft } = useCaseIntakeHandoff({
    api, workspace, section: "coordinator-cases", generation: intakeGeneration, isScopeCurrent: isIntakeScopeCurrent,
  });
  const load = useCallback(
    () => {
      if (!live.current) return undefined;
      setBulkNeedsRefresh(false);
      setDashboardRevision((revision) => revision + 1);
      return splitKpis ? Promise.all([reloadDesk(), reloadKpis()]) : reloadDesk();
    },
    [reloadDesk, reloadKpis, splitKpis],
  );
  const [expandedId, setExpandedId] = useDeviceParityState("coordinator.expandedId", null);
  const assignmentReader = api.loadAssignmentCandidates;
  const accessReader = api.loadAccessCandidates;
  const { id: memberId, chapterId, organizationId } = data?.member || {};
  const candidateScope = useMemo(() => ({ expandedId, memberId, chapterId, organizationId }), [expandedId, memberId, chapterId, organizationId]);
  const candidateScopeKey = JSON.stringify([memberId, chapterId, organizationId]);
  const loadCandidates = useMemo(() => {
    const openedCase = candidateScope.expandedId;
    if (!openedCase || !assignmentReader || assignmentReader !== accessReader) return undefined;
    // The two panels can share a read only when the API uses the same reader.
    // A new case opening starts fresh, and a refused request remains retryable.
    let request;
    return (caseId) => {
      if (caseId !== openedCase) return assignmentReader(caseId);
      if (!request) {
        request = assignmentReader(caseId);
        request.catch(() => { request = undefined; });
      }
      return request;
    };
  }, [candidateScope, assignmentReader, accessReader]);
  const [filter, setFilter] = useDeviceParityState("coordinator.filter", "");
  const [radarFilter, setRadarFilter] = useState("all");
  const [view, setView] = useRoutedTab("coordinator", "queue");
  const showDashboards = view === "dashboards" && (!workspace || section === "coordinator-cases");
  const [kpiFocus, setKpiFocus] = useDeviceParityState("coordinator.kpiFocus", null);
  // The period read the figure tiles drew, so the Resolution rate
  // breakdown describes the same period, rate and counts as its tile.
  const [trendPayload, setTrendPayload] = useState(null);
  const [visibleCount, setVisibleCount] = useDeviceParityState("coordinator.visibleCount", QUEUE_PAGE_SIZE);
  const [timelineCount, setTimelineCount] = useDeviceParityState("coordinator.timelineCount", TIMELINE_PAGE_SIZE);
  // Selection lives here rather than inside the bar so the same ids survive a
  // reload and can be handed to the export button and every bulk action.
  const [selection, setSelection] = useState([]);
  const depthRef = useRef(null);
  useReactiveCaseworkDepth(depthRef);
  useCoordinatorStickyClearance(depthRef);
  // Day-granular clock: tick once a minute so deadline states, priority order,
  // and outreach ages stay honest across midnight in a long-lived tab.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);

  // Server keyset pages appended past the first desk page, plus drilldown
  // cases merged in when a coordinator opens one that lives beyond the loaded
  // queue. Reset whenever the desk itself reloads, except for the open case.
  const [queueExtra, setQueueExtra] = useState({ cases: [], cursor: null });
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState(false);
  // Generation stamp: a desk reload (or language change) invalidates any page
  // fetch still in flight, so a stale response can neither append old rows
  // nor resurrect an old cursor into the fresh desk.
  const queueGen = useRef(0);
  // Layout effect, not a passive one: the first cursor arrives with the desk
  // itself, and the rows it belongs to are painted in that same commit. A
  // passive effect would let the browser paint one frame of facet counts and
  // a results line that do not yet say they describe a window — the exact
  // misreading UX-UG-CASE-LIST-FACET-COUNTS-LOADED-WINDOW-20260917 is
  // about — before flipping them. Running before paint keeps the qualifier on
  // the first painted list, including the first paint after a deep link.
  // A new desk holds the first page only. A case that is open and stands on a
  // later one, or has just moved there, stays open with what is typed in it and
  // is read by itself.
  const shownCasesRef = useRef([]);
  const rereadLaterCase = (id) => {
    const gen = queueGen.current;
    const current = () => live.current && gen === queueGen.current;
    api.loadCoordinatorCase(id).then((item) => {
      if (!current()) return;
      setQueueExtra((state) => ({ ...state, cases: item?.status === "active"
        ? state.cases.map((row) => (row.id === id ? item : row)) : state.cases.filter((row) => row.id !== id) }));
    }, () => {
      if (current()) deskNotice(t("coordinator.caseNotReadAgain"), { label: t("app.tryAgain"), run: () => { if (current()) rereadLaterCase(id); } });
    });
  };
  useLayoutEffect(() => {
    queueGen.current += 1;
    setQueueError(false);
    const open = desk?.nextCursor && api.loadCoordinatorCase && !(desk.cases || []).some((item) => item.id === expandedId)
      ? shownCasesRef.current.find((item) => item.id === expandedId) : null;
    setQueueExtra({ cases: open ? [open] : [], cursor: desk?.nextCursor || null });
    if (open) rereadLaterCase(open.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new desk alone starts the pages again
  }, [desk]);
  const mergedCases = useMemo(() => {
    const seen = new Set();
    const merged = [];
    for (const item of [...(desk?.cases || []), ...queueExtra.cases]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }, [desk, queueExtra.cases]);
  useLayoutEffect(() => { shownCasesRef.current = mergedCases; }, [mergedCases]);
  const allCases = useMemo(() => withMemberWords(mergedCases, t), [mergedCases, t]);
  // List drilldowns fetch their own server page per focus so the rows agree
  // with the chapter-wide KPI count instead of re-filtering the loaded queue.
  const [focusState, setFocusState] = useState(null);
  const serverFocus = kpiFocus === "open" ? "all" : kpiFocus;
  // Generation stamp for the same reason as the queue's: switching focus while
  // a page (or load-more) is in flight must not let the old focus's response
  // overwrite the new focus's list.
  const focusGen = useRef(0);
  useEffect(() => {
    const gen = ++focusGen.current;
    if (!caseDeskReady || !kpiFocus || kpiFocus === "resolution" || !api.loadCases) {
      setFocusState(null);
      return;
    }
    setFocusState({ loading: true, cases: [] });
    api.loadCases({ focus: kpiFocus === "open" ? "all" : kpiFocus, limit: BREAKDOWN_PAGE_SIZE })
      .then((result) => { if (gen === focusGen.current) setFocusState({ cases: result.cases, cursor: result.nextCursor || null }); })
      .catch(() => { if (gen === focusGen.current) setFocusState({ error: true, cases: [] }); });
  }, [caseDeskReady, kpiFocus, api, lang]);
  const loadMoreFocus = () => {
    const current = focusState;
    if (!current?.cursor || current.loading || !api.loadCases) return;
    const gen = focusGen.current;
    setFocusState({ ...current, loading: true });
    api.loadCases({ focus: serverFocus, cursor: current.cursor, limit: BREAKDOWN_PAGE_SIZE })
      .then((result) => {
        if (gen !== focusGen.current) return;
        // A case whose deadline moved since the last page comes again at its new
        // day: it is shown once, there.
        const again = new Set(result.cases.map((item) => item.id));
        const kept = result.restart ? [] : current.cases.filter((item) => !again.has(item.id));
        setFocusState({ cases: [...kept, ...result.cases], cursor: result.nextCursor || null });
      })
      .catch(() => { if (gen === focusGen.current) setFocusState({ ...current, loading: false, error: true }); });
  };

  const [caseWindow, setCaseWindow] = useState(null);
  const activeCases = useMemo(() => allCases.filter((item) => item.status === "active"), [allCases]);
  // The queue holds every chapter the coordinator covers. As soon as it
  // holds a case of another one, each row names its case's chapter.
  const severalChapters = useMemo(() => allCases.some((item) => item.chapterId && item.chapterId !== chapterId), [allCases, chapterId]);
  const stewardCaseCounts = useMemo(() => countStewardCaseloads(activeCases, now), [activeCases, now]);
  const stewardCaseload = { counts: stewardCaseCounts, partial: Boolean(queueExtra.cursor) };
  // The open case somebody typed in stays in view while the search box or a
  // triage chip narrows the list around it.
  const [typedCaseId, setTypedCaseId] = useState(null);
  const keptCaseId = typedCaseId === expandedId ? typedCaseId : null;
  const filtered = useMemo(() => {
    return activeCases.filter((item) => item.id === keptCaseId || searchFinds(filter, item.memberName, item.title, item.reference, item.caseType));
  }, [activeCases, filter, keptCaseId]);
  const radarVisible = Boolean(data.member) && caseDeskReady && view === "queue" && (!workspace || section === "coordinator-cases");
  const radarAllowed = !chapterTransition && !radarSigningOut && (radarFixture || accessActor?.mfaSatisfied === true);
  // Retry via the queue reader: missing cases stay in the old slice until it refreshes.
  // The extension effect starts once the fresh slice is ready.
  const extensions = usePendingExtensions({
    read: api.loadPendingExtensions, cases: activeCases, enabled: radarVisible && !deskPending && !caseWriteNeedsRefresh,
    allowed: radarAllowed, scope: intakeGeneration, isScopeCurrent: isIntakeScopeCurrent,
  });
  // A failed enrichment leaves no openStepDeadlines array and picks the
  // case's own date as a fallback. Only a complete desk read can confirm
  // which date belongs in the radar; the deadline card's bounded read cannot.
  const deadlineLoading = deskPending || caseWriteNeedsRefresh;
  const deadlineCountsAvailable = !deadlineLoading
    && (radarFixture || activeCases.every((item) => Array.isArray(item.openStepDeadlines)));
  const radarMatches = useMemo(() => {
    const overdue = deadlineCountsAvailable ? new Set() : null;
    const due = deadlineCountsAvailable ? new Set() : null;
    const pending = extensions.ids && new Set();
    for (const item of filtered) {
      if (deadlineCountsAvailable) {
        const days = caseDeadlineDays(item, now, true);
        if (days !== null && days < 0) overdue.add(item.id);
        if (days !== null && days >= 0 && days <= 7) due.add(item.id);
      }
      if (pending && extensions.ids.has(item.id)) pending.add(item.id);
    }
    return { overdue, due, pending };
  }, [deadlineCountsAvailable, filtered, now, extensions.ids]);
  const activeRadar = radarVisible && radarMatches[radarFilter] ? radarFilter : "all";
  const radarRows = radarMatches[activeRadar];
  // Once its text is saved, the case follows the filters again.
  const releaseSavedCase = () => { if (!caseLeave.unsaved()) setTypedCaseId(null); };
  const renderRadar = radarVisible ? (facetedRows) => (
    <CoordinatorTriageRadar
      matches={radarMatches} facetedRows={facetedRows} selected={activeRadar}
      deadlineLoading={deadlineLoading} retryDeadlines={reloadDesk}
      extensionsLoading={extensions.loading || (radarAllowed && deadlineLoading)}
      retryExtensions={api.loadPendingExtensions && radarAllowed ? reloadDesk : null}
      onSelect={(key) => { releaseSavedCase(); setRadarFilter(activeRadar === key ? "all" : key); setVisibleCount(QUEUE_PAGE_SIZE); }}
      t={t}
    />
  ) : null;
  const { actionQueue, urgencyOf } = useMemo(() => {
    const priorities = new Map(filtered.map((item) => [item.id, urgencyFor(item, now, t, deadlineThresholds)]));
    const urgencyOf = (item) => priorities.get(item.id);
    const dueOn = (item) => item.nextDeadline?.dueOn || item.deadline || "9999";
    const actionQueue = [...filtered].sort((a, b) => urgencyOf(b).score - urgencyOf(a).score
      || dueOn(a).localeCompare(dueOn(b)));
    return { actionQueue, urgencyOf };
  }, [filtered, now, t, deadlineThresholds]);
  const queueRows = useMemo(() => radarRows ? actionQueue.filter((item) => radarRows.has(item.id)) : actionQueue, [actionQueue, radarRows]);
  // Every saved clock on the loaded open cases, each named by
  // its source, instead of only the case's own deadline under the member's
  // paragraph. Procedural clocks are read for exactly these cases, so the list
  // keeps the desk's organization and access scope.
  const { activeCaseIds, sharedClockRows } = useMemo(() => {
    const activeById = new Map(activeCases.map((item) => [item.id, item]));
    const sortedIds = [...activeById.keys()].sort();
    return {
      activeCaseIds: sortedIds.join(","),
      sharedClockRows: coordinatorClocksFromCases(sortedIds.map((id) => activeById.get(id))),
    };
  }, [activeCases]);
  const needsClockFallback = sharedClockRows === null;
  const [clockFallback, setClockFallback] = useState(null);
  const [clockAttempt, setClockAttempt] = useState(0);
  useEffect(() => {
    if (!needsClockFallback || !api.listOpenCaseDeadlines) return undefined;
    let live = true;
    const settled = (rows, failed) => {
      if (live) setClockFallback({ desk, activeCaseIds, clockAttempt, rows, failed });
    };
    withLoadDeadline(Promise.resolve().then(() => api.listOpenCaseDeadlines(activeCaseIds.split(",")))).then(
      (rows) => settled(Array.isArray(rows) ? rows : [], false),
      () => settled([], true),
    );
    return () => { live = false; };
    // A write can change a clock while leaving the same case IDs loaded.
  }, [api, activeCaseIds, clockAttempt, desk, needsClockFallback]);
  const fallbackMatches = clockFallback && clockFallback.desk === desk && clockFallback.activeCaseIds === activeCaseIds
    && clockFallback.clockAttempt === clockAttempt;
  const clocks = sharedClockRows ? { rows: sharedClockRows, failed: false } : fallbackMatches ? clockFallback : EMPTY_CLOCKS;
  const clocksLoading = needsClockFallback && Boolean(api.listOpenCaseDeadlines) && !fallbackMatches;
  const deadlinesComplete = !clocksLoading && !clocks.failed;
  // The slots (ten, and ten more for each Show more) go first to rows inside the organization's deadline window
  // (recently overdue and coming up, soonest first), then to later upcoming
  // rows, then to older overdue ones, most recent first. A clock missed
  // yesterday or an overdue case deadline is never pushed out by rows months
  // away, and a pile of old missed clocks cannot crowd out the week ahead.
  // Overdue means a past case deadline, a missed clock, or a timed clock whose
  // instant has passed. Display overdue rows first. Within each status,
  // procedural clocks and case dates have their own chronological groups
  // (UX-UG-COORDINATOR-UPCOMING-DEADLINES-SPLIT-CLOCKS-FROM-CASE-DATES-20261118):
  // only a clock can be extended, and a mixed list sent coordinators to case
  // dates that cannot. A case date on the same day as an open clock of the
  // same case gives up its slot, but only while that clock is one of those
  // shown, so a case date is never hidden behind a clock that is not listed.
  const [deadlineCount, setDeadlineCount] = useState(DEADLINE_PAGE_SIZE);
  const { shownDeadlines, moreDeadlines } = useMemo(() => {
    const byId = new Map(activeCases.map((item) => [item.id, item]));
    const nowMs = now.getTime();
    const entries = [];
    for (const item of activeCases) {
      const dueInstant = dateValue(item.deadline);
      if (dueInstant === null) continue;
      const zone = groupTimeZone(item.deadlineTimeZone);
      const days = calendarDaysUntil(deadlineDay(item.deadline, zone), now, zone);
      entries.push({ key: `case-${item.id}`, kind: "case", item, days, overdue: days < 0,
        day: `${item.id}|${deadlineDay(item.deadline, clock.zone)}`, sortAt: deadlineSortValue(item.deadline, dueInstant, zone),
        chipParts: deadlineChipParts(clockDateLabel(item.deadline, clock), item.deadline, clock), source: t("coordinator.clockCase") });
    }
    for (const row of clocks.rows) {
      const item = byId.get(row.caseId);
      const dueInstant = dateValue(row.dueAt);
      if (!item || dueInstant === null) continue;
      const storedZone = groupTimeZone(row.timeZone);
      const days = calendarDaysUntil(deadlineDay(row.dueAt, storedZone), now, storedZone);
      const dateOnly = DATE_ONLY_DEADLINE.test(row.dueAt);
      const overdue = row.status === "missed" || (dateOnly ? days < 0 : dueInstant < nowMs);
      const viewerDay = deadlineDay(row.dueAt, clock.zone);
      const chip = clockDateLabel(row.dueAt, clock);
      const showStoredZone = clock.released && row.timeZone && !dateOnly && storedZone !== clock.zone;
      const storedClock = showStoredZone && wallClockMillis(dueInstant, storedZone) !== wallClockMillis(dueInstant, clock.zone)
        ? coordinatorMoment(row.dueAt, clock, storedZone) : "";
      const statusZone = showStoredZone && !overdue && days !== calendarDaysUntil(viewerDay, now, clock.zone)
        ? zoneLabel(dueInstant, storedZone) : null;
      entries.push({ key: `clock-${row.id}`, kind: "clock", clockId: row.id, item, days, day: `${item.id}|${viewerDay}`, chipParts: deadlineChipParts(chip, row.dueAt, clock),
        sortAt: deadlineSortValue(row.dueAt, dueInstant, storedZone),
        storedClock, statusZone, source: clockSource(row, t), overdue });
    }
    const byTime = (a, b) => a.sortAt - b.sortAt || a.key.localeCompare(b.key);
    const span = deadlineThresholds.lookahead;
    const inWindow = (entry) => entry.days !== null && Math.abs(entry.days) <= span;
    const near = entries.filter(inWindow).sort(byTime);
    const later = entries.filter((entry) => !inWindow(entry) && !entry.overdue).sort(byTime);
    const older = entries.filter((entry) => !inWindow(entry) && entry.overdue).sort((a, b) => byTime(b, a));
    const ranked = [...near, ...later, ...older];
    const clockDays = new Set(entries.filter((entry) => entry.kind === "clock").map((entry) => entry.day));
    // Case dates that may give up their slot. One that loses its clock from
    // the list competes again; the set only shrinks, so this ends.
    const yielding = new Set(entries.filter((entry) => entry.kind === "case" && clockDays.has(entry.day)).map((entry) => entry.key));
    let chosen;
    for (;;) {
      chosen = ranked.filter((entry) => !yielding.has(entry.key)).slice(0, deadlineCount);
      const shownClockDays = new Set(chosen.filter((entry) => entry.kind === "clock").map((entry) => entry.day));
      const unshadowed = entries.filter((entry) => yielding.has(entry.key) && !shownClockDays.has(entry.day));
      if (!unshadowed.length) break;
      for (const entry of unshadowed) yielding.delete(entry.key);
    }
    const more = ranked.filter((entry) => !yielding.has(entry.key)).length - chosen.length;
    return { shownDeadlines: chosen.sort(byTime), moreDeadlines: more };
  }, [activeCases, clocks.rows, t, clock, now, deadlineThresholds, deadlineCount]);
  // Which of the listed deadlines the organization's escalation rule flagged,
  // read for all their cases at once.
  const escalationFlags = useEscalationFlags(api.listEscalationFlags,
    overview || section === "coordinator-deadlines" ? shownDeadlines.filter((entry) => entry.kind === "clock").map((entry) => entry.item.id) : NO_CASE_IDS, desk);
  const outreach = useMemo(() => filtered.filter((item) => {
    const recent = latestUpdate(item);
    if (!recent) return true;
    return now.getTime() - dateValue(recent.createdAtValue) > STALE_UPDATE_DAYS * DAY_MS;
  }), [filtered, now]);
  const timelineEntries = useMemo(() => {
    const entries = [];
    for (const item of filtered) {
      if (item.deadline && deadlineValue(item.deadline) !== null) entries.push({ key: `deadline-${item.id}`, item, type: "deadline", value: deadlineValue(item.deadline), label: clockDateLabel(item.deadline, clock), title: t("coordinator.timelineDeadline", { title: item.title }) });
      for (const update of item.updates || []) {
        const value = dateValue(update.createdAtValue);
        if (value !== null) entries.push({ key: `update-${update.id}`, item, type: "update", value, label: updateTimeLabel(update, clock), title: notePreview(update.body) });
      }
    }
    return entries.sort((a, b) => b.value - a.value);
  }, [filtered, t, clock]);

  const kpiData = deskPage.waiting || refreshingAfterWrites > 0 || bulkNeedsRefresh ? null
    : splitKpis ? (!kpiError && !kpiPending ? kpiDesk?.kpis : null)
      : (!error && !deskPending && desk ? desk.kpis ?? {} : null);
  const kpiReady = Boolean(kpiData);
  const kpiReadyMarked = useRef(false);
  useEffect(() => {
    if (kpiReady && !kpiReadyMarked.current && typeof performance?.mark === "function") {
      performance.mark(COORDINATOR_KPI_READY_MARK);
      kpiReadyMarked.current = true;
    }
  }, [kpiReady]);
  const actionableReadyMarked = useRef(false);
  const markActionableReady = useCallback(() => {
    if (!actionableReadyMarked.current && typeof performance?.mark === "function") {
      performance.mark(COORDINATOR_ACTIONABLE_READY_MARK);
      actionableReadyMarked.current = true;
    }
  }, []);
  const funnelReady = Boolean(kpiData);
  const sectionReady = funnelOnly ? funnelReady : caseDeskReady;
  const sectionError = funnelOnly && splitKpis ? kpiError : error;
  const reloadSection = funnelOnly && splitKpis ? reloadKpis : reloadDesk;
  const kpis = kpiData ?? {};
  const resolutionBasis = useMemo(() => resolutionPeriod(trendPayload, lang), [trendPayload, lang]);
  // One row per article, however a case typed its citation.
  // The case-queue figures describe the queue, its deadlines and its funnel;
  // on Appointments, By article cited, Case macros, Procedure settings or the
  // casework hub they read as that page's own numbers (design audit
  // APP-COORDINATOR-02, -05, -06), so those pages carry no hero figures.
  const queueFigures = !workspace || COORDINATOR_QUEUE_SECTIONS.has(workspace.section);
  // The header prints only what the floor releases; the tiles below
  // hide the same small counts, so the line never shows one they hold back.
  const queueCounts = releasedQueueCounts(kpis);
  // A queue may include several chapters. Its current totals have
  // no comparable prior period in the open chapter's history.
  const currentTiles = {
    values: { openCases: queueCounts.openCases, dueThisWeek: queueCounts.dueThisWeek },
    labels: { openCases: t("coordinator.kpiQueueOpen") },
    floor: queueCounts.floor,
    status: (splitKpis ? kpiError : error) ? "error" : kpiReady ? "ready" : "loading",
    retry: splitKpis ? reloadKpis : reloadDesk,
  };
  const chapterScope = (chapter) => chapter ? t("coordinator.trendScopeNamed", { chapter }) : t("coordinator.trendScope");
  const headerSub = queueFigures && kpiData ? queueHeaderLine(queueCounts, t) : null;
  // While the queue figures load, the header keeps
  // the line they will fill, so the hero does not grow under the page.
  const headerSubShown = headerSub ?? (queueFigures && !kpiData && !kpiError ? "\u00a0" : null);
  // The dashboards tab counts nothing client-side on purpose: its numbers come
  // from the server aggregates, so the strip shows the desk's own open-case KPI
  // rather than the length of whatever page happens to be loaded.
  // Every tab counts cases; the Timeline tab counted its entries
  // (a deadline and each update), so it read 91 beside 81 for the same cases.
  const viewCounts = { queue: actionQueue.length, timeline: new Set(timelineEntries.map((entry) => entry.item.id)).size, outreach: outreach.length, dashboards: kpiData ? queueCounts.openCases : undefined };
  // Drilldowns list unfiltered server pages, so opening one must clear the
  // search and page window — and a case beyond the loaded queue merges in
  // first, otherwise it would expand invisibly.
  // The cases whose opening is on record in this visit; a change of person,
  // chapter or organization is a new visit (CoordinatorQueueVisit's key).
  const [openedCaseIds, setOpenedCaseIds] = useState(() => new Set());
  const markOpened = useCallback((id) => setOpenedCaseIds((current) => (current.has(id) ? current : new Set(current).add(id))), []);
  const recordCaseEvent = useCallback(async (item, action) => {
    if (!api.recordAccess) return true;
    if (!accessActor || !item?.subjectUserId) return false;
    // A coordinator's own case is not a staff access to another member: the
    // access history refuses self-subject events permanently
    // (member_access_events_not_self), so there is nothing to record and the
    // case opens without a write instead of offering a retry that cannot land.
    if (item.subjectUserId === accessActor.userId) { markOpened(item.id); return true; }
    try {
      const result = await api.recordAccess(accessActor, {
        subjectUserId: item.subjectUserId,
        action,
        entityType: "case",
        entityId: item.id,
      });
      const recorded = result?.ok === true;
      if (recorded && action === "viewed_case") markOpened(item.id);
      return recorded;
    } catch {
      return false;
    }
  }, [accessActor, api, markOpened]);
  // A case write records the member's "updated your case" access-history
  // entry in its own transaction; the desk only rereads. The accepted write
  // makes the figures unfit for reuse until that reread answers.
  const refreshAfterCaseWrite = useCallback(async () => {
    if (live.current) setRefreshingAfterWrites((count) => count + 1);
    try {
      await load();
    } finally {
      if (live.current) setRefreshingAfterWrites((count) => count - 1);
    }
  }, [load]);
  const caseRevealIntentRef = useRef(0);
  const invalidateCaseReveal = useCallback(() => {
    caseRevealIntentRef.current += 1;
  }, []);
  useEffect(() => () => { invalidateCaseReveal(); }, [invalidateCaseReveal]);
  const caseWindowIntent = useRef(0);
  const closeCaseWindow = useCallback(() => { caseWindowIntent.current += 1; setCaseWindow(null); }, []);
  const consumedLinkedCasesRef = useRef(new Set());
  const openingLinkedCasesRef = useRef(new Set());
  const queryLeftLinkedCasesRef = useRef(new Set());
  const auditedLinkedCasesRef = useRef(new Set());
  const caseRequestRef = useRef(null);
  const servedCaseRequestRef = useRef(null);
  // Read, not watched: opening or closing another row, or a parent rerender
  // with a fresh accessActor, must not try again a linked case whose opening
  // could not be recorded.
  const expandedIdRef = useRef(expandedId);
  const openedCaseRef = useRef(null);
  const linkedCaseIdRef = useRef(null);
  const unsavedCaseRef = useRef(() => false);
  const blocksCaseReveal = useCallback((id) => (
    unsavedCaseRef.current() && (expandedIdRef.current !== id || Boolean(openedCaseRef.current))
  ), []);
  // A desk action may switch views before the chosen detail is mounted.
  // Focus only the latest request, including a second press on the same case.
  const [revealRequest, setRevealRequest] = useState(null);
  useLayoutEffect(() => {
    if (!revealRequest || revealRequest.intent !== caseRevealIntentRef.current ||
        view !== "queue" || expandedId !== revealRequest.id || !sectionReady) return;
    const detail = depthRef.current?.querySelector("tr > td > .gq-detail[data-case-id]");
    if (detail?.dataset.caseId !== String(expandedId)) return;
    detail.focus({ preventScroll: true });
    detail.scrollIntoView?.({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [expandedId, revealRequest, sectionReady, view]);
  const openCaseInQueue = useCallback((id, item = null, { intent, alreadyRecorded = false } = {}) => {
    const selected = item || allCases.find((existing) => existing.id === id);
    const capturedIntent = intent ?? (caseRevealIntentRef.current += 1);
    const reveal = () => {
      if (capturedIntent !== caseRevealIntentRef.current || blocksCaseReveal(id)) return false;
      closeCaseWindow();
      if (item && !allCases.some((existing) => existing.id === id)) setQueueExtra((state) => ({ ...state, cases: [...state.cases, item] }));
      setView("queue");
      setFilter("");
      setRadarFilter("all");
      setVisibleCount(Math.max(activeCases.length + 1, QUEUE_PAGE_SIZE));
      setKpiFocus(null);
      setExpandedId(id);
      setRevealRequest({ id, intent: capturedIntent });
      return true;
    };
    if (!selected) return Promise.resolve({ recorded: false, revealed: false });
    if (!api.recordAccess || alreadyRecorded) {
      return Promise.resolve({ recorded: true, revealed: reveal() });
    }
    return recordCaseEvent(selected, "viewed_case").then((recorded) => {
      if (recorded) return { recorded: true, revealed: reveal() };
      onNotice?.(t("accessHistory.recordFailed"));
      return { recorded: false, revealed: false };
    });
  }, [activeCases.length, allCases, api.recordAccess, blocksCaseReveal, closeCaseWindow, onNotice, recordCaseEvent, setExpandedId, setFilter, setKpiFocus, setView, setVisibleCount, t]);
  // Next actions can span the organization, but their Open case
  // buttons can reveal only active rows the desk has loaded.
  const nextActionsScope = (data?.member?.organizationRoles || []).includes("coordinator") ? "organization" : null;
  const nextActionUnavailableReason = (id) => activeCases.some((item) => item.id === id)
    ? null
    : t("caseSignals.caseOutsideChapterQueue");
  const openCaseInPlace = useCallback((id) => {
    invalidateCaseReveal();
    const selected = allCases.find((item) => item.id === id);
    if (!selected) return undefined;
    const open = () => {
      if (linkedCaseIdRef.current) consumedLinkedCasesRef.current.add(linkedCaseIdRef.current);
      setExpandedId(id);
    };
    if (!api.recordAccess) {
      open();
      return undefined;
    }
    return recordCaseEvent(selected, "viewed_case").then((recorded) => {
      if (recorded) open();
      else onNotice?.(t("accessHistory.recordFailed"));
    });
  }, [allCases, api.recordAccess, invalidateCaseReveal, onNotice, recordCaseEvent, setExpandedId, t]);
  const dismissExpandedCase = useCallback(() => {
    invalidateCaseReveal();
    setExpandedId(null);
  }, [invalidateCaseReveal, setExpandedId]);
  // A case the queue does not hold (a closed one, or one beyond the
  // loaded page) opens in the coordinator's case window over any page of the
  // desk: from the Casework hub's search, from a ?case= link and from the
  // notice after closing it. Opening is recorded first, as in the queue. The
  // window belongs to the desk it was opened on; a later answer for an earlier
  // press, or for another person, chapter or organization, opens nothing.
  const [casesRevision, setCasesRevision] = useState(0);
  const caseWindowScope = JSON.stringify([memberId, organizationId, chapterId]);
  const windowScopeRef = useRef(caseWindowScope);
  windowScopeRef.current = caseWindowScope;
  const readOneCase = api.loadCoordinatorCase;
  const openWindow = useCallback(async (id) => {
    const intent = (caseWindowIntent.current += 1);
    const wanted = () => live.current && intent === caseWindowIntent.current && windowScopeRef.current === caseWindowScope;
    try {
      const item = await readOneCase(id);
      if (!wanted()) return;
      if (!item) { deskNotice(t("coordinator.caseNotInChapter")); return; }
      const recorded = await recordCaseEvent(item, "viewed_case");
      if (!wanted()) return;
      if (recorded) {
        if (linkedCaseIdRef.current) consumedLinkedCasesRef.current.add(linkedCaseIdRef.current);
        setCaseWindow({ item, scope: caseWindowScope, lang });
      } else deskNotice(t("accessHistory.recordFailed"));
    } catch { // swallow-ok: the person is told and offered another try.
      if (wanted()) deskNotice(t("coordinator.caseWindowFailed"), { label: t("app.tryAgain"), run: () => openWindow(id) });
    }
  }, [caseWindowScope, deskNotice, lang, readOneCase, recordCaseEvent, t]);
  const openCaseWindow = readOneCase && chapterId ? openWindow : null;
  // For the notice after a closing, which stays when this desk is left: then the
  // case opens by its address.
  const openClosedCase = openCaseWindow && ((id) => {
    if (live.current) return openCaseWindow(id);
    if (isIntakeScopeCurrent()) workspace?.open(`/m/coordinator/cases?case=${encodeURIComponent(id)}`, "coordinator");
    return undefined;
  });
  const openedCase = useMemo(() => caseWindow?.scope === caseWindowScope
    ? withMemberWords([caseWindow.item], t)[0] : null, [caseWindow, caseWindowScope, t]);
  const caseLeave = useCaseLeaveQuestion({
    rootRef: depthRef, onNotice: deskNotice, onDiscard: () => { setExpandedId(null); closeCaseWindow(); },
    open: allCases.find((item) => item.id === expandedId), windowed: openedCase,
  });
  const selectCase = (id) => caseLeave.leave(() => { if (expandedId === id) dismissExpandedCase(); else void openCaseInPlace(id); });
  const askOpenCaseInQueue = (id, item) => id === expandedId && view === "queue" && !openedCase
    ? openCaseInQueue(id, item) : caseLeave.leave(() => openCaseInQueue(id, item));
  const caseWindowRead = useRef(0);
  const rereadCaseWindow = async () => {
    const intent = caseWindowIntent.current;
    // Two rereads can be out at once: only the answer to the latest one counts.
    const read = (caseWindowRead.current += 1);
    setCasesRevision((revision) => revision + 1);
    // A failed reread keeps the window and what is typed in it, and says so.
    const item = await readOneCase(openedCase.id).catch(() => undefined); // swallow-ok: the window says that it could not be read again.
    if (!live.current || intent !== caseWindowIntent.current || read !== caseWindowRead.current) return undefined;
    if (item === undefined) { setCaseWindow((current) => current && { ...current, notReadAgain: true }); return false; }
    if (item) setCaseWindow((current) => current && { ...current, item, lang, notReadAgain: false });
    else { closeCaseWindow(); deskNotice(t("coordinator.caseNotInChapter")); }
    return undefined;
  };
  // Some of a case is worded when it is read, and the desk's own read in a new
  // language leaves this window out. A failed read is not repeated.
  const windowLang = openedCase ? caseWindow.lang : lang;
  useEffect(() => {
    if (windowLang !== lang) void rereadCaseWindow();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a language the window was not read in asks for a read
  }, [windowLang, lang]);
  // URL navigation is an entry instruction, not durable selection state: the
  // link is consumed exactly once per target for this mount, but it keeps
  // waiting until the projection actually contains that target, so a saved
  // copy or an older projection cannot swallow it. Once a reveal actually
  // happens, refreshed arrays never reopen or replace the row the
  // coordinator is looking at or has closed. Every consumed id stays in the
  // mount-scoped set even after a later ?case=B replace, so Back to A cannot
  // write a second viewed_case. A later manual open/close, query change, or
  // unmount bumps the reveal generation so a stale in-flight write cannot
  // yank the desk. The current ?case= is read during render so a query-only
  // parent rerender (same api, same allCases) still reruns this effect. A
  // canceled reveal is consumed only when the query never left that case
  // (local override). If the query left and came back before the write
  // settled, the id stays retryable and a nonce reruns the effect once; a
  // write that already succeeded is reused so the retry reveals without a
  // second viewed_case.
  const openCaseInQueueRef = useRef(openCaseInQueue);
  const openCaseWindowRef = useRef(openCaseWindow);
  const [linkedRetryNonce, setLinkedRetryNonce] = useState(0);
  let linkedCaseId;
  try { linkedCaseId = new URLSearchParams(window.location.search).get("case"); } catch { linkedCaseId = null; }
  useLayoutEffect(() => {
    expandedIdRef.current = expandedId;
    openedCaseRef.current = openedCase;
    linkedCaseIdRef.current = linkedCaseId;
    unsavedCaseRef.current = caseLeave.unsaved;
    openCaseInQueueRef.current = openCaseInQueue;
    openCaseWindowRef.current = openCaseWindow;
  });
  useEffect(() => {
    // A pick in Search asks anew, also for a case this visit has opened
    // before: the link's once-only rule is for reloads, Back and rereads. One
    // made while that case is still being recorded is served right after.
    caseRequestRef.current = caseRequest;
    const askedAgain = () => caseRequestRef.current?.caseId === linkedCaseId && servedCaseRequestRef.current !== caseRequestRef.current;
    if (askedAgain() && !openingLinkedCasesRef.current.has(linkedCaseId)) {
      servedCaseRequestRef.current = caseRequest;
      if (!blocksCaseReveal(linkedCaseId)) consumedLinkedCasesRef.current.delete(linkedCaseId);
    }
    if ([...openingLinkedCasesRef.current].some((id) => id !== linkedCaseId)) {
      for (const id of openingLinkedCasesRef.current) {
        if (id !== linkedCaseId) queryLeftLinkedCasesRef.current.add(id);
      }
      invalidateCaseReveal();
    }
    if (
      !linkedCaseId
      || consumedLinkedCasesRef.current.has(linkedCaseId)
      || openingLinkedCasesRef.current.has(linkedCaseId)
      || blocksCaseReveal(linkedCaseId)
      || !allCases.some((item) => item.id === linkedCaseId)
    ) {
      return;
    }
    openingLinkedCasesRef.current.add(linkedCaseId);
    const intent = caseRevealIntentRef.current;
    // Open on the page already: shown again, not recorded a second time.
    const alreadyRecorded = auditedLinkedCasesRef.current.has(linkedCaseId) || expandedIdRef.current === linkedCaseId;
    void openCaseInQueueRef.current(linkedCaseId, null, { intent, alreadyRecorded }).then((result) => {
      const queryLeft = queryLeftLinkedCasesRef.current.has(linkedCaseId);
      if (result?.recorded) auditedLinkedCasesRef.current.add(linkedCaseId);
      if (result?.revealed) {
        consumedLinkedCasesRef.current.add(linkedCaseId);
      } else if (result?.recorded && !queryLeft) {
        let current;
        try { current = new URLSearchParams(window.location.search).get("case"); } catch { current = null; }
        if (current === linkedCaseId) consumedLinkedCasesRef.current.add(linkedCaseId);
      }
      openingLinkedCasesRef.current.delete(linkedCaseId);
      queryLeftLinkedCasesRef.current.delete(linkedCaseId);
      if (consumedLinkedCasesRef.current.has(linkedCaseId) && !askedAgain()) {
        auditedLinkedCasesRef.current.delete(linkedCaseId);
      } else if (queryLeft || askedAgain()) {
        let current;
        try { current = new URLSearchParams(window.location.search).get("case"); } catch { current = null; }
        if (current === linkedCaseId) setLinkedRetryNonce((nonce) => nonce + 1);
      }
    });
  }, [allCases, blocksCaseReveal, caseRequest, invalidateCaseReveal, linkedCaseId, linkedRetryNonce]);
  const canOpenCaseWindow = Boolean(openCaseWindow);
  useEffect(() => {
    if (!canOpenCaseWindow || !linkedCaseId || !caseDeskReady || deskPending || (workspace && section !== "coordinator-cases")
      || consumedLinkedCasesRef.current.has(linkedCaseId) || allCases.some((item) => item.id === linkedCaseId)
      || (unsavedCaseRef.current() && openedCaseRef.current?.id !== linkedCaseId)) return;
    consumedLinkedCasesRef.current.add(linkedCaseId);
    void openCaseWindowRef.current?.(linkedCaseId);
  }, [allCases, canOpenCaseWindow, caseDeskReady, caseRequest, deskPending, linkedCaseId, section, workspace]);
  // One button walks the whole chapter: the local window expands first, then
  // the keyset cursor fetches the next server page.
  const loadNextChapterPage = () => {
    if (!queueExtra.cursor || !api.loadCases || queueLoading) return Promise.resolve(false);
    const gen = queueGen.current;
    setQueueLoading(true);
    setQueueError(false);
    return api.loadCases({ focus: "all", cursor: queueExtra.cursor })
      .then((result) => {
        if (gen !== queueGen.current) return false;
        setQueueExtra((state) => ({ cases: [...state.cases, ...result.cases], cursor: result.nextCursor || null }));
        return true;
      })
      .catch(() => {
        if (gen === queueGen.current) setQueueError(true);
        return false;
      })
      .finally(() => setQueueLoading(false));
  };
  // A case the live filter just hid can no longer be acted on, so it must not
  // stay silently selected and get swept into the next batch.
  const queueIds = useMemo(() => queueRows.map((item) => item.id), [queueRows]);
  useEffect(() => { setSelection((current) => pruneSelection(current, queueIds)); }, [queueIds]);
  // #2101 moved the rows into CaseList, which owns the facets, the sort and
  // the window. "Select all visible" therefore has to mean the page the list
  // is actually painting, so the list reports it instead of the plane slicing
  // its own unfiltered queue.
  const [visibleQueueIds, setVisibleQueueIds] = useState([]);
  // Facet names only, for the export receipt.
  const [queueFilterKeys, setQueueFilterKeys] = useState([]);
  // The desk counts an open case its list does not hold: it says how many and
  // what to do, never which or why, and only while the whole list is shown.
  const unlistedCases = useUnlistedCaseCount({
    api, kpis: kpiData, cases: activeCases, readerId: memberId, scope: candidateScopeKey,
    complete: caseDeskReady && !deskPending && !queueExtra.cursor && view === "queue" && (!workspace || section === "coordinator-cases"),
  });
  const unlistedCasesShown = !filter.trim() && activeRadar === "all" && queueFilterKeys.length === 0 ? unlistedCases : 0;
  // Board keeps the desk but unmounts the bar. Retire the write on access loss.
  const statusAccess = useBusyScope(!deskRefused && typeof api?.bulkUpdateCases === "function" ? intakeGeneration : null);
  const bulkApi = useMemo(() => {
    // A per-case batch can commit its first write before its final onDone.
    // Hold reuse across pages until that callback starts the desk refresh.
    const trackWrite = (write) => write && (async (...args) => {
      const result = await write(...args);
      if (live.current) setBulkNeedsRefresh(true);
      return result;
    });
    return {
      // Status commits in one request. Its guarded reload starts immediately,
      // so it never needs a separate partial-write flag that can outlive access.
      bulkUpdateCases: api.bulkUpdateCases,
      advanceCaseStep: trackWrite(api.advanceCaseStep),
      listProcedures: api?.listProcedures,
      assignCase: trackWrite(api.assignCase),
      addCaseNote: trackWrite(api.addCaseNote),
      loadCaseHistory: api?.loadCaseHistory,
      loadAssignmentCandidates: api?.loadAssignmentCandidates,
      listMacros: api?.listMacros,
      loadStaffCandidates: api?.loadStaffCandidates,
      loadCaseClosingFacts: api?.loadCaseClosingFacts,
      loadMacroState: api?.loadMacroState,
      applyMacro: trackWrite(api.applyMacro),
      recordCaseExport: api.recordCaseExport,
    };
  }, [api]);
  const macroApi = useMemo(() => ({
    listMacros: api?.listMacros, saveMacro: api?.saveMacro,
    // Organization-scoped picker for the editor's assign action
    // (UX-UG-CASE-MACRO-EDITOR-RAW-IDS-AND-FREE-TEXT-STEP-20260917).
    loadStaffCandidates: api?.loadStaffCandidates,
  }), [api]);
  // The list owns the window now, so it reports how many filtered rows it is
  // still holding back. Rows in hand widen locally; an exhausted window walks
  // the chapter with the keyset cursor exactly as the old button did.
  const loadMoreQueue = (remainingLocally = 0) => {
    if (remainingLocally > 0) {
      setVisibleCount((count) => count + QUEUE_PAGE_SIZE);
      return;
    }
    void loadNextChapterPage().then((loaded) => {
      if (loaded) setVisibleCount((count) => count + QUEUE_PAGE_SIZE);
    });
  };

  const renderQueueControls = (facetedRows) => <>
    {renderRadar?.(facetedRows)}
    <CaseBulkActions statusScope={{ generation: statusAccess.generation, isCurrent: statusAccess.guard(isIntakeScopeCurrent) }}
      rows={queueRows} visibleIds={visibleQueueIds} selection={selection} onSelectionChange={setSelection} api={bulkApi} t={t} onDone={load} showChapter={severalChapters} exportPrefix="coordinator-cases" exportFilterKeys={queueFilterKeys} canWrite={Boolean(api?.bulkUpdateCases)} clock={clock} />
  </>;

  return (
    <div className="screen gq-screen" data-fern-staff-home={fernHome ? "coordinator" : undefined} data-fern-coordinator-tool={fernTool} data-casework-theme="casefile-control" ref={depthRef}
      onInput={(event) => { if (event.target.closest(".gq-detail")) setTypedCaseId(expandedId); }}>
      {caseLeave.question}
      {openedCase && <CoordinatorCaseDialogBody key={openedCase.id} item={openedCase} cases={allCases} partial={Boolean(queueExtra.cursor)} api={api} onNotice={deskNotice}
        notReadAgain={caseWindow.notReadAgain} onClose={closeCaseWindow} afterWrite={async () => { await Promise.all([refreshAfterCaseWrite(), rereadCaseWindow()]); }} reload={rereadCaseWindow}
        onCreateTaskFromSource={onCreateTaskFromSource} onOpenTask={onOpenTask} organizationConfiguration={organizationConfiguration} payProofClient={payProofClient} />}
      <PlaneHeader chapterName={data.member?.chapterName} title={pageTitle || t("coordinator.title")} sub={headerSubShown} toolbar>
        {/* The filter narrows cases, so the procedure
            settings and macro pages, which list no cases, do not carry it; the
            Work button then sits alone at the hero's edge. */}
        {!CASELESS_SECTIONS.has(section) && <span className="gq-search">
          <Search className="gq-search__icon" size={15} aria-hidden="true" />
          <input className="gq-search__input" type="search" value={filter} onChange={(event) => { releaseSavedCase(); setFilter(event.target.value); setVisibleCount(QUEUE_PAGE_SIZE); setTimelineCount(TIMELINE_PAGE_SIZE); }} placeholder={t("coordinator.searchPlaceholder")} aria-label={t("coordinator.searchLabel")} />
        </span>}
        {onOpenTasks && <button type="button" className="gq-action" onClick={onOpenTasks}><ListChecks size={16} aria-hidden="true" /><span className="gq-action__label">{t("staff.chapterWork")}</span></button>}
        {onAssistant && <button type="button" className="gq-hbtn phead__btn--assistant" aria-label={t("header.assistant")} title={t("header.assistant")} onClick={onAssistant}><span aria-hidden="true">✦</span></button>}
        {/* Named visible initials first (#7550, WCAG 2.5.3 Label in Name). */}
        {onProfile && <button type="button" className="gq-hbtn gq-hbtn--avatar" aria-label={`${data.member?.initials ?? "?"} ${t("header.profile")}`} onClick={onProfile}>{data.member?.initials ?? "?"}</button>}
      </PlaneHeader>

      <div className="gq-body">
        {kpiError && (section !== "coordinator-cases" || caseDeskReady) && <WorkspaceSection name={section === "coordinator-cases" ? section : "overview"}>
          <EmptyState><p role="alert">{rpcErrorTextAtRender(t, kpiError)}</p><button type="button" className="outline-pill" onClick={reloadKpis}>{t("app.tryAgain")}</button></EmptyState>
        </WorkspaceSection>}
        {/* The coordinator's Home is this overview, and its cards are
            the coordinator's to rearrange, as member Home's are. The default
            is the order the overview has always had: the numbers, the
            procedure setup (below the numbers, so it never
            pushes the KPI row down), what to do next, the desk's pages, a
            number's breakdown, then today's docket. */}
        <WorkspaceSection name="overview"><StaffHomeBoard home="coordinator" api={homeLayoutApi} cards={[
          { key: "coordinator-home-summary", size: "wide", node: <DeskTrendsFigures name="coordinator-desk" current={currentTiles}
            scope={(trend) => <>{t("coordinator.kpiScope")} {kpiReady && kpis.countsStepDeadlines !== true && t("coordinator.dueOwnDate")} <span>{chapterScope(trend?.chapterName ?? data.member?.chapterName)}</span></>}
            loadTrends={api?.loadTrends} labels={{
            openCases: t("coordinator.kpiOpen"), dueThisWeek: t("coordinator.kpiDueWeek"),
            resolved: staffDeskT(lang, "deskFigures.label_resolved"), resolutionRate: t("coordinator.kpiResolved"),
          }} onPayload={setTrendPayload} select={(key) => {
            const focus = COORDINATOR_FIGURE_FOCUS[key];
            return focus ? { active: kpiFocus === focus, controls: "coordinator-kpi-breakdown", onSelect: () => setKpiFocus(kpiFocus === focus ? null : focus) } : {};
          }} hiddenRule={t("coordinator.hiddenRule")} /> },
          /* Next actions read on their own, so they load in place while
             the queue loads instead of after it. One position in both states,
             so the panel (and any focus in it) stays as the desk arrives; a row
             opens its case once the queue it opens into has loaded. */
          { key: "coordinator-home-next", size: "wide", node: caseSignals ? <NextActionsPanel            caseSignals={caseSignals}
            hat="coordinator"
            scope={nextActionsScope}
            onOpenCase={caseDeskReady ? askOpenCaseInQueue : null}
            caseUnavailableReason={caseDeskReady ? nextActionUnavailableReason : null}
            onReady={markActionableReady}
          /> : null },
          /* What the
             employer still owes on the coordinator's cases, overdue first. */
          { key: "coordinator-home-pages", size: "wide", node: caseDeskReady ? <WorkspaceOverview /> : null },
          { key: "coordinator-home-breakdown", size: "wide", node: kpiFocus && (kpiData || kpiFocus === "resolution") ? <KpiBreakdown
            api={api}
            focus={kpiFocus}
            focusState={focusState}
            showChapter={severalChapters || focusState?.cases?.some((item) => item.chapterId && item.chapterId !== chapterId)}
            queueStatus={caseDeskReady ? null : error || t("coordinator.loading")}
            kpis={kpiData}
            period={resolutionBasis}
            periodScope={chapterScope(trendPayload?.chapterName ?? data.member?.chapterName)}
            lang={lang}
            onOpenCase={askOpenCaseInQueue}
            onLoadMore={loadMoreFocus}
            onClose={() => setKpiFocus(null)}
            t={t}
          /> : null },
          { key: "coordinator-home-docket", size: "wide", node: sectionReady && view === "queue" ? <FocusDocket cases={actionQueue} showChapter={severalChapters} urgencyOf={urgencyOf} onOpenCase={askOpenCaseInQueue} t={t} /> : null },
        ]} /></WorkspaceSection>
        {!showDashboards && !peopleOnly && sectionError && <EmptyState><p role="alert">{sectionReady ? t("toast.reloadFailed") : rpcErrorTextAtRender(t, sectionError)}</p><button type="button" className="outline-pill" onClick={reloadSection}>{t("app.tryAgain")}</button></EmptyState>}
        {!showDashboards && !peopleOnly && !sectionError && !sectionReady && <CoordinatorLoadingBody label={t("coordinator.loading")} showMetrics={!overview || (!kpiData && !kpiError)} />}
        <WorkspaceSection name="coordinator-people">
          <section id="coordinator-people" className="gq-panel role-section-target" tabIndex="-1" aria-label={t("coordinator.peopleTitle")}>
            <CoordinatorPeopleWorkspace
              api={peopleApi}
              scopeKey={peopleScopeKey || `${memberId ?? ""}:${organizationId ?? ""}:${chapterId ?? ""}`}
            />
          </section>
        </WorkspaceSection>
        {(sectionReady || showDashboards) && <WorkspaceSection name="coordinator-cases"><ViewTabs value={view} counts={sectionReady ? viewCounts : {}} onChange={(nextView) => { const show = () => { setView(nextView); setKpiFocus(null); }; if (nextView === view) show(); else caseLeave.leave(show, true); }} t={t} dashboards={Boolean(api.loadCaseDashboards)} /></WorkspaceSection>}
        {intakeDeskReady && <WorkspaceSection name="coordinator-cases"><StewardCaseIntake key={intakeGeneration} api={api} assignSelf={false} collapsible prefill={prefill} retainedDraft={intakeDraft}
          chapterId={data.member?.chapterId} organizationId={data.member?.organizationId} postCreate={intakeFollowUp}
          isDeskScopeCurrent={isIntakeScopeCurrent}
          onNotice={deskNotice}
          onChanged={() => isIntakeScopeCurrent() ? load() : undefined} /></WorkspaceSection>}
        {sectionReady && queueExtra.cursor && <WorkspaceSection name="coordinator-cases"><LoadedSliceNotice loaded={allCases.length} loading={queueLoading} error={queueError} onLoadMore={loadNextChapterPage} t={t} /></WorkspaceSection>}
        {caseWriteNeedsRefresh
          ? showDashboards && <p className="gq-empty-note" role="status">{t("caseDash.loading")}</p>
          : <CoordinatorDashboardVisit key={dashboardRevision} active={showDashboards} api={api}
              accessActor={accessActor} onNotice={onNotice} lookaheadDays={deadlineThresholds.lookahead} />}
        {sectionReady && (
          <>
            {view === "queue" && (
              <div className="gq-grid">
                <WorkspaceSection name="coordinator-cases"><section id="coordinator-cases" className="gq-cases role-section-target" tabIndex="-1" aria-label={t("coordinator.actionTitle")} data-reactive-depth="panel">
                  <header className="gq-cases__head"><span className="gq-cases__key" aria-hidden="true">01</span><span><strong className="gq-cases__title">{t("coordinator.actionTitle")}</strong><small className="gq-cases__sub">{t("coordinator.actionSub")}</small></span><span className="gq-count">{t(countKey("gq.openChip", queueRows.length), { count: queueRows.length })}</span></header>
                  {/* A finished case leaves this list; the hub's search is where it is found again. */}
                  {api.loadCaseworkHub && data?.member?.chapterId && <p className="gq-empty-note">{t("coordinator.closedCasesNote")}{" "}
                    <a href={workspaceHref("/m/coordinator/casework-hub")} onClick={(event) => {
                      if (!workspace || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      workspace.open("/m/coordinator/casework-hub", workspace.view);
                    }}>{t("coordinator.closedCasesOpen")}</a></p>}
                  {/* The queue is the shared faceted list. Expansion is still
                      in place — the row opens the same CaseDetail beneath
                      itself, so the docket, the deadline rail, and the ?case=
                      deep link keep landing on a visible, expanded row. */}
                  <CaseList
                      plane="coordinator"
                      rows={actionQueue}
                      refinementsOnly={actionQueue.length === 0}
                      showChapter={severalChapters}
                      includedRowIds={radarRows}
                      renderRefinements={renderQueueControls}
                      visibleCount={visibleCount}
                      expandedCaseId={expandedId}
                      onOpenCase={(item) => selectCase(item.id)}
                      keptCaseId={keptCaseId}
                      renderDetail={(item) => <CaseDetail item={item} t={t} onNotice={deskNotice} onOpenClosedCase={openClosedCase} api={api} loadCandidates={loadCandidates} caseOptions={allCases} stewardCaseload={stewardCaseload} reload={load} afterWrite={refreshAfterCaseWrite} onCreateTaskFromSource={onCreateTaskFromSource} onOpenTask={onOpenTask} organizationConfiguration={organizationConfiguration} payProofClient={payProofClient} />}
                      savedViewsApi={api}
                      urgencyOf={urgencyOf}
                      // Lane 5.6: the select box rides beside each row trigger,
                      // and the list tells the bar which ids the current page
                      // holds so select-all-visible cannot reach a facet-hidden
                      // row.
                      renderRowLead={(item) => <CaseSelectBox id={item.id} selection={selection} onSelectionChange={setSelection} label={t("caseBulk.selectCase", { reference: item.reference })} />}
                      onVisibleRowsChange={setVisibleQueueIds}
                      onActiveFiltersChange={setQueueFilterKeys}
                      // A cursor means the chapter continues past the loaded
                      // rows, so the facet counts describe a window.
                      countsWindowed={Boolean(queueExtra.cursor)}
                      canLoadMore={Boolean(queueExtra.cursor) && !filter.trim()}
                      loadMoreBusy={queueLoading}
                      onLoadMore={loadMoreQueue}
                      moreLabel={(remaining) => (remaining > 0 ? t("coordinator.showMore", { count: remaining }) : t("coordinator.loadMoreCases"))}
                      formatStatus={(status) => (status === "resolved" ? t("coordinator.statusResolved") : t("coordinator.statusActive"))}
                      formatDeadline={(item) => queueDeadlineCell(item, clock, t)}
                  />
                  {actionQueue.length === 0 && <p className="gq-empty">{t(activeCases.length === 0 ? "coordinator.empty" : "coordinator.emptyFiltered")}</p>}
                  {unlistedCasesShown > 0 && <p className="gq-empty-note gq-unlisted" role="status">{t(countKey("coordinator.casesNotListed", unlistedCasesShown), { count: unlistedCasesShown })}</p>}
                </section></WorkspaceSection>

                <div className="gq-side">
                  <WorkspaceSection name="coordinator-deadlines"><section id="coordinator-deadlines" className="gq-card gq-card--due role-section-target" tabIndex="-1" aria-label={t("coordinator.deadlinesTitle")} data-reactive-depth="panel">
                    <header className="gq-card__head">
                      <WorkspaceCardTitle as="span" className="gq-card__title">{t("coordinator.deadlinesTitle")}</WorkspaceCardTitle>
                      {deadlinesComplete && <span className="gq-card__chip">{t("gq.dueCount", { count: shownDeadlines.length })}</span>}
                    </header>
                    {deadlinesComplete && <p className="gq-card__sub">{t(queueExtra.cursor ? "coordinator.deadlinesSliceSub" : "coordinator.deadlinesSub", { shown: shownDeadlines.length, loaded: allCases.length })}</p>}
                    <div className="gq-duelist">
                      {["overdue", "upcoming"].map((bucket) => {
                        const overdue = bucket === "overdue";
                        const deadlines = shownDeadlines.filter((entry) => entry.overdue === overdue);
                        if (!deadlines.length) return null;
                        const groupId = `coordinator-deadlines-${bucket}`;
                        return (
                          <div key={bucket} className="gq-duegroup" role="group" aria-labelledby={groupId}>
                            <p id={groupId} className="gq-duegroup__title gq-duegroup__title--bucket">{overdue ? t("coordinator.groupOverdue") : t("coordinator.groupUpcoming")}</p>
                            {[["clock", t("coordinator.groupClocks")], ["case", t("coordinator.groupCaseDates")]].map(([kind, label]) => {
                              const rows = deadlines.filter((entry) => entry.kind === kind);
                              if (!rows.length) return null;
                              const labelId = `${groupId}-${kind}`;
                              return (
                                <div key={kind} className="gq-duegroup" role="group" aria-labelledby={labelId}>
                                  <p id={labelId} className="gq-duegroup__title gq-duegroup__title--kind">{label}</p>
                                  {rows.map((entry) => {
                                    const { item } = entry;
                                    const status = entry.kind === "clock" && overdue
                                      ? { tone: "danger", label: t("coordinator.deadlineOverdue") }
                                      : deadlineStatus(entry.days, t, deadlineThresholds);
                                    const escalation = escalationFlagText(lang, escalationFlags.get(entry.clockId));
                                    const statusLabel = entry.statusZone ? `${status.label} (${entry.statusZone})` : status.label;
                                    return (
                                      <button key={entry.key} type="button" className="gq-duerow" onClick={() => { void openCaseInQueue(item.id); }}>
                                        {/* Said before the row's own words, so the spoken name holds all of them. */}
                                        <span className="visually-hidden">{t("coordinator.openDeadline", { status: statusLabel, reference: item.reference })}:</span>{" "}
                                        <span className={`gq-duechip gq-duechip--${status.tone}`}>
                                          {entry.chipParts.day}{entry.chipParts.time && <>{entry.chipParts.sep}<br />{entry.chipParts.time}</>}
                                        </span>{" "}
                                        <span className="gq-duerow__body">
                                          <strong>{entry.source}</strong>{" "}
                                          {entry.storedClock && <small>{t("coordinator.clockOriginalZone", { time: entry.storedClock })}</small>}{" "}
                                          {(overdue || entry.statusZone) && <small>{statusLabel}</small>}{" "}
                                          {escalation && <small>{escalation}</small>}{" "}
                                          <small>{[item.memberName, item.reference, severalChapters && item.chapterName].filter(Boolean).join(" · ")}</small>
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                    {moreDeadlines > 0 && <button type="button" className="outline-pill gq-more" onClick={() => {
                      // The button leaves with the last ones: focus stays in the list.
                      if (moreDeadlines <= DEADLINE_PAGE_SIZE) document.getElementById("coordinator-deadlines")?.focus({ preventScroll: true });
                      setDeadlineCount((count) => count + DEADLINE_PAGE_SIZE);
                    }}>{t("coordinator.moreDeadlines", { count: moreDeadlines })}</button>}
                    {deadlinesComplete && shownDeadlines.length === 0 && <p className="gq-empty-note" role="status">{t("coordinator.deadlinesEmpty")}</p>}
                    {clocksLoading && <p className="gq-empty-note" role="status">{t("coordinator.clocksLoading")}</p>}
                    {clocks.failed && <>
                      <p className="gq-empty-note" role="status">{t("coordinator.clocksUnavailable")}</p>
                      <button className="outline-pill" type="button" onClick={() => setClockAttempt((attempt) => attempt + 1)}>{t("app.tryAgain")}</button>
                    </>}
                  </section></WorkspaceSection>
                  {/* Caseload by steward, with reassignment
                      through the desk's own Case assignment form. */}
                  {(api.loadCaseload || !queueExtra.cursor) && data.member?.chapterId && <WorkspaceSection name="coordinator-cases"><StewardCaseloadPanel
                    api={api} chapterId={data.member.chapterId} chapterName={data.member.chapterName} t={t} lang={lang}
                    // Every active case is already on the desk when no page is left: count those, read nothing more.
                    deskCases={queueExtra.cursor ? null : activeCases}
                    renderAssignment={api.assignCase && api.loadAssignmentCandidates ? (item, reloadCaseload, caseloadCounts) => <CaseAssignment
                      item={item} api={api} onNotice={onNotice} stewardCaseload={caseloadCounts} t={t}
                      afterWrite={async () => { try { await refreshAfterCaseWrite(); } finally { reloadCaseload(); } }} /> : null} /></WorkspaceSection>}
                  {seniorityApi && (data.member?.chapterId || data.member?.organizationId) ? <WorkspaceSection name="coordinator-deadlines"><SeniorityChapterScope api={seniorityApi} defaultChapterId={data.member?.chapterId || null} organizationId={data.member?.organizationId || null} organizationWide={seniorityOrganizationWide(data.member)}>{(chapterId) => <SeniorityPanel api={seniorityApi} chapterId={chapterId} />}</SeniorityChapterScope></WorkspaceSection> : null}
                </div>
              </div>
            )}
            {view === "timeline" && <WorkspaceSection name="coordinator-cases"><TimelineView showChapter={severalChapters} notesReadable={(id) => !api.recordAccess || openedCaseIds.has(id)} entries={timelineEntries} visibleCount={timelineCount} onMore={() => setTimelineCount((count) => count + TIMELINE_PAGE_SIZE)} selectedId={expandedId} onSelect={selectCase} t={t} /></WorkspaceSection>}
            {view === "outreach" && <WorkspaceSection name="coordinator-cases"><OutreachView rows={outreach} showChapter={severalChapters} selectedId={expandedId} onSelect={selectCase} now={now} t={t} /></WorkspaceSection>}
            {/* Validated against the FILTERED set: a case the live filter just
                hid must drop its lingering detail panel too. */}
            {view !== "queue" && expandedId && filtered.some((item) => item.id === expandedId) && <WorkspaceSection name="coordinator-cases"><section className="gq-selected-case" data-reactive-depth="panel"><CaseDetail item={filtered.find((item) => item.id === expandedId)} t={t} onNotice={deskNotice} onOpenClosedCase={openClosedCase} api={api} loadCandidates={loadCandidates} caseOptions={allCases} stewardCaseload={stewardCaseload} reload={load} afterWrite={refreshAfterCaseWrite} onCreateTaskFromSource={onCreateTaskFromSource} onOpenTask={onOpenTask} organizationConfiguration={organizationConfiguration} payProofClient={payProofClient} /></section></WorkspaceSection>}
            <WorkspaceSection name="coordinator-appointments"><ChapterAppointmentsPanel api={api} onNotice={onNotice} chapterId={data.member?.chapterId} /></WorkspaceSection>
            <WorkspaceSection name="coordinator-macros"><CaseMacroEditor api={macroApi} chapterId={data?.member?.chapterId || null} onNotice={onNotice} /></WorkspaceSection>
            {/* The casework hub on the plane the server actually admits.
                The retaliation-pattern scan demands a
                coordinator/advisor/admin/vp hat, so before this page a
                coordinator could reach them only by ALSO wearing the steward
                hat, while the steward plane painted them for stewards the
                RPCs refuse. Same panel, same chapter read; the bargaining,
                intake and history sections admit a coordinator too. */}
            <WorkspaceSection name="coordinator-casework-hub">{api.loadCaseworkHub && data?.member?.chapterId
              ? <CaseworkHubPanel chapterId={data.member.chapterId} viewerId={data.member.id} caseOptions={allCases} api={api} onNotice={onNotice} onPromoteDraft={intakeDeskReady ? promoteDraft : undefined}
                onOpenCase={openCaseWindow} casesRevision={casesRevision} />
              : <WorkspaceStatusState
                title={t("coordinator.caseworkHubUnavailable")}
                body={t("coordinator.caseworkHubUnavailableBody")}
                hint={t("coordinator.caseworkHubWhoFixes")}
                links={[
                  { label: t("coordinator.caseworkHubOpenDesk"), path: "/m/coordinator" },
                  { label: t("coordinator.caseworkHubOpenCases"), path: "/m/coordinator/cases" },
                ]}
              />}</WorkspaceSection>
          </>
        )}
      </div>
    </div>
  );
}

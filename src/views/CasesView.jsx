import { matchingFilingRuleKinds } from "../lib/wageClaimDeadlines.js";
import { payProofLogEnabled } from "../features/payProofLog/payProofLog.js";
import { prepareBusyWrite, runBusyWrite } from "../lib/busyWrite.js";
import { BusyButton } from "../components/BusyControls.jsx";
import { KeptClashes } from "../components/KeptClashes.jsx";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildCasePacket, CASE_PACKET_LIMIT_MIB, CasePacketSizeError, publicCaseReference } from "../lib/casePacket.js";
import { RetaliationGuideWords } from "../components/RetaliationGuideWords.jsx";
import { SnapshotReadError } from "../components/SnapshotReadError.jsx";
import { Dialog } from "../components/Dialog.jsx";
import { useLeaveQuestion } from "../lib/leaveQuestion.jsx";
import { ChapterSetupLink } from "../components/NoChapterYetNotice.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { useKeptForm, useLeaveForms } from "../lib/keptDrafts.jsx";
import { useKeptSend } from "../lib/keptSend.js";
import { createOperationKeys, operationIntent, withOperationKey } from "../lib/operationKey.js";
import { noStewardCopy } from "../lib/stewardConversations.js";
import { MemberApiError } from "../lib/memberApi.js";
import { isUnconfirmedWrite } from "../lib/outbox.js";
import { caseDeadlinePhrase, caseDeadlineZones, caseNextDeadline, currentNextDeadline, sentenceStart } from "../lib/caseNextDeadline.js";
import { calendarDaysUntil } from "../features/memberHome/whatMattersNow.js";
import { useZoneCalendarDay } from "../lib/useZoneCalendarDay.js";
import { isStepUpRequired } from "../lib/sessionRestriction.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { duringTypedTextWrite, forgetTypedText, takeTypedText, TypedTextOwnerContext, typedTextWaiting, useStepUpText } from "../lib/stepUpText.js";
import { rpcErrorKeyStrict, rpcErrorTextAtRender } from "../lib/rpcErrorText.js";
import { withObjectUrl } from "../lib/privateFileAccess.js";
import { dateTimeFormatCore } from "../lib/i18n/format.js";
import { formatCalendarDay, formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { useGroupTimeZones, zoneForGroup } from "../lib/groupTimeZones.js";
import { groupTimeZone, isTimeZone, UNKNOWN_TIME_ZONE, zoneLabel } from "../lib/zoneTime.js";
import { parseChapterDateTimeInput, resolveCaseworkChapterZone, zonedFieldHelp } from "../lib/caseworkClock.js";
import { caseOutcomeLabelKey, caseOutcomeT } from "../lib/i18n/caseOutcome.js";
import { useDeviceParityState } from "../lib/deviceParity.js";
import { CompassCaseHelp } from "../features/compass/CompassCaseHelp.jsx";
import { todayIso } from "../features/caseNotes/api.js";
import { CaseDetailsSummary } from "../features/caseIntake/CaseDetailsFields.jsx";
import { EMPTY_MEMBER_CASE_WIZARD, MemberCaseWizard, memberCaseUnsaved, returnedMemberCase, seenMemberCase } from "../features/caseIntake/MemberCaseWizard.jsx";
import { CaseReaderAssignee } from "../features/caseReaders/CaseReaderNotice.jsx";
import { ShutOffResponseSteps } from "../features/caseIntake/ShutOffResponseSteps.jsx";
import { FiledAwayCases, NotFiledAway } from "../features/caseIntake/FiledAwayCases.jsx";
import { isShutOffOrLegalThreatCaseType } from "../lib/caseTypes.js";
import "../lib/i18n/features/caseIntakeStrings.js";
import "../lib/i18n/features/caseNotesStrings.js";
import { formatHistoryTimestamp } from "../lib/caseHistoryValue.js";
import { caseTypeLabel } from "../lib/caseRowLine.js";
import { notePreview } from "../lib/notePreview.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { FernHeadingText } from "../components/FernChrome.jsx";
import { FernCaseCards } from "./FernCaseCards.jsx";
import { useWorkspace, workspaceHref } from "../components/WorkspacePages.jsx";
import { whereToFileCategoryForCase, whereToFileEnabled, whereToFilePath } from "../features/rightsLibrary/rightsLawLibrary.js";
import { lazyPanel } from "../components/lazyPanel.jsx";
import SpokenMessage from "../components/SpokenMessage.jsx";

const CaseHistoryTimeline = lazyPanel(() => import("../components/CaseHistoryTimeline.jsx"), "CaseHistoryTimeline");

const EvidenceUpload = lazyPanel(() => import("../components/EvidenceUpload.jsx"), "EvidenceUpload");
const CaseAttachedPayProofPanel = lazyPanel(() => import("../features/payProofLog/PayAndProofSharedPanels.jsx"), "CaseAttachedPayProofPanel");
const ArchivedFilesPanel = lazyPanel(() => import("../components/ArchivedFilesPanel.jsx"), "ArchivedFilesPanel");
const WageClaimDeadlinesPanel = lazyPanel(() => import("../components/WageClaimDeadlinesPanel.jsx"), "WageClaimDeadlinesPanel");

// Keep the case tools available offline after the shell's idle warm-up.
export function warmCasePanels() {
  return Promise.all([
    CaseHistoryTimeline, EvidenceUpload,
    CaseAttachedPayProofPanel, ArchivedFilesPanel, WageClaimDeadlinesPanel,
  ].map((part) => part.preload()));
}

// "Steward Sam Okafor · Grievance coordinator Jordan Patel" — the design's assignee
// line, rendered only from server-stamped names (assign_member_case).
function assigneeLine(item, t) {
  const parts = [
    item.stewardName && `${t("cases.stewardLabel")} ${item.stewardName}`,
    item.coordinatorName && `${t("cases.coordinatorLabel")} ${item.coordinatorName}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

// A member reads their case moments on their own group clock with the
// zone named, never the browser's: their unit clock inside the open chapter,
// else that chapter's, else the organization's (as Messages and Home do).
function useCaseReaderZone(chapterId) {
  const zones = useGroupTimeZones()?.zones;
  const memberClock = zones?.memberClock;
  return memberClock && memberClock.chapterId === chapterId
    ? groupTimeZone(memberClock.timeZone) : zoneForGroup(zones, { chapterId });
}

// The month tag on a closed-case row. The row has no close date, so the tag
// names the date it shows: the last note's month on
// the reader's clock ("Last note Mar 2026"), else the deadline's stored day
// ("Deadline Mar 2026"). No date at all → no tag. The year keeps an old case
// from reading as this year's.
function closedWhen(item, lang, timeZone, t) {
  const last = item.updates?.length ? item.updates[item.updates.length - 1].created_at : null;
  if (last) {
    const date = new Date(last);
    return Number.isNaN(date.getTime()) ? ""
      : t("mcases.closedTagLastNote", { date: dateTimeFormatCore(lang, { month: "short", year: "numeric", timeZone }).format(date) });
  }
  // Trimmed once, so the day that passes the check is the day that is drawn.
  const day = typeof item.deadlineValue === "string" ? item.deadlineValue.trim() : "";
  if (!formatCalendarDay(day, lang)) return "";
  return t("mcases.closedTagDeadline", { date: dateTimeFormatCore(lang, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`)) });
}

function closedCaseTitle({ reference, title }) {
  return [reference, title].filter(Boolean).join(" · ");
}

// Chronological copy of a case's notes — memberApi loads them ascending, but
// the sort keeps the timeline honest if a caller ever hands them over unsorted.
function orderedUpdates(item) {
  return [...(item.updates ?? [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
}



// Who the Steward is now, and that a new one loses nothing. A
// deleted account leaves its name on the case, so with a server to ask, the
// sentence waits until it says that an account is behind the name.
function StewardNow({ item, hasSteward }) {
  const { t } = useLang();
  const [confirmed, setConfirmed] = useState(!hasSteward);
  useEffect(() => {
    if (!hasSteward) return undefined;
    let live = true;
    Promise.resolve().then(() => hasSteward(item.id)).then((value) => { if (live) setConfirmed(value === true); }, () => {});
    return () => { live = false; };
  }, [hasSteward, item.id]);
  return confirmed ? <p className="mcases-next__note">{t("mcases.stewardNow", { name: item.stewardName })}</p> : null;
}


function CaseNextSummary({ item, caseSnapshot, today, assignmentConfirmedEmpty, stepDeadlinesUnavailable, retrySnapshot, hasSteward, readReaders = null, onMessages = null, onMessageOfficer = null }) {
  const { t, lang } = useLang();
  const candidates = item.nextDeadlineCandidates;
  const ownZone = candidates?.caseTimeZone ?? item.timeZone;
  const ownDay = candidates?.caseDeadline ?? item.deadlineValue;
  const upcomingDay = (day, zone) => Boolean(formatCalendarDay(day, lang))
    && (calendarDaysUntil(day, today, zone) ?? -1) >= 0;
  const ownClock = isTimeZone(ownZone) ? ownZone : UNKNOWN_TIME_ZONE;
  // The card also calls out missed deadlines. Keep those out of the next
  // deadline summary without letting a missed row hide a later open one.
  const cached = item.nextDeadline;
  const steps = candidates?.steps ?? (cached?.kind === "step" && !cached.missed
    ? [{ due_at: cached.dueOn, time_zone: cached.timeZone, status: "active" }] : []);
  const upcomingSteps = steps.filter(({ due_at, status, time_zone }) => {
    if (status !== "active" && status !== "extended") return false;
    if (typeof due_at !== "string" || !formatCalendarDay(due_at.slice(0, 10), lang)) return false;
    return due_at.length === 10 ? upcomingDay(due_at, isTimeZone(time_zone) ? time_zone : UNKNOWN_TIME_ZONE)
      : Date.parse(due_at) >= today.getTime();
  });
  const knownClockSteps = upcomingSteps.filter(({ time_zone }) => isTimeZone(time_zone));
  const next = caseNextDeadline(upcomingDay(ownDay, ownClock) ? ownDay : null, knownClockSteps,
    { caseTimeZone: ownClock, now: today });
  const date = formatCalendarDay(next?.dueOn, lang);
  const zone = next?.kind === "step" ? next.timeZone : isTimeZone(ownZone) ? ownZone : null;
  const assignees = assigneeLine(item, t);
  return (
    <section className="mcases-next" aria-label={t("mcases.nextTitle")}>
      <h3 className="mcases-next__heading">{t("mcases.nextTitle")}</h3>
      <dl className="mcases-next__facts">
        <div className="mcases-next__fact">
          <dt className="mcases-next__label">{t("mcases.nextDeadlineLabel")}</dt>
          <dd className="mcases-next__value">{stepDeadlinesUnavailable
            ? <SnapshotReadError message="mcases.nextDeadlineUnavailable"
              onRetry={retrySnapshot ? () => retrySnapshot("table:casework_deadlines") : null} />
            : date
              ? <time dateTime={next.dueOn}>{date} ({zone ? zoneLabel(`${next.dueOn}T12:00:00Z`, zone) : t("mcases.nextZoneUnavailable")})</time>
              : t(upcomingSteps.length ? "mcases.nextZoneUnavailable" : "mcases.nextNoDeadline")}</dd>
        </div>
        <div className="mcases-next__fact">
          <dt className="mcases-next__label">{t("mcases.nextAssignedTo")}</dt>
          <dd className="mcases-next__value">{assignees || (assignmentConfirmedEmpty
            ? <CaseReaderAssignee read={readReaders} detail={caseSnapshot} caseId={item.id} onMessages={onMessages} onMessageOfficer={onMessageOfficer} />
            : t("mcases.nextAssigneeUnavailable"))}</dd>
        </div>
      </dl>
      {item.stewardName && <StewardNow key={`${item.id}:${item.stewardName}`} item={item} hasSteward={hasSteward} />}
    </section>
  );
}

export { buildCasePacket };

export function CasesView({ data, organizationConfiguration = null, payProofClient = null, renderAutomationLink = null, caseHelp = null, loadCaseDetails = null, onMessages, onMessageOfficer = null, onCreateCase, onUpdateCase, onAddCaseUpdate, onAddCaseFile, onRemoveCaseFile, onListArchivedCaseFiles = null, onRestoreCaseFile = null, onOpenCaseFile, onRecheckCaseFile = null, focus = null, desktop = false, caseIntakeAvailable = true, caseIntakeEpoch = 0, caseIntakeSessionKey = null, onFiledAway = null, onNotFiledAway = null, missingFiling = false, isIntakeChapterCurrent = () => true, verifyIntakeChapter, verifyCreatedCase, verifyExportScope = null, readExportSignIn = null, caseCreateBlockedReason = null, chapterSetupAvailable = false, retrySnapshot = null, stewardPresence = null, caseworkApi = null, retaliationGuide = null, onNotice = () => {} }) {
  const { t, lang } = useLang();
  const readerZone = useCaseReaderZone(data.member?.chapterId ?? null);
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const today = useZoneCalendarDay(data.cases.flatMap(caseDeadlineZones));
  const cases = data.cases.map((item) => {
    const nextDeadline = currentNextDeadline(item, today);
    const days = calendarDaysUntil(nextDeadline?.dueOn ?? item.deadlineValue, today, nextDeadline?.timeZone ?? item.timeZone);
    return { ...item, nextDeadline, overdue: item.status === "active" && (days == null ? item.overdue : days < 0) };
  });
  const [intake, setIntake] = useState(null);
  const [selectedCaseId, setSelectedCaseId] = useDeviceParityState("cases.selectedCaseId", null);
  let urlCaseId = null;
  try { urlCaseId = new URLSearchParams(window.location.search).get("case"); } catch { /* keep the ordinary surface */ }
  const missingSourceReference = Boolean(urlCaseId && !data.cases.some((item) => item.id === urlCaseId));
  const advisorHat = (data.roles || []).includes("advisor");

  // URL navigation is an entry instruction, not durable selection state: the
  // link is consumed exactly once, but it keeps waiting until the projection
  // actually contains its target, so a saved copy or an older projection cannot
  // swallow it. Once consumed, refreshed arrays never reopen or replace the
  // dialog the member is looking at or has closed.
  const consumedUrlCaseRef = useRef(null);
  useEffect(() => {
    if (!urlCaseId || consumedUrlCaseRef.current === urlCaseId) return;
    if (!data.cases.some((item) => item.id === urlCaseId)) return;
    consumedUrlCaseRef.current = urlCaseId;
    setSelectedCaseId(urlCaseId);
  }, [urlCaseId, data.cases, setSelectedCaseId]);

  // The open case is the page's address (REQ-UG-STEWARD-CASEWORK-GAPS-20261030):
  // opening one writes ?case=<id>, closing it removes the parameter, so the
  // address bar can be copied, bookmarked or reloaded onto the same case.
  const writtenCaseRef = useRef(null);
  useEffect(() => {
    let url;
    try { url = new URL(window.location.href); } catch { return; }
    const current = url.searchParams.get("case");
    if (selectedCaseId && current !== selectedCaseId && data.cases.some((item) => item.id === selectedCaseId)) {
      consumedUrlCaseRef.current = selectedCaseId;
      writtenCaseRef.current = { path: url.pathname, id: selectedCaseId };
      url.searchParams.set("case", selectedCaseId);
    } else if (!selectedCaseId && current && consumedUrlCaseRef.current === current) {
      writtenCaseRef.current = null;
      // The link is out of the address: a later one to the same case is a new one.
      consumedUrlCaseRef.current = null;
      url.searchParams.delete("case");
    } else return;
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [selectedCaseId, data.cases]);
  // Leaving the page drops the address this page wrote, unless navigation
  // already replaced it (another route, or another plane's own ?case= link).
  useEffect(() => () => {
    const written = writtenCaseRef.current;
    if (!written) return;
    let url;
    try { url = new URL(window.location.href); } catch { return; }
    if (url.pathname !== written.path || url.searchParams.get("case") !== written.id) return;
    url.searchParams.delete("case");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  // Search deep-link: open the case dialog directly. The old filter part of
  // the payload is obsolete — every case is always on screen now (open cases
  // as cards, the rest under Closed), so nothing needs unhiding first.
  useEffect(() => {
    if (focus?.caseId) setSelectedCaseId(focus.caseId);
  }, [focus?.caseId, focus?.nonce, setSelectedCaseId]);

  // Deadline-first, like the design's caseload ordering; undated cases last.
  // A case runs to its first open deadline (a step deadline before its own).
  const firstDue = (item) => (item.nextDeadline?.kind === "step" ? item.nextDeadline.dueOn : item.deadlineValue) || "9999";
  const openCases = cases
    .filter((item) => item.status === "active")
    .sort((a, b) => firstDue(a).localeCompare(firstDue(b)));
  const closedCases = cases.filter((item) => item.status !== "active");
  const caseSnapshot = data.cases.find((item) => item.id === selectedCaseId);
  const selectedCase = cases.find((item) => item.id === selectedCaseId);
  const caseScopeKey = JSON.stringify([data.member?.id, data.member?.organizationId, data.member?.chapterId, data.member?.membershipStatus]);
  const intakeScopeKey = JSON.stringify([caseScopeKey, caseIntakeSessionKey, caseIntakeEpoch]);
  const intakeCurrent = isIntakeChapterCurrent();
  const zones = useGroupTimeZones()?.zones;
  const chapterTimeZone = zones?.released ? zoneForGroup(zones, { chapterId: data.member?.chapterId }) : null;
  if (intake && (!caseIntakeAvailable || !intakeCurrent || intake.scopeKey !== intakeScopeKey
    || (intake.draft.receiptVerified && selectedCase?.id === intake.draft.receipt?.caseId))) {
    setIntake(null);
  }
  // A new case that was still being written waits here after a step-up until
  // the member opens or discards it. One already filed, or whose filing is
  // unconfirmed, is not brought back: it could be filed twice.
  const typedTextOwner = useContext(TypedTextOwnerContext);
  const newCaseKey = data.member?.chapterId ? `case-new:${data.member.chapterId}` : null;
  const [, setWaitingRead] = useState(0);
  useStepUpText(newCaseKey, () => {
    if (!intake) return undefined;
    const wizard = intake.draft;
    if (wizard === EMPTY_MEMBER_CASE_WIZARD || wizard.receipt || wizard.unconfirmed) return null;
    return { step: wizard.step, draft: wizard.draft, ...(wizard.report ? { report: wizard.report } : {}) };
  });
  // A menu press keeps the new case, its files included, and it waits here on
  // return (keptDrafts.jsx). A filing the member left the page during is not
  // lost either: its answer is read when it comes, and never sent twice.
  const cameBack = (kept) => {
    const { filing } = kept.draft;
    if (filing && !filing.answer) return kept;
    // Whoever looks at the window sees the case it made, as when they stay.
    if (kept.open && filing?.answer.receipt) return { ...kept, draft: { ...kept.draft, ...filing.answer, filing: null } };
    const draft = returnedMemberCase({ ...kept.draft, ...filing?.answer, filing: null });
    return memberCaseUnsaved(draft) ? { ...kept, draft } : null;
  };
  const keptCase = useKeptForm("cases.new", {
    read: () => intake && memberCaseUnsaved(intake.draft) ? intake : null,
    restore: (kept) => {
      if (kept.scopeKey !== intakeScopeKey) return;
      setIntake(cameBack({ ...kept, token: {}, open: false, refresh: null }));
      const { filing } = kept.draft;
      if (filing && !filing.answer) void filing.ended.then(() => setIntake((previous) => previous?.draft.filing === filing ? cameBack(previous) : previous));
    },
    label: () => t("cases.leave.newCase"),
    // One on its way is not thrown away before its answer: nobody could say what became of it.
    canDiscard: () => !intake?.draft.filing,
    discard: () => discardFiling(),
    reset: (stored) => setIntake((previous) => stored && previous?.open && previous.draft.filing?.answer?.receipt ? cameBack(previous) : null),
  });
  // Filed after the member left, with nothing more to send: nothing to keep.
  const forgetFiledCase = (filing) => void filing.ended.then(({ receipt }) => {
    // Refused, or without an answer: the page the member went to says so.
    if (!receipt) onNotFiledAway?.(filing, NotFiledAway);
    if (receipt && !receipt.pendingReport && intake.draft.files.length === 0) {
      onFiledAway?.(filing, FiledAwayCases);
    }
    keptCase.forget((kept) => kept.draft.filing === filing
      && !memberCaseUnsaved({ ...kept.draft, ...filing.answer, filing: null }));
  });
  // The case exists, but the member leaves before the window has checked
  // it and shown its number. With no file or report left to send nothing is
  // kept, so the page they go to names it, as for an answer that came later.
  const leaving = useRef(null);
  useLayoutEffect(() => {
    leaving.current = () => {
      const { filing, ...draft } = intake?.draft ?? {};
      const left = { ...draft, ...filing?.answer };
      if (!left.receipt || left.receiptVerified || memberCaseUnsaved(left)) return;
      onFiledAway?.({ answer: left }, FiledAwayCases, intake.expectedChapterId);
    };
  });
  useLayoutEffect(() => () => queueMicrotask(leaving.current), []);
  const resumeRef = useRef(null);
  const openIntake = () => {
    if (!isIntakeChapterCurrent()) return;
    const kept = intake ? undefined : takeTypedText(newCaseKey, typedTextOwner);
    setIntake((previous) => previous ? { ...previous, open: true, draft: seenMemberCase(previous.draft) } : {
      token: {}, scopeKey: intakeScopeKey, expectedChapterId: data.member?.chapterId,
      open: true, draft: kept ? { ...EMPTY_MEMBER_CASE_WIZARD, ...kept } : EMPTY_MEMBER_CASE_WIZARD, refresh: null,
    });
  };
  const updateIntake = (update) => setIntake((previous) => previous && previous.token === intake?.token ? update(previous) : previous);
  const discardIntake = () => updateIntake(() => null);
  // What is thrown away is what this page holds. A case that was created,
  // or may have been, is still there: the page says so, or the next thing the
  // member reads is that they have no cases, and they file it again.
  const discardFiling = () => {
    const { receipt, unconfirmed } = intake.draft;
    if (receipt) onFiledAway?.({ answer: { receipt } }, FiledAwayCases, intake.expectedChapterId);
    else if (unconfirmed) onNotFiledAway?.(null, NotFiledAway, true);
    discardIntake();
  };
  // One press took a whole filing away. The question every page asks
  // before typed text is lost comes first.
  const discardQuestion = useLeaveQuestion();
  const askDiscard = (discard) => discardQuestion.ask([t("cases.leave.newCase")], discard);
  const closeIntake = () => updateIntake((previous) => previous.draft.receipt || memberCaseUnsaved(previous.draft) ? { ...previous, open: false } : null);
  async function fileCase(fields, repeatSince) {
    if (repeatSince && caseworkApi?.findFiledCase) {
      // A failed read is not evidence that the first press did nothing.
      try {
        const found = await withLoadDeadline(() => caseworkApi.findFiledCase(
          fields, repeatSince, data.member.id, intake.expectedChapterId,
        ));
        if (!isIntakeChapterCurrent()) return null;
        if (found) return found;
      } catch { // swallow-ok: no receipt keeps the wizard unconfirmed with its draft and retry, without filing.
        return null;
      }
    }
    return duringTypedTextWrite(newCaseKey, () => onCreateCase(fields));
  }
  async function checkMyCases() {
    if (!retrySnapshot || !isIntakeChapterCurrent() || intake?.refresh === "pending") return;
    updateIntake((previous) => ({ ...previous, open: false, refresh: "pending" }));
    let ok;
    try { ok = await retrySnapshot("table:member_cases"); } catch { ok = false; }
    if (isIntakeChapterCurrent()) updateIntake((previous) => ({ ...previous, refresh: ok === false ? "failed" : "done" }));
  }

  // The gold "now" node's deadline line — the design paints it red because it
  // is the employer's clock. Overdue keeps the existing wording.
  const dueLine = (item) => {
    // BUG-UG-CASE-DEADLINE-MEMBER-AND-STAFF-READ-DIFFERENT-DATES-20261110:
    // an open step deadline before the case's own deadline is the date shown,
    // labeled, in the words staff What to do next uses; a missed one reads as
    // passed.
    const next = item.nextDeadline;
    if (next?.kind === "step") {
      return sentenceStart(caseDeadlinePhrase(t, { kind: "step", label: next.label, days: calendarDaysUntil(next.dueOn, today, next.timeZone), dueOn: next.dueOn }, lang, { year: true }));
    }
    // deadline is ALWAYS a label (the API stamps "Not set" for null), so the
    // honest gate is deadlineValue — otherwise an undated case reads the
    // grammatical accident "Due Not set".
    // Nor is it "no deadline yet" when the steps' own deadlines were not read.
    if (!item.deadlineValue) return t(item.stepDeadlinesUnread ? "mcases.deadlinesUnread" : "mcases.noDeadline");
    const date = formatCalendarDay(item.deadlineValue, lang) || item.deadlineValue;
    return item.overdue ? `${t("cases.overdue")} — ${date}` : t("mcases.due", { date });
  };

  // A member opens an unassigned case. If the chapter roster has no other
  // steward, explain who can name one. The button opens the Messages inbox.
  const noStewardStep = noStewardCopy(stewardPresence);
  const emptyBlock = !missingFiling && (
    <>
      <section className="mcases-empty">
        <h2>{t(caseIntakeAvailable ? "mcases.emptyTitle" : "mcases.setupTitle")}</h2>
        <p>{t(!caseIntakeAvailable ? "mcases.setupBody" : noStewardStep ? "mcases.emptyBodyNoSteward" : "mcases.emptyBody")}</p>
        {!caseIntakeAvailable && chapterSetupAvailable && <ChapterSetupLink />}
      </section>
      <h2 className="mcases-eyebrow">{t("mcases.howItWorks")}</h2>
      <div className="mcases-steps">
        {[1, 2, 3].map((n) => (
          <div className="mcases-step" key={n}>
            <span className="mcases-step__num" aria-hidden="true">{n}</span>
            <span className="mcases-step__copy">
              <span className="mcases-step__title">{n === 2 && noStewardStep ? t(noStewardStep.title) : t(`mcases.how${n}Title`)}</span>
              <span className="mcases-step__sub">{n === 2 && noStewardStep ? t(noStewardStep.who) : t(`mcases.how${n}Sub`)}</span>
            </span>
          </div>
        ))}
      </div>
      {caseIntakeAvailable && intakeCurrent && <button className="mcases-primary" type="button" onClick={openIntake}>{t("mcases.startCase")}</button>}
      {typeof onMessages === "function" && (
        <button className="mcases-ghost" type="button" onClick={onMessages}>{t("mcases.openMessages")}</button>
      )}
    </>
  );

  // Mobile open-case card: status chip + reference, title, assignees, then the
  // design's vertical timeline — every real note a green node, the open
  // issue the glowing gold node carrying the deadline.
  const mobileCase = (item) => {
    const updates = orderedUpdates(item);
    const due = dueLine(item);
    return (
      <article className="mcases-case" key={item.id}>
        <div className="mcases-case__top">
          <span className="mcases-case__stepchip">{t("mcases.openChip")}</span>
          <span className="mcases-case__ref">{item.reference}</span>
        </div>
        <button className="mcases-case__title" type="button" onClick={() => setSelectedCaseId(item.id)}>
          {item.title} <span className="mcases-case__chev" aria-hidden="true">›</span>
        </button>
        {assigneeLine(item, t) && <p className="mcases-case__who">{assigneeLine(item, t)}</p>}
        <div className="mcases-tl" aria-label={t("mcases.timelineAria")}>
          {updates.map((update) => (
            <div className="mcases-tl__row" key={update.id}>
              <div className="mcases-tl__rail"><span className="mcases-tl__dot" /><span className="mcases-tl__line" /></div>
              <div className="mcases-tl__copy">
                <div className="mcases-tl__label">{notePreview(update.body)}</div>
                <div className="mcases-tl__sub">{formatGroupMoment(update.created_at, lang, readerZone)}</div>
              </div>
            </div>
          ))}
          <div className="mcases-tl__row">
            <div className="mcases-tl__rail"><span className="mcases-tl__dot mcases-tl__dot--now" /></div>
            <div className="mcases-tl__copy">
              <div className="mcases-tl__label">{t("mcases.openChip")}</div>
              {due && <div className={`mcases-tl__due${item.deadlineValue ? "" : " mcases-tl__due--none"}`}>{due}</div>}
            </div>
          </div>
        </div>
      </article>
    );
  };

  // Desktop open-case card (pg.mycases "stat lift"): header row with dotted
  // title + open chip, its one "now" node and the Latest bar. Notes stay in the
  // Latest bar
  // and the dialog's history.
  const desktopCase = (item) => {
    const updates = orderedUpdates(item);
    const latest = updates.length ? updates[updates.length - 1] : null;
    const due = dueLine(item);
    return (
      <article className="mcases-desk" key={item.id}>
        <div className="mcases-desk__head">
          <button className="mcases-desk__title" type="button" onClick={() => setSelectedCaseId(item.id)}>
            <span className="mcases-desk__titletext">{item.title}</span>
            <span className="mcases-desk__chip">{t("mcases.openChip")}</span>
          </button>
          <p className="mcases-desk__meta">{[item.reference, assigneeLine(item, t)].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="mcases-desk__strip mcases-desk__strip--center-current">
          <div className="mcases-desk__node" aria-current="step">
            <span className="mcases-desk__icon mcases-desk__icon--now" aria-hidden="true">●</span>
            <div className="mcases-desk__nlabel">{t("mcases.openChip")}</div>
            {due && <div className={`mcases-desk__nsub${item.deadlineValue ? " mcases-desk__nsub--due" : ""}`}>{due}</div>}
          </div>
        </div>
        {latest && (
          <button className="mcases-desk__latest" type="button" onClick={() => setSelectedCaseId(item.id)}>
            <span className="mcases-desk__latesttext">
              {t("mcases.latest")} — <b>{formatGroupMoment(latest.created_at, lang, readerZone)}:</b> {notePreview(latest.body)}
            </span>
            <span className="mcases-desk__full">{t("mcases.fullCase")}</span>
          </button>
        )}
      </article>
    );
  };

  const workspace = useWorkspace();
  const showWhereToFile = whereToFileEnabled(organizationConfiguration);
  const openWhereToFile = useCallback((caseItem) => {
    const category = whereToFileCategoryForCase({ type: caseItem?.type, title: caseItem?.title });
    const targetPath = whereToFilePath({ category });
    setSelectedCaseId(null);
    if (workspace?.open) {
      workspace.open(targetPath, "rights");
    } else if (globalThis.window?.location) {
      globalThis.window.location.assign(workspaceHref(targetPath));
    }
  }, [setSelectedCaseId, workspace]);
  const deadlineError = !selectedCase && <>
    {openCases.some((item) => item.stepDeadlinesUnread) && <SnapshotReadError message="mcases.stepDeadlinesFailed"
      onRetry={retrySnapshot ? () => retrySnapshot("table:casework_deadlines") : null} />}
  </>;
  const pausedIntake = intake && !intake.open && intake.scopeKey === intakeScopeKey && intakeCurrent && caseIntakeAvailable;
  const pausedReceipt = pausedIntake && intake.draft.receiptVerified ? intake.draft.receipt : null;
  const waitingIntake = !intake && intakeCurrent && caseIntakeAvailable && typedTextWaiting(newCaseKey, typedTextOwner);
  const intakeBanner = waitingIntake ? <section className="mcases-panel">
    <p>{t("caseIntake.wizard.draftKept")}</p>
    <div className="member-case-wizard__actions">
      <button type="button" className="dialog-primary" onClick={openIntake}>{t("caseIntake.wizard.resume")}</button>
      <button type="button" className="dialog-secondary" onClick={() => askDiscard(() => { forgetTypedText(newCaseKey); setWaitingRead((count) => count + 1); })}>{t("caseIntake.discardDraft")}</button>
    </div>
  </section> : pausedIntake && <section className="mcases-panel">
    {intake.draft.receipt ? <p>{t("caseIntake.wizard.filingPaused")}</p>
      : intake.draft.filing ? <SpokenMessage>{t("caseIntake.wizard.sendingPaused")}</SpokenMessage>
        : intake.draft.unconfirmed ? <p role="alert">{t("caseIntake.wizard.unconfirmed", { page: t("nav.myCases") })}</p>
          : intake.draft.refused ? <p role="alert">{t("caseIntake.wizard.notOpened")} {rpcErrorTextAtRender(t, intake.draft.error ?? "caseIntake.wizard.saveFailed")}</p>
            : <p>{t("caseIntake.wizard.draftPaused")}</p>}
    {pausedReceipt && <p>{pausedReceipt.reference ? t("caseIntake.wizard.reference", { reference: pausedReceipt.reference })
      : t("caseIntake.wizard.referenceUnavailable")}</p>}
    {intake.refresh === "pending" && <p role="status">{t("caseIntake.wizard.refreshingCases", { page: t("nav.myCases") })}</p>}
    {intake.refresh === "done" && <SpokenMessage>{t("caseIntake.wizard.casesRefreshed", { page: t("nav.myCases") })}</SpokenMessage>}
    {intake.refresh === "failed" && <p role="alert">{t("caseIntake.wizard.casesRefreshFailed", { page: t("nav.myCases") })}</p>}
    <div className="member-case-wizard__actions">
      <button ref={resumeRef} type="button" className="dialog-primary" onClick={openIntake}>{t("caseIntake.wizard.resume")}</button>
      {retrySnapshot && <BusyButton type="button" className="dialog-secondary" pending={intake.refresh === "pending"} onClick={checkMyCases}>
        {t("caseIntake.wizard.refreshCases", { page: t("nav.myCases") })}
      </BusyButton>}
      <BusyButton type="button" className="dialog-secondary" pending={Boolean(intake.draft.filing)} onClick={() => askDiscard(discardFiling)}>
        {t(intake.draft.receipt ? "caseIntake.wizard.discardFiling" : "caseIntake.discardDraft")}
      </BusyButton>
    </div>
  </section>;
  const dialogs = (
    <>
      {discardQuestion.question}
      {/* An Advisor counts restricted cases and never opens them, so a refused link says why. */}
      {missingSourceReference && <SpokenMessage>{advisorHat ? t("cases.unavailableAdvisor") : t("cases.unavailable")}</SpokenMessage>}
      {caseIntakeAvailable && intakeCurrent && intake?.scopeKey === intakeScopeKey && intake.open && <NewCaseDialog caseworkApi={caseworkApi} onMessages={onMessages} onMessageOfficer={onMessageOfficer} key={intakeScopeKey} retaliationGuide={retaliationGuide}
        chapterTimeZone={chapterTimeZone} expectedChapterId={intake.expectedChapterId} isScopeCurrent={isIntakeChapterCurrent}
        verifyChapter={verifyIntakeChapter} verifyCreatedCase={verifyCreatedCase} onClose={closeIntake} onCreate={fileCase}
        onFiling={forgetFiledCase} onNotSent={() => onNotFiledAway?.(null, NotFiledAway)} returnFocusRef={resumeRef} draftState={intake.draft} setDraftState={(update) => updateIntake((previous) => ({ ...previous, draft: update(previous.draft) }))}
        readerSnapshot={data.cases}
        caseInList={data.cases.some(({ id }) => id === intake.draft.receipt?.caseId)}
        onCheckCases={retrySnapshot ? checkMyCases : null}
        createBlockedReason={caseCreateBlockedReason || (!onCreateCase ? t("caseIntake.wizard.createUnavailable") : null)}
        onAddCaseFile={onAddCaseFile} onOpenCase={(caseId) => {
          if (!data.cases.some(({ id }) => id === caseId)) return false;
          discardIntake();
          setSelectedCaseId(caseId);
          return true;
        }} />}
      {selectedCase && <CaseDetailDialog timeZone={readerZone} chapterId={data.member?.chapterId || null} today={today} key={`${intakeScopeKey}:${selectedCase.id}`} isScopeCurrent={isIntakeChapterCurrent} scopeKey={caseScopeKey} automationLink={renderAutomationLink?.(selectedCase.id)} caseHelp={caseHelp} loadCaseDetails={loadCaseDetails} item={selectedCase} caseSnapshot={caseSnapshot} stepDeadlinesUnavailable={data.stepDeadlinesUnavailable} verifyExportScope={verifyExportScope} readExportSignIn={readExportSignIn} retrySnapshot={retrySnapshot} onClose={() => setSelectedCaseId(null)} onMessages={onMessages} onMessageOfficer={onMessageOfficer} madeBy={data.member?.fullName} retaliationGuide={retaliationGuide} onOpenWhereToFile={showWhereToFile ? () => openWhereToFile(selectedCase) : null} onUpdate={onUpdateCase} onAddUpdate={onAddCaseUpdate} onAddFile={onAddCaseFile} onRemoveFile={onRemoveCaseFile} onListArchivedFiles={onListArchivedCaseFiles} onRestoreFile={onRestoreCaseFile} onOpenFile={onOpenCaseFile} onRecheckFile={onRecheckCaseFile} caseworkApi={caseworkApi} wageClaimDeadlinesEnabled={organizationConfiguration?.switches ? organizationConfiguration.switches["features.cases.wage_claim_deadlines"] === true : null} onNotice={onNotice} payProofClient={payProofClient} organizationConfiguration={organizationConfiguration} />}
    </>
  );

  if (fern) {
    let next = null;
    const open = openCases.map((item) => {
      const dueOn = item.nextDeadline?.dueOn || item.deadlineValue;
      const days = calendarDaysUntil(dueOn, today, item.nextDeadline?.timeZone);
      const overdue = item.nextDeadline?.missed || item.overdue || (days != null && days < 0);
      if (Number.isInteger(days) && !overdue && (!next || days < next.days)) {
        next = { dueOn, days, reference: item.reference };
      }
      return {
        item,
        latest: orderedUpdates(item).at(-1),
        deadline: { text: dueLine(item), tone: overdue ? "overdue" : dueOn ? "upcoming" : "undated" },
      };
    });
    return (
      <div className="screen mcases fern-cases">
        <header className="mcases-ph">
          <div className="mcases-ph__copy">
            <h1 className="mcases-ph__title" aria-label={t("nav.myCases")}><FernHeadingText>{t("nav.myCases")}</FernHeadingText></h1>
            <p className="mcases-ph__sub">{t("mcases.deskSubtitle")}</p>
          </div>
          {caseIntakeAvailable && intakeCurrent && <button className="mcases-ph__new" type="button" onClick={openIntake}>{t("mcases.startNewCase")}</button>}
        </header>
        {deadlineError}
        {intakeBanner}
        {openCases.length === 0 && emptyBlock}
        <FernCaseCards open={open} closed={closedCases} next={next} onOpen={setSelectedCaseId} timeZone={readerZone} closedTag={(item) => closedWhen(item, lang, readerZone, t)} />
        {dialogs}
      </div>
    );
  }

  if (desktop) {
    return (
      <div className="screen mcases mcases--desktop">
        <header className="mcases-ph">
          <div className="mcases-ph__copy">
            <h1 className="mcases-ph__title">{t("nav.myCases")}</h1>
            <p className="mcases-ph__sub">{t("mcases.deskSubtitle")}</p>
          </div>
          {caseIntakeAvailable && intakeCurrent && <button className="mcases-ph__new" type="button" onClick={openIntake}>{t("mcases.startNewCase")}</button>}
        </header>
        {deadlineError}
        {intakeBanner}
        {openCases.length === 0 && emptyBlock}
        {openCases.map(desktopCase)}
        {closedCases.length > 0 && (
          <section className="mcases-panel" aria-label={t("mcases.closedCases")}>
            <h2 className="mcases-panel__title">{t("mcases.closedCases")}</h2>
            <div className="mcases-panel__list">
              {closedCases.map((item) => (
                <button className="mcases-panel__row" type="button" key={item.id} onClick={() => setSelectedCaseId(item.id)}>
                  <span className="mcases-panel__chip">{t("mcases.resolvedChip")}</span>{" "}
                  <span className="mcases-panel__rowtitle">{closedCaseTitle(item)}</span>{" "}
                  {closedWhen(item, lang, readerZone, t) && <span className="mcases-panel__when">{closedWhen(item, lang, readerZone, t)}</span>}
                </button>
              ))}
            </div>
          </section>
        )}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="screen mcases">
      <div className="mcases-head">
        <div className="mcases-head__row">
          <h1 className="mcases-title">{t("nav.myCases")}</h1>
          {caseIntakeAvailable && intakeCurrent && <button className="mcases-new" type="button" onClick={openIntake}>{t("mcases.new")}</button>}
        </div>
        <p className="mcases-sub">{t("mcases.subtitle")}</p>
      </div>
      {deadlineError}
      {intakeBanner}
      {openCases.length === 0 ? emptyBlock : openCases.map(mobileCase)}
      {closedCases.length > 0 && (
        <div>
          <h2 className="mcases-eyebrow">{t("mcases.closed")}</h2>
          <div className="mcases-closed">
            {closedCases.map((item) => (
              <button className="mcases-closed__row" type="button" key={item.id} onClick={() => setSelectedCaseId(item.id)}>
                <span className="mcases-closed__chip">{t("mcases.resolvedChip")}</span>{" "}
                <span className="mcases-closed__title">{closedCaseTitle(item)}</span>{" "}
                {closedWhen(item, lang, readerZone, t) && <span className="mcases-closed__when">{closedWhen(item, lang, readerZone, t)}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      {dialogs}
    </div>
  );
}

// `returnFocusRef`: the draft that waits is offered where the focus goes.
function NewCaseDialog({ onClose, returnFocusRef, ...wizard }) {
  const { t } = useLang();
  const [busy, setBusy] = useState(false);
  return <Dialog eyebrow={t("cases.intakeEyebrow")} title={t("cases.startNewCase")} onClose={onClose} closePending={busy} returnFocusRef={returnFocusRef}>
    <MemberCaseWizard {...wizard} onBusyChange={setBusy} />
  </Dialog>;
}

function CaseEditReadStatus({ managed, failed, pending, onRetry }) {
  const { t } = useLang();
  if (failed) return <div>
    <p role="alert">{t("cases.editCheckFailed")}</p>
    <BusyButton type="button" className="dialog-secondary" pending={pending} onClick={onRetry}>
      {t(pending ? "app.tryingAgain" : "app.tryAgain")}
    </BusyButton>
  </div>;
  if (managed) return <p><small>{t("cases.managedByRepresentative")}</small></p>;
  return pending ? <p role="status">{t("cases.editCheckPending")}</p> : null;
}

// These four tabs, in this order.
const CASE_TABS = [
  ["status", "mcases.tabStatus"], ["timeline", "mcases.tabTimeline"],
  ["evidence", "mcases.tabEvidence"], ["safety", "mcases.tabSafety"],
];

function CaseDetailDialog({ timeZone, chapterId = null, today, item, caseSnapshot, stepDeadlinesUnavailable, verifyExportScope, readExportSignIn, scopeKey, isScopeCurrent, retrySnapshot, automationLink = null, caseHelp = null, loadCaseDetails = null, onClose, onMessages = null, onMessageOfficer = null, madeBy = "", retaliationGuide = null, onOpenWhereToFile = null, onUpdate, onAddUpdate, onAddFile, onRemoveFile, onListArchivedFiles = null, onRestoreFile = null, onOpenFile, onRecheckFile = null, caseworkApi = null, wageClaimDeadlinesEnabled = null, onNotice = () => {}, payProofClient = null, organizationConfiguration = null }) {
  const busyWriteRef = useRef(new Set());
  const mounted = useRef(false);
  const exportController = useRef(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      exportController.current?.abort();
    };
  }, []);
  const { t, lang, shutOffAndLegalThreatEnabled = false } = useLang();
  const tabsId = useId();
  const [chosenTab, setTab] = useState("status");
  const shownTab = useRef("status");
  const statusTab = useRef(null);
  const safetyHeldFocus = useRef(false);
  // A packet failure that arrived while the Evidence tab was hidden.
  const [packetAlert, setPacketAlert] = useState("");
  const [working, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Counts removals, so an open Archived files list reads again.
  const [archiveRefresh, setArchiveRefresh] = useState(0);
  const [saveError, setSaveError] = useState("");
  const [caseSaved, setCaseSaved] = useState(false);
  // An editability check can temporarily replace the form. Keep typed fields
  // in the keyed dialog so a refreshed case cannot discard a newer draft.
  // Only the fields the member changed, and what each held when they did, with
  // what a save of this form replaced and stored there since.
  const [caseDraft, setCaseDraft] = useState({});
  const [caseDraftOver, setCaseDraftOver] = useState({});
  // Inputs remain editable during a save; a late response confirms only its draft.
  const caseEditRevision = useRef(0);
  const [noteError, setNoteError] = useState("");
  const noteSequence = useRef(0);
  const awaitingHistory = useRef(new Map());
  const [savedNoteRevision, setSavedNoteRevision] = useState(0);
  const [noteSaved, setNoteSaved] = useState(false);
  const [duplicateNote, setDuplicateNote] = useState(null);
  // A committed note must invalidate history even if the parent projection's
  // follow-up read failed or kept the same item. The keyed dialog scopes this
  // signal (and any late save completion) to its original case.
  const historyRefreshKey = useMemo(() => ({ item: caseSnapshot, savedNoteRevision }), [caseSnapshot, savedNoteRevision]);
  const historyLoaded = useCallback((key) => {
    // A read begun before a later save cannot unlock that later note. Only an
    // authoritative first page, or an explicit repeat, releases the guard.
    for (const [body, revision] of awaitingHistory.current) {
      if (revision <= key.savedNoteRevision) awaitingHistory.current.delete(body);
    }
    setDuplicateNote((body) => awaitingHistory.current.has(body) ? body : null);
  }, []);
  const [fileError, setFileError] = useState("");
  // Three states the old boolean `busy` could not express:
  //   checking — bytes are up, the verdict is not in, nothing is attached yet
  //   rejected — a decision about these bytes; permanent, no retry offered
  //   stale    — the clean verdict aged out; one re-check is the whole fix
  const [phase, setPhase] = useState("");
  const [staleFileId, setStaleFileId] = useState("");
  // When the organization has entered a procedure, the step is a configured
  // key the representative advances through the procedure transition; the
  // member sees its label and cannot type a raw step value over it.
  // A case a steward or coordinator holds, or one an organization procedure
  // governs, is moved by the representative: the member reads its
  // status, step and deadline, and update_my_member_case refuses an edit.
  // The server answers for an assignment the row carries by account only.
  const getMyCaseManaged = caseworkApi?.getMyCaseManaged || null;
  const getMyCaseAssigned = caseworkApi?.getMyCaseAssigned || null;
  const caseEditScope = useMemo(() => ({
    getMyCaseManaged, id: item.id,
    stewardName: item.stewardName, coordinatorName: item.coordinatorName,
  }), [getMyCaseManaged, item.id, item.stewardName, item.coordinatorName]);
  const [caseEditAttempt, setCaseEditAttempt] = useState(0);
  const [caseEditRead, setCaseEditRead] = useState(null);
  useEffect(() => {
    const { getMyCaseManaged: loadManaged, id } = caseEditScope;
    if (!loadManaged) return undefined;
    let live = true;
    void Promise.allSettled([Promise.resolve().then(() => loadManaged(id))]).then(([managed]) => {
      if (!live || !mounted.current) return;
      setCaseEditRead({ scope: caseEditScope, attempt: caseEditAttempt, managed });
    });
    return () => { live = false; };
  }, [caseEditScope, caseEditAttempt]);
  // Who holds the case is wanted only while no name is shown, and it never
  // holds back the answer that opens the member's own edit fields.
  const askAssigned = !item.stewardName && !item.coordinatorName ? getMyCaseAssigned : null;
  const [assignedRead, setAssignedRead] = useState(null);
  useEffect(() => {
    if (!askAssigned) return undefined;
    let live = true;
    void Promise.resolve().then(() => askAssigned(caseEditScope.id))
      .catch(() => { /* swallow-ok: without an answer the case keeps saying that the name is not available */ return null; })
      .then((assigned) => { if (live) setAssignedRead({ scope: caseEditScope, attempt: caseEditAttempt, assigned }); });
    return () => { live = false; };
  }, [askAssigned, caseEditScope, caseEditAttempt]);
  const nobodyAssigned = assignedRead?.scope === caseEditScope && assignedRead.attempt === caseEditAttempt && assignedRead.assigned === false;
  const currentCaseEdit = caseEditRead?.scope === caseEditScope ? caseEditRead : null;
  const editCheckPending = Boolean(getMyCaseManaged && currentCaseEdit?.attempt !== caseEditAttempt);
  const editCheckFailed = currentCaseEdit?.managed.status === "rejected";
  const serverManaged = currentCaseEdit?.managed.value === true;
  // A false result rules out an assignment by account or name. A true
  // result can also mean a configured procedure, so it never proves a name;
  // the case's own row then says whether anybody holds it.
  const assignmentConfirmedEmpty = !editCheckPending && (currentCaseEdit?.managed.value === false || nobodyAssigned);
  const managedByStaff = Boolean(item.stewardName || item.coordinatorName || serverManaged);
  const showFilingWindows = wageClaimDeadlinesEnabled !== false && caseworkApi?.loadCaseFilingWindows
    && (item.retaliationFlagged || matchingFilingRuleKinds(item.type).length > 0);
  // The outcome a coordinator recorded (#7195): the member sees what was
  // decided and its summary, not only the Resolved status. CaseOutcome reads
  // it (#9984).
  const loadCaseOutcome = caseworkApi?.loadCaseOutcome || null;
  const resolved = item.status === "resolved";
  const savedCase = { status: item.status ?? "active", deadline: item.deadlineValue ?? "" };
  const editChanges = () => Object.fromEntries(Object.entries(caseDraft).filter(([name, value]) => value !== savedCase[name]));
  // "own-case:", not "case:": a refused staff desk drops the words of its cases
  // (DESK_FORMS, accessEnd.js), and this page can open under that hat.
  const editKept = useKeptForm(`own-case:${item.id}:edit`, {
    read: () => { const changes = editChanges(); return managedByStaff || caseSaved || !Object.keys(changes).length ? null : { changes, over: caseDraftOver }; },
    restore: ({ changes, over }) => { setCaseDraft(changes); setCaseDraftOver(over); setUsed(true); },
    label: () => t("cases.leave.edit"),
    reset: () => { setCaseDraft({}); setCaseDraftOver({}); },
  });
  // Closing the window asks once, by name, before it drops what was typed.
  // Until then an unused window closes at once, with nothing to check.
  const [used, setUsed] = useState(false);
  const leaveForms = useLeaveForms();
  function askBeforeClose() {
    let closing = true;
    let clear = false;
    // Words on their way are not lost by closing: they are asked about by
    // nobody, and come back if their send is refused.
    const onTheirWay = [...(noteSend.onItsWay() ? ["note"] : []), ...(reportOnItsWay.current?.() ? ["report"] : [])];
    leaveForms(`own-case:${item.id}:`, () => { if (closing) clear = true; else onClose(); }, onTheirWay.map((form) => `own-case:${item.id}:${form}`));
    closing = false;
    return clear;
  }
  const reportOnItsWay = useRef(null);
  const showSafetyDraft = () => { setTab("safety"); setUsed(true); };
  function trackCaseEdit(event) {
    const { name, value } = event.target;
    setUsed(true);
    caseEditRevision.current += 1;
    setCaseSaved(false);
    if (!(name in editChanges())) setCaseDraftOver((over) => ({ ...over, [name]: [savedCase[name]] }));
    setCaseDraft((draft) => ({ ...draft, [name]: value }));
  }
  function clearFileState() {
    setFileError("");
    setPacketAlert("");
    setPhase("");
    setStaleFileId("");
  }
  // A rejection is final, so the surface must not offer a retry that cannot
  // succeed; everything else is an ordinary failure the member may repeat.
  // A MemberApiError message is `${label}: ${driver text}` and never reaches
  // the member; copy the app authored itself (demo vault, etc.) still does.
  function reportFileError(error, { write = false } = {}) {
    if (isStepUpRequired(error)) { setPhase(""); setFileError(t("stepUp.notice")); return; }
    const code = error?.privateFileCode || "";
    if (code === "rejected") { setPhase("rejected"); setFileError(t("uploads.rejected")); return; }
    if (code === "rate-limited") { setPhase(""); setFileError(t("uploads.rateLimited")); return; }
    if (code === "pending-check") { setPhase(""); setFileError(t("uploads.pendingCheck")); return; }
    if (code === "unsupported-format") { setPhase(""); setFileError(t("uploads.unsupportedFormat")); return; }
    setPhase("");
    if (write && isUnconfirmedWrite(error)) { setFileError(t("offline.unconfirmed")); return; }
    setFileError(error instanceof MemberApiError ? t("cases.fileFailed") : (error?.message || t("cases.fileFailed")));
  }
  async function save(event) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault();
      if (busy) return;
      const form = new FormData(event.currentTarget);
      return async (releaseBusyWrite) => {
        setBusy(true);
        setSaveError("");
        const fields = { status: String(form.get("status")), deadline: String(form.get("deadline")) };
        const submittedRevision = caseEditRevision.current;
        setCaseSaved(false);
        try {
          await onUpdate(item.id, fields);
          editKept.forget(({ changes }) => Object.entries(changes).every(([name, value]) => fields[name] === value));
          setCaseDraftOver((over) => Object.fromEntries(Object.entries(over).map(([name, held]) => [name, [...held, savedCase[name], fields[name]]])));
          setCaseSaved(caseEditRevision.current === submittedRevision);
        }
        catch (error) { setSaveError(rpcErrorKeyStrict(error, "toast.saveFailed")); }
        finally { setBusy(false);
          releaseBusyWrite();
        }
      };
    }, event);
  }
  const noteForm = useRef(null);
  const noteSend = useKeptSend(`own-case:${item.id}:note`, {
    read: () => {
      const { update, occurredOn } = noteForm.current?.elements ?? {};
      return update?.value.trim() ? { body: update.value, date: occurredOn.value } : null;
    },
    restore: ({ body, date }) => {
      const { update, occurredOn } = noteForm.current.elements;
      update.value = body;
      occurredOn.value = date;
      setTab("timeline");
      setUsed(true);
    },
    label: () => t("cases.leave.note"),
    reset: () => noteForm.current?.reset(),
    same: (a, b) => a.body === b.body,
    ended: ({ saved, error }, { body }) => {
      // A dropped connection may still have saved the note: the history is
      // read again, so the member sees whether it is there before sending it
      // a second time.
      const lost = !saved && isUnconfirmedWrite(error);
      if (saved || lost) {
        const revision = ++noteSequence.current;
        if (saved && caseworkApi?.loadCaseHistory && caseworkApi.caseNoteWritesAvailable !== false) awaitingHistory.current.set(body.trim(), revision);
        setSavedNoteRevision(revision);
      }
      if (!saved) { setNoteError(lost ? "offline.unconfirmed" : rpcErrorKeyStrict(error, "toast.saveFailed")); return; }
      // Keep a newer draft entered while this note was being saved, and do not
      // show "saved" beside it: only the submitted text was stored.
      const { update } = noteForm.current.elements;
      const unchanged = update.value === body;
      // A fixture can read history while its note writer remains a no-op;
      // the parent owns that preview notice.
      setNoteSaved(unchanged && Boolean(caseworkApi?.loadCaseHistory) && caseworkApi.caseNoteWritesAvailable !== false);
      if (unchanged) noteForm.current.reset();
    },
  });
  const busy = working || noteSend.waiting;
  // A field left alone shows what is saved now. One that was also changed
  // elsewhere, on a phone for example, says so before it is saved. What this
  // form saved itself is not somebody else's change.
  const editClashes = busy ? [] : Object.keys(editChanges()).filter((name) => !caseDraftOver[name]?.includes(savedCase[name]));
  const noteKey = `case-note:${item.id}`;
  useStepUpText(noteKey, () => {
    const { update, occurredOn } = noteForm.current?.elements ?? {};
    return update?.value.trim() ? { body: update.value, date: occurredOn.value } : null;
  }, ({ body, date }) => {
    const { update, occurredOn } = noteForm.current?.elements ?? {};
    if (!update || update.value) return;
    update.value = body;
    occurredOn.value = date;
  });

  async function addUpdate(event) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault();
      if (busy) return;
      const formElement = event.currentTarget;
      const draft = String(new FormData(formElement).get("update") || "");
      const occurredOn = String(new FormData(formElement).get("occurredOn") || "");
      const body = draft.trim();
      if (!body) return;
      return async (releaseBusyWrite) => {
        setNoteError("");
        const repeatConfirmed = event.nativeEvent.submitter?.name === "repeatSavedNote" && duplicateNote === body;
        if (awaitingHistory.current.has(body) && !repeatConfirmed) {
          setDuplicateNote(body);
          setNoteSaved(true);
          releaseBusyWrite();
          return;
        }
        setDuplicateNote(null);
        setNoteSaved(false);
        await noteSend.send({ body: draft, date: occurredOn }, () => duringTypedTextWrite(noteKey, () => onAddUpdate(item.id, body, occurredOn || null),
          { sent: (typed) => typed.body.trim() === body }));
        releaseBusyWrite();
      };
    }, event);
  }
  async function addFile(file, options) {
    clearFileState();
    return onAddFile(item.id, file, options);
  }
  async function openFile(file) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy) return;
      return async (releaseBusyWrite) => {
        setBusy(true);
        clearFileState();
        // Open the tab synchronously on the tap so Safari/iOS keep the transient
        // user-activation window; awaiting the bytes first (the old code) consumes
        // activation and window.open silently opens nothing there.
        // Passing `noopener` can make Safari return null even when it opened the
        // tab. Keep the WindowProxy long enough to navigate it, but sever the
        // opener synchronously before the authenticated read starts.
        const popup = window.open("", "_blank");
        if (!popup) { setFileError(t("uploads.popupBlocked")); setBusy(false); releaseBusyWrite(); return; }
        popup.opener = null;
        try {
          const blob = await onOpenFile(file);
          // withObjectUrl defers the revoke: the tab has not fetched the URL yet
          // when this returns, and revoking in the same turn shows a blank viewer.
          withObjectUrl(blob, (url) => { popup.location = url; });
        } catch (error) {
          popup.close();
          // Storage refusing an otherwise-authorized read means the clean verdict
          // aged out. One re-check fixes it, so offer that instead of a dead end.
          if (error?.privateFileCode === "stale" && onRecheckFile) {
            setStaleFileId(file.id);
            setFileError(t("uploads.stale"));
          } else {
            reportFileError(error);
          }
        } finally { setBusy(false);
          releaseBusyWrite();
        }
      };
    });
  }

  async function recheckFile(file) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy || !onRecheckFile) return;
      return async (releaseBusyWrite) => {
        setBusy(true);
        setPhase("checking");
        setFileError("");
        setPacketAlert("");
        try {
          await onRecheckFile(file);
          setStaleFileId("");
          setPhase("");
        } catch (error) {
          setPhase("");
          setFileError(error?.privateFileCode === "rejected" ? t("uploads.rejected") : t("uploads.recheckFailed"));
          if (error?.privateFileCode === "rejected") setStaleFileId("");
        } finally { setBusy(false);
          releaseBusyWrite();
        }
      };
    });
  }
  async function removeFile(file) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy) return;
      return async (releaseBusyWrite) => {
        setBusy(true);
        clearFileState();
        try {
          await onRemoveFile(item.id, file);
          setArchiveRefresh((count) => count + 1);
        }
        catch (error) { reportFileError(error, { write: true }); }
        finally { setBusy(false);
          releaseBusyWrite();
        }
      };
    });
  }
  const hasExportGroupClock = useGroupTimeZones()?.zones?.released;
  // The Evidence tab keeps the error. When that tab is hidden, the same words
  // are also announced above the tabs, where the member is.
  function reportPacketFailure(message) {
    setFileError(message);
    setPacketAlert(shownTab.current === "evidence" ? "" : message);
  }
  async function exportPacket() {
    // The dialog key binds this mount to the selected case and session. The
    // shell guard catches local changes before React can remount it.
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (busy || !mounted.current || !isScopeCurrent()) return;
      return async (releaseBusyWrite) => {
        const controller = new AbortController();
        exportController.current = controller;
        setExporting(true);
        const exportCurrent = () => mounted.current && !controller.signal.aborted && isScopeCurrent();
        setBusy(true);
        clearFileState();
        // Only the attachment name is shown; the underlying error text is not.
        let failedFile = "";
        try {
          // Read each attachment through the same authenticated download the open
          // button uses. A stale verdict is reported per file and never re-checked
          // automatically: one export over a large case would otherwise spend the
          // member's whole hourly inspection allowance in a single click.
          // The case details travel with the packet (REQ-UG-STEWARD-CASEWORK-GAPS-20261030).
          // A real read failure fails the export rather than dropping them.
          const details = loadCaseDetails ? await loadCaseDetails(item.id) : null;
          if (!exportCurrent()) return;
          // The member's copy carries the recorded outcome. A refused outcome shows nothing on the case
          // either; any other failed read fails the export.
          const outcome = resolved && loadCaseOutcome ? await loadCaseOutcome(item.id).catch((error) => {
            if (error?.code === "42501") return null;
            throw error;
          }) : null;
          if (!exportCurrent()) return;
          const packet = await buildCasePacket({ ...item, outcome }, async (file) => {
            if (!exportCurrent()) throw new Error("Case export scope changed");
            try {
              const blob = await onOpenFile(file);
              return await blob.arrayBuffer();
            } catch (error) {
              failedFile = file.filename;
              throw error;
            }
          }, details, { lang, timeZone: hasExportGroupClock ? timeZone : undefined, madeBy, t });
          if (!exportCurrent()) return;
          // Another tab can switch chapters before this tab sees the change.
          if (verifyExportScope) {
            let current;
            try { current = await verifyExportScope(); }
            catch {
              if (exportCurrent()) reportPacketFailure(t("cases.packetScopeUnavailable"));
              return;
            }
            if (!exportCurrent()) return;
            if (!current) {
              reportPacketFailure(t("cases.packetScopeChanged"));
              return;
            }
          }
          const blob = new Blob([packet], { type: "application/zip" });
          const anchor = document.createElement("a");
          const url = URL.createObjectURL(blob);
          try {
            anchor.href = url;
            anchor.download = `${(publicCaseReference(item) || "grievance").replace(/[^a-zA-Z0-9_-]/g, "-")}-packet.zip`;
            if (!exportCurrent()) return;
            // Another tab can replace the persisted sign-in while membership
            // is being checked. Read it here without yielding before delivery.
            if (readExportSignIn) {
              const sameSignIn = readExportSignIn();
              if (sameSignIn !== true) {
                reportPacketFailure(t(sameSignIn === false ? "cases.packetScopeChanged" : "cases.packetScopeUnavailable"));
                return;
              }
            }
            anchor.click();
          } finally {
            URL.revokeObjectURL(url);
          }
        } catch (error) {
          if (!exportCurrent()) return;
          reportPacketFailure(error instanceof CasePacketSizeError ? t("cases.packetTooLarge", { limit: CASE_PACKET_LIMIT_MIB })
            : failedFile && isStepUpRequired(error) ? t("stepUp.notice")
            : failedFile ? t("cases.packetFileFailed", { name: failedFile }) : t("cases.packetFailed"));
        }
        finally {
          if (exportController.current === controller) exportController.current = null;
          if (mounted.current) {
            setExporting(false);
            setBusy(false);
          }
          releaseBusyWrite();
        }
      };
    });
  }
  function cancelPacketExport() {
    exportController.current?.abort();
  }
  // Every panel stays mounted and only the chosen one is shown, so a note or
  // report being typed, a chosen file and a running upload survive a switch.
  // The dialog's key retires them with the case, chapter and sign-in.
  const safetyAvailable = Boolean(caseworkApi?.loadRetaliationReports);
  const tabs = safetyAvailable ? CASE_TABS : CASE_TABS.filter(([key]) => key !== "safety");
  const tab = tabs.some(([key]) => key === chosenTab) ? chosenTab : "status";
  useLayoutEffect(() => { shownTab.current = tab; }, [tab]);
  // A removed Safety tab or panel takes its focus with it: hand it to Status.
  useLayoutEffect(() => {
    if (safetyAvailable || !safetyHeldFocus.current) return;
    safetyHeldFocus.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) statusTab.current?.focus();
  }, [safetyAvailable]);
  // Only focus moving to another control clears the mark: a browser may or
  // may not send a blur, with no next target, for a control it removes.
  const trackSafetyFocus = {
    onFocus: () => { safetyHeldFocus.current = true; },
    onBlur: (event) => { if (event.relatedTarget) safetyHeldFocus.current = false; },
  };
  function chooseTab(key) {
    setTab(key);
    if (key === "evidence") setPacketAlert("");
  }
  // The ids end in the part's name. An id that began with the word tab and a
  // hyphen would tie every member case rule to the Kit's tab motion classes
  // when the route sheets are split (scripts/lib/route-styles.mjs).
  const tabPanel = (key) => ({
    id: `${tabsId}-${key}-panel`, role: "tabpanel", "aria-labelledby": `${tabsId}-${key}-tab`,
    hidden: tab !== key, className: "mcases-tabs__panel", ...(key === "safety" ? trackSafetyFocus : null),
  });
  // Arrow keys, Home and End move focus; Enter or Space selects (Kit tab switcher).
  function moveTabFocus(event) {
    const buttons = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : offset ? (buttons.indexOf(event.target) + offset + buttons.length) % buttons.length : -1;
    if (index < 0) return;
    event.preventDefault();
    buttons[index].focus();
  }
  // The case type rides the detail copy line: the redesigned cards drop the
  // old type pill, and this dialog is where the field stays reachable.
  return <Dialog eyebrow={item.reference} title={item.title} beforeClose={used ? askBeforeClose : exporting ? cancelPacketExport : undefined} closeBlocked={false} onClose={onClose} wide>
    {item.status === "active" && <CaseNextSummary item={item} caseSnapshot={caseSnapshot} hasSteward={caseworkApi?.getMyCaseHasSteward ?? null} readReaders={caseworkApi?.getMyCaseReaders ?? null} onMessages={onMessages} onMessageOfficer={onMessageOfficer} today={today} assignmentConfirmedEmpty={assignmentConfirmedEmpty} stepDeadlinesUnavailable={stepDeadlinesUnavailable} retrySnapshot={retrySnapshot} />}
    <p className="case-detail-copy">{caseTypeLabel(item.type, t)}</p>
    <div className="mcases-access">
      <p className="mcases-access__summary">{t("mcases.accessOneLine")}</p>
      <details className="mcases-access__details">
        <summary>{t("mcases.accessDetails")}</summary>
        <p>{t("mcases.caseAccess")}</p>
        <p>{t("mcases.accessSummary")}</p>
        <p>{t("caseNotes.memberDocumentsHelp")}</p>
      </details>
    </div>
    {packetAlert && tab !== "evidence" && <p className="case-files__error mcases-packet-alert" role="alert">{t("mcases.packetAlert", { reason: packetAlert })}</p>}
    <div className="mcases-tabs" role="tablist" aria-label={t("mcases.tabsLabel")} onKeyDown={moveTabFocus}>
      {tabs.map(([key, label]) => <button key={key} type="button" role="tab" className="mcases-tabs__tab" id={`${tabsId}-${key}-tab`}
        ref={key === "status" ? statusTab : undefined} {...(key === "safety" ? trackSafetyFocus : null)}
        aria-controls={`${tabsId}-${key}-panel`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => chooseTab(key)}>{t(label)}</button>)}
    </div>
    <div {...tabPanel("status")}>
      {automationLink}
      <CaseDetailsSummary caseId={item.id} loadDetails={loadCaseDetails} />
      {assigneeLine(item, t) && <p className="case-assignees">{assigneeLine(item, t)}</p>}
      <CaseOutcome item={item} loadCaseOutcome={loadCaseOutcome} timeZone={timeZone} />
      {(managedByStaff || editCheckPending || editCheckFailed) ? <div className="stack-form case-managed-fields"><p className="case-step-managed"><span>{t("cases.status")}</span><br /><strong>{resolved ? t("cases.statusResolved") : t("cases.statusActive")}</strong></p><p className="case-step-managed"><span>{t("cases.deadlineField")}</span><br /><strong>{item.deadlineValue ? item.deadline : t(resolved ? "mcases.noDeadlineClosed" : "mcases.noDeadline")}</strong></p><CaseEditReadStatus managed={managedByStaff} failed={editCheckFailed} pending={editCheckPending} onRetry={() => setCaseEditAttempt((attempt) => attempt + 1)} /></div> : <form className="stack-form stack-form--grid" onSubmit={save}><label>{t("cases.status")}<select name="status" value={caseDraft.status ?? item.status ?? "active"} onChange={trackCaseEdit}><option value="active">{t("cases.statusActive")}</option><option value="resolved">{t("cases.statusResolved")}</option></select></label><label>{t("cases.deadlineField")}<input name="deadline" type="date" value={caseDraft.deadline ?? item.deadlineValue ?? ""} onChange={trackCaseEdit} /></label><KeptClashes className="case-files__error" kept={{ clashes: editClashes, stored: savedCase }} label={(name) => t({ status: "cases.status", deadline: "cases.deadlineField" }[name])}
        show={(name, value) => (name === "status" ? t(value === "resolved" ? "cases.statusResolved" : "cases.statusActive") : name === "deadline" && value ? item.deadline ?? value : value)} />{saveError && <p className="case-files__error" role="alert">{rpcErrorTextAtRender(t, saveError)}</p>}<BusyButton className="dialog-primary" pending={busy}>{busy ? t("cases.saving") : caseSaved ? t("cases.saved") : t("cases.saveCase")}</BusyButton>{caseSaved && <SpokenMessage>{t("cases.saveConfirmed")}</SpokenMessage>}</form>}
      {shutOffAndLegalThreatEnabled === true && isShutOffOrLegalThreatCaseType(item.type) && <ShutOffResponseSteps onMessages={onMessages} />}
      {showFilingWindows && <WageClaimDeadlinesPanel caseId={item.id} caseType={item.type} retaliationFlagged={item.retaliationFlagged} api={caseworkApi} featureEnabled={wageClaimDeadlinesEnabled} />}
      {onOpenWhereToFile && <div className="case-where-to-file"><button type="button" className="dialog-secondary" onClick={onOpenWhereToFile}>{t("whereToFile.openFromCase")}</button></div>}
      {caseHelp && <CompassCaseHelp caseId={item.id} ask={caseHelp.ask} includesNarrative={caseHelp.includesNarrative} onAddNote={caseHelp.addNote || null} />}
    </div>
    <div {...tabPanel("timeline")}>
      {caseworkApi?.loadCaseHistory ? <CaseHistoryTimeline caseId={item.id} api={caseworkApi} memberOnly scopeKey={scopeKey} refreshKey={historyRefreshKey} onFirstPageLoaded={historyLoaded} timeZone={timeZone} /> : <section className="case-timeline"><h3>{t("cases.caseNotes")}</h3>{item.updates.length ? item.updates.map((update) => { const timestamp = formatHistoryTimestamp(update.created_at, lang, timeZone); return <article key={update.id}><p>{update.body}</p><time dateTime={timestamp?.dateTime}>{timestamp?.text || t("operations.audit.timeUnavailable")}</time></article>; }) : <p>{t("cases.noNotes")}</p>}</section>}
      <div className="mcases-access"><p className="mcases-access__summary" id={`${tabsId}-note-access`}>{t("mcases.noteOneLine")}</p>
        <details className="mcases-access__details"><summary>{t("caseNotes.noteReadersDetails")}</summary><p>{t("mcases.noteAccess")}</p></details></div>
      <form ref={noteForm} className="thread-composer" onSubmit={addUpdate}><textarea onChange={() => { setUsed(true); setDuplicateNote(null); setNoteSaved(false); }} name="update" placeholder={t("caseNotes.memberNotePlaceholder")} aria-describedby={`${tabsId}-note-access`} required /><label className="case-note-date">{t("caseNotes.dateLabel")}<input type="date" name="occurredOn" defaultValue={todayIso()} max={todayIso()} /></label>{noteError && <p className="case-files__error" role="alert">{rpcErrorTextAtRender(t, noteError)}</p>}<BusyButton className="dialog-primary" pending={busy}>{t("cases.addNote")}</BusyButton>{noteSaved && <SpokenMessage>{t("toast.caseNoteSaved")}</SpokenMessage>}{duplicateNote && <><p role="alert">{t("cases.noteAlreadySaved")}</p><BusyButton className="dialog-secondary" type="submit" name="repeatSavedNote" pending={busy}>{t("cases.addNoteAgain")}</BusyButton></>}</form>
    </div>
    <div {...tabPanel("evidence")}>
      <section className="case-files" aria-labelledby={`case-files-${item.id}`}><div className="case-files__head"><div><h3 id={`case-files-${item.id}`}>{t("cases.documents")}</h3><p>{t("cases.packetLimit", { limit: CASE_PACKET_LIMIT_MIB })}</p></div><BusyButton type="button" className="dialog-secondary" pending={busy} onClick={exportPacket}>{t("cases.exportPacket")}</BusyButton></div>{onAddFile && <EvidenceUpload scopeKey={item.id} label={t("cases.addDocument")} disabled={busy} onBusyChange={setBusy} onUpload={addFile} showUnconfirmedWrite />}{phase === "checking" && <p className="case-files__checking" role="status" aria-live="polite">{t("uploads.checking")}</p>}{fileError && <p className="case-files__error" role="alert">{fileError}</p>}{(item.files || []).length ? <ul className="case-files__list">{item.files.map((file) => <li key={file.id}><span><b>{file.filename}</b><small>{Math.ceil(file.sizeBytes / 1024)} KB</small></span><span className="case-files__actions"><BusyButton type="button" pending={busy} aria-label={`${t("cases.openDocument")}: ${file.filename}`} onClick={() => openFile(file)}>{t("cases.openDocument")}</BusyButton>{staleFileId === file.id && onRecheckFile && <BusyButton type="button" pending={busy} aria-label={`${busy ? t("uploads.rechecking") : t("uploads.recheck")}: ${file.filename}`} onClick={() => recheckFile(file)}>{busy ? t("uploads.rechecking") : t("uploads.recheck")}</BusyButton>}<BusyButton type="button" pending={busy} aria-label={`${t("cases.removeDocument")}: ${file.filename}`} onClick={() => removeFile(file)}>{t("cases.removeDocument")}</BusyButton></span></li>)}</ul> : <p className="case-files__empty">{t("cases.noDocuments")}</p>}{onListArchivedFiles && onRestoreFile && <ArchivedFilesPanel key={`archived-files-${item.id}`} disabled={busy} refreshKey={archiveRefresh} onLoad={(cursor) => onListArchivedFiles(item.id, cursor)} onRestore={(file) => onRestoreFile(item.id, file)} />}</section>
      {payProofClient && item.id && payProofLogEnabled(organizationConfiguration) && <CaseAttachedPayProofPanel client={payProofClient} caseId={item.id} organizationConfiguration={organizationConfiguration} />}
    </div>
    {safetyAvailable && <div {...tabPanel("safety")}>
      <RetaliationPanel caseId={item.id} chapterId={item.chapterId || chapterId || null} caseTimeZone={item.timeZone || null} api={caseworkApi} onNotice={onNotice} isScopeCurrent={isScopeCurrent} onTyped={() => setUsed(true)} onDraftBack={showSafetyDraft} onItsWay={reportOnItsWay} guide={retaliationGuide} />
    </div>}
  </Dialog>;
}

// The member's words for a recorded outcome live in ./lib/i18n/caseOutcome.js.
// Only a resolved case shows it (reopening keeps the earlier outcome row), and
// every refreshed projection of the case re-reads it, so a correction that
// keeps the case resolved still reaches an open dialog (#7195).
// BUG-UG-MEMBER-CASE-OUTCOME-VANISHES-ON-A-FAILED-READ-20261125 (#9984,
// from #9465): a failed read is not "no outcome recorded". A refusal for role
// or scope (42501) still shows nothing; any other failure says the outcome
// could not be loaded, or, after a refresh, that the one shown may be out of
// date. "No outcome to show yet" is said only after a retry the server
// answered with no row; it never claims that nothing was recorded, since a
// row the reader may not see also reads as none. The retry lock and pending state belong to one case scope; focus
// moves to the heading only when Try again still held it; and while a retry
// runs a loading line replaces the alert, so a second failure is announced.
const NO_OUTCOME = Object.freeze({ caseId: null, outcome: null, failed: false, retried: false });

function CaseOutcome({ item, loadCaseOutcome, timeZone }) {
  const { lang } = useLang();
  const caseId = item.id;
  const resolved = item.status === "resolved";
  const [state, setState] = useState(NO_OUTCOME);
  const [retrying, setRetrying] = useState(false);
  const scopeRef = useRef(null);
  const retryRef = useRef(null);
  const headingRef = useRef(null);
  const focusHeadingRef = useRef(false);
  useEffect(() => {
    if (!focusHeadingRef.current) return;
    focusHeadingRef.current = false;
    // #9984: only when no other control took focus since the check.
    const active = globalThis.document?.activeElement;
    if (!active || active === globalThis.document.body || active === retryRef.current) headingRef.current?.focus();
  });
  useEffect(() => {
    let live = true;
    setRetrying(false);
    // A refreshed projection of the same resolved case keeps what is shown
    // until its read lands. Without a loader, or on a case that is not
    // resolved, nothing is kept: the section shows nothing, as before.
    setState((current) => (resolved && loadCaseOutcome && current.caseId === caseId ? current : NO_OUTCOME));
    if (!loadCaseOutcome || !resolved) return undefined;
    let latest = 0;
    const load = (retried = false) => {
      const mine = ++latest;
      return Promise.resolve().then(() => loadCaseOutcome(caseId)).then((result) => {
        if (!live || mine !== latest) return;
        // Checked before the commit that removes Try again.
        if (retried && retryRef.current && retryRef.current === globalThis.document?.activeElement) focusHeadingRef.current = true;
        setState({ caseId, outcome: result || null, failed: false, retried });
      }, (error) => {
        if (!live || mine !== latest) return;
        setState((current) => (error?.code === "42501" ? NO_OUTCOME : { ...(current.caseId === caseId ? current : NO_OUTCOME), caseId, failed: true }));
      });
    };
    const scope = { load, locks: { current: new Set() }, isLive: () => live };
    scopeRef.current = scope;
    load();
    return () => { live = false; if (scopeRef.current === scope) scopeRef.current = null; };
  }, [loadCaseOutcome, item, caseId, resolved]);
  function retry() {
    const scope = scopeRef.current;
    if (!scope) return undefined;
    return runBusyWrite(scope.locks, "retrying", async (releaseBusyWrite) => {
      setRetrying(true);
      try { await scope.load(true); } finally {
        if (scope.isLive()) setRetrying(false);
        releaseBusyWrite();
      }
    });
  }
  const shown = resolved && loadCaseOutcome && state.caseId === caseId ? state : NO_OUTCOME;
  const { outcome, failed, retried } = shown;
  if (!outcome && !failed && !retried) return null;
  const recorded = outcome ? formatGroupMoment(outcome.updatedAt || outcome.recordedAt, lang, timeZone) : "";
  return <section className="case-outcome" aria-labelledby={`case-outcome-${caseId}`}>
    <h3 id={`case-outcome-${caseId}`} ref={headingRef} tabIndex={-1}>{caseOutcomeT(lang, "caseOutcome.title")}</h3>
    {outcome && <><p><strong>{caseOutcomeT(lang, caseOutcomeLabelKey(outcome.outcome))}</strong>{recorded && <small>{" · "}{caseOutcomeT(lang, "caseOutcome.recordedOn", { date: recorded })}</small>}</p><p>{outcome.summary}</p></>}
    {failed && <>
      {retrying
        ? <p key="loading" role="status">{caseOutcomeT(lang, "caseOutcome.loading")}</p>
        : <p key="failed" role="alert">{caseOutcomeT(lang, outcome ? "caseOutcome.staleError" : "caseOutcome.loadError")}</p>}
      <BusyButton ref={retryRef} type="button" pending={retrying} onClick={() => void retry()}>{caseOutcomeT(lang, "caseOutcome.retry")}</BusyButton>
    </>}
    {!failed && !outcome && <SpokenMessage>{caseOutcomeT(lang, "caseOutcome.none")}</SpokenMessage>}
  </section>;
}

const retaliationStatusKeys = {
  submitted: "cases.retaliation.status.submitted",
  in_review: "cases.retaliation.status.inReview",
  withdrawn: "cases.retaliation.status.withdrawn",
  closed: "cases.retaliation.status.closed",
};

function retaliationStatusLabel(status, t) {
  return Object.hasOwn(retaliationStatusKeys, status) ? t(retaliationStatusKeys[status]) : status;
}

const REPORT_FIELDS = ["managementPerson", "incidentAt", "protectedActivity", "adverseAction", "requestedSupport"];

function RetaliationPanel({ caseId, chapterId = null, caseTimeZone = null, api, onNotice, onTyped = () => {}, onDraftBack = () => {}, onItsWay = null, isScopeCurrent = () => true, guide = null }) {
  const busyWriteRef = useRef(new Set());
  const { t, lang } = useLang();
  const groupClock = useGroupTimeZones();
  const chapterZone = resolveCaseworkChapterZone(groupClock, chapterId, caseTimeZone);
  const chapterZoneHelp = zonedFieldHelp(chapterZone, lang, t);
  const incidentZoneId = useId();
  // A refused write shows its alert inside the form that was used, directly
  // above that form's button, because a long case dialog scrolls and an alert
  // at the top of the panel sits outside the visible area (A11Y-UNIONGROUND-
  // SHOW-REFUSED-RETALIATION-REPORT-S-ERROR-NEXT-SUBMIT-20261013). The message
  // is a catalogue key translated at render; the source is "submit" or the
  // withdrawn report's id.
  const [writeError, setWriteError] = useState({ message: "", source: "" });
  const [writeStatus, setWriteStatus] = useState("");
  const [state, setState] = useState({ loading: true, error: false, rows: [] });
  const [working, setBusy] = useState(false);
  const load = async () => {
    setState((current) => ({ ...current, loading: true, error: false }));
    try { setState({ loading: false, error: false, rows: await api.loadRetaliationReports(caseId) }); }
    catch { setState({ loading: false, error: true, rows: [] }); }
  };
  useEffect(() => { void load(); }, [caseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const reportForm = useRef(null);
  // One key per report, kept with its words: a report sent again after a lost
  // answer is the same report to the server, however long that took.
  const reportKeys = useRef(null);
  reportKeys.current ??= createOperationKeys(undefined, { maxAgeMs: Infinity });
  // The reason typed for a withdrawal, by report.
  const [reasons, setReasons] = useState({});
  const reportFields = () => Object.fromEntries(REPORT_FIELDS.map((name) => [name, reportForm.current?.elements.namedItem(name)?.value ?? ""]));
  const reportFailure = (error) => (isUnconfirmedWrite(error) ? "offline.unconfirmed" : rpcErrorKeyStrict(error, "cases.retaliation.failed"));
  const reportSend = useKeptSend(`own-case:${caseId}:report`, {
    read: () => {
      const fields = reportFields();
      return Object.values(fields).some((value) => value.trim()) ? { fields, keys: reportKeys.current } : null;
    },
    restore: (kept) => {
      onDraftBack();
      reportKeys.current = kept.keys;
      for (const name of REPORT_FIELDS) reportForm.current.elements.namedItem(name).value = kept.fields[name];
    },
    label: () => t("cases.leave.report"),
    reset: () => { reportForm.current?.reset(); },
    same: (a, b) => REPORT_FIELDS.every((name) => a.fields[name] === b.fields[name]),
    ended: async ({ saved, error }, { fields }) => {
      if (saved) {
        const now = reportFields();
        if (REPORT_FIELDS.every((name) => now[name] === fields[name])) reportForm.current.reset();
        await load();
        setWriteStatus(t("cases.retaliation.saved"));
        return;
      }
      setWriteError({ message: reportFailure(error), source: "submit" });
    },
  });
  const withdrawalKept = useKeptForm(`own-case:${caseId}:withdrawal`, {
    read: () => {
      // A reason for a report that can no longer be withdrawn is not waiting.
      const waiting = Object.fromEntries(Object.entries(reasons).filter(([id, reason]) => reason.trim()
        && (state.loading || state.error || state.rows.some((row) => row.id === id && row.status === "submitted"))));
      return Object.keys(waiting).length ? waiting : null;
    },
    restore: (kept) => { setReasons(kept); onDraftBack(); },
    label: () => t("cases.leave.withdrawal"),
    reset: () => setReasons({}),
  });
  useLayoutEffect(() => { if (onItsWay) onItsWay.current = reportSend.onItsWay; }, [onItsWay, reportSend.onItsWay]);
  const busy = working || reportSend.waiting;
  const reportKey = `case-retaliation:${caseId}`;
  useStepUpText(reportKey, () => {
    const typed = reportForm.current ? Object.fromEntries(new FormData(reportForm.current)) : {};
    return [typed.protectedActivity, typed.adverseAction, typed.requestedSupport].some((text) => text?.trim()) ? typed : null;
  }, (typed) => {
    for (const [name, value] of Object.entries(typed)) {
      const field = reportForm.current?.elements.namedItem(name);
      if (field && !field.value) field.value = value;
    }
  });
  async function submit(event) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault(); if (busy) return;
      setWriteError({ message: "", source: "" });
      return async (releaseBusyWrite) => { setWriteStatus("");
      const values = new FormData(event.currentTarget);
      const parsedIncident = parseChapterDateTimeInput(values.get("incidentAt"), chapterZone, { required: true, groupClock });
      if (!parsedIncident.ok) {
        setWriteError({ message: parsedIncident.errorKey, source: "submit" });
        if (isScopeCurrent()) onNotice(t(parsedIncident.errorKey));
        releaseBusyWrite();
        return;
      }
      await reportSend.send({ fields: reportFields() }, async () => {
        // Told from here, also when the member has left the case: nobody may
        // believe that a report was filed when it was not. Never to the next
        // person, organization or chapter.
        const tell = (message) => { if (isScopeCurrent()) onNotice(t(message)); };
        try {
          const report = { incidentAt: parsedIncident.iso, managementPerson: String(values.get("managementPerson")), protectedActivity: String(values.get("protectedActivity")), adverseAction: String(values.get("adverseAction")), requestedSupport: String(values.get("requestedSupport") || "") };
          const intent = operationIntent("casework_submit_retaliation_report", { caseId, ...report });
          await duringTypedTextWrite(reportKey, () => withOperationKey(reportKeys.current, intent,
            (idempotencyKey) => api.submitRetaliationReport({ caseId, ...report, idempotencyKey })),
          { sent: (typed) => ["protectedActivity", "adverseAction", "requestedSupport"].every((name) => (typed[name] ?? "") === report[name]) });
        } catch (error) { tell(reportFailure(error)); throw error; }
        tell("cases.retaliation.saved");
      });
      releaseBusyWrite(); };
    }, event);
  }
  async function withdraw(event, reportId) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault(); if (busy) return;
      setWriteError({ message: "", source: "" });
      return async (releaseBusyWrite) => { setWriteStatus("");
      setBusy(true); const form = event.currentTarget;
      try { const reason = String(new FormData(form).get("reason"));
        await api.withdrawRetaliationReport(reportId, reason);
        // Also when the member has left the case; reasons for other reports stay.
        withdrawalKept.forget((kept) => Object.keys(kept).length === 1 && kept[reportId] === reason);
        setReasons(({ [reportId]: _sent, ...rest }) => rest);
        await load(); setWriteStatus(t("cases.retaliation.withdrawn")); onNotice(t("cases.retaliation.withdrawn")); }
      catch (error) {
        const message = rpcErrorKeyStrict(error, "cases.retaliation.failed");
        setWriteError({ message, source: reportId }); onNotice(t(message));
      } finally { setBusy(false);
        releaseBusyWrite();
      }
          };
    }, event);
  }
  return <section className="case-files" onChange={onTyped} aria-labelledby={`retaliation-${caseId}`}><div className="case-files__head"><div><h3 id={`retaliation-${caseId}`}>{t("cases.retaliation.title")}</h3><p>{t("cases.retaliation.help")}</p></div></div><RetaliationGuideWords guide={guide} className="mcases-access__details" />{/* One line: of two that arrive together Orca says one, and "unavailable" alone sounds as if the report was not sent. */}<SpokenMessage>{[writeStatus, state.error && t("cases.retaliation.unavailable")].filter(Boolean).join(" ")}</SpokenMessage>{state.loading ? <p>{t("cases.retaliation.loading")}</p> : state.error ? null : state.rows.length === 0 ? <p>{t("cases.retaliation.none")}</p> : state.rows.map((row) => <article className="thread-message" key={row.id}><p><strong>{row.management_person}</strong> · {t("cases.retaliation.status")}: {retaliationStatusLabel(row.status, t)}</p><p>{row.adverse_action}</p>{row.status === "submitted" && <form className="stack-form" onSubmit={(event) => withdraw(event, row.id)}><label>{t("cases.retaliation.reason")}<input name="reason" minLength={3} maxLength={1000} required value={reasons[row.id] ?? ""} onChange={(event) => { const { value } = event.target; setReasons((current) => ({ ...current, [row.id]: value })); }} /></label>{writeError.message && writeError.source === row.id && <p className="case-files__error" role="alert">{rpcErrorTextAtRender(t, writeError.message)}</p>}<BusyButton className="dialog-secondary" pending={busy}>{t("cases.retaliation.withdraw")}</BusyButton></form>}</article>)}<form ref={reportForm} className="stack-form" onSubmit={submit}><label>{t("cases.retaliation.person")}<input name="managementPerson" minLength={2} maxLength={200} required /></label><div className="cwk-zoned-field"><label>{t("cases.retaliation.incident")}<input name="incidentAt" type="datetime-local" required aria-describedby={chapterZoneHelp ? incidentZoneId : undefined} /></label>{chapterZoneHelp && <small id={incidentZoneId}>{chapterZoneHelp}</small>}</div><label>{t("cases.retaliation.activity")}<textarea name="protectedActivity" minLength={8} maxLength={4000} required /></label><label>{t("cases.retaliation.action")}<textarea name="adverseAction" minLength={8} maxLength={4000} required /></label><label>{t("cases.retaliation.support")}<textarea name="requestedSupport" maxLength={2000} /></label>{writeError.message && writeError.source === "submit" && <p className="case-files__error" role="alert">{rpcErrorTextAtRender(t, writeError.message)}</p>}<BusyButton className="dialog-primary" pending={busy}>{t("cases.retaliation.submit")}</BusyButton></form></section>;
}

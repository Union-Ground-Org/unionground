import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { keptSave } from "../../lib/keptSend.js";
import { createOperationKeys, operationIntent } from "../../lib/operationKey.js";
import { shutOffRetaliationIncidentIso, validateShutOffRetaliationFields } from "../../lib/shutOffLegalThreat.js";
import { ShutOffReportFields } from "./CaseDetailsFields.jsx";
import { caseTypeChoices, caseTypeLabel, isShutOffOrLegalThreatCaseType } from "../../lib/caseTypes.js";
import {
  EVIDENCE_UPLOAD_ACCEPT, EVIDENCE_UPLOAD_MAX_BYTES, evidenceUploadText, renameUploadFile,
  splitUploadName, uploadErrorIsPermanent, uploadErrorToken, validatePreparedUpload,
} from "../../lib/evidenceUpload.js";
import { normalizeUploadFile } from "../../lib/heicNormalization.js";
import { useEvidenceUploadPractice } from "../../lib/evidenceUploadPractice.js";
import { uploadPracticeErrorKey, UPLOAD_PRACTICE_NOTICE_KEY } from "../../lib/attachmentPracticeHint.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { isConfirmedRefusal, isUnconfirmedWrite } from "../../lib/outbox.js";
import { rpcErrorKeyStrict, rpcErrorTextAtRender } from "../../lib/rpcErrorText.js";
import { isStepUpRequired } from "../../lib/sessionRestriction.js";
import { addDays, zoneDay } from "../../lib/zoneTime.js";
import { useZoneCalendarDay } from "../../lib/useZoneCalendarDay.js";
import { CaseTextLimit } from "./CaseTextLimit.jsx";
import { CaseReaderNotice } from "../caseReaders/CaseReaderNotice.jsx";
import { RetaliationGuideWords } from "../../components/RetaliationGuideWords.jsx";
import "../../lib/i18n/features/caseIntakeStrings.js";
import "../../lib/i18n/features/caseNotesStrings.js";
import "./member-case-wizard.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const STEPS = ["facts", "contract", "remedy", "review"];
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 10000;
const REMEDY_MAX = 2000;
const INCIDENT_LOOKBACK_DAYS = 3650;
const CASE_UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const EMPTY_DRAFT = { title: "", description: "", incidentDate: "", caseType: "", filingStatus: "", deadline: "", remedySought: "" };
export const EMPTY_MEMBER_CASE_WIZARD = {
  step: 0, draft: EMPTY_DRAFT, files: [], fileIssues: [], error: null,
  unconfirmed: false, openedAt: null, receipt: null, receiptVerified: false, openFailed: false, filing: null, refused: false,
};
// Every refusal of the day it happened: each one marks the field, on whichever step shows it.
const DAY_ERRORS = ["caseIntake.shutOffDayRequired", "caseIntake.shutOffDayPast", "caseIntake.shutOffDayNotYet", "caseIntake.shutOffDayRange", "caseIntake.wizard.incidentError"];
const SENDING = ["uploading", "checking", "confirming"];
const blank = (values) => !Object.values(values ?? {}).some((value) => String(value ?? "").trim());

// What leaving would lose: words, chosen files, a filing whose answer is not
// known, or files and a report that a created case still waits for.
export function memberCaseUnsaved({ draft, files, report, unconfirmed, receipt, filing }) {
  if (receipt) return Boolean(receipt.pendingReport) || files.some(({ phase, issue, stopped }) => stopped || phase === "staged" || SENDING.includes(phase)
    || (phase === "failed" && issue !== "unconfirmed" && !uploadErrorIsPermanent(issue)));
  return Boolean(filing) || unconfirmed || files.length > 0 || !blank(draft) || !blank(report);
}

// A draft left by a page change, as it comes back. Leaving stops the uploads
// that were running: such a file may or may not have arrived, so it is not
// sent again from here, and the draft stays until the member has seen which
// one. Files still waiting go on after a new case check.
export function returnedMemberCase(state) {
  if (!state.receipt) return state;
  const files = state.files.map((entry) => SENDING.includes(entry.phase)
    ? { ...entry, phase: "failed", issue: "unconfirmed", retryUpload: null, stopped: true } : entry);
  const waiting = state.receipt.pendingReport || files.some(({ phase }) => phase === "staged");
  if (!waiting && state.receiptVerified) return { ...state, files };
  return { ...state, files, receiptVerified: false, error: state.error ?? "caseIntake.wizard.caseScopeUnavailable" };
}
const FILING_LABEL = { informal: "caseIntake.filingInformal", filed: "caseIntake.filingFiled" };
const FILE_PHASE = {
  uploading: "evidenceUpload.stage.uploading",
  checking: "evidenceUpload.stage.checking",
  confirming: "evidenceUpload.stage.confirming",
  done: "evidenceUpload.stage.done",
};

// The result page names each stopped file: once shown, it is told.
export function seenMemberCase(state) {
  return state.receiptVerified && state.files.some(({ stopped }) => stopped)
    ? { ...state, files: state.files.map((entry) => ({ ...entry, stopped: false })) } : state;
}

function ReviewGroup({ title, edit, onEdit, busy, entries, children }) {
  return <section className="member-case-wizard__review">
    <div className="member-case-wizard__actions">
      <h4>{title}</h4>
      <BusyButton type="button" className="dialog-secondary" pending={busy} aria-label={`${edit}: ${title}`} onClick={onEdit}>{edit}</BusyButton>
    </div>
    <dl>{entries.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {children}
  </section>;
}

export function MemberCaseWizard({ chapterTimeZone, expectedChapterId, isScopeCurrent = () => true,
  verifyChapter, verifyCreatedCase, caseworkApi, readerSnapshot, onCreate, onAddCaseFile, onOpenCase, onCheckCases, onMessages = null, onMessageOfficer = null,
  onBusyChange = () => {}, onFiling = () => {}, onNotSent = () => {}, caseInList = false, createBlockedReason, draftState, setDraftState, retaliationGuide = null }) {
  const { t, lang, caseTypes, caseTypesUnavailable, shutOffAndLegalThreatEnabled = false } = useLang();
  const practice = useEvidenceUploadPractice();
  const readReaders = caseworkApi?.getMyCaseReaders ?? null;
  const id = useId();
  const heading = useRef(null);
  const lifetime = useRef(null);
  const active = useRef(null);
  const [localDraft, setLocalDraft] = useState(EMPTY_MEMBER_CASE_WIZARD);
  const { step, draft, files, fileIssues, error, unconfirmed, openedAt, receipt, receiptVerified, openFailed, filing, report = {} } = draftState ?? localDraft;
  const setState = setDraftState ?? setLocalDraft;
  const nextFileId = useRef(Math.max(0, ...files.map(({ id }) => id), ...fileIssues.map(({ id }) => id)));
  const set = (key, value) => setState((previous) => ({ ...previous,
    [key]: typeof value === "function" ? value(previous[key]) : value,
  }));
  const setError = (value) => set("error", value);
  const setFiles = (value) => set("files", value);
  const [operation, setOperation] = useState("");
  // A filing the member left the page during is still on its way: it cannot be
  // sent a second time until it has ended.
  const creating = operation === "create" || Boolean(filing);
  const busy = Boolean(operation) || creating;
  const now = useZoneCalendarDay(chapterTimeZone ? [chapterTimeZone] : []);
  const today = chapterTimeZone ? zoneDay(now, chapterTimeZone) : null;
  const minIncident = today ? addDays(today, -INCIDENT_LOOKBACK_DAYS) : undefined;
  const maxIncident = today ? addDays(today, 1) : undefined;
  const typeChoices = caseTypeChoices(caseTypes, { shutOffAndLegalThreatEnabled });
  const other = typeChoices.includes("Other") ? "Other" : "";
  const type = draft.caseType || other;
  const needsReport = shutOffAndLegalThreatEnabled && isShutOffOrLegalThreatCaseType(type);
  const checked = needsReport ? validateShutOffRetaliationFields(report) : null;
  const reportError = checked && !checked.ok ? "caseIntake.shutOffFixFields" : null;
  // The retaliation report and the filing deadline both count from the
  // day it happened, so for these types it is asked for here and never guessed.
  const missingDay = needsReport && !draft.incidentDate ? "caseIntake.shutOffDayRequired" : null;
  // Tomorrow is allowed for other cases, for another clock's sake. Here the report could only be sent as today,
  // so the latest day is today on the chapter's clock.
  // device-zone: only while the chapter's clock is not known; it limits the day to today and sets no zone
  const latestDay = needsReport ? today ?? zoneDay(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone) : maxIncident;
  // The old message offers tomorrow and a blank day, and both are refused for these types.
  const rangeError = needsReport ? "caseIntake.shutOffDayRange" : "caseIntake.wizard.incidentError";
  // The help and the refusal name the field's own limit, 3,650 days and not ten calendar years. Without the
  // chapter's clock there is no such day to name.
  const rangeText = minIncident ? t("caseIntake.shutOffDayRange", { from: formatCalendarDay(minIncident, lang) }) : t("caseIntake.shutOffDayRangeNoClock");
  // The report goes out with exactly the day given, or not at all: never with today in its place. Without the chapter's
  // clock a device more than 12 hours ahead of UTC cannot send its own today for the first hours, two at most.
  const sendsDay = (day) => zoneDay(shutOffRetaliationIncidentIso(day, new Date(), chapterTimeZone), chapterTimeZone ?? "UTC") === day;
  const reportFields = needsReport && <ShutOffReportFields pending={busy} values={report}
    fieldErrors={error === "caseIntake.shutOffFixFields" ? checked.errors : null}
    onChange={(values) => set("report", values)} />;
  const typeNote = typeChoices.length === 0 ? "caseIntake.noCaseTypes"
    : caseTypesUnavailable && !Array.isArray(caseTypes) ? "caseIntake.caseTypesUnavailable" : null;
  const missingType = typeChoices.length === 0 ? "caseIntake.noCaseTypes"
    : !typeChoices.includes(type) ? "caseIntake.wizard.chooseType" : null;
  const none = t("caseIntake.notRecorded");
  const fileCount = t("caseIntake.wizard.fileCount", { count: files.length });
  const text = (key) => evidenceUploadText(lang, key);
  const stepTitle = (index) => t(`caseIntake.wizard.${STEPS[index]}`);

  // Set while the chapter is checked before the send: whoever leaves then has
  // sent nothing, and is told at once, not when a slow check ends.
  const beforeSend = useRef(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      lifetime.current = null;
      controller.abort();
      if (beforeSend.current) queueMicrotask(beforeSend.current);
    };
  }, []);
  useLayoutEffect(() => { heading.current?.focus(); }, [step, receipt, receiptVerified]);

  function begin(kind) {
    if (active.current || filing || !lifetime.current || !isScopeCurrent()) return null;
    const mounted = lifetime.current;
    const current = () => lifetime.current === mounted && isScopeCurrent() && active.current === current;
    active.current = current;
    setOperation(kind);
    onBusyChange(true);
    return current;
  }

  function finish(current) {
    if (!current()) return;
    active.current = null;
    setOperation("");
    onBusyChange(false);
  }

  function change(name, value) {
    set("draft", (previous) => ({ ...previous, [name]: value }));
    setError(null);
  }

  function go(index) {
    if (active.current) return;
    setError(null);
    set("step", index);
  }

  function factsError() {
    if (!draft.title.trim()) return shutOffAndLegalThreatEnabled ? "caseIntake.shutOffTitleRequired" : "cases.titleRequired";
    if ([...draft.title.trim()].length > TITLE_MAX) return "caseIntake.shutOffTitleTooLong";
    return dayError();
  }

  function dayError() {
    if (!draft.incidentDate) return null;
    if (needsReport) {
      if (draft.incidentDate > latestDay) return "caseIntake.shutOffDayPast";
      if (!sendsDay(draft.incidentDate)) return chapterTimeZone ? "caseIntake.shutOffDayPast" : "caseIntake.shutOffDayNotYet";
    }
    return minIncident && (draft.incidentDate < minIncident || draft.incidentDate > maxIncident) ? rangeError : null;
  }

  async function stageFiles(event) {
    const selected = [...event.target.files];
    event.target.value = "";
    if (!selected.length) return;
    const current = begin("prepare");
    if (!current) return;
    set("fileIssues", []);
    try {
      for (const original of selected) {
        if (!current()) break;
        let issue;
        try {
          const prepared = await normalizeUploadFile(original);
          issue = validatePreparedUpload(prepared);
          if (!current()) break;
          if (!issue) {
            const file = renameUploadFile(prepared, splitUploadName(prepared.name).stem);
            const entry = { id: ++nextFileId.current, file, phase: "staged" };
            setFiles((previous) => [...previous, entry]);
          }
        } catch (cause) {
          issue = uploadErrorToken(cause);
        }
        if (current() && issue) {
          const entry = { id: ++nextFileId.current, name: original.name, issue };
          set("fileIssues", (previous) => [...previous, entry]);
        }
      }
    } finally {
      finish(current);
    }
  }

  function updateFile(id, patch) {
    setFiles((previous) => previous.map((entry) => entry.id === id ? { ...entry, ...patch } : entry));
  }

  async function checkScope(current, result = null, checkCase = true) {
    if (!current()) return false;
    try {
      const match = (!verifyChapter || await verifyChapter(expectedChapterId)) && current()
        && (!result || !checkCase || !verifyCreatedCase || await verifyCreatedCase(result, expectedChapterId));
      if (!current()) return false;
      if (match) return true;
      setError(result ? "caseIntake.wizard.caseScopeChanged" : "caseIntake.wizard.chapterChanged");
    } catch {
      if (!current()) return false;
      setError(result ? "caseIntake.wizard.caseScopeUnavailable" : "caseIntake.wizard.chapterUnavailable");
      if (result) set("receiptVerified", false);
      // The upload guard distinguishes an unavailable read from a mismatch.
      return null;
    }
    if (result) set("receiptVerified", false);
    return false;
  }

  async function upload(result, entry, current) {
    const { id, file, retryUpload } = entry;
    if (!current()) return false;
    if (practice) {
      updateFile(id, { file: { name: file.name }, phase: "practiced", issue: null, retryUpload: null });
      return true;
    }
    let completion;
    // App shares this check before it publishes the file or a notice. Retain
    // the upload result locally even if the check fails, so recovery never
    // starts a second upload for a file the server already confirmed.
    const verifyCompletion = async () => (await (completion ??= checkScope(current, result, false))) === true;
    const verifyUploadScope = async () => {
      const check = checkScope(current, result, false);
      const verified = await check;
      // A refused checkpoint has already stopped this file. Preserve its
      // error and stop the batch even if a later live read would succeed.
      if (!verified) completion = check;
      return verified;
    };
    updateFile(id, { phase: "uploading", issue: null });
    try {
      await onAddCaseFile(result.caseId, file, {
        expectedChapterId,
        ...(retryUpload ? { retryUpload } : {}),
        isScopeCurrent: current,
        signal: lifetime.current.signal,
        verifyUploadScope,
        verifyCompletion,
        onPhase: (phase) => {
          if (current() && Object.hasOwn(FILE_PHASE, phase)) updateFile(id, { phase: phase === "done" ? "confirming" : phase });
        },
      });
      if (!current()) return false;
      updateFile(id, { phase: "done", retryUpload: null });
    } catch (cause) {
      if (!current()) return false;
      if (uploadPracticeErrorKey(cause)) {
        updateFile(id, { file: { name: file.name }, phase: "practiced", issue: null, retryUpload: null });
        return await verifyCompletion() && current();
      }
      const expired = cause?.code === "expired" || cause?.hint === "private-upload-expired";
      const token = uploadErrorToken(cause);
      // Reconciliation may itself fail while inspection is still pending.
      // Keep it while the scope holds, unless it expires or the bytes are refused.
      const resume = cause?.name === "AbortError" || expired || uploadErrorIsPermanent(token) ? null
        : typeof cause?.retryUpload === "function" ? cause.retryUpload : retryUpload;
      const issue = expired ? "expired" : isStepUpRequired(cause) ? "stepUp"
        : !resume && isUnconfirmedWrite(cause) ? "unconfirmed" : token;
      updateFile(id, { phase: "failed", issue, retryUpload: resume });
    }
    return await verifyCompletion() && current();
  }

  async function retryFile(entry) {
    const current = begin("upload");
    if (!current) return;
    setError(null);
    try {
      if (await checkScope(current, receipt)) await upload(receipt, entry, current);
    } finally { finish(current); }
  }

  async function complete(result, current) {
    if (!await checkScope(current, result) || !current()) return;
    // The scoped receipt survives closing and reopening the wizard. Retry
    // only the report with its original date and key, never the case.
    if (result.pendingReport) {
      if (!needsReport || !typeChoices.includes(type) || !caseworkApi?.submitRetaliationReport) {
        setError("caseIntake.wizard.createUnavailable");
        return;
      }
      if (reportError) {
        setError(reportError);
        return;
      }
      const { keys, incidentAt } = result.pendingReport;
      const fields = { caseId: result.caseId, incidentAt, ...checked.values, requestedSupport: checked.values.requestedSupport || "" };
      try {
        // The key is kept after success too: when the member has left, the
        // draft does not hear of it, and a repeat must be the same report.
        await caseworkApi.submitRetaliationReport({ ...fields, idempotencyKey: keys.keyFor(operationIntent("casework_submit_retaliation_report", fields)) });
      } catch {
        if (current()) setError("caseIntake.shutOffReportRetry");
        return;
      }
      if (!current()) return;
      set("receipt", { ...result, pendingReport: null });
      if (!await checkScope(current, result) || !current()) return;
    }
    set("receiptVerified", true);
    let first = true;
    for (const entry of files.filter(({ phase }) => phase === "staged")) {
      // The confirmed row is checked once for the first file, then again before
      // each subsequent file. In another tab the member may switch chapters
      // while the previous upload waits for inspection.
      if (!first && !await checkScope(current, result)) break;
      first = false;
      if (!await upload(result, entry, current)) break;
    }
  }

  async function retryCaseCheck() {
    const current = begin("upload");
    if (!current) return;
    setError(null);
    try { await complete(receipt, current); } finally { finish(current); }
  }

  // A case filed while the member was away, and shown in the window they opened
  // meanwhile: it is checked and its files go on, as when they stay.
  const arrived = Boolean(receipt) && !receiptVerified && !error && !busy;
  useEffect(() => { if (arrived) void retryCaseCheck(); });

  // Files the case and says what the draft becomes; it never throws.
  async function filed(fields, repeat) {
    let result;
    const pressedAt = openedAt ?? new Date().toISOString();
    try {
      result = await onCreate(fields, repeat ? pressedAt : null);
    } catch (cause) {
      if (!isConfirmedRefusal(cause)) return { unconfirmed: true, openedAt: pressedAt };
      if (cause.code === "22023" && /\bincident date out of range$/i.test(cause.message ?? "")) {
        return { step: 0, error: rangeError, refused: true };
      }
      return { error: rpcErrorKeyStrict(cause, "caseIntake.wizard.saveFailed"), refused: true };
    }
    const caseId = typeof result?.caseId === "string" ? result.caseId.trim() : "";
    if (!caseId) return { unconfirmed: true, openedAt: pressedAt };
    const publicReference = result.reference ?? result.case_number ?? result.caseNumber;
    const reference = typeof publicReference === "string" ? publicReference.trim() : "";
    const created = { ...result, caseId, reference: reference === caseId || CASE_UUID.test(reference) ? "" : reference };
    if (needsReport) created.pendingReport = {
      keys: createOperationKeys(undefined, { maxAgeMs: Infinity }), incidentAt: shutOffRetaliationIncidentIso(draft.incidentDate, new Date(), chapterTimeZone),
    };
    return { receipt: created, unconfirmed: false };
  }

  async function create(repeat = false) {
    if (receipt || (unconfirmed && !repeat) || createBlockedReason || typeof onCreate !== "function") return;
    const invalid = factsError() || missingType || missingDay || reportError;
    if (invalid) {
      go(factsError() ? 0 : 1);
      setError(invalid);
      return;
    }
    const current = begin("create");
    if (!current) return;
    setError(null);
    set("refused", false);
    try {
      if (verifyChapter) {
        beforeSend.current = onNotSent;
        const same = await checkScope(current);
        beforeSend.current = null;
        if (!same || !current()) return;
      }
      // The answer is kept with the draft: when the member leaves the page
      // before it comes, the page that shows the draft again reads it there.
      const sent = keptSave(filed({ ...draft, title: draft.title.trim(), caseType: type }, repeat));
      // At once: whoever leaves before the next redraw would take a draft along
      // that does not know it was sent.
      flushSync(() => set("filing", sent));
      onFiling(sent);
      const answer = await sent.ended;
      if (!current()) return;
      setState((previous) => ({ ...previous, ...answer, filing: null }));
      if (answer.receipt) await complete(answer.receipt, current);
    } finally {
      finish(current);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (active.current) return;
    if (step === 3) return create();
    const invalid = step === 0 ? factsError() : step === 1 ? missingType || missingDay || dayError() || reportError : null;
    if (invalid) {
      setError(invalid);
      return;
    }
    go(step + 1);
  }

  function openCase() {
    if (!active.current && isScopeCurrent() && !onOpenCase?.(receipt.caseId)) set("openFailed", true);
  }

  const field = (name) => ({ name, value: draft[name], onChange: (event) => change(name, event.target.value) });
  // One field for both steps, so the first keeps the second's rules after Back.
  const dayField = <>
    <label>{t("caseIntake.incidentDate")} <input {...field("incidentDate")} type="date" min={minIncident} max={latestDay} required={needsReport}
      aria-describedby={`${id}-incident`} aria-invalid={DAY_ERRORS.includes(error) || undefined} /></label>
    <small id={`${id}-incident`} className="case-intake__help">{needsReport
      ? <>{t("caseIntake.shutOffDayHelp")} {rangeText}{!chapterTimeZone && !sendsDay(latestDay) && ` ${t("caseIntake.shutOffDayNotYet")}`}</> : t("caseIntake.wizard.incidentHelp")}</small>
  </>;
  const showDate = (day) => formatCalendarDay(day, lang) || none;
  const fileErrorText = (issue) => issue === "stepUp" ? t("stepUp.notice") : issue === "expired" ? t("privateUpload.expired")
    : issue === "unconfirmed" ? t("offline.unconfirmed") : text(`evidenceUpload.error.${issue}`);
  const fileList = (mode) => files.length > 0 && <ul className="member-case-wizard__files">
    {files.map((entry) => <li key={entry.id}>
      <div><strong>{entry.file.name}</strong>
        {/* Not spoken by itself: it would come between the words above it, that
            nobody can open the case and that its deadlines still run. A failure is an alert. */}
        {mode === "result" && <p role={entry.issue ? "alert" : "status"}>
          {entry.issue ? fileErrorText(entry.issue) : entry.phase === "practiced" ? t(UPLOAD_PRACTICE_NOTICE_KEY)
            : entry.phase === "staged" ? t("caseIntake.wizard.fileWaiting") : text(FILE_PHASE[entry.phase])}
        </p>}
      </div>
      {mode === "edit" && <BusyButton type="button" className="dialog-secondary" pending={busy}
        aria-label={t("caseIntake.wizard.removeFile", { name: entry.file.name })}
        onClick={() => setFiles((previous) => previous.filter(({ id }) => id !== entry.id))}>{t("caseIntake.wizard.remove")}</BusyButton>}
      {mode === "result" && entry.issue && entry.issue !== "unconfirmed" && !uploadErrorIsPermanent(entry.issue) &&
        <BusyButton type="button" className="dialog-secondary" pending={busy}
          aria-label={`${text(entry.retryUpload ? "evidenceUpload.reconcile" : "evidenceUpload.retry")}: ${entry.file.name}`}
          onClick={() => retryFile(entry)}>{text(entry.retryUpload ? "evidenceUpload.reconcile" : "evidenceUpload.retry")}</BusyButton>}
    </li>)}
  </ul>;

  const retryReport = receipt?.pendingReport && needsReport && typeChoices.includes(type)
    && (error === "caseIntake.shutOffReportRetry" || error === "caseIntake.shutOffFixFields");
  if (receipt && !receiptVerified) return <section className="member-case-wizard">
    <h3 ref={heading} tabIndex={-1}>{t("caseIntake.wizard.checkCase")}</h3>
    {busy && !error && <p role="status">{t("caseIntake.wizard.checkingCase")}</p>}
    {fileList("review")}
    {retryReport && <>
      <label>{t("caseIntake.title")} <input disabled value={draft.title} /></label>
      <label>{t("cases.caseType")} <select disabled value={type}><option value={type}>{caseTypeLabel(type, t)}</option></select></label>
      {reportFields}
      <p role="alert">{t(error, { reference: receipt.reference, page: t("nav.myCases") })}</p>
      <BusyButton type="button" className="dialog-primary" pending={busy} onClick={retryCaseCheck}>{t("caseIntake.shutOffRetryButton")}</BusyButton>
    </>}
    {error && !retryReport && <>
      <p role="alert">{t(error === "caseIntake.shutOffReportRetry" ? "caseIntake.wizard.createUnavailable" : error, { page: t("nav.myCases") })}</p>
      <BusyButton type="button" className="dialog-primary" pending={busy} onClick={retryCaseCheck}>{t("caseIntake.wizard.retryCaseCheck")}</BusyButton>
    </>}
  </section>;

  if (receipt) {
    const someFailed = files.some(({ phase }) => phase === "failed");
    return <section className="member-case-wizard">
      <h3 ref={heading} tabIndex={-1}>{t("caseIntake.wizard.created")}</h3>
      <p>{receipt.reference ? t("caseIntake.wizard.reference", { reference: receipt.reference })
        : t("caseIntake.wizard.referenceUnavailable")}</p>
      {readReaders && <CaseReaderNotice read={readReaders} detail={readerSnapshot} caseId={receipt.caseId} onMessages={onMessages} onMessageOfficer={onMessageOfficer} />}
      {fileList("result")}
      {someFailed && <p role="status">{t("caseIntake.wizard.filesFailed")}</p>}
      {openFailed && !caseInList && <p role="alert">{t("caseIntake.wizard.openMissing", { page: t("nav.myCases") })}</p>}
      {openFailed && !caseInList && onCheckCases && <BusyButton type="button" className="dialog-secondary" pending={busy} onClick={onCheckCases}>
        {t("caseIntake.wizard.refreshCases", { page: t("nav.myCases") })}
      </BusyButton>}
      <BusyButton type="button" className="dialog-primary" pending={busy} onClick={openCase}>
        {t(someFailed ? "caseIntake.wizard.openAnyway" : "caseIntake.wizard.openCase")}
      </BusyButton>
    </section>;
  }

  return <form className="stack-form member-case-wizard" onSubmit={submit} noValidate>
    <header>
      <p className="case-intake__help" id={`${id}-progress`}>{t("caseIntake.wizard.progress", { step: step + 1, total: STEPS.length })}</p>
      <h3 tabIndex={-1} ref={heading} aria-describedby={`${id}-progress`}>{stepTitle(step)}</h3>
    </header>
    {step === 0 && <>
      <p className="case-intake__help">{t("caseIntake.wizard.orForm", { page: t("nav.forms") })}</p>
      <label>{t("caseIntake.title")} <input {...field("title")} required maxLength={TITLE_MAX} aria-describedby={`${id}-title`} aria-invalid={["cases.titleRequired", "caseIntake.shutOffTitleRequired", "caseIntake.shutOffTitleTooLong"].includes(error) || undefined} /></label>
      <small id={`${id}-title`} className="case-intake__help">{t("caseIntake.titleHelp")} {t("caseIntake.lengthPasteHelp")}</small>
      <label>{t("caseIntake.description")} <textarea {...field("description")} maxLength={DESCRIPTION_MAX} aria-describedby={`${id}-description`} /></label>
      <small id={`${id}-description`} className="case-intake__help">{t("caseIntake.descriptionHelp")} {t("caseIntake.lengthPasteHelp")}</small>
      {dayField}
    </>}
    {step === 1 && <>
      <label>{t("cases.caseType")} <select {...field("caseType")} required={!other} disabled={!typeChoices.length}
        aria-describedby={`${id}-type`} aria-invalid={error === "caseIntake.wizard.chooseType" || undefined}>
        <option value="">{other ? t("caseIntake.wizard.defaultType", { type: caseTypeLabel(other, t) }) : t("caseIntake.wizard.selectType")}</option>
        {typeChoices.filter((choice) => choice !== other).map((choice) => <option key={choice} value={choice}>{caseTypeLabel(choice, t)}</option>)}
      </select></label>
      <small id={`${id}-type`} className="case-intake__help">{typeNote && t(typeNote)} {typeChoices.length > 0 && !other && t("caseIntake.wizard.chooseType")}</small>
      {needsReport && dayField}
      {reportFields}
      <details className="member-case-wizard__disclosure">
        <summary>{t("caseIntake.wizard.filingDisclosure")}</summary>
        <div className="stack-form">
          <label>{t("caseIntake.filingStatus")} <select {...field("filingStatus")}>
            <option value="">{t("caseIntake.filingUnset")}</option>
            {Object.entries(FILING_LABEL).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select></label>
          <label>{t("cases.deadlineField")} <input {...field("deadline")} type="date" /></label>
        </div>
      </details>
    </>}
    {step === 2 && <>
      <label>{t("caseIntake.remedy")} <textarea {...field("remedySought")} maxLength={REMEDY_MAX} aria-describedby={`${id}-remedy`} /></label>
      <CaseTextLimit id={`${id}-remedy`} className="case-intake__help" count={draft.remedySought.length} max={REMEDY_MAX} pasteHint>{t("caseIntake.remedyHelpOwn")}</CaseTextLimit>
      {onAddCaseFile && <>
        <div className="member-case-wizard__evidence">
          <h4>{t("cases.documents")}</h4>
          <p id={`${id}-files`} className="case-intake__help">
            {t("caseIntake.wizard.fileHelp", { max: EVIDENCE_UPLOAD_MAX_BYTES / (1024 ** 2) })} {text("evidenceUpload.formats")} {text("evidenceUpload.conversion")} {text(practice ? "evidenceUpload.practice" : "evidenceUpload.inspection")}
          </p>
          <label>{t("caseIntake.wizard.pickFiles")} <input type="file" multiple accept={EVIDENCE_UPLOAD_ACCEPT} disabled={busy}
            aria-describedby={`${id}-files`} onChange={stageFiles} /></label>
        </div>
        {operation === "prepare" && <p role="status">{text("evidenceUpload.stage.preparing")}</p>}
        {fileIssues.length > 0 && <ul className="member-case-wizard__files" role="alert">
          {fileIssues.map(({ id, name, issue }) => <li key={id}><span><strong>{name}:</strong> {text(`evidenceUpload.error.${issue}`)}</span></li>)}
        </ul>}
        <SpokenMessage>{fileCount}</SpokenMessage>
        {fileList("edit")}
      </>}
    </>}
    {step === 3 && <>
      <ReviewGroup title={stepTitle(0)} edit={t("caseIntake.wizard.edit")} onEdit={() => go(0)} busy={busy} entries={[
        [t("caseIntake.title"), draft.title.trim()], [t("caseIntake.description"), draft.description.trim() || none],
        [t("caseIntake.incidentDate"), showDate(draft.incidentDate)],
      ]} />
      <ReviewGroup title={stepTitle(1)} edit={t("caseIntake.wizard.edit")} onEdit={() => go(1)} busy={busy} entries={[
        [t("cases.caseType"), missingType ? t(missingType) : caseTypeLabel(type, t) || none],
        [t("caseIntake.filingStatus"), FILING_LABEL[draft.filingStatus] ? t(FILING_LABEL[draft.filingStatus]) : none],
        [t("cases.deadlineField"), showDate(draft.deadline)],
        ...(needsReport ? [
          [t("caseIntake.shutOffPerson"), report.managementPerson],
          [t("caseIntake.shutOffActivity"), report.protectedActivity],
          [t("caseIntake.shutOffAction"), report.adverseAction],
          [t("caseIntake.shutOffSupport"), report.requestedSupport || none],
        ] : []),
      ]} />
      <ReviewGroup title={stepTitle(2)} edit={t("caseIntake.wizard.edit")} onEdit={() => go(2)} busy={busy} entries={[
        [t("caseIntake.remedy"), draft.remedySought.trim() || none],
        [t("cases.documents"), fileCount],
      ]}>{fileList("review")}</ReviewGroup>
      {/* No link here: following it would leave the draft behind. */}
      {readReaders && <CaseReaderNotice read={readReaders} detail={readerSnapshot} />}
      <div>
        <p>{t("caseIntake.wizard.privacySummary")}</p>
        <details className="member-case-wizard__disclosure">
          <summary>{t("caseIntake.wizard.privacyDetails")}</summary>
          <p>{t("mcases.caseAccess")}</p>
          <p>{t("caseNotes.memberDocumentsHelp")}</p>
        </details>
        <RetaliationGuideWords guide={retaliationGuide} className="member-case-wizard__disclosure" />
      </div>
      {unconfirmed && <p className="case-files__error" role="alert">{t("caseIntake.wizard.unconfirmed", { page: t("nav.myCases") })}</p>}
    </>}
    {error && <p className="case-files__error" role="alert">{error === "caseIntake.shutOffDayRange" ? rangeText : rpcErrorTextAtRender(t, error)}</p>}
    <div className="member-case-wizard__actions">
      {step > 0 && <BusyButton type="button" className="dialog-secondary" pending={busy} onClick={() => go(step - 1)}>{t("caseIntake.wizard.back")}</BusyButton>}
      {step < 3 && <BusyButton className="dialog-primary" pending={busy}>{t("caseIntake.wizard.next")}</BusyButton>}
      {step === 3 && !unconfirmed && <BusyButton className="dialog-primary" pending={busy} disabled={Boolean(createBlockedReason)}
        disabledReason={createBlockedReason}>{t(creating ? "cases.creating" : "cases.createCase")}</BusyButton>}
      {step === 3 && unconfirmed && <>
        {onCheckCases && <BusyButton type="button" className="dialog-secondary" pending={busy} onClick={onCheckCases}>{t("caseIntake.wizard.checkCases", { page: t("nav.myCases") })}</BusyButton>}
        <BusyButton type="button" className="dialog-primary" pending={busy} onClick={() => create(true)}>{t(creating ? "cases.creating" : "caseIntake.openAgainAnyway")}</BusyButton>
      </>}
    </div>
  </form>;
}

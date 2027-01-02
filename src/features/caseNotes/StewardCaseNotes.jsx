import { prepareBusyWrite } from "../../lib/busyWrite.js";
import { BusyButton, BusyInput, BusyTextarea } from "../../components/BusyControls.jsx";
import { CaseNoteReaders } from "../../components/CaseNoteReaders.jsx";
import { CaseNoteTemplatePicker } from "../../components/CaseNoteTemplatePicker.jsx";
import { CASE_NOTE_MAX_LENGTH, caseNoteTemplateCopy, insertTemplateIntoDraft } from "../casework/noteTemplates.js";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useFormDoubts, useKeptAgain, useKeptDraft } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { caseRowLine } from "../../lib/caseRowLine.js";
import { dateTimeFormat } from "../../lib/i18n.js";
import { agreedNoteOutline } from "../../lib/stewardMeetingGuide.js";
import { isConfirmedRefusal } from "../../lib/outbox.js";
import { rpcErrorTextStrict, sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { otherNotes, sendNote } from "./unansweredNote.js";
import { routineMissing, todayIso } from "./api.js";
import "../../lib/i18n/features/caseNotesStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// REQ-UG-STEWARD-CASE-NOTES-AND-STEP-DEADLINES-20261030 (findings 44
// and 48): a steward adds a dated note to a case they hold, and sees every
// open deadline on their cases in one list.

function dayLabel(value, lang) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? new Date(`${value}T12:00:00`) : null;
  return parsed ? dateTimeFormat(lang, { month: "short", day: "numeric", year: "numeric" }).format(parsed) : "";
}

// `onAdd(caseId, body, occurredOn, requestKey)` is api.addStewardCaseNote; `onSaved`
// reloads the desk so the case's notes and history show the new note.
// `agreedRequest` counts the presses of the meeting guide's "Start a note on
// what was agreed": each puts that outline under what is typed here,
// once, and moves to the box. `occurredOn` is null until the date is changed.
// `request` is the last send's key with its words and day: the same note sent
// again after a lost answer goes under the same key and is stored once.
const EMPTY_NOTE = { body: "", occurredOn: null, request: null };
export function StewardCaseNoteForm({ caseId, caseReference = "", handoffContext, agreedRequest = 0, onAdd, onSaved = () => {}, onNotice = () => {} }) {
  const busyWriteRef = useRef(new Set());
  const { t, lang } = useLang();
  const headingId = useId();
  const noteRef = useRef(null);
  const [typed, setTyped, saved, kept] = useKeptDraft(`case:${caseId}:note`, EMPTY_NOTE, {
    label: () => t("steward.leave.caseNote", { reference: caseReference }).trim(),
    isEmpty: (value) => value.body === "" && value.occurredOn === null,
  });
  const doubts = useFormDoubts(`case:${caseId}:note`);
  const draft = typed.body;
  const setDraft = useCallback((body) => setTyped((now) => ({ ...now, body, request: null })), [setTyped]);
  const [saving, setBusy] = useState(false);
  const busy = saving || kept.saving;
  const [state, setState] = useState("idle");
  const askedRef = useRef(agreedRequest);
  useEffect(() => {
    if (!agreedRequest || askedRef.current === agreedRequest) return;
    askedRef.current = agreedRequest;
    noteRef.current?.focus();
    if (busy) return;
    const outline = agreedNoteOutline(lang);
    if (draft.includes(outline.split("\n")[0])) return;
    const next = insertTemplateIntoDraft(draft, outline, CASE_NOTE_MAX_LENGTH);
    setState(next.ok ? "idle" : "outlineTooLong");
    if (next.ok) setDraft(next.body);
  }, [agreedRequest, busy, draft, lang, setDraft]);
  // Saved after its page was left: the case history here shows it.
  useKeptAgain(`case:${caseId}:note`, ({ stored }) => { if (stored) onSaved?.(); });
  if (!onAdd) return null;
  async function submit(event) {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      event.preventDefault();
      if (busy) return;
      const form = new FormData(event.currentTarget);
      const body = String(form.get("note") || "").trim();
      if (!body) return;
      // Words left as they were sent keep the day of that try, also over midnight. Entered
      // again they are the same note only for the day the form shows now.
      const on = typed.request ? typed.request.on : String(form.get("occurredOn") || "") || null;
      const request = Object.assign(sendNote(doubts, typed.request, [body, on]), { on });
      const sent = { ...typed, request };
      setTyped(sent);
      return async (releaseBusyWrite) => {
        setBusy(true);
        setState("idle");
        try {
          await kept.save(() => onAdd(caseId, body, request.on, request.key));
          doubts.current = otherNotes(request);
          saved(sent);
          setState("saved");
          onNotice(t("caseNotes.stewardSaved"));
          onSaved?.();
        } catch (error) {
          // Only an answer that proves nothing was saved says so. After
          // any other failure the note may be stored, so the history beside it
          // is read once more. Saving again is safe unless the note went out
          // without its key.
          const unconfirmed = !routineMissing(error) && !isConfirmedRefusal(error);
          if (unconfirmed) request.lost = "caseNotes.stewardSendAgain";
          setState(routineMissing(error) ? "unavailable" : unconfirmed ? error?.keyless === false ? "sendAgain" : "unconfirmed" : sharedDemoPracticeRefusalKey(error) ? "practice" : "failed");
          if (unconfirmed) onSaved?.();
          else if (!routineMissing(error)) onNotice(rpcErrorTextStrict(t, error, t("caseNotes.stewardFailed")));
        } finally {
          setBusy(false);
          releaseBusyWrite();
        }
      };
    }, event);
  }
  return <section className="cwk-case-note" aria-labelledby={headingId}>
    <h4 id={headingId}>{t("caseNotes.stewardTitle")}</h4>
    <form className="stack-form" onSubmit={submit} data-kept={`case:${caseId}:note`}>
      <label>{t("caseNotes.stewardBody")}<BusyTextarea name="note" ref={noteRef} value={draft} data-unsaved={draft !== ""}
        onChange={(event) => setDraft(event.target.value)} maxLength={CASE_NOTE_MAX_LENGTH} required pending={busy} /></label>
      <CaseNoteTemplatePicker draft={draft} onDraftChange={setDraft} inputRef={noteRef}
        maxLength={CASE_NOTE_MAX_LENGTH} lang={lang} pending={busy} handoffContext={handoffContext} />
      <CaseNoteReaders t={t} />
      <label>{t("caseNotes.dateLabel")}<BusyInput type="date" name="occurredOn" value={typed.occurredOn ?? todayIso()} data-unsaved={typed.occurredOn !== null}
        onChange={(event) => { const { value } = event.target; setTyped((now) => ({ ...now, occurredOn: value === todayIso() ? null : value, request: null })); }} max={todayIso()} pending={busy} /></label>
      <small>{t("caseNotes.dateHelp")}</small>
      <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={busy}>{busy ? t("caseNotes.stewardSaving") : t("caseNotes.stewardSave")}</BusyButton>
    </form>
    {state === "saved" && <SpokenMessage>{t("caseNotes.stewardSaved")}</SpokenMessage>}
    {state === "failed" && <p role="alert">{t("caseNotes.stewardFailed")}</p>}
    {state === "practice" && <p role="alert">{t("rpcError.sharedDemoPracticeOnly")}</p>}
    {state === "sendAgain" && <p role="alert">{t("caseNotes.stewardSendAgain")}</p>}
    {state === "unconfirmed" && <p role="alert">{t("caseNotes.stewardUnconfirmed")}</p>}
    {state === "outlineTooLong" && <p role="alert">{caseNoteTemplateCopy(lang).tooLong(CASE_NOTE_MAX_LENGTH)}</p>}
    {state === "unavailable" && <SpokenMessage>{t("caseNotes.stewardUnavailable")}</SpokenMessage>}
  </section>;
}

// `load()` is api.listCaseDeadlines: { state: "ready" | "unavailable", rows,
// truncated }. `refreshKey` is the desk snapshot: a case saved anywhere on the
// desk reloads it, and this list reads again with it.
export function StewardDeadlineList({ load, onOpenCase = null, refreshKey = null }) {
  const { t, lang } = useLang();
  const headingId = useId();
  const [view, setView] = useState({ state: "loading", rows: [], truncated: false });
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!load) return;
    const ticket = ++generation.current;
    setView((current) => ({ ...current, state: current.rows.length ? current.state : "loading" }));
    try {
      const next = await load();
      if (ticket === generation.current) setView({ state: next.state, rows: next.rows, truncated: next.truncated === true });
    } catch {
      if (ticket === generation.current) setView({ state: "error", rows: [], truncated: false });
    }
  }, [load]);
  useEffect(() => {
    void refresh();
    return () => { generation.current += 1; };
  }, [refresh, refreshKey]);
  if (!load) return null;
  const kind = (row) => t(["case", "procedure"].includes(row.kind) ? `caseNotes.kind.${row.kind}` : "caseNotes.kind.other");
  return <section className="cwk-panel" aria-labelledby={headingId}>
    <div className="cwk-panel__head">
      <div className="cwk-panel__heading">
        <span className="cwk-panel__title" id={headingId}>{t("caseNotes.deadlinesTitle")}</span>
        {view.state === "ready" && <span className="cwk-count">{view.truncated ? `${view.rows.length}+` : view.rows.length}</span>}
      </div>
      <p className="cwk-panel__note">{t("caseNotes.deadlinesNote")}</p>
    </div>
    {view.state === "loading" && <p className="cwk-empty" role="status">{t("app.loading")}</p>}
    {view.state === "unavailable" && <p className="cwk-empty">{t("caseNotes.deadlinesUnavailable")}</p>}
    {view.state === "error" && <SpokenMessage className="cwk-empty">
      {t("caseNotes.deadlinesFailed")}{" "}
      <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => void refresh()}>{t("caseNotes.retry")}</button>
    </SpokenMessage>}
    {view.state === "ready" && view.truncated && <p className="cwk-panel__note" role="note">{t("caseNotes.deadlinesTruncated", { count: view.rows.length })}</p>}
    {view.state === "ready" && view.rows.length === 0 && <p className="cwk-empty">{t("caseNotes.deadlinesEmpty")}</p>}
    {view.state === "ready" && view.rows.length > 0 && <ul className="detail-record__list">
      {view.rows.map((row) => <li key={`${row.caseId}:${row.kind}:${row.label}:${row.dueOn}`}>
        <p>
          {onOpenCase
            ? <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => onOpenCase(row.caseId)}>{row.reference} · {caseRowLine(row, t)}</button>
            : <strong>{row.reference} · {caseRowLine(row, t)}</strong>}
          <br /><small>{kind(row)}{row.kind === "case" ? "" : ` · ${row.label}`} · {t(row.overdue ? "caseNotes.overdue" : "caseNotes.due", { date: dayLabel(row.dueOn, lang) })}</small>
        </p>
        {row.afterStepDue && <p role="note"><small>{t("caseNotes.afterStep")}</small></p>}
      </li>)}
    </ul>}
  </section>;
}

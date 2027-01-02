import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { Chip } from "../../components/Chip.jsx";
import { Field } from "../../components/Field.jsx";
import { CaseDetailsFields } from "../caseIntake/CaseDetailsFields.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { countKey } from "../../lib/i18n.js";
import { formatCount } from "../../lib/formatCount.js";
import { useKeptAgain, useKeptDraft, useKeptForm, useKeptNames, useLeaveForms } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { deadlineDayText } from "../../lib/caseNextDeadline.js";
import { formatZoneInstant } from "../../lib/zoneTime.js";
import { labelCaseMemberCandidates } from "../../lib/caseMemberLabel.js";
import { caseTypeChoices } from "../../lib/caseTypes.js";
import {
  WORKPLACE_ISSUE_NOTE_MAX, WORKPLACE_ISSUE_TITLE_MAX, requestFor, workplaceIssueOpenRefusalKey,
  workplaceIssueWriteRefusalKey,
} from "./api.js";
import { TooLong, tooLongLine } from "./TooLong.jsx";
import { WorkplaceIssueForm } from "./WorkplaceIssueForm.jsx";
import "../../lib/i18n/features/caseIntakeStrings.js";
import "../../lib/i18n/features/workplaceIssueRefusalsStrings.js";
import "../../lib/i18n/features/workplaceIssuesStrings.js";

// One workplace issue. The status (Open, In progress,
// Closed; closing asks for a note, reopening keeps the old one in the
// history), updates, the history on the chapter's clock with its zone named,
// and the two conversions: each fills a form from the issue
// for the reader to check, and nothing is written until they press its
// button. A refused open says why (switch off, another chapter, not found,
// two-step verification).

const STATUS_TONES = Object.freeze({ open: "neutral", in_progress: "info", closed: "ok" });

export function WorkplaceIssueStatusChip({ status }) {
  const { t } = useLang();
  const known = Object.hasOwn(STATUS_TONES, status) ? status : "open";
  return <Chip tone={STATUS_TONES[known]} size="compact">{t(`workplaceIssues.status.${known}`)}</Chip>;
}

export function workplaceIssueWorksite(issue, t) {
  return issue?.worksiteName || issue?.worksiteOther || t("workplaceIssues.worksiteNone");
}

function actorName(row, t) {
  if (row.byYou) return t("workplaceIssues.history.you");
  if (row.actorName) return row.actorName;
  return row.actorFormer ? t("workplaceIssues.history.former") : t("workplaceIssues.history.someone");
}

// A member added or removed, named only where the reader may name them (7A).
function memberName(row, t) {
  if (row.memberName) return row.memberName;
  return row.memberFormer ? t("workplaceIssues.history.memberFormer") : t("workplaceIssues.history.memberHidden");
}

// `moved`: an unsaved closing note stands in it (the line that says so stays with the words).
const NO_UPDATE = Object.freeze({ note: "", request: null, moved: false });

const KEYED = new Set(["update", "case", "task"]);
// The grievance or task an earlier try made is gone: the next try starts anew.
const STARTS_ANEW = new Set(["workplaceIssues.detail.convertedCaseRemoved", "workplaceIssues.detail.convertedTaskRemoved"]);

export function WorkplaceIssueDetail({ api, issueId, zone, worksites = [], worksitesKnown = true, today, zoneName = "", searchMembers = null, onBack, onChanged = null, onOpenCase = null, onOpenTask = null }) {
  const { t, lang, caseTypes, shutOffAndLegalThreatEnabled = false } = useLang();
  const [state, setState] = useState({ status: "loading", issue: null, refusal: null });
  // An edit left by a menu press opens again with its words.
  const [editing, setEditing] = useState(useKeptNames(`issue:${issueId}:edit`).length > 0);
  const leaveForms = useLeaveForms();
  const noteLabel = () => t("leave.issueNote");
  const [closingNote, setClosingNote, closingSaved, closingWrite] = useKeptDraft(`issue:${issueId}:closing`, "", { label: noteLabel, isEmpty: (value) => !value.trim() });
  const [closing, setClosing] = useState(closingNote !== "");
  // The note travels with its request: sent again unchanged after a lost
  // answer, it is the same update.
  const [update, setUpdate, updateSaved, updateWrite] = useKeptDraft(`issue:${issueId}:update`, NO_UPDATE, { label: noteLabel, isEmpty: (value) => !value.note.trim() });
  const updateNote = update.note;
  const closingBox = useRef(null);
  const updateBox = useRef(null);
  const taskBox = useRef(null);
  const [heldPresses, setHeldPresses] = useState(0);
  const setUpdateNote = (note) => setUpdate((current) => ({ ...current, note, moved: current.moved && Boolean(note.trim()) }));
  const [running, setBusy] = useState("");
  const [notice, setNotice] = useState(null);
  const [uncertain, setUncertain] = useState(null);
  const [converting, setConverting] = useState("");
  const [caseValues, setCaseValues] = useState({});
  const [caseMember, setCaseMember] = useState("");
  const [memberQuery, setMemberQuery] = useState("");
  const [memberSearch, setMemberSearch] = useState({ state: "idle", rows: [] });
  const [taskTitle, setTaskTitle] = useState("");
  const keys = useRef({});
  const lock = useRef(new Set());
  const live = useRef(true);
  const ids = { heading: useId(), close: useId(), update: useId(), member: useId(), search: useId(), task: useId() };
  const issue = state.issue;

  const keyFor = (kind, words) => (keys.current[kind] = requestFor(keys.current[kind], words)).key;

  // The form that turns the issue into a grievance or a task, once its words
  // differ from the issue's own.
  const convertBase = useRef("");
  const convertText = (kept) => JSON.stringify([kept.caseValues, kept.caseMember, kept.taskTitle]);
  const stopConverting = () => { setConverting(""); setNotice(null); };
  const { forget: forgetConvert, leave: leaveConvert, save: saveConvert, saving: convertSaving } = useKeptForm(`issue:${issueId}:convert`, {
    read: () => {
      const held = { converting, caseValues, caseMember, taskTitle, memberSearch, keys: keys.current, base: convertBase.current };
      return converting && convertText(held) !== held.base ? held : null;
    },
    restore: (kept) => {
      convertBase.current = kept.base;
      keys.current = kept.keys;
      setConverting(kept.converting);
      setCaseValues(kept.caseValues);
      setCaseMember(kept.caseMember);
      setTaskTitle(kept.taskTitle);
      setMemberSearch(kept.memberSearch);
    },
    label: (kept) => { const title = (kept.converting === "case" ? kept.caseValues.title : kept.taskTitle)?.trim(); return title ? t("leave.quoted", { text: title }) : t("leave.issue"); },
    reset: stopConverting,
  });
  // Also while a save from an earlier visit to this issue still runs.
  const busy = running || (closingWrite.saving ? "close" : updateWrite.saving ? "update" : convertSaving ? converting : "");
  const converted = (send) => async () => {
    const sent = convertText({ caseValues, caseMember, taskTitle });
    const next = await saveConvert(send);
    convertBase.current = sent;
    forgetConvert((kept) => convertText(kept) === sent);
    return next;
  };

  const read = useCallback(async () => {
    try {
      const next = await api.get(issueId);
      if (live.current) setState({ status: "ready", issue: next, refusal: null });
      return next;
    } catch (error) {
      const refusal = workplaceIssueOpenRefusalKey(error);
      if (live.current) setState((current) => ({ status: refusal ? "refused" : "failed", issue: refusal ? null : current.issue, refusal }));
      return null;
    }
  }, [api, issueId]);

  useEffect(() => {
    live.current = true;
    setState({ status: "loading", issue: null, refusal: null });
    void read();
    return () => { live.current = false; };
  }, [read]);
  // Saved after this page was left: the new text, and no form over the old one.
  useKeptAgain(`issue:${issueId}:`, ({ name, done }) => { void read(); if (done && name.endsWith(":edit")) setEditing(false); });

  // Closed while a closing note was still unsaved here: its form is no longer
  // drawn. The same note is the one that closed it; another one goes to the
  // update box, where it can be read and still be added.
  useEffect(() => {
    if (issue?.status !== "closed" || busy || !closingNote.trim()) return;
    setClosing(false);
    setClosingNote("");
    if (closingNote.trim() !== issue.closingNote) {
      setUpdate((current) => ({ ...current, moved: true, note: [current.note, closingNote].filter((text) => text.trim()).join("\n") }));
    }
  }, [issue, busy, closingNote, setClosingNote, setUpdate]);

  function landed(next, kind, key) {
    setState({ status: "ready", issue: next, refusal: null });
    setUncertain(null);
    if (KEYED.has(kind)) delete keys.current[kind];
    if (kind === "close") { setClosing(false); setClosingNote(""); }
    if (next.status !== "closed") setUpdate((current) => (current.moved ? { ...current, moved: false } : current));
    if (kind === "update") setUpdate(NO_UPDATE);
    if (kind === "case" || kind === "task") setConverting("");
    setNotice({ kind, tone: "status", key });
    onChanged?.(next);
  }

  // One write: a refusal names its cause and keeps what was entered; a stale
  // revision reads the issue again; a lost answer keeps the request for Check
  // again (a keyed write is sent again with its key, which never applies it
  // twice; a status change is checked by reading the issue).
  async function perform({ kind, call, matches, savedKey, failedKey }) {
    setBusy(kind);
    setNotice(null);
    try {
      const next = await call();
      if (live.current) landed(next, kind, savedKey);
    } catch (error) {
      if (!live.current) return;
      const refused = workplaceIssueWriteRefusalKey(error);
      if (refused === "workplaceIssues.changed") {
        const current = await read();
        if (current && matches?.(current)) { landed(current, kind, savedKey); return; }
        setUncertain(null);
        setNotice({ kind, tone: "error", key: refused });
        return;
      }
      if (refused) {
        if (STARTS_ANEW.has(refused)) delete keys.current[kind];
        setUncertain(null); setNotice({ kind, tone: "error", key: refused, retry: false }); return;
      }
      if (KEYED.has(kind)) {
        setUncertain({ kind, call, matches, savedKey, failedKey });
        setNotice({ kind, tone: "error", key: "workplaceIssues.detail.unconfirmed" });
        return;
      }
      const current = await read();
      if (current && matches?.(current)) { landed(current, kind, savedKey); return; }
      if (current) { setUncertain(null); setNotice({ kind, tone: "error", key: failedKey, retry: true }); return; }
      setUncertain({ kind, check: true, call, matches, savedKey, failedKey });
      setNotice({ kind, tone: "error", key: "workplaceIssues.detail.statusUncheckable" });
    } finally {
      if (live.current) setBusy("");
    }
  }

  const run = (spec) => (busy ? undefined : runBusyWrite(lock, "issue", () => perform(spec)));

  function checkAgain() {
    const pending = uncertain;
    if (!pending) return undefined;
    if (!pending.check) return run(pending);
    return runBusyWrite(lock, "issue", async () => {
      setBusy(pending.kind);
      try {
        const current = await read();
        if (!live.current) return;
        if (current && pending.matches(current)) landed(current, pending.kind, pending.savedKey);
        else if (current) { setUncertain(null); setNotice({ kind: pending.kind, tone: "error", key: pending.failedKey, retry: true }); }
      } finally { if (live.current) setBusy(""); }
    });
  }

  const closingTooLong = tooLongLine(t, lang, closingNote, WORKPLACE_ISSUE_NOTE_MAX);
  const updateTooLong = tooLongLine(t, lang, updateNote, WORKPLACE_ISSUE_NOTE_MAX, "workplaceIssues.detail.updateTooLong");
  const taskTooLong = tooLongLine(t, lang, taskTitle, WORKPLACE_ISSUE_TITLE_MAX);

  // A press with a text that is too long sends nothing and goes to its box,
  // where the line under it says why, again also when the person is there already.
  const goTo = (field) => { field.current?.focus(); setHeldPresses((count) => count + 1); };
  function changeStatus(status) {
    if (!issue) return undefined;
    const note = status === "closed" ? closingNote.trim() : null;
    if (status === "closed" && !note) { setNotice({ kind: "close", tone: "error", key: "workplaceIssues.detail.closingNoteRequired" }); return undefined; }
    if (status === "closed" && closingTooLong) { goTo(closingBox); return undefined; }
    const revision = issue.revision;
    const kind = status === "closed" ? "close" : "status";
    return run({
      kind, savedKey: "workplaceIssues.detail.statusSaved", failedKey: "workplaceIssues.detail.statusFailed",
      call: async () => {
        const send = () => api.setStatus({ issueId: issue.id, status, note, expectedRevision: revision });
        const next = await (note ? closingWrite.save(send) : send());
        if (note) closingSaved(closingNote);
        return next;
      },
      matches: (current) => current.status === status && (status !== "closed" || current.closingNote === note),
    });
  }

  function addUpdate(event) {
    event?.preventDefault?.();
    const note = updateNote.trim();
    if (!note) { setNotice({ kind: "update", tone: "error", key: "workplaceIssues.detail.updateRequired" }); return undefined; }
    if (updateTooLong) { goTo(updateBox); return undefined; }
    const request = requestFor(update.request, note);
    const sent = { ...update, request };
    setUpdate(sent);
    return run({
      kind: "update", savedKey: "workplaceIssues.detail.updateAdded", failedKey: "workplaceIssues.detail.updateFailed",
      call: async () => {
        const next = await updateWrite.save(() => api.addUpdate({ issueId: issue.id, note, requestKey: request.key }));
        updateSaved(sent);
        return next;
      },
    });
  }

  const startCase = () => leaveConvert(fillCase);
  const startTask = () => leaveConvert(fillTask);
  function fillCase() {
    setConverting("case");
    setNotice(null);
    // The case type select stands empty until the person chooses; a
    // list of one shows that one, and the request carries it too.
    const choices = caseTypeChoices(caseTypes, { shutOffAndLegalThreatEnabled });
    const caseType = choices.length === 1 ? choices[0] : "";
    const values = { title: issue.title, description: issue.description ?? "", incidentDate: issue.raisedOn ?? "", caseType };
    const named = issue.members ?? [];
    const member = named.length === 1 ? named[0].userId : "";
    convertBase.current = convertText({ caseValues: values, caseMember: member, taskTitle });
    setCaseValues(values);
    setCaseMember(member);
    setMemberSearch({ state: "idle", rows: [] });
    setMemberQuery("");
  }
  function fillTask() {
    setConverting("task");
    setNotice(null);
    convertBase.current = convertText({ caseValues, caseMember, taskTitle: issue.title });
    setTaskTitle(issue.title);
  }

  const caseChoices = [
    ...(issue?.members ?? []).map((row) => ({ userId: row.userId, label: row.name || "" })),
    ...memberSearch.rows.filter((row) => !(issue?.members ?? []).some((named) => named.userId === row.userId))
      .map((row) => ({ userId: row.userId, label: row.label, ambiguous: row.ambiguous })),
  ];

  async function findMember(event) {
    event?.preventDefault?.();
    const needle = memberQuery.trim();
    if (needle.length < 2 || !searchMembers) { setMemberSearch({ state: "short", rows: [] }); return; }
    setMemberSearch({ state: "loading", rows: [] });
    try {
      const found = await searchMembers(needle);
      const rows = labelCaseMemberCandidates(found.candidates, (field) => t(`caseIntake.distinction.${field}`));
      if (live.current) setMemberSearch({ state: "ready", rows, capped: found.has_more });
    } catch {
      if (live.current) setMemberSearch({ state: "failed", rows: [] });
    }
  }

  function openCase(event) {
    event?.preventDefault?.();
    const member = caseChoices.find((row) => row.userId === caseMember);
    if (!member) { setNotice({ kind: "case", tone: "error", key: "workplaceIssues.convert.memberRequired" }); return undefined; }
    if (member.ambiguous) { setNotice({ kind: "case", tone: "error", key: "workplaceIssues.convert.memberAmbiguous" }); return undefined; }
    const choices = caseTypeChoices(caseTypes, { shutOffAndLegalThreatEnabled });
    if (!choices.includes(caseValues.caseType)) {
      setNotice({ kind: "case", tone: "error", key: choices.length ? "caseIntake.wizard.chooseType" : "caseIntake.noCaseTypes" });
      return undefined;
    }
    const caseFields = Object.fromEntries(Object.entries({ ...caseValues, assignSelf: true })
      .filter(([, value]) => value !== "" && value !== undefined && value !== null));
    const requestKey = keyFor("case", [member.userId, caseFields]);
    return run({
      kind: "case", savedKey: "workplaceIssues.convert.caseOpened", failedKey: "workplaceIssues.convert.failed",
      call: converted(() => api.convertToCase({ issueId: issue.id, memberId: member.userId, caseFields, requestKey })),
    });
  }

  function makeTask(event) {
    event?.preventDefault?.();
    const title = taskTitle.trim();
    if (!title) { setNotice({ kind: "task", tone: "error", key: "workplaceIssues.convert.taskRequired" }); return undefined; }
    if (taskTooLong) { goTo(taskBox); return undefined; }
    const requestKey = keyFor("task", title);
    return run({
      kind: "task", savedKey: "workplaceIssues.convert.taskMade", failedKey: "workplaceIssues.convert.failed",
      call: converted(() => api.convertToTask({ issueId: issue.id, title, requestKey })),
    });
  }

  const noticeFor = (kind) => (notice?.kind === kind || uncertain?.kind === kind) && (
    <div>
      <p role={(notice?.tone ?? "error") === "error" ? "alert" : "status"}>{t(notice?.key ?? "workplaceIssues.detail.unconfirmed", { max: WORKPLACE_ISSUE_NOTE_MAX })}</p>
      {uncertain?.kind === kind && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy === kind} onClick={() => void checkAgain()}>{t("workplaceIssues.form.checkAgain")}</BusyButton>}
    </div>
  );

  const back = <button type="button" className="cwk-btn cwk-btn--ghost" onClick={onBack}>{t("workplaceIssues.detail.back")}</button>;

  if (state.status === "loading" && !issue) return <section className="workplace-issue-detail">{back}<p role="status">{t("workplaceIssues.detail.loading")}</p></section>;
  if (state.status === "refused") return <section className="workplace-issue-detail">{back}<p role="alert">{t(state.refusal)}</p></section>;
  if (!issue) {
    return (
      <section className="workplace-issue-detail">
        {back}
        <p role="alert">{t("workplaceIssues.detail.loadFailed")}</p>
        <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void read()}>{t("workplaceIssues.retryLoad")}</button>
      </section>
    );
  }

  const hidden = Math.max(0, Number(issue.membersCount ?? 0) - (issue.members?.length ?? 0));
  // While a write's answer is unknown, every other write waits for Check again.
  const held = uncertain ? t("workplaceIssues.form.checkFirst") : null;
  const hold = { pending: Boolean(busy), disabled: Boolean(uncertain), disabledReason: held };
  const closed = issue.status === "closed";
  const day = (value) => deadlineDayText(value, lang, { year: true });
  const loggedBy = issue.loggedByYou ? t("workplaceIssues.detail.byYou") : issue.loggedByName || (issue.loggedByFormer ? t("workplaceIssues.detail.former") : t("workplaceIssues.history.someone"));

  if (editing) {
    return (
      <section className="workplace-issue-detail">
        <WorkplaceIssueForm api={api} chapterId={issue.chapterId} worksites={worksites} worksitesKnown={worksitesKnown} today={today} zoneName={zoneName} issue={issue} searchMembers={searchMembers}
          onCancel={() => setEditing(false)}
          onSaved={(next, { stale } = {}) => { setState({ status: "ready", issue: next, refusal: null }); onChanged?.(next); if (!stale) setEditing(false); }} />
      </section>
    );
  }

  return (
    <section className="workplace-issue-detail" aria-labelledby={ids.heading}>
      {back}
      <header className="workplace-issue-detail__head">
        <h3 id={ids.heading}>{issue.title}</h3>
        <WorkplaceIssueStatusChip status={issue.status} />
      </header>
      <dl className="workplace-issue-detail__facts">
        <dt>{t("workplaceIssues.detail.worksite")}</dt><dd>{workplaceIssueWorksite(issue, t)}</dd>
        <dt>{t("workplaceIssues.detail.raisedOn")}</dt><dd>{day(issue.raisedOn)}</dd>
        <dt>{t("workplaceIssues.detail.loggedBy")}</dt><dd>{loggedBy}</dd>
        <dt>{t("workplaceIssues.detail.members")}</dt>
        <dd>
          {Number(issue.membersCount ?? 0) === 0 ? t("workplaceIssues.noMembers") : <>
            {(issue.members ?? []).map((row) => row.name).filter(Boolean).join(", ")}
            {hidden > 0 && <>{(issue.members ?? []).length ? " · " : ""}{t(countKey("workplaceIssues.detail.membersHidden", hidden), { count: formatCount(hidden, lang) })}</>}
          </>}
        </dd>
      </dl>
      <h4>{t("workplaceIssues.detail.description")}</h4>
      {issue.descriptionWithReport
        ? <p className="cwk-note" role="note">{t("workplaceIssues.detail.descriptionWithReport")}</p>
        : <p className="workplace-issue-detail__text">{issue.description}</p>}
      {closed && issue.closingNote && <><h4>{t("workplaceIssues.detail.closingNote")}</h4><p className="workplace-issue-detail__text">{issue.closingNote}</p></>}
      <ul className="workplace-issue-detail__links">
        {issue.caseLinked && (issue.caseReference
          ? <li>{t("workplaceIssues.link.caseWithReference", { reference: issue.caseReference })}{onOpenCase && issue.caseId && <>{" "}<button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => onOpenCase(issue.caseId)}>{t("workplaceIssues.link.openCase", { reference: issue.caseReference })}</button></>}</li>
          : <li>{t("workplaceIssues.link.case")} <span className="cwk-note">{t("workplaceIssues.link.caseHidden")}</span></li>)}
        {issue.taskId && <li>{t("workplaceIssues.link.task", { title: issue.taskTitle ?? "" })}{onOpenTask && <>{" "}<button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => onOpenTask(issue.taskId)}>{t("workplaceIssues.link.openTask")}</button></>}</li>}
        {issue.sourceIntakeReportId && <li>{t("workplaceIssues.link.source")}</li>}
      </ul>
      <div className="cwk-actions">
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} onClick={() => { setEditing(true); setNotice(null); }}>{t("workplaceIssues.detail.edit")}</BusyButton>
      </div>

      <section aria-labelledby={ids.close}>
        <h4 id={ids.close}>{t("workplaceIssues.detail.statusTitle")}</h4>
        <div className="cwk-actions">
          {issue.status === "in_progress" && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} onClick={() => void changeStatus("open")}>{t("workplaceIssues.detail.markOpen")}</BusyButton>}
          {issue.status === "open" && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} onClick={() => void changeStatus("in_progress")}>{t("workplaceIssues.detail.markInProgress")}</BusyButton>}
          {!closed && !closing && <BusyButton type="button" className="cwk-btn cwk-btn--soft" {...hold} onClick={() => { setClosing(true); setNotice(null); }}>{t("workplaceIssues.detail.close")}</BusyButton>}
          {closed && <BusyButton type="button" className="cwk-btn cwk-btn--soft" {...hold} onClick={() => void changeStatus("open")}>{t("workplaceIssues.detail.reopen")}</BusyButton>}
        </div>
        {closed && <p className="cwk-note">{t("workplaceIssues.detail.reopenHint")}</p>}
        {closing && !closed && (
          <form className="stack-form" onSubmit={(event) => { event.preventDefault(); void changeStatus("closed"); }} noValidate>
            <Field label={t("workplaceIssues.detail.closingNote")} hint={t("workplaceIssues.detail.closingNoteHint", { max: WORKPLACE_ISSUE_NOTE_MAX })}
              error={closingTooLong ? <TooLong key={heldPresses} text={closingTooLong} /> : notice?.kind === "close" && notice.key === "workplaceIssues.detail.closingNoteRequired" ? t(notice.key) : undefined}>
              <BusyTextarea ref={closingBox} value={closingNote} onChange={(event) => { setClosingNote(event.target.value); setNotice(null); }} rows={3} required pending={busy === "close"} disabled={Boolean(uncertain)} />
            </Field>
            <div className="cwk-actions">
              <BusyButton type="submit" className="cwk-btn cwk-btn--soft" {...hold}>{busy === "close" ? t("workplaceIssues.detail.statusSaving") : t("workplaceIssues.detail.confirmClose")}</BusyButton>
              <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} onClick={() => leaveForms(`issue:${issueId}:closing`, () => { setClosing(false); setClosingNote(""); setNotice(null); })}>{t("workplaceIssues.form.cancel")}</BusyButton>
            </div>
          </form>
        )}
        {/* A status that did not change is tried again with the same button above. */}
        {notice?.key !== "workplaceIssues.detail.closingNoteRequired" && (noticeFor("status") || noticeFor("close"))}
      </section>

      <section className="workplace-issue-detail__convert">
        <h4>{t("workplaceIssues.convert.title")}</h4>
        {closed ? <p className="cwk-note">{t("workplaceIssues.convert.closedHelp")}</p> : <>
          <p className="cwk-note">{t("workplaceIssues.convert.help")}</p>
          <div className="cwk-actions">
            {!issue.caseLinked && converting !== "case" && <BusyButton type="button" className="cwk-btn cwk-btn--soft" {...hold} onClick={startCase}>{t("workplaceIssues.convert.toCase")}</BusyButton>}
            {!issue.taskId && converting !== "task" && <BusyButton type="button" className="cwk-btn cwk-btn--soft" {...hold} onClick={startTask}>{t("workplaceIssues.convert.toTask")}</BusyButton>}
          </div>
        </>}
        {converting === "case" && !closed && (
          <form className="stack-form workplace-issue-detail__case" onSubmit={openCase} noValidate>
            <h5>{t("workplaceIssues.convert.caseTitle")}</h5>
            <Field label={t("workplaceIssues.convert.member")} hint={t("workplaceIssues.convert.memberHint")}
              error={notice?.kind === "case" && notice.key.startsWith("workplaceIssues.convert.member") ? t(notice.key) : undefined}>
              <BusySelect value={caseMember} onChange={(event) => { setCaseMember(event.target.value); setNotice(null); }} pending={busy === "case"} disabled={Boolean(uncertain)}>
                <option value="">{t("workplaceIssues.convert.memberChoose")}</option>
                {caseChoices.map((row) => <option key={row.userId} value={row.userId}>{row.label}</option>)}
              </BusySelect>
            </Field>
            {searchMembers && <div className="workplace-issue-detail__search">
              <label htmlFor={ids.search}>{t("workplaceIssues.form.memberSearch")}</label>
              <BusyInput id={ids.search} type="search" value={memberQuery} pending={busy === "case"} disabled={Boolean(uncertain)}
                onChange={(event) => setMemberQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void findMember(event); } }} />
              <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} pending={Boolean(busy) || memberSearch.state === "loading"} onClick={(event) => void findMember(event)}>{t("workplaceIssues.form.memberSearchButton")}</BusyButton>
              {memberSearch.state === "short" && <p className="cwk-note" role="status">{t("workplaceIssues.form.memberSearchShort")}</p>}
              {memberSearch.state === "failed" && <p role="alert">{t("workplaceIssues.form.memberSearchFailed")}</p>}
              {memberSearch.state === "ready" && memberSearch.capped && <p className="cwk-note" role="status">{t("caseIntake.memberSearchCapped")}</p>}
              {memberSearch.state === "ready" && memberSearch.rows.length === 0 && <p role="status">{t("workplaceIssues.form.memberSearchEmpty")}</p>}
            </div>}
            <CaseDetailsFields pending={busy === "case"} disabled={Boolean(uncertain)} values={caseValues}
              onFieldChange={(name, value) => { setCaseValues((current) => ({ ...current, [name]: value })); setNotice(null); }} />
            <div className="cwk-actions">
              <BusyButton type="submit" className="cwk-btn cwk-btn--soft" {...hold}>{busy === "case" ? t("workplaceIssues.convert.opening") : t("workplaceIssues.convert.openCase")}</BusyButton>
              <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} onClick={() => leaveConvert(stopConverting)}>{t("workplaceIssues.convert.cancel")}</BusyButton>
            </div>
          </form>
        )}
        {converting === "task" && !closed && (
          <form className="stack-form workplace-issue-detail__task" onSubmit={makeTask} noValidate>
            <h5>{t("workplaceIssues.convert.taskTitle")}</h5>
            <Field label={t("workplaceIssues.convert.taskName")} hint={t("workplaceIssues.convert.taskHint", { max: WORKPLACE_ISSUE_TITLE_MAX })}
              error={taskTooLong ? <TooLong key={heldPresses} text={taskTooLong} /> : notice?.kind === "task" && notice.key === "workplaceIssues.convert.taskRequired" ? t(notice.key) : undefined}>
              <BusyInput ref={taskBox} value={taskTitle} onChange={(event) => { setTaskTitle(event.target.value); setNotice(null); }} required pending={busy === "task"} disabled={Boolean(uncertain)} />
            </Field>
            <div className="cwk-actions">
              <BusyButton type="submit" className="cwk-btn cwk-btn--soft" {...hold}>{busy === "task" ? t("workplaceIssues.convert.making") : t("workplaceIssues.convert.makeTask")}</BusyButton>
              <BusyButton type="button" className="cwk-btn cwk-btn--ghost" {...hold} onClick={() => leaveConvert(stopConverting)}>{t("workplaceIssues.convert.cancel")}</BusyButton>
            </div>
          </form>
        )}
        {(notice?.kind === "case" ? !notice.key.startsWith("workplaceIssues.convert.member") : true) && noticeFor("case")}
        {(notice?.kind === "task" ? notice.key !== "workplaceIssues.convert.taskRequired" : true) && noticeFor("task")}
      </section>

      <form className="stack-form workplace-issue-detail__update" onSubmit={addUpdate} noValidate aria-labelledby={ids.update}>
        <h4 id={ids.update}>{t("workplaceIssues.detail.updateTitle")}</h4>
        {closed && update.moved && updateNote.trim() && <p className="cwk-note" role="status">{t("workplaceIssues.detail.closingNoteMoved")}</p>}
        <Field label={t("workplaceIssues.detail.updateTitle")} hint={t("workplaceIssues.detail.updateHint", { max: WORKPLACE_ISSUE_NOTE_MAX, count: [...updateNote.trim()].length })}
          error={updateTooLong ? <TooLong key={heldPresses} text={updateTooLong} /> : notice?.kind === "update" && notice.key === "workplaceIssues.detail.updateRequired" ? t(notice.key) : undefined}>
          <BusyTextarea ref={updateBox} value={updateNote} onChange={(event) => { setUpdateNote(event.target.value); setNotice(null); }} rows={3} pending={busy === "update"} disabled={Boolean(uncertain)} />
        </Field>
        <BusyButton type="submit" className="cwk-btn cwk-btn--soft" {...hold}>{t("workplaceIssues.detail.addUpdate")}</BusyButton>
        {notice?.key !== "workplaceIssues.detail.updateRequired" && noticeFor("update")}
      </form>

      <section className="workplace-issue-detail__history">
        <h4>{t("workplaceIssues.detail.historyTitle")}</h4>
        {(issue.history ?? []).length === 0 ? <p>{t("workplaceIssues.detail.historyEmpty")}</p> : (
          <ol>
            {issue.history.map((row, index) => (
              <li key={`${row.at}-${index}`}>
                <p>
                  {t(`workplaceIssues.history.${row.kind}`, {
                    actor: actorName(row, t),
                    member: memberName(row, t),
                    from: row.fromStatus ? t(`workplaceIssues.status.${row.fromStatus}`) : "",
                    to: row.toStatus ? t(`workplaceIssues.status.${row.toStatus}`) : "",
                  })}
                  {" · "}<time dateTime={row.at}>{formatZoneInstant(row.at, lang, zone)}</time>
                </p>
                {row.note && <p className="workplace-issue-detail__text">{row.note}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </section>
  );
}

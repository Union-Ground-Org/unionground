// REQ-UG-STEWARD-SENIORITY-LIST-AND-BID-TRACKER-20261030: the
// chapter seniority list and bid tracker in Steward tools (and the
// coordinator desk). Everything is the server's: the list in seniority order,
// a member picker, an import preview that writes nothing, bid windows with
// each bid beside the bidder's seniority, and members' questions.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeptAgain, useKeptDraft, useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useEvidenceUploadPractice } from "../../lib/evidenceUploadPractice.js";
import { uploadPracticeErrorKey, UPLOAD_PRACTICE_NOTICE_KEY } from "../../lib/attachmentPracticeHint.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { runBusyWrite, useBusyScope } from "../../lib/busyWrite.js";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { formatReaderMoment, readOnBothClocks } from "../../lib/i18n/readerMoment.js";
import { useGroupEntryZone, useGroupTimeZone, useViewerTimeZone } from "../../lib/groupTimeZones.js";
import { GroupClockNote, GroupInstantInput } from "../../components/GroupTimeInput.jsx";
import { regionalDatePattern } from "../../lib/regionalFormats.js";
import { BIDS_CHANGED_EVENT, SENIORITY_IMPORT_MAX_ROWS, awardNeedsReason, bidWindowAcceptsBids, notifyBidsChanged, parseSeniorityFile, passedOverBidders, refusalDetail, upcomingBidDeadlines } from "./api.js";
import "../../lib/i18n/features/seniorityStrings.js";
import "./seniority.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const plural = (t, key, count) => t(`${key}.${count === 1 ? "one" : "other"}`, { count });
// A seniority date is a calendar day: "Jan 15, 2008" / "15 ene 2008", as the
// rest of the website prints a day (#10026); anything else shows as stored.
const seniorityDay = (value, lang) => formatCalendarDay(value, lang) || value;

// Only the latest read may settle a list: a response that lands after a newer
// read started (a refresh, or a page of an older list) is dropped.
function useSeniorityList(api, chapterId, source = "list", refreshKey = 0) {
  const [state, setState] = useState({ phase: "loading", items: [], nextCursor: null, openQuestions: 0 });
  const generation = useRef(0);
  const load = useCallback(async (cursor = null) => {
    const mine = ++generation.current;
    try {
      const page = await (source === "listArchived" ? api.listArchived(chapterId, cursor) : api.list(chapterId, cursor));
      if (mine !== generation.current) return;
      setState((current) => ({
        phase: "ready",
        items: cursor ? [...current.items, ...(page?.items ?? [])] : (page?.items ?? []),
        nextCursor: page?.nextCursor ?? null,
        unitScoped: page?.unitScoped === true,
        openQuestions: Number.isInteger(page?.openQuestions) ? page.openQuestions : 0,
      }));
    } catch {
      if (mine !== generation.current) return;
      // #9463: a failed refresh keeps the rows on screen (and any form in
      // them) and says so above them; only a first read with nothing shown
      // becomes the error state.
      setState((current) => {
        if (cursor) return { ...current, moreFailed: true };
        return current.items.length ? { ...current, stale: true, moreFailed: false } : { phase: "error", items: [], nextCursor: null, openQuestions: 0 };
      });
    }
  }, [api, chapterId, source]);
  useEffect(() => { load(); }, [load, refreshKey]);
  return [state, load];
}

// #9463: "not saved" only for a refusal the database answered (a SQLSTATE or
// PostgREST request code). No reply, a lost connection, a timeout or a busy
// pool leave the outcome unknown: say so and read what is shown again.
const UNCONFIRMED = "seniority.writeUnconfirmed";
function seniorityWriteFailureKey(error, refusedKey) {
  const code = String(error?.code ?? "");
  if (/^PGRST[1-9]\d\d$/u.test(code)) return refusedKey;
  return /^[0-9A-Z]{5}$/u.test(code) && !/^(08|53|57|58|XX)/u.test(code) ? refusedKey : UNCONFIRMED;
}

// One line per slot (an answer, a row's award, the bid form, each window
// button). Only a group's latest attempt sets its lines or refreshes.
function useWriteFeedback() {
  const [lines, setLines] = useState({});
  const latest = useRef({});
  const show = useCallback((group, slot, key) => {
    latest.current[group] = (latest.current[group] ?? 0) + 1;
    setLines((current) => Object.fromEntries([...Object.entries(current).filter(([name]) => name !== group && !name.startsWith(`${group}:`)), [slot, key]]));
    return latest.current[group];
  }, []);
  const run = useCallback(async (group, slot, write, refusedKey, refresh) => {
    const mine = show(group, slot, null);
    let outcome = { ok: true };
    // refusedKey may read the refusal (an award that needs a reason).
    try { outcome.value = await write(); } catch (error) { outcome = { ok: false, error, key: seniorityWriteFailureKey(error, typeof refusedKey === "function" ? refusedKey(error) : refusedKey) }; }
    if (latest.current[group] !== mine) return { ok: false, superseded: true };
    setLines((current) => ({ ...current, [slot]: outcome.ok ? null : outcome.key }));
    if (outcome.ok || outcome.key === UNCONFIRMED) refresh?.();
    return outcome;
  }, [show]);
  return { lines, show, run };
}

function AnswerForm({ entry, api, onDone }) {
  const { t } = useLang();
  const id = useId();
  // A menu press keeps what is typed in this file's forms (keptDrafts.jsx).
  const [answer, setAnswer, answerSaved, { save, saving }] = useKeptDraft(`seniority:${entry.id}:answer`, "", {
    label: () => t("leave.seniorityAnswer"), isEmpty: (value) => !value.trim(),
  });
  // A failed answer says so beside the button and keeps the text.
  const [running, setSending] = useState(false);
  const sending = running || saving;
  // #8435: the save keeps keyboard focus while its write runs (a pending
  // control, not a disabled one), and a synchronous lock refuses a second
  // submit before React commits sending.
  const busyWriteRef = useRef(new Set());
  const { lines, run } = useWriteFeedback();
  return <form className="seniority-inline-form" onSubmit={(event) => {
    event.preventDefault();
    if (!answer.trim() || saving) return;
    void runBusyWrite(busyWriteRef, "answer", async () => {
      setSending(true);
      try {
        const outcome = await run("answer", "answer", () => save(() => api.answer(entry.id, answer.trim())), "seniority.answerError", onDone);
        if (outcome.ok) answerSaved(answer);
      } finally {
        setSending(false);
      }
    }, event);
  }}>
    <div className="seniority-field">
      <label htmlFor={id}>{t("seniority.answerLabel", { name: entry.name })}</label>
      <input id={id} value={answer} maxLength={1000} onChange={(event) => setAnswer(event.target.value)} />
    </div>
    <BusyButton type="submit" className="cwk-btn cwk-btn--ghost" pending={sending}>{t("seniority.answerSave")}</BusyButton>
    {lines.answer && <p role="alert">{t(lines.answer)}</p>}
  </form>;
}

function SeniorityArchiveButton({ entry, api, onChanged, restore = false }) {
  const { t } = useLang();
  const id = useId();
  const busyWriteRef = useRef(new Set());
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { lines, run } = useWriteFeedback();
  const action = restore ? "restore" : "archive";
  const labelKey = `seniority.${action}`;
  const failure = lines[action] === UNCONFIRMED ? `${labelKey}Unconfirmed` : lines[action];

  function change() {
    return runBusyWrite(busyWriteRef, action, async () => {
      setPending(true);
      try {
        await run(action, action, () => (restore ? api.restore(entry.id) : api.archive(entry.id)), `${labelKey}Error`, onChanged);
      } finally {
        setPending(false);
        setConfirming(false);
      }
    });
  }

  return <>
    <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={pending} aria-label={t(`${labelKey}Named`, { name: entry.name })} aria-describedby={failure ? id : undefined} onClick={restore ? change : () => setConfirming(true)}>{t(labelKey)}</BusyButton>
    {failure && <p id={id} role="alert">{t(failure)}</p>}
    {confirming && <ConfirmActionDialog title={t("seniority.archiveConfirm", { name: entry.name })}
      effects={[t("seniority.archiveEffect")]} undo={t("seniority.archiveUndo")}
      confirmLabel={t("seniority.archive")} busy={pending} onConfirm={change} onClose={() => { if (!pending) setConfirming(false); }} />}
  </>;
}

function ArchivedSeniority({ api, chapterId, refreshKey, onRestored }) {
  const { t, lang } = useLang();
  const [list, load] = useSeniorityList(api, chapterId, "listArchived", refreshKey);
  return <>
    {list.phase === "loading" && <p role="status">{t("seniority.archivedLoading")}</p>}
    {(list.phase === "error" || list.stale) && <p role="alert">{t("seniority.archivedLoadError")} <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => load()}>{t("seniority.retry")}</button></p>}
    {list.phase === "ready" && list.unitScoped && <p>{t("seniority.archivedUnitScope")}</p>}
    {list.phase === "ready" && list.items.length === 0 && <p>{t(list.unitScoped ? "seniority.archivedEmptyUnits" : "seniority.archivedEmpty")}</p>}
    {list.items.length > 0 && <ul className="seniority-rows">
      {list.items.map((entry) => <li key={entry.id}>
        <strong>{entry.name}</strong> · {seniorityDay(entry.seniorityDate, lang)}{entry.classification ? ` · ${entry.classification}` : ""}{" "}
        <SeniorityArchiveButton entry={entry} api={api} restore onChanged={onRestored} />
      </li>)}
    </ul>}
    {list.nextCursor && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => load(list.nextCursor)}>{t("seniority.showMore")}</button>}
    {list.moreFailed && <p role="alert">{t("seniority.entriesMoreError")}</p>}
  </>;
}

// A search over the chapter's active members (search_chapter_seniority_members)
// and a choice among the matches, for an entry or a bid.
function MemberPicker({ api, chapterId, value, name, onChange, idPrefix }) {
  const { t } = useLang();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState({ phase: "loading", members: [], api, chapterId });
  const [attempt, setAttempt] = useState(0);
  const input = useRef(null);
  const statusId = `${idPrefix}-member-search-status`;
  useEffect(() => {
    let live = true;
    const scope = { api, chapterId };
    setSearch((previous) => ({
      ...scope,
      phase: "loading",
      members: previous.api === api && previous.chapterId === chapterId ? previous.members : [],
    }));
    Promise.resolve().then(() => api.searchMembers(chapterId, query))
      .then((rows) => { if (live) setSearch({ ...scope, phase: "ready", members: Array.isArray(rows) ? rows : [] }); })
      .catch(() => { if (live) setSearch({ ...scope, phase: "error", members: [] }); });
    return () => { live = false; };
  }, [api, chapterId, query, attempt]);
  const { members, phase } = search.api === api && search.chapterId === chapterId
    ? search : { phase: "loading", members: [] };
  const status = phase === "error" ? t("seniority.memberSearchFailed")
    : phase === "loading" ? t("seniority.memberSearchLoading")
      : query.trim() && members.length === 0 ? t("seniority.memberSearchEmpty") : "";
  return <>
    <div className="seniority-field">
      <label htmlFor={`${idPrefix}-find`}>{t("seniority.findMember")}</label>
      <input ref={input} id={`${idPrefix}-find`} type="search" value={query} maxLength={80} aria-describedby={status ? statusId : undefined} onChange={(event) => setQuery(event.target.value)} />
    </div>
    <div className="seniority-field">
      <label htmlFor={`${idPrefix}-member`}>{t("seniority.member")}</label>
      <select id={`${idPrefix}-member`} required value={value} onChange={(event) => onChange(event.target.value, members.find((member) => member.userId === event.target.value)?.name ?? "")}>
        <option value="">{t("seniority.chooseMember")}</option>
        {/* Chosen before, and not among the people found now. */}
        {value && name && !members.some((member) => member.userId === value) && <option value={value}>{name}</option>}
        {members.map((member) => <option key={member.userId} value={member.userId}>{member.name}{member.listed ? ` ${t("seniority.listed")}` : ""}</option>)}
      </select>
    </div>
    <SpokenMessage as="span" id={statusId} className="seniority-form__note">{status}</SpokenMessage>
    {phase === "error" && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => {
      input.current?.focus();
      setAttempt((current) => current + 1);
    }}>{t("seniority.retry")}</button>}
  </>;
}

const NEW_ENTRY = Object.freeze({ userId: "", memberName: "", seniorityDate: "", classification: "", tieBreakNote: "" });

function EntryForm({ api, chapterId, onSaved }) {
  const { t } = useLang();
  const id = useId();
  const [form, setForm, formSaved, { save, saving }] = useKeptDraft(`seniority.entry:${chapterId}`, NEW_ENTRY, { label: () => t("leave.seniorityEntry") });
  const [notice, setNotice] = useState(null);
  const [running, setRunning] = useState(false);
  const busyWriteRef = useRef(new Set());
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  return <form className="seniority-form seniority-section" onSubmit={(event) => {
    event.preventDefault();
    if (saving) return;
    void runBusyWrite(busyWriteRef, "entry", async () => {
      setNotice(null);
      setRunning(true);
      try {
        const { memberName: _shown, ...entry } = form;
        await save(() => api.save(chapterId, entry));
        formSaved(form);
        setNotice({ role: "status", text: t("seniority.saved") });
        onSaved();
      } catch (error) {
        setNotice({ role: "alert", text: t(refusalDetail(error) === "seniority_entry_archived" ? "seniority.saveArchived" : "seniority.saveError") });
      } finally {
        setRunning(false);
      }
    }, event);
  }}>
    <h3>{t("seniority.addTitle")}</h3>
    <MemberPicker api={api} chapterId={chapterId} value={form.userId} name={form.memberName} onChange={(userId, memberName) => setForm((current) => ({ ...current, userId, memberName }))} idPrefix={id} />
    <div className="seniority-field">
      <label htmlFor={`${id}-date`}>{t("seniority.date")}</label>
      <input id={`${id}-date`} type="date" required value={form.seniorityDate} onChange={set("seniorityDate")} />
    </div>
    <div className="seniority-field">
      <label htmlFor={`${id}-class`}>{t("seniority.classification")}</label>
      <input id={`${id}-class`} maxLength={120} value={form.classification} onChange={set("classification")} />
    </div>
    <div className="seniority-field">
      <label htmlFor={`${id}-tie`}>{t("seniority.tieBreak")}</label>
      <input id={`${id}-tie`} maxLength={300} value={form.tieBreakNote} onChange={set("tieBreakNote")} />
    </div>
    <div className="seniority-form__actions"><BusyButton type="submit" className="cwk-btn cwk-btn--green" pending={running || saving}>{t("seniority.save")}</BusyButton></div>
    {notice && <p role={notice.role}>{notice.text}</p>}
  </form>;
}

function ImportForm({ api, chapterId, onSaved }) {
  const { t, regionalFormats } = useLang();
  const practice = useEvidenceUploadPractice();
  const id = useId();
  const [rows, setRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [resume, setResume] = useState(null);
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null);
  const filePicker = useRef(null);
  const generation = useRef(0);
  const busyWriteRef = useRef(new Set());
  useLayoutEffect(() => () => { generation.current += 1; }, []);

  async function chooseFile(event) {
    if (busyWriteRef.current.has("import")) return;
    const file = event.target.files?.[0];
    const mine = ++generation.current;
    setPreview(null);
    setResume(null);
    setPending(null);
    setNotice(null);
    setRows(null);
    try {
      const parsed = file ? parseSeniorityFile(await file.text()) : [];
      if (mine === generation.current) setRows(parsed);
    } catch {
      if (mine !== generation.current) return;
      setRows([]);
      setNotice({ role: "alert", text: t("seniority.importError") });
    }
  }

  async function previewFile() {
    setNotice(null);
    if (!rows.length) {
      setNotice({ role: "alert", text: t("seniority.importEmpty") });
      return;
    }
    const mine = ++generation.current;
    setPreview(null);
    setPending({ apply: false, done: 0, total: rows.length });
    const checked = [];
    const batches = [];
    const earlierEmails = new Set();
    try {
      for (let offset = 0; offset < rows.length; offset += SENIORITY_IMPORT_MAX_ROWS) {
        const chunk = rows.slice(offset, offset + SENIORITY_IMPORT_MAX_ROWS);
        const result = await api.importRows(chapterId, chunk, false);
        if (mine !== generation.current) return;
        const ready = [];
        for (const row of result.rows) {
          const index = row.row - 1;
          const email = chunk[index].email.toLowerCase();
          // The RPC checks duplicates within its batch. Preserve the first
          // occurrence across the whole file, including an invalid first row.
          const outcome = row.outcome === "ready" && earlierEmails.has(email) ? "duplicate" : row.outcome;
          if (outcome === "ready") ready.push({ ...chunk[index], seniorityDate: row.seniorityDate });
          checked.push({ ...row, row: offset + row.row, outcome });
        }
        for (const row of chunk) earlierEmails.add(row.email.toLowerCase());
        batches.push({ start: offset + 1, end: offset + chunk.length, readyRows: ready });
        setPending({ apply: false, done: offset + chunk.length, total: rows.length });
      }
      setPreview({ rows: checked, batches });
    } catch (error) {
      if (mine !== generation.current) return;
      const practiceKey = uploadPracticeErrorKey(error);
      setNotice(practiceKey ? { role: "status", text: t(practiceKey) } : { role: "alert", text: t("seniority.importError") });
    } finally {
      if (mine === generation.current) setPending(null);
    }
  }

  function applyFile(event) {
    const trigger = event.currentTarget;
    return runBusyWrite(busyWriteRef, "import", async () => {
      setNotice(null);
      if (practice) {
        const picker = filePicker.current;
        if (picker) {
          picker.value = "";
          if (picker.ownerDocument.activeElement === trigger) picker.focus();
        }
        setRows([]);
        setResume(null);
        setPreview(null);
        setNotice({ role: "status", text: t(UPLOAD_PRACTICE_NOTICE_KEY) });
        return;
      }
      const mine = ++generation.current;
      const total = rows.length;
      let batch = resume?.batch ?? 0;
      let saved = resume?.saved ?? 0;
      const updateProgress = (done) => setPending({ apply: true, done, total });
      updateProgress(preview.batches[batch].start - 1);
      try {
        for (; batch < preview.batches.length; batch += 1) {
          const { end, readyRows } = preview.batches[batch];
          if (readyRows.length) {
            const result = await api.importRows(chapterId, readyRows, true);
            if (mine !== generation.current) return;
            if (!result?.applied || !Number.isInteger(result.saved) || result.saved < 0) {
              throw new Error("Invalid seniority import response");
            }
            saved += result.saved;
          }
          updateProgress(end);
        }
        setResume(null);
        setPreview(null);
        const summary = plural(t, "seniority.importApplied", saved);
        const readyCount = preview.batches.reduce((count, { readyRows }) => count + readyRows.length, 0);
        setNotice({ role: "status", text: saved < readyCount ? t("seniority.importSkipped", { summary }) : summary });
      } catch {
        if (mine !== generation.current) return;
        setResume({ batch, saved });
        const summary = plural(t, "seniority.importApplied", saved);
        setNotice({ role: "alert", text: t("seniority.importInterrupted", { summary, start: preview.batches[batch].start, end: total }) });
      } finally {
        if (mine === generation.current) {
          setPending(null);
          onSaved();
        }
      }
    });
  }

  const hasReady = preview?.batches.some(({ readyRows }) => readyRows.length > 0);
  return <section className="seniority-import seniority-section" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("seniority.importTitle")}</h3>
    <p>{t("seniority.importHelp", { pattern: regionalDatePattern(regionalFormats?.dateOrder) })}</p>
    <div className="seniority-field">
      <label htmlFor={`${id}-file`}>{t("seniority.importFile")}</label>
      <input ref={filePicker} id={`${id}-file`} type="file" accept=".csv,text/csv" disabled={pending?.apply} onChange={chooseFile} />
    </div>
    <div className="seniority-form__actions"><BusyButton type="button" className="cwk-btn cwk-btn--ghost" disabled={rows === null || Boolean(resume)} disabledReason={resume ? t("seniority.importResumeReason") : rows === null ? t("seniority.importChooseFileReason") : null} pending={Boolean(pending)} onClick={previewFile}>{t("seniority.importPreview")}</BusyButton>
    {hasReady && <BusyButton type="button" className="cwk-btn cwk-btn--green" pending={pending?.apply} onClick={applyFile}>{t(resume ? "seniority.importRetry" : "seniority.importApply")}</BusyButton>}</div>
    {pending && <p role="status" aria-atomic="true">{t(pending.apply ? "seniority.importApplyProgress" : "seniority.importPreviewProgress", { done: pending.done, total: pending.total })}</p>}
    {notice && <p role={notice.role}>{notice.text}</p>}
    {preview && <div className="seniority-scroll" role="region" tabIndex={0} aria-label={t("seniority.tableRegion", { title: t("seniority.importTitle") })}><table className="seniority-table">
      <thead><tr><th scope="col">{t("seniority.importRow")}</th><th scope="col">{t("seniority.colName")}</th><th scope="col">{t("seniority.colDate")}</th><th scope="col">{t("seniority.importOutcome")}</th></tr></thead>
      <tbody>{preview.rows.map((row) => <tr key={row.row} data-outcome={row.outcome}>
        <td>{row.row}</td><td>{row.name ?? ""}</td><td>{row.seniorityDate ?? ""}</td><td>{t(`seniority.outcome.${row.outcome}`)}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}

const NEW_BID = Object.freeze({ userId: "", memberName: "", choice: "" });
// `requestKey` belongs to exactly these words. Every change of a field
// takes a new one; a lost answer or a menu press keeps it.
const NEW_WINDOW = Object.freeze({ subject: "", opensAt: "", closesAt: "", requestKey: "" });

function BidWindow({ window, api, chapterId, onChanged, now }) {
  const { t, lang } = useLang();
  // A round is its chapter's, so it reads on the chapter's clock.
  const zone = useGroupTimeZone({ chapterId });
  const viewerZone = useViewerTimeZone();
  const id = useId();
  const [bid, setBid, bidSaved, bidWrite] = useKeptDraft(`bid:${window.id}:record`, NEW_BID, { label: () => t("leave.bid", { text: window.subject }) });
  const [awards, setAwards] = useState({});
  // Bids past the first page this window arrived with, loaded on request
  // (BUG-UG-BID-RECORDS-STALE-AWARD-AND-500-CAP-20261102), and what
  // the last bid write needs the steward to know.
  const [more, setMore] = useState({ bids: [], failed: false });
  // The bid count speaks after "more bids", not beside a saved bid or award,
  // where Orca may say only one of the two lines.
  const [moreAsked, setMoreAsked] = useState(false);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [savedAwards, setSavedAwards] = useState({});
  const [pendingWrites, setPendingWrites] = useState({});
  const busyWriteRef = useRef(new Set());
  // #9463: a failed award (per row), bid or window change, beside its control.
  const feedback = useWriteFeedback();
  const line = (slot) => (feedback.lines[slot] ? <p role="alert">{t(feedback.lines[slot])}</p> : null);
  const write = (group, action, event) => runBusyWrite(busyWriteRef, group, async () => {
    setMoreAsked(false);
    setPendingWrites((current) => ({ ...current, [group]: true }));
    try {
      await action();
    } finally {
      setPendingWrites((current) => ({ ...current, [group]: false }));
    }
  }, event);
  // Posting refuses a round with an award that passes
  // over a more senior bidder and has no reason; say so instead of a generic failure.
  const windowRefusal = (error) => (refusalDetail(error) === "bid_window_unexplained_pass_over" ? "seniority.bidPostUnexplained" : "seniority.bidWindowError");
  const changeWindow = (status) => write("window", () => feedback.run("window", `window:${status}`, () => api.saveWindow(null, { ...window, status }), windowRefusal, onChanged));
  // An award that passes over a more senior bidder, and any change to
  // a posted round, carries a reason members see. The form asks before the
  // server does; a refusal that asks for one opens the field too. A posted
  // round's correction starts with an empty reason: the earlier reason is for
  // the award as posted, not for the change.
  const [reasons, setReasons] = useState({});
  const [askReason, setAskReason] = useState({});
  const posted = window.status === "awarded";
  // Awards and reasons typed and not saved, by bid.
  const unsavedAwards = () => Object.fromEntries([...new Set([...Object.keys(awards), ...Object.keys(reasons)])].flatMap((key) => {
    const stored = [...window.bids, ...more.bids].find((entry) => entry.id === key);
    const award = awards[key] !== undefined && awards[key] !== (stored?.award ?? "") ? awards[key] : undefined;
    return award !== undefined || reasons[key]?.trim() ? [[key, { award, reason: reasons[key] }]] : [];
  }));
  const awardMap = (kept, field) => Object.fromEntries(Object.entries(kept).flatMap(([key, value]) => (value[field] === undefined ? [] : [[key, value[field]]])));
  const { forget: forgetAwards, save: saveAwardText, saving: awardSaving } = useKeptForm(`bid:${window.id}:awards`, {
    read: () => { const kept = unsavedAwards(); return Object.keys(kept).length ? kept : null; },
    restore: (kept) => {
      setAwards(awardMap(kept, "award"));
      setReasons(awardMap(kept, "reason"));
      setAskReason(Object.fromEntries(Object.keys(awardMap(kept, "reason")).map((key) => [key, true])));
    },
    label: () => t("leave.bidAward", { text: window.subject }),
    reset: () => { setAwards({}); setReasons({}); setAskReason({}); },
  });
  const saveAward = (entry, event) => {
    event.preventDefault();
    if (awardSaving) return undefined;
    const slot = `award:${entry.id}`;
    return write(slot, async () => {
      setSavedAwards((current) => ({ ...current, [entry.id]: false }));
      const reason = reasons[entry.id] ?? (posted ? "" : entry.awardReason ?? "");
      const refusal = (error) => (refusalDetail(error) === "bid_award_creates_unexplained_pass_over" ? "seniority.awardCreatesUnexplained"
        : !awardNeedsReason(error) ? "seniority.awardError"
          : refusalDetail(error) === "bid_award_correction_reason_required" ? "seniority.awardCorrectionReasonNeeded" : "seniority.awardReasonNeeded");
      const outcome = await feedback.run(slot, slot, () => saveAwardText(() => api.award(entry.id, awards[entry.id] ?? entry.award ?? "", reason)), refusal, onChanged);
      if (outcome.ok) {
        forgetAwards((kept) => Object.keys(kept).every((key) => key === entry.id));
        setSavedAwards((current) => ({ ...current, [entry.id]: true }));
        setReasons((current) => { const next = { ...current }; delete next[entry.id]; return next; });
      } else if (awardNeedsReason(outcome.error)) setAskReason((current) => ({ ...current, [entry.id]: true }));
    }, event);
  };
  const recordBid = (event) => {
    event.preventDefault();
    if (bidWrite.saving) return undefined;
    return write("bid", async () => {
      setNotice("");
      if (!bid.userId || !bid.choice.trim()) {
        feedback.show("bid", "bid", "seniority.bidIncomplete");
        return;
      }
      const outcome = await feedback.run("bid", "bid", () => bidWrite.save(() => api.recordBid(window.id, bid.userId, bid.choice.trim())), "seniority.bidRecordError", onChanged);
      if (!outcome.ok) return;
      setNotice(outcome.value?.awardCleared === true ? "seniority.bidAwardCleared" : "seniority.bidRecorded");
      bidSaved(bid);
    }, event);
  };
  // One generation per first page: a read started under an earlier first
  // page never publishes into a later one.
  const generation = useRef(0);
  const firstPage = window.bids.length;
  const shownBids = [...window.bids, ...more.bids.filter((entry) => !window.bids.some((first) => first.id === entry.id))];
  const hasMore = Number.isInteger(window.bidCount) && window.bidCount > firstPage + more.bids.length;
  // Reads `count` bids from `offset` in pages of at most 500 (the reader's
  // cap) and answers only once the whole range has arrived.
  const readRange = useCallback(async (offset, count) => {
    const bids = [];
    while (bids.length < count) {
      const want = Math.min(500, count - bids.length);
      const page = await api.bidPage(window.id, offset + bids.length, want);
      const rows = Array.isArray(page?.bids) ? page.bids : [];
      bids.push(...rows);
      if (rows.length < want) break;
    }
    return bids;
  }, [api, window.id]);
  async function loadMore() {
    if (reading) return;
    const current = generation.current;
    setReading(true);
    try {
      const page = await readRange(firstPage + more.bids.length, 100);
      if (current === generation.current) setMore((shown) => ({ bids: [...shown.bids, ...page], failed: false }));
    } catch {
      if (current === generation.current) setMore((shown) => ({ ...shown, failed: true }));
    } finally {
      if (current === generation.current) setReading(false);
    }
  }
  // Every refresh of the first page (an award, a bid, a seniority change that
  // reorders the list) starts a new generation and re-reads the later pages
  // already shown from the new first page's end, so no bid is skipped or
  // shown twice. Show more waits until that read settles.
  const loadedExtra = useRef(0);
  loadedExtra.current = more.bids.length;
  // The first run has nothing to re-read and starts no generation: a Show
  // more clicked after the first page renders but before this effect runs
  // would otherwise be dropped (TEST-UG-CHAPTER-SENIORITY-BIDS-FLAKE-20261102).
  // A layout effect starts the generation inside the commit that shows the
  // refreshed first page: a passive effect runs later, so an earlier read
  // settling in between would still publish into the new first page.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const current = ++generation.current;
    const count = loadedExtra.current;
    if (!count) {
      setReading(false);
      return;
    }
    setReading(true);
    readRange(window.bids.length, count)
      .then((bids) => { if (current === generation.current) setMore({ bids, failed: false }); })
      // A failed re-read drops the earlier generation's rows: Show more then
      // starts again at the refreshed first page's end.
      .catch(() => { if (current === generation.current) setMore({ bids: [], failed: true }); })
      .finally(() => { if (current === generation.current) setReading(false); });
  }, [window.bids, readRange]);
  // A round's bids are ruled rows, each with its award beside it. An
  // awarded or cancelled round folds them behind one summary, so past rounds
  // no longer stretch the desk by thousands of pixels; an open round shows them.
  const roster = <>
    {hasMore && <p aria-live={moreAsked ? "polite" : undefined} aria-atomic={moreAsked ? "true" : undefined}>{t("seniority.bidsShown", { shown: firstPage + more.bids.length, count: window.bidCount })}</p>}
    {shownBids.length === 0 ? <p>{t("seniority.bidNone")}</p> : <ol className="seniority-rows">
      {shownBids.map((entry) => {
        const typed = awards[entry.id] ?? entry.award ?? "";
        const passed = passedOverBidders(shownBids, entry, typed);
        const reasonShown = posted || passed.length > 0 || askReason[entry.id] || Boolean(entry.awardReason);
        const reasonId = `${id}-reason-${entry.id}`;
        return <li key={entry.id}>
        <p className="seniority-bid__who"><strong>{entry.name}</strong> · {entry.choice} · {entry.seniorityDate ? t("seniority.bidOnList", { date: seniorityDay(entry.seniorityDate, lang) }) : t("seniority.bidNotOnList")}
          {entry.award ? <span> · {t("seniority.awarded", { award: entry.award })}</span> : null}</p>
        {entry.awardReason ? <p>{t("seniority.awardReasonShown", { reason: entry.awardReason })}</p> : null}
        {entry.correctedAt ? <p>{t(entry.postedAward ? "seniority.awardCorrected" : "seniority.awardCorrectedFromNone", { when: formatReaderMoment(entry.correctedAt, lang, viewerZone, zone), posted: entry.postedAward ?? "" })}</p> : null}
        {entry.passedOver > 0 && !entry.awardReason ? <p>{plural(t, "seniority.awardPassedOverNoReason", entry.passedOver)}</p> : null}
        {window.status !== "cancelled" && <form className="seniority-inline-form" onSubmit={(event) => void saveAward(entry, event)}>
          <div className="seniority-field">
            <label htmlFor={`${id}-award-${entry.id}`}>{t("seniority.awardLabel", { name: entry.name })}</label>
            <input id={`${id}-award-${entry.id}`} maxLength={200} value={typed} readOnly={pendingWrites[`award:${entry.id}`]} onChange={(event) => {
              setSavedAwards((current) => ({ ...current, [entry.id]: false }));
              setAwards((current) => ({ ...current, [entry.id]: event.target.value }));
            }} />
          </div>
          {passed.length > 0 && (typed !== (entry.award ?? "") || !entry.awardReason) && <p>{t("seniority.awardPassesOver", { names: passed.map((other) => other.name).join(", ") })}</p>}
          {reasonShown && <div className="seniority-field seniority-field--wide">
            <label htmlFor={reasonId}>{t(posted ? "seniority.awardCorrectionReasonLabel" : "seniority.awardReasonLabel")}</label>
            <textarea id={reasonId} rows={2} maxLength={1000} value={reasons[entry.id] ?? (posted ? "" : entry.awardReason ?? "")} readOnly={pendingWrites[`award:${entry.id}`]} onChange={(event) => {
              setSavedAwards((current) => ({ ...current, [entry.id]: false }));
              setReasons((current) => ({ ...current, [entry.id]: event.target.value }));
            }} />
          </div>}
          <BusyButton type="submit" className="cwk-btn cwk-btn--ghost" pending={pendingWrites[`award:${entry.id}`] || awardSaving}>{t("seniority.awardSave")}</BusyButton>
          {line(`award:${entry.id}`)}
          <SpokenMessage as="div">{savedAwards[entry.id] && <p>{t("seniority.awardSaved")}</p>}</SpokenMessage>
        </form>}
      </li>;
      })}
    </ol>}
    {hasMore && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={reading} onClick={() => { setMoreAsked(true); void loadMore(); }}>{t("seniority.bidsMore")}</BusyButton>}
    {more.failed && <p role="alert">{t("seniority.bidsMoreError")}</p>}
  </>;
  const bidTotal = Number.isInteger(window.bidCount) ? window.bidCount : shownBids.length;
  return <article className="seniority-bid" data-status={window.status}>
    <div className="seniority-bid__head">
      <h4>{window.subject}</h4>
      <span className={`cwk-chip ${window.status === "open" ? "cwk-chip--live" : "cwk-chip--rest"}`}>{t(`seniority.bidStatus.${window.status}`)}</span>
    </div>
    <p>{readOnBothClocks((clock) => t("seniority.bidWindow", { opens: formatGroupMoment(window.opensAt, lang, clock), closes: formatGroupMoment(window.closesAt, lang, clock) }), viewerZone, zone)}</p>
    {posted && <p>{window.postedAt ? t("seniority.bidPostedAt", { when: formatReaderMoment(window.postedAt, lang, viewerZone, zone) }) : t("seniority.bidPosted")} {t("seniority.bidPostedRule")}</p>}
    {window.status === "open" ? roster : <details className="seniority-bid__fold">
      <summary>{plural(t, "seniority.bidRoundBids", bidTotal)}</summary>
      {roster}
    </details>}
    {window.status === "open" && !bidWindowAcceptsBids(window, now) && <p>{t(Date.parse(window.opensAt) > now ? "seniority.bidNotOpenYet" : "seniority.bidClosedTime")}</p>}
    {window.status === "open" && <>
      {bidWindowAcceptsBids(window, now) && <form className="seniority-form" noValidate onSubmit={(event) => void recordBid(event)}>
        <h5>{t("seniority.bidRecordTitle")}</h5>
        <MemberPicker api={api} chapterId={chapterId} value={bid.userId} name={bid.memberName} onChange={(userId, memberName) => setBid((current) => ({ ...current, userId, memberName }))} idPrefix={`${id}-who`} />
        <div className="seniority-field">
          <label htmlFor={`${id}-choice`}>{t("seniority.bidChoice")}</label>
          <input id={`${id}-choice`} maxLength={200} value={bid.choice} onChange={(event) => setBid((current) => ({ ...current, choice: event.target.value }))} />
        </div>
        <div className="seniority-form__actions"><BusyButton type="submit" className="cwk-btn cwk-btn--soft" pending={pendingWrites.bid || bidWrite.saving}>{t("seniority.bidRecord")}</BusyButton></div>
        {line("bid")}
        <SpokenMessage as="div">{notice && <p>{t(notice)}</p>}</SpokenMessage>
      </form>}
      {/* Each window button keeps its own failure line beside it. */}
      <div className="seniority-form__actions">
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={pendingWrites.window} onClick={() => void changeWindow("awarded")}>{t("seniority.bidMarkAwarded")}</BusyButton>
        {line("window:awarded")}
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" pending={pendingWrites.window} onClick={() => void changeWindow("cancelled")}>{t("seniority.bidCancel")}</BusyButton>
        {line("window:cancelled")}
      </div>
    </>}
  </article>;
}

// Reloads its first page whenever this chapter's bids or seniority change
// anywhere on the page (notifyBidsChanged), so bid cards never show a
// bidder's old seniority date or order.
export function useBidWindows(api, chapterId) {
  const [state, setState] = useState({ phase: "loading", windows: [], nextOffset: null });
  const generation = useRef(0);
  const load = useCallback(async (offset = 0) => {
    const mine = ++generation.current;
    try {
      const page = await api.listBids(chapterId, offset);
      if (mine !== generation.current) return;
      setState((current) => ({
        phase: "ready",
        windows: offset ? [...current.windows, ...(page?.windows ?? [])] : (page?.windows ?? []),
        nextOffset: Number.isInteger(page?.nextOffset) ? page.nextOffset : null,
      }));
    } catch {
      if (mine !== generation.current) return;
      setState((current) => {
        if (offset) return { ...current, moreFailed: true };
        return current.windows.length ? { ...current, stale: true, moreFailed: false } : { phase: "error", windows: [], nextOffset: null };
      });
    }
  }, [api, chapterId]);
  useEffect(() => {
    load();
    const onChange = (event) => { if (!event?.detail?.chapterId || event.detail.chapterId === chapterId) load(); };
    globalThis.addEventListener?.(BIDS_CHANGED_EVENT, onChange);
    return () => globalThis.removeEventListener?.(BIDS_CHANGED_EVENT, onChange);
  }, [load, chapterId]);
  return [state, load];
}

function BidsSection({ api, chapterId, now }) {
  const { t } = useLang();
  const zone = useGroupEntryZone({ chapterId });
  const id = useId();
  const [bids, reloadBids] = useBidWindows(api, chapterId);
  // A change reloads every view of this chapter's bids, this one included.
  const loadBids = (offset) => (offset ? reloadBids(offset) : notifyBidsChanged(chapterId));
  const [form, setForm, formSaved, { save, saving }] = useKeptDraft(`seniority.bidWindow:${chapterId}`, NEW_WINDOW, {
    label: ({ subject }) => (subject.trim() ? t("leave.quoted", { text: subject.trim() }) : t("leave.bidWindow")),
    isEmpty: ({ subject, opensAt, closesAt }) => !subject && !opensAt && !closesAt,
  });
  const change = (field) => (event) => { const { value } = event.target; setForm((current) => ({ ...current, [field]: value, requestKey: crypto.randomUUID() })); };
  const [notice, setNotice] = useState(null);
  const [running, setRunning] = useState(false);
  const busyWriteRef = useRef(new Set());
  // One wrapper per api and chapter: a new object on every render restarted
  // each window's later-page reads on unrelated form edits.
  const withChapter = useMemo(() => ({ ...api, saveWindow: (_chapter, window) => api.saveWindow(chapterId, window) }), [api, chapterId]);
  return <section className="seniority-bids seniority-section" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("seniority.bidsTitle")}</h3>
    {(bids.phase === "error" || bids.stale) && <p role="alert">{t("seniority.error")}</p>}
    {bids.phase === "ready" && bids.windows.length === 0 && <p>{t("seniority.bidsEmpty")}</p>}
    {bids.windows.map((window) => <BidWindow key={window.id} window={window} api={withChapter} chapterId={chapterId} onChanged={() => loadBids()} now={now} />)}
    {bids.nextOffset !== null && <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => loadBids(bids.nextOffset)}>{t("seniority.showMore")}</button>}
    {bids.moreFailed && <p role="alert">{t("seniority.bidWindowsMoreError")}</p>}
    <form className="seniority-form seniority-section" onSubmit={(event) => {
      event.preventDefault();
      if (saving || !zone || !event.currentTarget.reportValidity()) return;
      void runBusyWrite(busyWriteRef, "window", async () => {
        setNotice(null);
        setRunning(true);
        try {
          await save(() => api.saveWindow(chapterId, { subject: form.subject.trim(), opensAt: form.opensAt, closesAt: form.closesAt, status: "open", requestKey: form.requestKey }));
          formSaved(form);
          loadBids();
        } catch (error) {
          // A refusal stored nothing. Otherwise it may be stored: read the list again.
          const key = seniorityWriteFailureKey(error, "seniority.bidSaveError");
          setNotice(t(key === UNCONFIRMED && !error?.withoutKey ? "seniority.bidMaybeSaved" : key));
          if (key === UNCONFIRMED) loadBids();
        } finally {
          setRunning(false);
        }
      }, event);
    }}>
      <h4>{t("seniority.bidCreate")}</h4>
      <div className="seniority-field">
        <label htmlFor={`${id}-subject`}>{t("seniority.bidSubject")}</label>
        <input id={`${id}-subject`} required minLength={3} maxLength={200} value={form.subject} onChange={change("subject")} />
      </div>
      <div className="seniority-field">
        <label htmlFor={`${id}-opens`}>{t("seniority.bidOpens")}</label>
        <GroupInstantInput id={`${id}-opens`} required value={form.opensAt} onChange={(opensAt) => setForm((current) => ({ ...current, requestKey: crypto.randomUUID(), opensAt }))} zone={zone} noteId={`${id}-clock`} />
      </div>
      <div className="seniority-field">
        <label htmlFor={`${id}-closes`}>{t("seniority.bidCloses")}</label>
        <GroupInstantInput id={`${id}-closes`} required value={form.closesAt} onChange={(closesAt) => setForm((current) => ({ ...current, requestKey: crypto.randomUUID(), closesAt }))} zone={zone} noteId={`${id}-clock`} />
      </div>
      <GroupClockNote id={`${id}-clock`} zone={zone} />
      <div className="seniority-form__actions"><BusyButton type="submit" className="cwk-btn cwk-btn--green" pending={running || saving}>{t("seniority.bidCreate")}</BusyButton></div>
      {notice && <p role="alert">{notice}</p>}
    </form>
  </section>;
}

// BUG-UG-SENIORITY-PANEL-PROFILE-CHAPTER-ONLY-20261102: the
// seniority routines admit organization-wide staff who have no chapter of
// their own, and staff who manage a chapter they do not belong to. The desks
// used to mount the panel only for the profile chapter, so those staff never
// reached it. This picks the chapter: the profile chapter by default, and for
// organization-wide stewards and coordinators (or staff with no chapter) any
// chapter of the organization by choice. The server still decides access.
export function seniorityOrganizationWide(member) {
  const roles = Array.isArray(member?.organizationRoles) ? member.organizationRoles : [];
  return roles.includes("steward") || roles.includes("coordinator");
}

export function SeniorityChapterScope({ api, defaultChapterId = null, organizationId = null, organizationWide = false, children }) {
  const { t } = useLang();
  const id = useId();
  const [chosen, setChosen] = useState(defaultChapterId || "");
  const [chapters, setChapters] = useState({ phase: "idle", items: [] });
  useEffect(() => { setChosen(defaultChapterId || ""); }, [defaultChapterId]);
  const choosing = organizationWide || !defaultChapterId;
  useEffect(() => {
    if (!choosing || !api?.chapters || !organizationId) { setChapters({ phase: "idle", items: [] }); return undefined; }
    let live = true;
    setChapters({ phase: "loading", items: [] });
    api.chapters(organizationId)
      .then((rows) => { if (live) setChapters({ phase: "ready", items: Array.isArray(rows) ? rows : [] }); })
      .catch(() => { if (live) setChapters({ phase: "error", items: [] }); });
    return () => { live = false; };
  }, [api, organizationId, choosing]);
  const options = chapters.items.some((chapter) => chapter.id === defaultChapterId) || !defaultChapterId
    ? chapters.items
    : [{ id: defaultChapterId, name: defaultChapterId }, ...chapters.items];
  return <>
    {choosing && (options.length > 1 || (!defaultChapterId && options.length > 0)) ? <p className="seniority-scope seniority-field">
      <label htmlFor={`${id}-chapter`}>{t("seniority.chapterLabel")}</label>
      <select id={`${id}-chapter`} value={chosen} onChange={(event) => setChosen(event.target.value)}>
        {!chosen && <option value="">{t("seniority.chooseChapter")}</option>}
        {options.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name || chapter.id}</option>)}
      </select>
    </p> : null}
    {!defaultChapterId && chapters.phase === "error" && <p role="alert">{t("seniority.chaptersError")}</p>}
    {chosen ? children(chosen) : null}
  </>;
}

export function SeniorityPanel({ api, chapterId, now = Date.now() }) {
  const { t, lang } = useLang();
  const id = useId();
  const [list, load] = useSeniorityList(api, chapterId);
  const { generation, guard } = useBusyScope(useMemo(() => ({ api, chapterId }), [api, chapterId]));
  const [archiveScope, setArchiveScope] = useState(null);
  const [archiveRefresh, setArchiveRefresh] = useState(0);
  const archiveOpen = archiveScope === generation;
  // A seniority change also re-reads the bids, whose order and dates follow it.
  const reload = () => { load(); notifyBidsChanged(chapterId); };
  const reloadForScope = guard(reload);
  // Entries, answers and bids whose page was left while they were saved.
  useKeptAgain("seniority", reload);
  useKeptAgain("bid:", reload);
  const reloadAfterArchive = guard(() => { reload(); setArchiveRefresh((previous) => previous + 1); });
  // A column every shown row leaves empty is not drawn.
  const showTieBreak = list.items.some((entry) => entry.tieBreakNote);
  const showQuestion = list.items.some((entry) => entry.question?.status === "open" || entry.question?.status === "answered");
  return <section className="cwk-panel seniority-panel" aria-labelledby={`${id}-title`}>
    <div className="cwk-panel__head">
      <h2 className="cwk-panel__title" id={`${id}-title`}>{t("seniority.title")}</h2>
      <p className="cwk-panel__note">{t("seniority.rule")}</p>
    </div>
    <div className="seniority-panel__body">
    {list.phase === "loading" && <p role="status">{t("seniority.loading")}</p>}
    {(list.phase === "error" || list.stale) && <p role="alert">{t("seniority.error")} <button type="button" className="cwk-btn cwk-btn--ghost" onClick={reload}>{t("seniority.retry")}</button></p>}
    {list.phase === "ready" && list.openQuestions > 0 && <SpokenMessage>{plural(t, "seniority.openQuestions", list.openQuestions)}</SpokenMessage>}
    {list.phase === "ready" && list.items.length === 0 && <p>{t("seniority.empty")}</p>}
    {list.items.length > 0 && <div className="seniority-scroll" role="region" tabIndex={0} aria-label={t("seniority.tableRegion", { title: t("seniority.title") })}><table className="seniority-table">
      <thead><tr>
        <th scope="col">{t("seniority.colPosition")}</th><th scope="col">{t("seniority.colName")}</th><th scope="col">{t("seniority.colDate")}</th>
        <th scope="col">{t("seniority.colClassification")}</th>{showTieBreak && <th scope="col">{t("seniority.colTieBreak")}</th>}{showQuestion && <th scope="col">{t("seniority.colQuestion")}</th>}<th scope="col"><span className="sr-only">{t("seniority.archive")}</span></th>
      </tr></thead>
      <tbody>{list.items.map((entry) => <tr key={entry.id}>
        <td>{entry.position}</td><td>{entry.name}</td><td>{seniorityDay(entry.seniorityDate, lang)}</td><td>{entry.classification ?? ""}</td>{showTieBreak && <td>{entry.tieBreakNote ?? ""}</td>}
        {showQuestion && <td>
          {entry.question?.status === "open" && <>
            <p>{t("seniority.questionOpen", { note: entry.question.note })}</p>
            <AnswerForm entry={entry} api={api} onDone={reload} />
          </>}
          {entry.question?.status === "answered" && <p>{t("seniority.questionAnswered", { answer: entry.question.answer })}</p>}
        </td>}
        <td className="seniority-table__action"><SeniorityArchiveButton key={generation} entry={entry} api={api} onChanged={reloadAfterArchive} /></td>
      </tr>)}</tbody>
    </table></div>}
    {list.nextCursor && <button type="button" className="cwk-btn cwk-btn--ghost seniority-more" onClick={() => load(list.nextCursor)}>{t("seniority.showMore")}</button>}
    {list.moreFailed && <p role="alert">{t("seniority.entriesMoreError")}</p>}
    <button type="button" className="cwk-btn cwk-btn--ghost seniority-more" aria-expanded={archiveOpen} aria-controls={`${id}-archived`}
      onClick={() => setArchiveScope(archiveOpen ? null : generation)}>{t("seniority.archivedTitle")}</button>
    <div id={`${id}-archived`} className="seniority-archived" hidden={!archiveOpen}>
      {archiveOpen && <ArchivedSeniority key={generation} api={api} chapterId={chapterId} refreshKey={archiveRefresh} onRestored={reloadAfterArchive} />}
    </div>
    <EntryForm api={api} chapterId={chapterId} onSaved={reload} />
    <ImportForm key={generation} api={api} chapterId={chapterId} onSaved={reloadForScope} />
    <BidsSection api={api} chapterId={chapterId} now={now} />
    </div>
  </section>;
}

// The bid deadlines beside the steward's other dated work (the private
// reminders on the caseload page): open windows closing within 30 days.
// BUG-UG-STEWARD-BID-DEADLINES-VANISH-ON-A-FAILED-READ-20261125 (#9968,
// from #9465): a failed read is not an empty list. A refusal for role or scope
// (42501) still shows nothing; any other failure says the deadlines could not
// be loaded, or, after a bid change, that those shown may be out of date.
const NO_DEADLINES = Object.freeze({ windows: [], failed: false, retried: false });

export function BidDeadlines({ api, chapterId, now = Date.now() }) {
  const { t, lang } = useLang();
  const zone = useGroupTimeZone({ chapterId });
  const viewerZone = useViewerTimeZone();
  const [state, setState] = useState(NO_DEADLINES);
  const [retrying, setRetrying] = useState(false);
  const generation = useRef(0);
  // #9968: one scope per api and chapter. Its read, its retry lock and
  // its pending state end with it, so a retry still running for the chapter
  // the steward left neither refuses the new chapter's Try again nor clears
  // that chapter's pending state.
  const scopeRef = useRef(null);
  const retryRef = useRef(null);
  // Try again is removed when its read lands. The heading takes its focus only
  // when Try again still held it, so a keyboard user is not sent to the page
  // and focus is never pulled from a control they moved to.
  const headingRef = useRef(null);
  const focusHeadingRef = useRef(false);
  useEffect(() => {
    if (!focusHeadingRef.current) return;
    focusHeadingRef.current = false;
    headingRef.current?.focus();
  });
  useEffect(() => {
    let live = true;
    setState(NO_DEADLINES); setRetrying(false);
    // Only the latest read settles the list; an older one landing later is dropped.
    const load = (retried = false) => {
      const mine = ++generation.current;
      return Promise.resolve().then(() => api.deadlines(chapterId)).then((rows) => {
        if (!live || mine !== generation.current) return;
        // Checked before the commit that removes Try again.
        if (retried && retryRef.current && retryRef.current === globalThis.document?.activeElement) focusHeadingRef.current = true;
        setState({ windows: Array.isArray(rows) ? rows : [], failed: false, retried });
      }, (error) => {
        if (live && mine === generation.current) setState((current) => (error?.code === "42501" ? NO_DEADLINES : { ...current, failed: true }));
      });
    };
    const scope = { load, locks: { current: new Set() }, isLive: () => live };
    scopeRef.current = scope;
    const onChange = (event) => { if (!event?.detail?.chapterId || event.detail.chapterId === chapterId) load(); };
    load();
    globalThis.addEventListener?.(BIDS_CHANGED_EVENT, onChange);
    return () => { live = false; if (scopeRef.current === scope) scopeRef.current = null; globalThis.removeEventListener?.(BIDS_CHANGED_EVENT, onChange); };
  }, [api, chapterId]);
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
  const due = upcomingBidDeadlines(state.windows, now);
  // #9968: "none" is the server's answer, never the browser clock's.
  // Rows the server returned that this clock filters out make no claim.
  const serverEmpty = state.windows.length === 0;
  if (!due.length && !state.failed && !(state.retried && serverEmpty)) return null;
  return <section className="cwk-panel seniority-deadlines" aria-label={t("seniority.deadlinesTitle")}>
    <div className="cwk-panel__head">
      <h3 className="cwk-panel__title" ref={headingRef} tabIndex={-1}>{t("seniority.deadlinesTitle")}</h3>
    </div>
    <div className="seniority-panel__body">
    {due.length > 0 && <ul className="seniority-rows">{due.map((window) => <li key={window.id}>{t("seniority.deadlineLine", { subject: window.subject, when: formatReaderMoment(window.closesAt, lang, viewerZone, zone) })}</li>)}</ul>}
    {state.failed && <>
      {/* #9968: the alert leaves while a retry runs, so a second failure inserts it again and is announced. */}
      {retrying
        ? <p key="loading" role="status">{t("seniority.deadlinesLoading")}</p>
        : <p key="failed" role="alert">{t(due.length ? "seniority.deadlinesStale" : "seniority.deadlinesError")}</p>}
      <BusyButton ref={retryRef} type="button" className="cwk-btn cwk-btn--ghost" pending={retrying} onClick={() => void retry()}>{t("seniority.retry")}</BusyButton>
    </>}
    {!state.failed && !due.length && <SpokenMessage>{t("seniority.deadlinesNone")}</SpokenMessage>}
    </div>
  </section>;
}

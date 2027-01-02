import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BusyButton } from "../components/BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { useAccessEnd } from "../lib/accessEnd.js";
import { useKeptAgain, useKeptForm, useKeptNames } from "../lib/keptDrafts.jsx";
import { reloadAccessEnded } from "../lib/reloadAccess.js";
import { useLang } from "../lib/LanguageContext.jsx";
import {
  CHECKOFF_FILTERS,
  CHECKOFF_MODES,
  checkoffProgress,
  createTaskCheckoff,
  evaluateCheckoff,
  filterCheckoffEntries,
  loadTaskCheckoff,
  loadTaskCheckoffCandidates,
  setTaskCheckoffEntry,
  setTaskCheckoffListStatus,
} from "../lib/taskCheckoff.js";
import "./taskCheckoff.css";
import SpokenMessage from "../components/SpokenMessage.jsx";

// REQ-UG-COOP-CHECKOFF-LISTS-20261001. A member check-off list attached to
// one ordinary task (the old app/dashboard/tasks/coop screens). The panel
// renders nothing while the organization switch is off; every write is
// re-checked by the database.
const listName = (taskId) => `task:${taskId}:checkoff-list`;
const STATUS_ACTIONS = Object.freeze(["done", "unreachable", "follow_up"]);

function BuildForm({ taskId, candidates, busy: running, onCancel, onCreate, t }) {
  const formId = useId();
  const [mode, setMode] = useState("split_even");
  const [members, setMembers] = useState(() => new Set());
  const [stewards, setStewards] = useState(() => new Set());
  const [manual, setManual] = useState({});
  const choose = (picked) => { setMode(picked.mode); setMembers(new Set(picked.members)); setStewards(new Set(picked.stewards)); setManual(picked.manual); };
  // The choices of a long list stay over a menu press (keptDrafts.jsx).
  const { forget, leave, save, saving } = useKeptForm(listName(taskId), {
    read: () => (members.size || stewards.size ? { mode, members: [...members], stewards: [...stewards], manual } : null),
    restore: choose, label: () => t("leave.checkoffList"),
    reset: () => choose({ mode: "split_even", members: [], stewards: [], manual: {} }),
  });
  const busy = running || saving;
  const roster = candidates.members;
  const stewardOptions = roster.filter((person) => person.steward);
  const toggle = (setter, id) => setter((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const chosenMembers = roster.filter((person) => members.has(person.id)).map((person) => person.id);
  const chosenStewards = stewardOptions.filter((person) => stewards.has(person.id)).map((person) => person.id);
  const splitMode = mode === "split_even" || mode === "split_random";
  const ready = chosenMembers.length > 0
    && (!splitMode || chosenStewards.length > 0)
    && (mode !== "manual" || chosenMembers.every((id) => manual[id]));
  // #9468 W6-9: name the first unmet rule beside Create list.
  const unassigned = mode === "manual" ? roster.filter((person) => members.has(person.id) && !manual[person.id]) : [];
  const blockedReason = ready ? null
    : roster.length === 0 ? t("taskCheckoff.noMembers")
    : chosenMembers.length === 0 ? t("taskCheckoff.blocked.members")
    : mode !== "shared" && stewardOptions.length === 0 ? t("taskCheckoff.blocked.noStewards")
    : splitMode ? t("taskCheckoff.blocked.stewards")
    : t("taskCheckoff.blocked.manual", { names: unassigned.map((person) => person.name || t("tasks.chapterMember")).join(", ") });
  return (
    <form className="task-checkoff__build" onSubmit={(event) => {
      event.preventDefault();
      if (!ready || saving) return;
      void save(() => onCreate({ mode, memberIds: chosenMembers, stewardIds: chosenStewards, manual }, forget));
    }}>
      <fieldset>
        <legend>{t("taskCheckoff.mode")}</legend>
        {CHECKOFF_MODES.map((value) => (
          <label key={value} className="task-checkoff__choice">
            <input type="radio" name={`${formId}-mode`} value={value} checked={mode === value} onChange={() => setMode(value)} />
            <span>{t(`taskCheckoff.mode.${value}`)}</span>
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t("taskCheckoff.members", { count: chosenMembers.length })}</legend>
        {roster.length === 0 ? <p>{t("taskCheckoff.noMembers")}</p> : (
          <>
            <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busy}
              onClick={() => setMembers(chosenMembers.length === roster.length ? new Set() : new Set(roster.map((person) => person.id)))}>
              {t(chosenMembers.length === roster.length ? "taskCheckoff.clearAll" : "taskCheckoff.selectAll")}
            </BusyButton>
            <ul className="task-checkoff__roster">
              {roster.map((person) => (
                <li key={person.id}>
                  <label className="task-checkoff__choice">
                    <input type="checkbox" checked={members.has(person.id)} onChange={() => toggle(setMembers, person.id)} />
                    <span>{person.name || t("tasks.chapterMember")}</span>
                  </label>
                  {mode === "manual" && members.has(person.id) ? (
                    <select aria-label={t("taskCheckoff.stewardFor", { name: person.name || t("tasks.chapterMember") })}
                      value={manual[person.id] || ""} onChange={(event) => setManual((current) => ({ ...current, [person.id]: event.target.value }))}>
                      <option value="">{t("taskCheckoff.pickSteward")}</option>
                      {stewardOptions.map((steward) => <option key={steward.id} value={steward.id}>{steward.name || t("tasks.chapterMember")}</option>)}
                    </select>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </fieldset>
      {splitMode ? (
        <fieldset>
          <legend>{t("taskCheckoff.stewards", { count: chosenStewards.length })}</legend>
          {stewardOptions.length === 0 ? <p>{t("taskCheckoff.noStewards")}</p> : (
            <ul className="task-checkoff__roster">
              {stewardOptions.map((person) => (
                <li key={person.id}>
                  <label className="task-checkoff__choice">
                    <input type="checkbox" checked={stewards.has(person.id)} onChange={() => toggle(setStewards, person.id)} />
                    <span>{person.name || t("tasks.chapterMember")}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      ) : null}
      <div className="task-checkoff__actions">
        <BusyButton type="submit" className="hub2-btn hub2-btn--primary" pending={busy} disabled={!ready} disabledReason={blockedReason}>{t("taskCheckoff.create")}</BusyButton>
        <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busy} onClick={() => leave(onCancel)}>{t("taskCheckoff.cancel")}</BusyButton>
      </div>
    </form>
  );
}

function EntryRow({ taskId, entry, list, memberId, busy: running, onSet, t }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(entry.note || "");
  const noteId = useId();
  const { forget, save, saving } = useKeptForm(`task:${taskId}:checkoff:${entry.id}`, {
    read: () => (note.trim() && note !== (entry.note || "") ? note : null),
    restore: (kept) => { setNote(kept); setNoteOpen(true); },
    label: () => t("leave.checkoffNote", { name: entry.memberName || t("tasks.chapterMember") }),
    reset: () => { setNote(entry.note || ""); setNoteOpen(false); },
  });
  const busy = running || saving;
  const set = (status, words) => { if (!saving) void save(() => onSet(entry, status, words, () => forget((kept) => kept === words))); };
  const allowed = (nextStatus) => evaluateCheckoff({
    actorId: memberId, isManager: list.canManage === true, listStatus: list.status, entry, nextStatus,
  }).allowed;
  const actions = STATUS_ACTIONS.filter((status) => status !== entry.status && allowed(status));
  const canReset = list.canManage === true && entry.status !== "pending";
  const canNote = allowed(entry.status === "pending" ? "follow_up" : entry.status) && entry.status !== "pending";
  const name = entry.memberName || t("tasks.chapterMember");
  return (
    <li className="task-checkoff__row" data-status={entry.status}>
      <div>
        <strong>{name}</strong>
        <small>
          {t(`taskCheckoff.status.${entry.status}`)}
          {" · "}
          {entry.assignedStewardId ? t("taskCheckoff.assignedTo", { name: entry.assignedStewardName || t("tasks.chapterMember") }) : t("taskCheckoff.shared")}
          {entry.status !== "pending" && entry.actionedByName ? ` · ${t("taskCheckoff.actionedBy", { name: entry.actionedByName })}` : ""}
        </small>
        {entry.note ? <p className="task-checkoff__note">{entry.note}</p> : null}
      </div>
      {actions.length || canReset || canNote ? (
        <div className="task-checkoff__actions">
          {actions.map((status) => (
            <BusyButton key={status} type="button" className="hub2-btn hub2-btn--ghost" pending={busy}
              aria-label={`${t(`taskCheckoff.action.${status}`)}: ${name}`}
              onClick={() => set(status, note)}>
              {t(`taskCheckoff.action.${status}`)}
            </BusyButton>
          ))}
          {canNote || actions.length ? (
            <button type="button" className="hub2-btn hub2-btn--ghost" aria-expanded={noteOpen} aria-controls={noteId}
              onClick={() => setNoteOpen((value) => !value)}>
              {t(noteOpen ? "taskCheckoff.hideNote" : entry.note ? "taskCheckoff.editNote" : "taskCheckoff.addNote")}
            </button>
          ) : null}
          {canReset ? (
            <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busy}
              aria-label={`${t("taskCheckoff.reset")}: ${name}`}
              onClick={() => set("pending", entry.note || "")}>
              {t("taskCheckoff.reset")}
            </BusyButton>
          ) : null}
        </div>
      ) : null}
      {noteOpen ? (
        <div id={noteId} className="task-checkoff__note-field">
          <label>
            {t("taskCheckoff.note")}
            <textarea maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          {entry.status !== "pending" && canNote ? (
            <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busy} onClick={() => set(entry.status, note)}>
              {t("taskCheckoff.saveNote")}
            </BusyButton>
          ) : <small>{t("taskCheckoff.noteWithAction")}</small>}
        </div>
      ) : null}
    </li>
  );
}

export function TaskCheckoffPanel({ client, taskId, memberId }) {
  const { t } = useLang();
  // stale: the last read failed, so the list on the page is the one before it.
  const [state, setState] = useState({ status: "loading", data: null, stale: false });
  // The latest list, read without waiting for a state update to render.
  const shownRef = useRef(state);
  shownRef.current = state;
  // Try again leaves the page once the list is read. The list takes its focus,
  // and only when Try again still held it.
  const panelRef = useRef(null);
  const retryRef = useRef(null);
  const focusPanelRef = useRef(false);
  useLayoutEffect(() => {
    if (!focusPanelRef.current) return;
    focusPanelRef.current = false;
    panelRef.current?.focus({ preventScroll: true });
  }, [state]);
  const [candidates, setCandidates] = useState(null);
  const [building, setBuilding] = useState(false);
  const unfinished = useKeptNames(listName(taskId)).length > 0;
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");

  const access = useAccessEnd(`checkoff:${taskId}`, [`task:${taskId}:checkoff`], () => {
    setState({ status: "unavailable", data: null, stale: false });
  }, () => load());
  const load = useCallback(async () => {
    const read = access.current.begin();
    try {
      const data = await loadTaskCheckoff(client, taskId);
      if (!read.allowed()) return false;
      focusPanelRef.current = Boolean(retryRef.current) && retryRef.current === document.activeElement;
      setState({ status: "ready", data, stale: false });
      return false;
    } catch (error) {
      // A read that only failed keeps the last list, and what is typed in it,
      // on the page. An answer that ends this person's access clears it. A
      // failed first read still shows nothing: the switch starts off and the
      // read can predate a hosted migration, so it must not put an error into
      // every task.
      if (reloadAccessEnded(error) && read.end()) return false;
      const current = shownRef.current;
      const kept = current.status === "ready" && Boolean(current.data);
      setState(kept ? { ...current, stale: true } : { status: "unavailable", data: null, stale: false });
      return kept;
    }
  }, [client, taskId, access]);

  useEffect(() => { void load(); }, [load]);
  useKeptAgain(`task:${taskId}:checkoff`, () => load());

  // `done` is told before the new list is drawn: its text is saved.
  function run(action, done) {
    return runBusyWrite(busyWriteRef, "checkoff", () => runNow(action, done));
  }

  async function runNow(action, done = () => {}) {
    setBusy(true);
    // A write answers with the list: it may not reopen one that a refusal took
    // away since the write was sent.
    const read = access.current.begin();
    try {
      const data = await action();
      done();
      if (data && read.allowed()) setState({ status: "ready", data, stale: false });
      setError("");
      return true;
    } catch (failure) {
      if (failure?.reason === "stale") {
        // The list could not be read again, so the stale sentence says that
        // instead of claiming the list was refreshed.
        const kept = await load();
        setError(t(kept ? "taskCheckoff.staleNotReadAgain" : `taskCheckoff.error.${failure.reason}`));
      } else setError(t(`taskCheckoff.error.${failure?.reason || "failed"}`));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openBuilder() {
    return runBusyWrite(busyWriteRef, "checkoff", () => openBuilderNow());
  }

  async function openBuilderNow() {
    setError("");
    setBusy(true);
    try {
      setCandidates(await loadTaskCheckoffCandidates(client, taskId));
      setBuilding(true);
    } catch {
      setError(t("taskCheckoff.error.failed"));
    } finally {
      setBusy(false);
    }
  }

  // A list that was being put together opens again with its choices.
  const reopen = unfinished && state.data?.enabled === true && !state.data.list;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first read says there is no list yet.
  useEffect(() => { if (reopen) void openBuilder(); }, [reopen]);

  if (state.status !== "ready" || state.data?.enabled !== true) return null;
  const list = state.data.list;
  const progress = list ? checkoffProgress(list.entries) : null;
  const rows = list ? filterCheckoffEntries(list.entries, filter) : [];

  return (
    <section className="kan-modal__card task-checkoff" ref={panelRef} tabIndex={-1} aria-label={t("taskCheckoff.title")}>
      <h3>{t("taskCheckoff.title")}</h3>
      {error ? <p role="alert">{error}</p> : null}
      {/* The alert leaves while the list is read, so a second failure is announced. */}
      {state.stale && !error ? <p role="alert">{t("taskCheckoff.notReadAgain")}</p> : null}
      {state.stale ? <BusyButton ref={retryRef} className="cwk-btn cwk-btn--soft" type="button" pending={busy} onClick={() => { setError(""); void load(); }}>{t("taskCheckoff.retry")}</BusyButton> : null}
      {!list ? (
        building && candidates ? (
          <BuildForm taskId={taskId} candidates={{ members: Array.isArray(candidates.members) ? candidates.members : [] }} busy={busy} t={t}
            onCancel={() => setBuilding(false)}
            onCreate={async (input, done) => { if (await run(() => createTaskCheckoff(client, { taskId, ...input }), done)) setBuilding(false); }} />
        ) : (
          <>
            <p>{t("taskCheckoff.empty")}</p>
            <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={busy} onClick={() => void openBuilder()}>{t("taskCheckoff.add")}</BusyButton>
          </>
        )
      ) : (
        <>
          <SpokenMessage>
            {t("taskCheckoff.progress", { completed: progress.completed, total: progress.total })}
            {" · "}{t(`taskCheckoff.mode.${list.mode}`)}
            {list.status === "closed" ? ` · ${t("taskCheckoff.closed")}` : ""}
          </SpokenMessage>
          <ul className="task-checkoff__summary">
            {progress.perSteward.map((bucket) => (
              <li key={bucket.stewardId || "shared"}>
                {bucket.stewardId ? bucket.name || t("tasks.chapterMember") : t("taskCheckoff.shared")}
                {": "}{t("taskCheckoff.bucket", { completed: bucket.completed, total: bucket.total, followUp: bucket.followUp })}
              </li>
            ))}
          </ul>
          <div className="task-checkoff__actions">
            <label>
              {t("taskCheckoff.filter")}
              <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                {CHECKOFF_FILTERS.map((value) => <option key={value} value={value}>{t(value === "all" ? "taskCheckoff.filterAll" : `taskCheckoff.status.${value}`)}</option>)}
              </select>
            </label>
            {list.canManage ? (
              <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busy}
                onClick={() => void run(() => setTaskCheckoffListStatus(client, taskId, list.status === "open" ? "closed" : "open"))}>
                {t(list.status === "open" ? "taskCheckoff.close" : "taskCheckoff.reopen")}
              </BusyButton>
            ) : null}
          </div>
          {rows.length === 0 ? <p>{t("taskCheckoff.noneInFilter")}</p> : (
            <ul className="task-checkoff__rows">
              {rows.map((entry) => (
                <EntryRow key={`${entry.id}:${entry.status}:${entry.note}`} taskId={taskId} entry={entry} list={list} memberId={memberId} busy={busy} t={t}
                  onSet={(row, status, note, done) => run(() => setTaskCheckoffEntry(client, {
                    entryId: row.id, status, note, expectedStatus: row.status,
                  }), done)} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

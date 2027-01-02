import { prepareBusyWrite, useBusyScope } from "../lib/busyWrite.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { isConfirmedRefusal } from "../lib/outbox.js";
import { useKeptForm } from "../lib/keptDrafts.jsx";
import { requestFor } from "../features/workplaceIssues/api.js";
import { BusyButton } from "./BusyControls.jsx";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  SELECTION_LIMIT, clearSelection, clearVisible, isSelected, pruneSelection,
  selectVisible, selectedRows, selectionState, sharedStatus, toggleSelection,
} from "../lib/caseSelection.js";
import { CASE_EXPORT_LIMIT, caseExportColumns, downloadCaseCsv } from "../lib/caseExport.js";
import { rpcRefusalKey, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { captureSanitizedDiagnostic } from "../lib/deferredObservability.js";
import { ASSIGN_LEAVE_UNCHANGED } from "../lib/memberApi.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { bulkCaseAssignmentFailureText, bulkCaseAssignmentSummary } from "../lib/i18n/bulkCaseAssignment.js";
import { CaseNoteReaders } from "./CaseNoteReaders.jsx";
import { assignmentNotToldText, bulkAssignmentNoticeText } from "../lib/assignmentNoticeText.js";
import { bulkClosingNoticeText, closingNotToldText } from "../lib/closingNoticeText.js";
import { caseIsNewer } from "../lib/versionedRpc.js";
import { assigneeRefusal, nobodyAssignableText, nobodyForCasesText, refusedAssigneesLabel, refusedAssignmentRole, refusedAssignmentText, refusedInCasesText } from "../lib/caseAssigneeRefusals.js";
import { bulkCaseNoteFailureText, bulkCaseNoteSummary } from "../lib/i18n/bulkCaseNote.js";
import { bulkCaseStatusFailureText, bulkCaseStatusRefreshText } from "../lib/i18n/bulkCaseStatus.js";
import { closingMacroReason, closingMacroText } from "../lib/i18n/closingMacro.js";
import { NO_NAMES, loadMacroNames, matchesMacroReceipt, macroEffects, macroPrint, namesFromRows, readMacro, readMacroState } from "../features/caseMacros/closingMacro.js";
import { ClosingMacroQuestion } from "../features/caseMacros/ClosingMacroQuestion.jsx";
import { MacroActions } from "../features/caseMacros/MacroActions.jsx";
import "../lib/i18n/features/caseNotesStrings.js";
import "./field.css";
import "./button.css";

// The bulk Assign panel's three-state contract. The default
// option ("" — the coordinator never named this role) must leave every
// selected case's current holder in place; ASSIGN_CLEAR is the one explicit
// way to unassign. Mapping the blank straight to null used to clear the
// untouched role on every selected case.
const ASSIGN_LEAVE = "";
const ASSIGN_CLEAR = "__clear__";

// The multi-select bar the coordinator queue and the steward caseload share.
// It owns no list: the host passes the rows it is already rendering and the
// ids currently visible, so the bar works over a card list today and over
// lane 5.2's virtualized rows unchanged.
//
// Every action goes through an existing audited routine. Status is one
// casework_bulk_update_cases call. Step changes, assignments and notes loop
// their per-case routines and report each case separately rather than
// pretending the loop was atomic. In particular, a step change must create
// one casework_step_transitions row through casework_advance_step; the generic
// bulk routine is never a step-writing path.


// One roster read per selected case would open the Assign panel with up to
// SELECTION_LIMIT parallel RPCs, so the reads run a few at a time instead.
const ROSTER_READ_CONCURRENCY = 6;

// list_member_case_assignment_candidates caps each case's roster at this many
// rows (supabase/migrations/20260810210000_case_assignment_screen.sql). A
// roster that comes back AT the cap may be a truncated page: a person past
// the cut in one case's page is then indistinguishable from a person that
// case would refuse, and the cross-case intersection must never treat that
// omission as ineligibility.
const CANDIDATE_PAGE_LIMIT = 200;

async function mapBounded(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  const lane = async () => {
    for (let index = cursor++; index < items.length; index = cursor++) out[index] = await worker(items[index]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

// Every caught write failure leaves through here, so there is one answer to
// "what does the coordinator read" and one answer to "what does the operator
// learn", and they are not the same answer.
//
// The coordinator reads a catalogue sentence. Every routine behind this bar
// raises a MemberApiError, whose message is composed as "<English label>:
// <driver text>" (src/lib/memberApi.js), so printing `cause.message` painted
// an internal routine name and a Postgres sentence into the ledger no matter
// what language the desk was in. rpcRefusalKey cannot return that message.
//
// The operator learns the class and the code through the same privacy-filtered
// sink the coordination adapter uses. Not console.error: the driver sentence
// can quote the row that failed the CHECK, and a coordinator's console is not
// a place to put case content.
function refusalText(t, cause, resource, fallbackKey, lang, assignees = {}) {
  captureSanitizedDiagnostic({
    kind: "case_bulk_action_failure",
    resource,
    code: cause?.code,
    name: cause?.name,
  });
  // The shared demo keeps nothing, whichever of these it was.
  const practiceKey = sharedDemoPracticeRefusalKey(cause);
  if (practiceKey) return t(practiceKey);
  if (resource === "assign") return refusedAssignmentText(lang, cause, assignees[refusedAssignmentRole(cause)]) || bulkCaseAssignmentFailureText(lang, cause);
  if (resource === "note") return bulkCaseNoteFailureText(lang, cause);
  if (resource === "batch_status") return bulkCaseStatusFailureText(lang, cause);
  return t(rpcRefusalKey(cause, fallbackKey));
}

// What a write says once its lost answer was looked up (writeOnce).
function failureText(t, cause, resource, fallbackKey, lang, assignees) {
  const text = refusalText(t, cause, resource, fallbackKey, lang, assignees);
  if (cause?.bulk === "notSaved") return t("caseBulk.notSaved");
  return text;
}

// Merges the per-case rosters into one entry per person: how many rosters
// carry them, at most once per roster so a duplicated row cannot inflate the
// count, and which roles EVERY roster that carries them agrees on. Sharing a
// user id is not enough — a chapter-scoped role from case A's roster must not
// be offered for case B whose roster only carries another role, or
// assign_member_case refuses that write per case with 23514 after the batch
// has partly landed.
function mergeRosterPeople(perCase) {
  const people = new Map();
  for (const roster of perCase) {
    const seen = new Set();
    for (const person of roster || []) {
      const userId = person?.userId;
      if (!userId || seen.has(userId)) continue;
      seen.add(userId);
      const entry = people.get(userId)
        ?? { userId, fullName: person?.fullName ?? "", count: 0, roles: null, refusals: { steward: [], coordinator: [] } };
      entry.count += 1;
      // The reason each case would refuse this person, where the database says it.
      for (const role of ["steward", "coordinator"]) entry.refusals[role].push(assigneeRefusal(person, role));
      const roles = Array.isArray(person?.roles) ? person.roles : [];
      entry.roles = entry.roles === null
        ? [...roles]
        : entry.roles.filter((role) => roles.includes(role));
      people.set(userId, entry);
    }
  }
  return people;
}

export function CaseSelectBox({ id, label, selection, onSelectionChange, disabled = false }) {
  const checked = isSelected(selection, id);
  const atLimit = selection.length >= SELECTION_LIMIT;
  return (
    <label className="case-select" onClick={(event) => event.stopPropagation()}>
      <input
        type="checkbox"
        className="sg-check"
        checked={checked}
        // The cap refuses the tick rather than silently dropping somebody
        // else's, so the coordinator sees which box would not go on.
        disabled={disabled || (!checked && atLimit)}
        aria-label={label}
        onChange={() => onSelectionChange(toggleSelection(selection, id))}
        onClick={(event) => event.stopPropagation()}
      />
    </label>
  );
}

function ResultLedger({ results, kind, told, t, lang }) {
  if (!results) return null;
  const failed = results.filter((entry) => entry.error);
  const done = results.length - failed.length;
  // Who was told about the cases that were saved, from the server's answers.
  const saved = kind === "assign" ? results.filter((entry) => !entry.error) : [];
  // The same after cases were closed or reopened. `told` is undefined for
  // every other result and null when the server cannot say it.
  const closing = told !== undefined;
  const toldLine = closing ? bulkClosingNoticeText(lang, told) : bulkAssignmentNoticeText(lang, saved.map((entry) => entry.answer));
  const notTold = (closing ? results : saved).map((entry) => ({ ...entry,
    text: closing ? closingNotToldText(lang, told?.find((notice) => notice.caseId === entry.id)) : assignmentNotToldText(lang, entry.answer) })).filter((entry) => entry.text);
  return (
    <div className="case-bulk__results" role="status" aria-live="polite">
      <p>{kind === "assign"
          ? bulkCaseAssignmentSummary(lang, done, results.length)
          : kind === "note"
            ? bulkCaseNoteSummary(lang, done, results.length)
            : t("caseBulk.resultSummary", { done, total: results.length })}</p>
      {toldLine && <p>{toldLine}</p>}
      {notTold.length > 0 && (
        <ul className="case-bulk__failures">
          {notTold.map((entry) => <li key={entry.id}><b>{entry.label}</b> — {entry.text}</li>)}
        </ul>
      )}
      {failed.length > 0 && (
        <ul className="case-bulk__failures">
          {failed.map((entry) => <li key={entry.id}><b>{entry.label}</b> — {entry.error}</li>)}
        </ul>
      )}
    </div>
  );
}

// A write whose answer was lost may have landed, so a second one could put the
// same note into the case twice. The case's own history says which: true when it
// is there, false when it is not, null when that cannot be told, and undefined
// where the desk cannot read one. The same words from long before prove nothing.
const JUST_NOW_MS = 10 * 60_000;
async function landed(api, id, matches) {
  if (!api?.loadCaseHistory) return undefined;
  try {
    const { rows } = await withLoadDeadline(api.loadCaseHistory(id));
    if (!rows?.length) return null;
    const same = rows.filter(matches);
    if (same.length === 0) return false;
    return same.some((row) => Math.abs(Date.now() - Date.parse(row.at)) < JUST_NOW_MS) ? true : null;
  } catch { return null; } // swallow-ok: the caller says that it could not be confirmed.
}

// Sends one write for one case, and never again while the last try is open.
// `unsure` names the cases whose last try got no answer, with its words: the next
// try looks once more before it sends. `keys` holds each case's key for these
// words until the case has them, so a try that lands late is stored once.
async function writeOnce({ api, id, unsure, keys, words, send, matches }) {
  if (unsure[id] === words) {
    const found = await landed(api, id, matches);
    if (found === null) throw Object.assign(new Error("not confirmed"), { bulk: "unconfirmed" });
    delete unsure[id];
    if (found) { delete keys[id]; return undefined; }
  }
  keys[id] = requestFor(keys[id], [words]);
  try {
    const answer = await send(keys[id].key);
    delete keys[id];
    return answer;
  } catch (cause) {
    if (isConfirmedRefusal(cause)) throw cause;
    const found = await landed(api, id, matches);
    if (found) { delete keys[id]; return undefined; }
    if (found === undefined) throw cause;
    // Not there yet is not never: the write may still wait for the case's lock.
    unsure[id] = words;
    throw Object.assign(cause, { bulk: found === false ? "notSaved" : "unconfirmed" });
  }
}

// What is written for several cases at once, a note or the outcome of a step.
// It stays while other cases are ticked or its panel is closed, and over a menu
// press (keptDrafts.jsx) together with the cases it is for. `job` holds those
// that still need it: a run takes each case off as it is saved, also after the
// person left, so nobody comes back and writes it there twice. `all` are those
// it was written for, `unsure` and `keys` belong to writeOnce.
function useBulkWords(kind, { open, selection, settled, label, onBack }) {
  const [text, setText] = useState("");
  const job = useRef({ ids: [], all: [], unsure: {}, keys: {} });
  const ticked = useRef(null);
  useLayoutEffect(() => {
    if (!settled || ticked.current === selection) return;
    ticked.current = selection;
    job.current.ids = selection;
    job.current.all = selection;
  });
  const kept = useKeptForm(`cases.bulk.${kind}`, {
    read: () => (text ? { text, open, job: job.current } : null),
    restore: (words) => { job.current = words.job; setText(words.text); onBack({ kind, open: words.open, job: words.job }); },
    label: () => label,
    reset: () => setText(""),
  });
  // Runs `work` over the cases; `work` says each one that is saved and sends
  // through `once`.
  const send = (work) => {
    const current = job.current;
    return kept.save(() => work((id) => { current.ids = current.ids.filter((entry) => entry !== id); }, (write) => writeOnce({ ...write, unsure: current.unsure, keys: current.keys })));
  };
  const stored = (sent) => {
    setText((current) => (current === sent ? "" : current));
    kept.forget((words) => words.text === sent);
  };
  return { text, setText, saving: kept.saving, send, stored };
}

export function CaseBulkActions({
  rows = [],
  visibleIds = null,
  selection = [],
  onSelectionChange,
  api = null,
  t,
  onDone = async () => {},
  statusScope = null,
  exportPrefix = "cases",
  // The facet NAMES the host list is currently filtering by — never the facet
  // values. A visible-slice export is the slice those facets left on screen, so
  // the receipt names them; the values stay in the browser.
  exportFilterKeys = null,
  // The host list names each case's chapter, so the file does too.
  showChapter = false,
  canWrite = true,
  // The desk's own clock ({ zone, released }), for the deadlines a macro's question names.
  clock = null,
}) {
  const { lang } = useLang();
  const busyWriteRef = useRef(new Set());
  const [panel, setPanel] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorText, setError] = useState("");
  const [ledger, setResults] = useState(null);
  const [resultKind, setResultKind] = useState("");
  const [macros, setMacros] = useState(null);
  const [macroNames, setMacroNames] = useState(NO_NAMES);
  // The macro that waits for an answer before it closes these cases.
  const [asking, setAsking] = useState(null);
  const macroListId = useId();
  const [assignSteward, setAssignSteward] = useState(ASSIGN_LEAVE);
  const [assignCoordinator, setAssignCoordinator] = useState(ASSIGN_LEAVE);
  const [candidates, setCandidates] = useState([]);
  // The list of the one selected case; null while several are selected.
  const [onlyRoster, setOnlyRoster] = useState(null);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  // A failed or possibly-truncated roster load keeps the Assign form
  // unsubmittable: with no trustworthy roster the selects would only offer
  // "Unassigned", and confirming that sends { stewardId: null, coordinatorId:
  // null } for every selected case, clearing assignments that were never in
  // view. The panel stays open with the error so closing and reopening (or a
  // narrower selection) retries the load.
  const [candidatesFailed, setCandidatesFailed] = useState(false);
  const [exported, setExported] = useState("");
  const [applied, setApplied] = useState("");
  // Who was told by the macro whose results are on screen.
  const [toldBy, setToldBy] = useState({ of: null, told: undefined });
  // Words brought back from an earlier visit, until their cases are ticked.
  const [back, setBack] = useState(null);
  const words = { open: false, selection, settled: !busy && !back, onBack: (next) => setBack((current) => (current?.open ? current : next)) };
  const note = useBulkWords("note", { ...words, open: panel === "note", label: t("caseBulk.leave.note") });
  // A run from an earlier visit still goes on: nothing is sent beside it, or its
  // cases would get the same words twice.
  const waitsForSave = note.saving;
  const pending = busy || waitsForSave;
  // casework_apply_macro keys its replay guard on the batch id the client
  // sends. Minting a fresh uuid on every click would make the guard
  // unreachable, so the same macro over the same cases, in any order, keeps one
  // key until a receipt accounts for every action, even across later refusals.
  const macroBatches = useRef(new Map());
  const appliedRef = useRef(null);
  // Roster and step-choice loads are async over the selection that was current
  // when the panel opened. A slower response for an abandoned selection must
  // not land on the new one, so every load bumps a generation and only the
  // newest generation may write.
  const loadGeneration = useRef(0);
  // A fully successful run writes its result ledger and then clears the
  // selection in the same commit. The selection-change effect below must not
  // wipe that ledger: it is the product of the operation that caused the
  // change, not stale picker state. Set at write time, consumed (and reset)
  // by the next effect run.
  const preserveLedger = useRef(false);
  // A note that failed for some cases keeps its form while only those stay
  // selected.
  const keepPanel = useRef(false);

  const visible = useMemo(
    () => (visibleIds || rows.map((row) => row?.id)).filter(Boolean),
    [visibleIds, rows],
  );
  const state = selectionState(selection, visible);
  const chosen = useMemo(() => selectedRows(rows, selection), [rows, selection]);
  const batchStatus = sharedStatus(chosen);
  // The roster and the step choices are computed for exactly one selection.
  // When this identity changes, nothing loaded earlier may stay offered or
  // submittable. Opening a panel reloads them even when the identity is
  // unchanged: eligibility and procedure successors live off the desk row.
  const selectionKey = useMemo(
    () => chosen.map((row) => row?.id).filter(Boolean).sort().join("\u0000"),
    [chosen],
  );

  // Whether the person chose other cases. A case that leaves the list, by a reading or a
  // search, chooses nothing: what became of the last action is still about the same
  // cases and stays until they tick, clear or start something else.
  const selectedIds = selection.join("\u0000");
  const [choice, setChoice] = useState({ ids: selectedIds, key: selectionKey, count: 0 });
  if (choice.ids !== selectedIds || choice.key !== selectionKey) {
    setChoice({ ids: selectedIds, key: selectionKey, count: choice.count + (choice.ids !== selectedIds && choice.key !== selectionKey ? 1 : 0) });
  }
  const settledChoice = useRef(choice.count);
  // An answer that comes after the person chose other cases leaves their ticks and their
  // panel alone. Asked at submit; the answer says whether that choice still stands.
  const choiceNow = useRef(choice.count);
  useLayoutEffect(() => { choiceNow.current = choice.count; }, [choice.count]);
  const holdChoice = () => { const submitted = choiceNow.current; return () => choiceNow.current === submitted; };

  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // A committed status change still needs a reload after Clear. Its feedback
  // belongs only to this desk and selection, even if the same IDs return.
  const barAccess = useBusyScope(canWrite && typeof api?.bulkUpdateCases === "function");
  const statusDesk = statusScope ?? { generation: barAccess.generation, isCurrent: barAccess.guard(() => live.current) };
  const statusSelection = useBusyScope(choice.count);
  const sameSelection = ledger?.selection === statusSelection.generation;
  const ownClear = !selectionKey && ledger?.rows;
  const status = ledger?.desk === statusDesk.generation && (sameSelection || ownClear) ? ledger : null;
  const results = Array.isArray(ledger) ? ledger : status?.rows;
  const error = errorText || status?.warning;

  const writable = canWrite && state.count > 0;
  const macroAccess = canWrite && typeof api?.applyMacro === "function" && typeof api?.listMacros === "function";
  const mayRunMacro = macroAccess && state.count > 0 && chosen.length === selection.length && state.count === selection.length;
  // A receipt still needs a desk refresh after Clear, but never after access
  // was lost (even if restored) or a switch to another desk.
  const desk = useBusyScope(macroAccess);
  // The desk remounts for an actor/scope change. Within this visit a loss
  // and restoration of write access or of these cases is a new activation.
  const { generation, isCurrent } = useBusyScope(mayRunMacro ? selectionKey : null);
  const latest = useRef({ asking, api });
  useLayoutEffect(() => { latest.current = { asking, api }; });
  useEffect(() => {
    if (!mayRunMacro && asking) {
      setAsking(null);
      setError(closingMacroText(lang, canWrite && chosen.length !== selection.length ? "selection" : "accessLost"));
    }
  }, [mayRunMacro, asking, canWrite, chosen.length, selection.length, lang]);

  // Rows retire under the selection when a filter changes or a case resolves.
  // Pruning against the rows in hand stops the bar from submitting an id the
  // viewer can no longer see.
  const availableIds = useMemo(() => rows.map((row) => row?.id).filter(Boolean), [rows]);
  const shown = useRef({ selectionKey, availableIds });
  useLayoutEffect(() => { shown.current = { selectionKey, availableIds }; }, [selectionKey, availableIds]);
  // What a run leaves ticked. Its result is carried over the change this makes. A search
  // may have left nothing to change: then the next tick is the person's own.
  const leaveTicked = (ids) => {
    // Board and back starts a new bar over the same ticks. The bar that left takes away
    // only the cases it saved, never one ticked since.
    if (!live.current) { onSelectionChange((current) => current.filter((id) => ids.includes(id) || !selection.includes(id))); return; }
    const now = shown.current;
    const changes = [...pruneSelection(ids, now.availableIds)].sort().join("\u0000") !== now.selectionKey;
    preserveLedger.current = changes;
    if (!changes) keepPanel.current = false;
    onSelectionChange(ids);
  };
  useEffect(() => {
    const pruned = pruneSelection(selection, availableIds);
    if (pruned.length !== selection.length) onSelectionChange(pruned);
  }, [availableIds, selection, onSelectionChange]);

  // The selection moved: drop everything that was computed for the old one —
  // roster, step choices, targets, results — and close the open panel, so the
  // coordinator can re-open it against the selection that is actually ticked.
  // assign_member_case re-checks chapter scope per case; leaving the previous
  // selection's roster submittable is how the 23514 "steward is
  // outside case scope or lacks role" ledger row used to happen.
  useEffect(() => {
    loadGeneration.current += 1;
    setCandidates([]);
    setCandidatesLoading(false);
    setCandidatesFailed(false);
    // A successful run's ledger survives the selection clear it caused; any
    // other selection change still wipes the picker state AND the ledger.
    const chosenAnew = settledChoice.current !== choice.count;
    settledChoice.current = choice.count;
    if (!preserveLedger.current && chosenAnew) {
      // Only the automatic clear may carry the status receipt forward.
      setResults((current) => !selectionKey && current?.rows ? current : null);
      setResultKind("");
      // A macro's words were about the cases chosen before. Its key stays.
      setError(""); setApplied("");
    }
    preserveLedger.current = false;
    if (!keepPanel.current) setPanel("");
    keepPanel.current = false;
    // An answer given for other cases is no answer for these.
    if (latest.current.asking) { setAsking(null); setError(closingMacroText(lang, "selection")); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a change of language is no change of the selection
  }, [selectionKey]);

  const openPanel = useCallback(async (next) => {
    // Leaving a picker also retires its errors, even if the next panel reads nothing.
    const generation = ++loadGeneration.current;
    const opening = panel !== next;
    setError(""); setResults(null); setResultKind(""); setExported(""); setApplied("");
    setPanel((current) => (current === next ? "" : next));
    // Gated on opening like the assign loader: the click that closes
    // the panel must not issue a read, even while the first one is pending.
    if (opening && next === "macros" && macros === null && api?.listMacros) {
      try {
        const listed = await api.listMacros();
        setMacros(listed);
        setMacroNames(await loadMacroNames(api, listed));
      } catch {
        if (generation !== loadGeneration.current) return;
        setMacros([]); setError(t("caseBulk.macroLoadFailed"));
      }
    }
    // The picker must only ever offer people every selected case accepts.
    // Eligibility is not on the desk row, so an ID-only cache stays stale
    // after a role revocation or a host refresh. Load each chosen case's
    // roster (bounded) and
    // intersect by user id on every Assign opening.
    if (opening && next === "assign" && api?.loadAssignmentCandidates && chosen.length > 0) {
      setCandidates([]);
      setCandidatesLoading(true);
      setCandidatesFailed(false);
      try {
        const perCase = await mapBounded(chosen, ROSTER_READ_CONCURRENCY, (item) => api.loadAssignmentCandidates(item.id));
        if (generation !== loadGeneration.current) return;
        // A capped page is not a complete set. With more than one selected
        // case, intersecting a possibly-truncated roster could silently drop
        // someone every case would accept, so the load is refused outright —
        // loudly, with the cap named — instead of guessing. A single-case
        // selection keeps the dedicated case panel's behaviour: the same
        // capped RPC, with the server still validating the write.
        if (perCase.length > 1 && perCase.some((roster) => (roster || []).length >= CANDIDATE_PAGE_LIMIT)) {
          setCandidatesLoading(false);
          setCandidatesFailed(true);
          setError(t("caseBulk.candidateRosterCapped", { limit: CANDIDATE_PAGE_LIMIT }));
          return;
        }
        const people = [];
        for (const entry of mergeRosterPeople(perCase).values()) {
          if (entry.count !== perCase.length) continue;
          people.push({ userId: entry.userId, fullName: entry.fullName, roles: entry.roles ?? [], refusals: entry.refusals });
        }
        setCandidates(people);
        setOnlyRoster(perCase.length === 1 ? perCase[0] || [] : null);
        setCandidatesLoading(false);
      } catch {
        if (generation !== loadGeneration.current) return;
        setCandidatesLoading(false);
        setCandidatesFailed(true);
        setError(t("caseBulk.candidateLoadFailed"));
      }
    }
  }, [api, macros, chosen, panel, rows, t]);

  // The cases of words that came back are ticked again, and their panel opens.
  // A save that still runs from the earlier visit is waited for: only the cases
  // it leaves over are ticked, also where the page kept the old ticks. Somebody
  // who ticks other cases first keeps those.
  useEffect(() => {
    if (!back || waitsForSave) return;
    const ids = back.job.ids.filter((id) => availableIds.includes(id));
    const wanted = selection.length === 0 ? ids : selection.filter((id) => back.job.ids.includes(id) || !back.job.all.includes(id));
    if (wanted.length !== selection.length) { onSelectionChange(wanted); return; }
    if (wanted.length === 0 && back.job.ids.length > 0) return;
    setBack(null);
    if (back.open && wanted.length > 0 && wanted.join() === ids.join()) void openPanel(back.kind);
  }, [back, waitsForSave, availableIds, selection, onSelectionChange, openPanel]);

  // One request for the whole batch: casework_bulk_update_cases is the audited
  // routine for exactly this, and a mixed-status selection is refused before
  // the request rather than by a 40001 the coordinator cannot act on.
  const runBatch = async (fields) => {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (pending || !batchStatus) return;
      return async (releaseBusyWrite) => {
        setBusy(true); setError(""); setResults(null); setResultKind("");
        try {
          const onDesk = statusDesk.isCurrent;
          const stillSelected = () => live.current && statusSelection.isCurrent(statusSelection.generation);
          const scope = { desk: statusDesk.generation, selection: statusSelection.generation };
          // The versions the list shows. A case somebody changed since is not
          // closed unseen: the server refuses the whole batch.
          const versions = Object.fromEntries(rows.filter((row) => selection.includes(row?.id) && row.updatedAt).map((row) => [row.id, row.updatedAt]));
          let answer;
          try { answer = await api.bulkUpdateCases(selection, batchStatus, Object.keys(versions).length ? { ...fields, versions } : fields); }
          catch (cause) {
            const warning = refusalText(t, cause, "batch_status", "caseBulk.failed", lang);
            if (onDesk() && stillSelected()) setResults({ ...scope, warning });
            return;
          }
          if (!onDesk()) return;
          const receipt = stillSelected() ? {
            ...scope,
            rows: selection.map((id) => ({ id, label: labelFor(rows, id) })),
            // The demo desk sends no notices and answers without `told`.
            told: answer && typeof answer === "object" ? answer.told : null,
          } : null;
          if (receipt) {
            setResults(receipt);
            onSelectionChange(clearSelection());
            setPanel("");
          }
          try { await onDone(); }
          catch {
            if (receipt && live.current && onDesk()) {
              setResults((shown) => shown === receipt ? { ...receipt, warning: bulkCaseStatusRefreshText(lang) } : shown);
            }
          }
        } finally {
          if (live.current) setBusy(false);
          releaseBusyWrite();
        }
      };
    });
  };

  const canDispatch = () => live.current && mayRunMacro && isCurrent(generation) && latest.current.asking === asking;
  const sameDesk = () => live.current && desk.isCurrent(desk.generation);
  const signatureFor = (macro, ids) => `${macro.id}:${[...ids].sort().join(",")}`;

  // Sends one macro over these cases and answers "" or, in words, what went
  // wrong. A lost answer keeps its key, so the next try repeats nothing, unless
  // the macro was edited since: the key would then stand for other actions.
  const sendMacro = async (macro, ids, seen = null) => {
    if (!canDispatch()) return t("rpcError.notPermitted");
    const signature = signatureFor(macro, ids);
    const print = macroPrint(macro);
    const batch = macroBatches.current.get(signature) ?? { print, key: crypto.randomUUID(), uncertain: false };
    if (batch.print !== print && batch.uncertain) return closingMacroText(lang, "unconfirmedEdited");
    batch.print = print;
    macroBatches.current.set(signature, batch);
    let outcome;
    try { outcome = await (seen ? latest.current.api.applyMacro(macro.id, ids, batch.key, seen) : latest.current.api.applyMacro(macro.id, ids, batch.key)); } catch (cause) {
      // Something the question showed changed before the server ran it.
      // It says nothing about an earlier try without an answer.
      if (seen && caseIsNewer(cause)) return { changed: true, unconfirmed: batch.uncertain };
      const text = refusalText(t, cause, "macro", "caseBulk.failed");
      if (!isConfirmedRefusal(cause)) {
        batch.uncertain = true;
        return closingMacroText(lang, "unconfirmed");
      }
      // A refusal describes only this attempt. It cannot settle an earlier one.
      return batch.uncertain ? closingMacroText(lang, "retryRefused", { reason: text }) : text;
    }
    if (!matchesMacroReceipt(outcome, macro, ids)) {
      batch.uncertain = true;
      return closingMacroText(lang, "unconfirmed");
    }
    macroBatches.current.delete(signature);
    if (!sameDesk()) return "";
    if (canDispatch()) {
      const ledger = ids.map((id) => ({ id, label: labelFor(rows, id) }));
      setResults(ledger);
      // A press that only repeated an earlier one told nobody again, and cannot say
      // whom the first told. The demo desk answers no `told` and sends no notice.
      const changesStatus = macro.actions.some((action) => action.kind === "set_status");
      setToldBy({ of: ledger, told: !changesStatus || outcome.practice ? undefined : outcome.actionsSkipped > 0 || !Array.isArray(outcome.told) ? null : outcome.told.length ? outcome.told : undefined });
      latest.current.asking = null;
      setAsking(null);
      leaveTicked(clearSelection());
      setPanel("");
    }
    setError("");
    setApplied(t("caseBulk.macroApplied", { name: macro.name, count: outcome.actionsApplied, skipped: outcome.actionsSkipped }));
    try { await onDone(); } catch { if (sameDesk()) setError(closingMacroText(lang, "refresh")); }
    return "";
  };

  // The question's own yes, for the cases it named.
  const runAsked = async (macro, seen) => await prepareBusyWrite(busyWriteRef, "busy", () => async (releaseBusyWrite) => {
    if (pending || !canDispatch()) return t("caseBulk.stillSaving");
    setBusy(true); setError(""); setResults(null); setResultKind("");
    try { return await sendMacro(macro, asking.ids, seen); } finally { setBusy(false); releaseBusyWrite(); }
  }) ?? t("caseBulk.stillSaving");

  // What a macro does decides, never its name: one that would close a case asks
  // first. The list may be old and the server runs what is stored now,
  // so any other macro is read again before it runs, and goes with the server's
  // mark of that moment: edited into a closing one since, it runs nothing.
  const pressMacro = (macro) => prepareBusyWrite(busyWriteRef, "busy", () => {
    if (pending || !canDispatch()) return undefined;
    setError(""); setResults(null); setResultKind(""); setApplied("");
    const ids = [...selection];
    // An earlier try of this macro over these cases that got no answer stays in doubt, also
    // when this one sends nothing.
    const inDoubt = () => Boolean(macroBatches.current.get(signatureFor(macro, ids))?.uncertain);
    if (macroEffects(macro).closes) { setAsking({ macro, ids, generation }); return undefined; }
    // Once other cases are chosen, what went wrong names the cases it is about.
    const stillChosen = holdChoice();
    const say = (text) => stillChosen() ? setError(text) : setResults(ids.map((id) => ({ id, label: labelFor(rows, id), error: text })));
    return async (releaseBusyWrite) => {
      setBusy(true);
      try {
        // A case that changed in that moment stops the macro too. It closes
        // nothing, so it is tried once more over the cases as they are now.
        for (let look = 1; ; look += 1) {
          const state = api.loadMacroState ? await readMacroState(api, macro.id, ids) : null;
          const { macro: now, listed } = await readMacro(api, macro.id);
          if (!canDispatch()) return;
          const same = macroPrint(now) === macroPrint(macro);
          if (!same) setMacros(listed);
          if (macroEffects(now).closes) { setAsking({ macro: now, ids, generation }); return; }
          const failure = same ? await sendMacro(now, ids, state) : closingMacroText(lang, inDoubt() ? "unconfirmedEdited" : "edited");
          if (failure?.changed && look < 2) continue;
          // Which of them changed is not known here: the macro, a case or a deadline.
          const stopped = failure?.changed ? closingMacroText(lang, "stopped") : failure;
          if (failure && sameDesk()) say(failure.unconfirmed ? closingMacroText(lang, "retryRefused", { reason: stopped }) : stopped);
          return;
        }
      } catch (cause) {
        if (!canDispatch()) return;
        if (cause?.listed) setMacros(cause.listed);
        const reason = closingMacroReason(lang, cause?.reason ?? "macroRead");
        setError(inDoubt() ? closingMacroText(lang, "stillInDoubt", { reason }) : reason);
      } finally { setBusy(false); releaseBusyWrite(); }
    };
  });

  // The macro's button leaves with its panel: the result takes the focus.
  useEffect(() => { if (applied && (!document.activeElement || document.activeElement === document.body)) appliedRef.current?.focus(); }, [applied]);

  // Assign and add-note have no batch routine. The loop is honest about that:
  // it keeps going and names every case that did not return a success, so a
  // partial result is legible instead of looking like a total one.
  // What was saved is done: only the cases that failed stay selected, so the
  // next press cannot write the same words into the others again.
  const keepFailed = (ledger) => {
    const failed = ledger.filter((entry) => entry.error).map((entry) => entry.id);
    // Who left meanwhile finds the ticks right on the way back (see `back`).
    if (failed.length === ledger.length || !live.current) { keepPanel.current = false; return; }
    leaveTicked(failed);
  };
  const runPerCase = async (operation, resource, { written = null, assignees } = {}) => {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (pending) return;
      return async (releaseBusyWrite) => {
        try {
          setBusy(true); setError(""); setResults(null); setResultKind(resource);
          const stillChosen = holdChoice();
          const ledger = [];
          const writeAll = async (saved = () => {}, once = null) => {
            for (const id of selection) {
              try { const answer = await operation(id, once); saved(id); ledger.push({ id, label: labelFor(rows, id), answer }); }
              catch (cause) {
                ledger.push({ id, label: labelFor(rows, id), error: failureText(t, cause, resource, "caseBulk.failed", lang, assignees) });
              }
            }
          };
          await (written === null ? writeAll() : note.send(writeAll));
          const allSaved = ledger.length > 0 && ledger.every((entry) => !entry.error);
          if (allSaved && written !== null) note.stored(written);
          // Beside other cases only what was not saved is still worth saying: it names its own.
          const still = stillChosen();
          if (still || !allSaved) { setResults(ledger); setResultKind(resource); }
          if (still && allSaved) {
            leaveTicked(clearSelection());
            setPanel("");
          } else if (still && written !== null) {
            keepPanel.current = true;
            keepFailed(ledger);
          }
          setBusy(false);
          // The reload is not part of the write: release the lock with the busy
          // state, so the controls are usable again exactly when they look it.
          releaseBusyWrite();
          await onDone();
        } finally { releaseBusyWrite(); }
      };
    });
  };


  // Two things the
  // export did not have: a receipt and a bound.
  //
  // The receipt is written by casework_record_case_export BEFORE the file is
  // built, and a refusal there is a refusal to download — including the case
  // where no recorder is wired at all. An export that nobody could review
  // afterwards is exactly the thing this record is about, so "unaudited" is
  // never a fallback path.
  //
  // The bound is the same number the RPC enforces, refused here first so the
  // coordinator reads a sentence that names the cap instead of a raw 22023.
  // The server keeps its own copy of both caps: the bound does not live only in
  // the browser.
  // An empty visible slice is authoritative; only a host without a slice
  // falls back to all loaded rows. Intersect ids with the authorized rows.
  const exportRows = chosen.length > 0 ? chosen
    : visibleIds === null ? rows : selectedRows(rows, visible);
  const exportScope = chosen.length > 0 ? "selection" : "visible";
  const exportLimit = exportScope === "selection" ? SELECTION_LIMIT : CASE_EXPORT_LIMIT;
  const runExport = async () => {
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      if (pending) return;
      return async (releaseBusyWrite) => {
        try {
          setResults(null); setResultKind(""); setPanel(""); setApplied(""); setExported(""); setError("");
          if (exportRows.length > exportLimit) {
            // The "tick up to N" clause names the SELECTION cap, not the cap that
            // was just exceeded: a coordinator over the 500-row visible cap is being
            // told to select, and a selection stops at 100.
            setError(t("caseBulk.exportCapped", {
              count: exportRows.length, limit: exportLimit, selectionLimit: SELECTION_LIMIT,
            }));
            return;
          }
          if (!api?.recordCaseExport) {
            setError(t("caseBulk.exportAuditUnavailable"));
            return;
          }
          // Dropping an id-less row would let the receipt's row count understate the
          // file, which is the one thing the recorded count must never do. A row the
          // desk cannot name is a refusal, not a silent omission.
          const exportIds = exportRows.map((row) => row?.id);
          if (exportIds.some((id) => !id)) {
            setError(t("caseBulk.exportAuditFailed"));
            return;
          }
          setBusy(true);
          try {
            await api.recordCaseExport(
              exportIds,
              exportScope,
              exportScope === "visible" ? (exportFilterKeys || []) : [],
            );
          } catch (cause) {
            setError(refusalText(t, cause, "export_receipt", "caseBulk.exportAuditFailed"));
            return;
          } finally { setBusy(false); }
          const { filename } = downloadCaseCsv(exportRows, caseExportColumns(exportRows, { showChapter }), t, { prefix: exportPrefix });
          setExported(filename);
        } finally { releaseBusyWrite(); }
      };
    });
  };

  // The Assign panel opens on a fresh three-state contract: every role starts
  // at "leave unchanged" so nothing a previous panel run chose can leak into
  // a new selection. Clearing the batch hides the form without changing
  // `panel`, so the same reset also fires when the selection empties —
  // otherwise the next batch would remount with the previous intent still
  // live and Assign already open. Adding or shrinking cases while the panel
  // is filling does not reset (`selectionEmpty` stays false).
  const selectionEmpty = state.count === 0;
  useEffect(() => {
    if (panel === "assign" || selectionEmpty) {
      setAssignSteward(ASSIGN_LEAVE);
      setAssignCoordinator(ASSIGN_LEAVE);
    }
  }, [panel, selectionEmpty]);

  // What the submission actually writes, in user-readable form: the role
  // label alone when it clears, "Name (role)" when it names a person. This
  // feeds the pre-submit summary and the confirmation, so both can say which
  // roles are replaced on how many cases.
  const assignWrites = useMemo(() => {
    const writes = [];
    if (assignSteward === ASSIGN_CLEAR) writes.push(t("coordinator.assignmentSteward"));
    else if (assignSteward !== ASSIGN_LEAVE) {
      const person = candidates.find((candidate) => candidate.userId === assignSteward);
      writes.push(`${person?.fullName || assignSteward} (${t("coordinator.assignmentSteward")})`);
    }
    if (assignCoordinator === ASSIGN_CLEAR) writes.push(t("coordinator.assignmentCoordinator"));
    else if (assignCoordinator !== ASSIGN_LEAVE) {
      const person = candidates.find((candidate) => candidate.userId === assignCoordinator);
      writes.push(`${person?.fullName || assignCoordinator} (${t("coordinator.assignmentCoordinator")})`);
    }
    return writes;
  }, [assignSteward, assignCoordinator, candidates, t]);

  // Only who every selected case accepts can be picked. Whoever some
  // case would refuse stays on the list, closed, with the reason.
  const nameOf = (userId) => candidates.find((person) => person.userId === userId)?.fullName;
  const refusedIn = (person, role) => (person.refusals?.[role] ?? []).some(Boolean);
  const assignable = (role) => candidates.filter((person) => person.roles?.includes(role) && !refusedIn(person, role));
  const closedTo = (role) => {
    const refused = candidates.filter((person) => person.roles?.includes(role) && refusedIn(person, role));
    return refused.length > 0 && <optgroup label={refusedAssigneesLabel(lang, state.count)}>
      {refused.map((person) => <option key={person.userId} value={person.userId} disabled>{`${person.fullName}: ${refusedInCasesText(lang, person.refusals[role], state.count)}`}</option>)}
    </optgroup>;
  };
  // One case: its own list says why nobody is left and what to do about it.
  const nobodyText = (role) => {
    if (!api?.loadAssignmentCandidates || assignable(role).length > 0) return "";
    return onlyRoster ? nobodyAssignableText(lang, onlyRoster, role) : nobodyForCasesText(lang, role, state.count);
  };

  // The roster gate only applies where the host actually loads one; a host
  // without loadAssignmentCandidates keeps the previous behaviour.
  const assignRosterGated = Boolean(api?.loadAssignmentCandidates) && (candidatesLoading || candidatesFailed);
  // An older saved macro may still carry an advance_step action; Union Ground
  // issues have no grievance steps, so such a macro is not offered here until a
  // coordinator re-saves it without that action.
  const activeMacros = useMemo(() => (macros || []).filter((macro) => macro.active
    && !(macro.actions || []).some((action) => action?.kind === "advance_step")), [macros]);
  const macroPeople = useMemo(() => namesFromRows(rows, macroNames), [rows, macroNames]);
  // With no case shown and none chosen there is nothing to
  // select or export, so the bar is not drawn ("Select all shown" and
  // "Export all 0 matching" over an empty list). Anything the bar still has
  // to say keeps it: a kept selection, the export notice, an error, the
  // applied notice or the per-case result ledger. No hook follows this line.
  const barHasNothing = state.visibleCount === 0 && state.count === 0 && exportRows.length === 0
    && !exported && !error && !applied && !results && !note.text;
  if (barHasNothing) return null;
  return (
    <div className="case-bulk sg-controls" data-reactive-depth="panel">
      <div className="case-bulk__head">
        <label className="case-bulk__all">
          <input
            type="checkbox"
            checked={state.allVisible}
            ref={(node) => { if (node) node.indeterminate = state.someVisible; }}
            disabled={state.visibleCount === 0}
            onChange={() => onSelectionChange(state.allVisible
              ? clearVisible(selection, visible)
              : selectVisible(selection, visible))}
          />
          {t("caseBulk.selectAllVisible", { count: state.visibleCount })}
        </label>
        {state.count > 0 && <span className="case-bulk__count">{t("caseBulk.selected", { count: state.count })}</span>}
        {state.atLimit && <span className="case-bulk__limit">{t("caseBulk.limit", { limit: SELECTION_LIMIT })}</span>}
        {state.count > 0 && <button type="button" className="case-bulk__clear sg-button sg-button--secondary sg-button--small" onClick={() => onSelectionChange(clearSelection())}>{t("caseBulk.clear")}</button>}
        <BusyButton type="button" className="case-bulk__export sg-button sg-button--secondary sg-button--small" onClick={() => { void runExport(); }} pending={pending} disabled={exportRows.length === 0} disabledReason={t("caseBulk.exportNothing")}>
          {t(chosen.length > 0 ? "caseBulk.exportSelected" : "caseBulk.exportVisible", { count: exportRows.length })}
        </BusyButton>
      </div>

      {exported && <p className="case-bulk__exported" role="status">{t("caseBulk.exported", { filename: exported })}</p>}

      {writable && (
        <div className="case-bulk__actions" role="group" aria-label={t("caseBulk.actionsLabel")}>
          {api?.bulkUpdateCases && <BusyButton type="button" aria-pressed={panel === "status"} pending={pending} onClick={() => openPanel("status")}>{t("caseBulk.setStatus")}</BusyButton>}
          {api?.assignCase && <BusyButton type="button" aria-pressed={panel === "assign"} pending={pending} onClick={() => openPanel("assign")}>{t("caseBulk.assign")}</BusyButton>}
          {api?.addCaseNote && <BusyButton type="button" aria-pressed={panel === "note"} pending={pending} onClick={() => openPanel("note")}>{t("caseBulk.addNote")}</BusyButton>}
          {api?.applyMacro && <BusyButton type="button" aria-pressed={panel === "macros"} pending={pending} onClick={() => openPanel("macros")}>{t("caseBulk.macros")}</BusyButton>}
        </div>
      )}

      {/* Status is the only remaining batch update. It takes one expected
          status and refuses the whole batch on drift; step advancement uses
          each case's own expected step below. */}
      {writable && panel === "status" && !batchStatus && (
        <p className="case-bulk__hint" role="alert">{t("caseBulk.mixedStatus")}</p>
      )}

      {writable && panel === "status" && batchStatus && (
        <form className="case-bulk__form" onSubmit={(event) => {
          event.preventDefault();
          void runBatch({ status: String(new FormData(event.currentTarget).get("status")) });
        }}>
          <label>{t("caseBulk.nextStatus")}
            <select name="status" defaultValue={batchStatus === "active" ? "resolved" : "active"}>
              <option value="active">{t("coordinator.statusActive")}</option>
              <option value="resolved">{t("coordinator.statusResolved")}</option>
            </select>
          </label>
          <BusyButton type="submit" pending={pending}>{pending ? t("caseBulk.working") : t("caseBulk.applyToCount", { count: state.count })}</BusyButton>
        </form>
      )}

      {/* The Assign form is withheld until every selected case's roster has
          loaded: before that the selects only offer "Unassigned", and a
          confirm there would clear both assignments on every case in the
          batch. The same gate covers a failed or possibly-truncated load —
          the error names the reason and closing/reopening retries. */}
      {writable && panel === "assign" && (
        <form className="case-bulk__form" onSubmit={(event) => {
          event.preventDefault();
          if (assignRosterGated) return;
          // A role the coordinator never named travels as the server's
          // leave-unchanged sentinel; only the explicit clear option sends a
          // null.
          void runPerCase((id) => api.assignCase(id, {
            stewardId: assignSteward === ASSIGN_CLEAR ? null
              : assignSteward === ASSIGN_LEAVE ? ASSIGN_LEAVE_UNCHANGED : assignSteward,
            coordinatorId: assignCoordinator === ASSIGN_CLEAR ? null
              : assignCoordinator === ASSIGN_LEAVE ? ASSIGN_LEAVE_UNCHANGED : assignCoordinator,
          }), "assign", { assignees: { steward: nameOf(assignSteward), coordinator: nameOf(assignCoordinator) } });
        }}>
          <label>{t("coordinator.assignmentSteward")}
            <select name="steward" value={assignSteward} disabled={assignRosterGated} onChange={(event) => setAssignSteward(event.target.value)}>
              <option value={ASSIGN_LEAVE}>{t("caseBulk.assignLeaveUnchanged")}</option>
              {assignable("steward").map((person) => (
                <option key={person.userId} value={person.userId}>{person.fullName}</option>))}
              {closedTo("steward")}
              <option value={ASSIGN_CLEAR}>{t("caseBulk.assignClearRole")}</option>
            </select>
          </label>
          <label>{t("coordinator.assignmentCoordinator")}
            <select name="coordinator" value={assignCoordinator} disabled={assignRosterGated} onChange={(event) => setAssignCoordinator(event.target.value)}>
              <option value={ASSIGN_LEAVE}>{t("caseBulk.assignLeaveUnchanged")}</option>
              {assignable("coordinator").map((person) => (
                <option key={person.userId} value={person.userId}>{person.fullName}</option>))}
              {closedTo("coordinator")}
              <option value={ASSIGN_CLEAR}>{t("caseBulk.assignClearRole")}</option>
            </select>
          </label>
          {candidatesLoading && <p className="case-bulk__hint" role="status">{t("caseBulk.candidatesLoading")}</p>}
          {!assignRosterGated && ["steward", "coordinator"].filter(nobodyText).map((role) => <p key={role} className="case-bulk__hint">{nobodyText(role)}</p>)}
          {!assignRosterGated && (assignWrites.length === 0
            ? <p className="case-bulk__hint" role="status">{t("caseBulk.assignNothing")}</p>
            : <p className="case-bulk__hint">{t("caseBulk.assignSummary", { roles: assignWrites.join(", "), count: state.count })}</p>)}
          <label className="case-bulk__confirm"><input type="checkbox" required disabled={assignRosterGated || assignWrites.length === 0} />
            {t("caseBulk.assignConfirm", { roles: assignWrites.join(", "), count: state.count })}</label>
          {/* blocked-control: the hint above says the assignment list is loading or that no role is chosen, and a failed list shows the panel's error */}
          <BusyButton type="submit" pending={pending} disabled={(assignRosterGated) || (assignWrites.length === 0)}>{pending ? t("caseBulk.working") : t("caseBulk.applyToCount", { count: state.count })}</BusyButton>
        </form>
      )}

      {writable && panel === "note" && (
        <form className="case-bulk__form" onSubmit={(event) => {
          event.preventDefault();
          const body = note.text.trim();
          void runPerCase((id, once) => once({ api, id, words: body, send: (key) => api.addCaseNote(id, body, key),
            matches: (row) => row.kind === "note" && row.details?.body === body }), "note", { written: note.text });
        }}>
          <label>{t("caseNotes.staffNoteLabel")}<textarea name="note" maxLength={4000} required value={note.text} onChange={(event) => note.setText(event.target.value)} /></label>
          <p className="case-bulk__hint">{t("caseBulk.noteSameBody")}</p>
          <CaseNoteReaders t={t} many />
          <BusyButton type="submit" pending={pending}>{pending ? t("caseBulk.working") : t("caseBulk.applyToCount", { count: state.count })}</BusyButton>
        </form>
      )}

      {mayRunMacro && panel === "macros" && (
        <div className="case-bulk__form case-bulk__macros">
          {macros === null && <p className="case-bulk__hint" role="status">{t("caseBulk.macroLoading")}</p>}
          {macros?.length === 0 && <p className="case-bulk__hint" role="status">{t("caseBulk.macroEmpty")}</p>}
          {/* A macro list whose every entry is retired is not an empty list, so
              the "no macros yet" hint does not cover it. Without its own line
              the panel drew nothing at all and read as still loading. */}
          {macros?.length > 0 && activeMacros.length === 0
            && <p className="case-bulk__hint" role="status">{t("caseBulk.macroAllRetired")}</p>}
          {activeMacros.map((macro) => {
            const { known } = macroEffects(macro);
            const actionsId = `${macroListId}-${macro.id}`;
            return <div className="case-bulk__macro" key={macro.id}>
              <BusyButton type="button" className="sg-button sg-button--secondary" pending={pending} disabled={!known} disabledReason={closingMacroText(lang, "blocked")}
                aria-describedby={known ? actionsId : undefined} onClick={() => pressMacro(macro)}>{macro.name}</BusyButton>
              {known && <MacroActions id={actionsId} actions={macro.actions} names={macroPeople} excerpt />}
            </div>;
          })}
        </div>
      )}

      {waitsForSave && <p className="case-bulk__hint" role="status">{t("caseBulk.stillSaving")}</p>}
      {[["note", note, "caseBulk.addNote"], ].map(([kind, written, action]) => written.text && !(writable && panel === kind) && !waitsForSave
        && <p className="case-bulk__hint" key={kind}>{t("caseBulk.wordsWait", { action: t(action) })}{" "}
          <button type="button" className="sg-button sg-button--secondary sg-button--small" onClick={() => written.setText("")}>{t("leave.discard")}</button></p>)}

      {error && <p className="case-bulk__error" role="alert">{error}</p>}
      {applied && <p className="case-bulk__exported" role="status" ref={appliedRef} tabIndex={-1}>{applied}</p>}
      {mayRunMacro && asking?.generation === generation && <ClosingMacroQuestion macro={asking.macro} ids={asking.ids} api={api} names={macroPeople} clock={clock}
        isUnconfirmed={() => macroBatches.current.get(signatureFor(asking.macro, asking.ids))?.uncertain}
        onListed={setMacros} onRun={runAsked} onClose={() => setAsking(null)}
        onEdited={() => { setAsking(null); setError(closingMacroText(lang, "edited")); }} />}
      <ResultLedger results={results} kind={resultKind} told={status ? status.told : toldBy.of === results ? toldBy.told : undefined} t={t} lang={lang} />
    </div>
  );
}

function labelFor(rows, id) {
  const row = (rows || []).find((entry) => entry?.id === id);
  return row?.reference || row?.title || id;
}

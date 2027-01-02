import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { ASSIGN_LEAVE_UNCHANGED } from "../../lib/memberApi.js";
import { zoneDay } from "../../lib/zoneTime.js";

// What a case macro would do, read from its actions and never from its
// name. Only casework_apply_macro's set_status action changes whether a case is
// open; a move to a last step called "Closed" leaves the case Active.

const text = (value) => (typeof value === "string" ? value.trim() : "");
const between = (value, low, high) => text(value).length >= low && text(value).length <= high;
const STATUSES = ["active", "resolved"];
const ALERTS = ["deadline", "safety", "retaliation", "legal", "stalled", "custom"];
const SEVERITIES = ["info", "warning", "critical"];

// The same bounds as private.casework_macro_actions_valid. Anything else is an
// action this page cannot describe, and what it cannot describe it never runs.
function knownAction(action) {
  switch (action?.kind) {
    case "advance_step": return between(action.step, 2, 100) && between(action.outcome, 3, 1000);
    case "set_status": return STATUSES.includes(action.status);
    case "assign": return Boolean(text(action.stewardId) || text(action.coordinatorId));
    case "add_note": return between(action.body, 1, 4000);
    case "add_alert": return ALERTS.includes(action.alertKind) && SEVERITIES.includes(action.severity) && between(action.message, 3, 1000);
    default: return false;
  }
}

export function macroEffects(macro) {
  const actions = Array.isArray(macro?.actions) ? macro.actions : [];
  const known = actions.length > 0 && actions.length <= 10 && actions.every(knownAction);
  return { known, closes: actions.some((action) => action?.kind === "set_status" && action.status === "resolved") };
}

// The macro's status actions run in order on one case, as the server runs them.
export function statusAfter(actions, status) {
  let now = status;
  let closed = false;
  for (const action of actions) {
    if (action.kind !== "set_status") continue;
    if (action.status === "resolved" && now !== "resolved") closed = true;
    now = action.status;
  }
  return { closed, status: now };
}

// casework_apply_macro counts even a no-op step, or skips it on replay.
export function matchesMacroReceipt(receipt, macro, ids) {
  if (receipt?.macroId !== macro.id || receipt.caseCount !== ids.length) return false;
  const { actionsApplied, actionsSkipped } = receipt;
  return Number.isSafeInteger(actionsApplied) && actionsApplied >= 0
    && Number.isSafeInteger(actionsSkipped) && actionsSkipped >= 0
    && actionsApplied + actionsSkipped === macro.actions.length * ids.length;
}

export const macroPrint = (macro) => JSON.stringify([macro?.name, macro?.actions]);

const assignees = (macro) => (macro.actions || []).filter((action) => action.kind === "assign")
  .flatMap((action) => [action.stewardId, action.coordinatorId])
  .filter((id) => text(id) && id !== ASSIGN_LEAVE_UNCHANGED);

const unnamedAssignee = (macro, names) => assignees(macro).some((id) => !names.people.has(id));

export const NO_NAMES = Object.freeze({ people: new Map() });

export function namesFromRows(rows, names = NO_NAMES) {
  const people = new Map(names.people);
  for (const row of rows || []) {
    if (row?.stewardUserId && row.stewardName) people.set(row.stewardUserId, row.stewardName);
    if (row?.coordinatorUserId && row.coordinatorName) people.set(row.coordinatorUserId, row.coordinatorName);
  }
  return { ...names, people };
}

// The words behind the ids and step keys that the macros store. A list that
// cannot be read leaves a step as it is stored and a person without a name.
export async function loadMacroNames(api, macros) {
  const actions = macros.flatMap((macro) => (Array.isArray(macro?.actions) ? macro.actions : []));
  const read = async (needed, load) => {
    if (!needed || !load) return [];
    try { const found = await withLoadDeadline(load()); return Array.isArray(found) ? found : []; } catch { return []; } // swallow-ok: the question itself says what it could not name.
  };
  const staff = await read(actions.some((action) => action?.kind === "assign"), api?.loadStaffCandidates);
  const people = new Map();
  for (const person of staff) {
    const id = person?.userId ?? person?.user_id;
    const name = text(person?.fullName ?? person?.full_name);
    if (id && name) people.set(id, name);
  }
  return { people };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isPastDue(deadline, now = new Date()) {
  if (deadline.missed) return true;
  return DATE_ONLY.test(deadline.dueAt) ? zoneDay(now, deadline.timeZone) > deadline.dueAt : Date.parse(deadline.dueAt) < now.getTime();
}

const refused = (reason) => Object.assign(new Error(reason), { reason });
const isSignIn = (cause) => cause?.code === "42501" && /mfa required/i.test(String(cause.message));

// The macro as the server holds it now. A macro is applied by its id alone, so
// what the list showed earlier may not be what would run.
export async function readMacro(api, id) {
  let listed;
  try { listed = await withLoadDeadline(api.listMacros()); } catch (cause) { throw refused(isSignIn(cause) ? "signIn" : "macroRead"); }
  if (!Array.isArray(listed)) throw refused("macroRead");
  const macro = listed.find((entry) => entry?.id === id && entry.active);
  if (!macro) throw Object.assign(refused("gone"), { listed });
  if (!macroEffects(macro).known) throw Object.assign(refused("unknown"), { listed });
  return { macro, listed };
}

// The server's own mark of the macro and the cases, read before either is shown:
// what changes after it is refused when the macro runs. Null when the
// server did not answer. Only for a desk that has `loadMacroState`.
export const readMacroState = (api, id, ids) => withLoadDeadline(api.loadMacroState(id, ids)).catch(() => null); // swallow-ok: without the mark the page compares what it read itself.

// Up to 100 cases are read, a few at a time.
const FACTS_DEADLINE_MS = 30_000;

// Everything the question shows, read together and now: the macro, each case's
// status and every running deadline. A part that cannot be read is a refusal
// with its reason, never a shorter list.
//
// `state` is the server's own mark of all of this, read first: a change after it
// is either in the facts below or refused by the server when the macro runs.
// Null from a server that has no such mark yet, or that did not answer: the facts are
// then compared in this page alone, as before.
export async function readClosing(api, { id, ids, names }) {
  const state = api.loadMacroState ? await readMacroState(api, id, ids) : null;
  const facts = (async () => {
    if (!api.loadCaseClosingFacts) throw refused("noReader");
    let cases;
    try { cases = await withLoadDeadline(api.loadCaseClosingFacts(ids), FACTS_DEADLINE_MS); } catch (cause) {
      throw refused(isSignIn(cause) ? "signIn" : cause?.code === "P0002" ? "cases" : "deadlines");
    }
    if (!Array.isArray(cases) || !ids.every((caseId) => cases.some((entry) => entry.id === caseId))) throw refused("cases");
    return ids.map((caseId) => cases.find((entry) => entry.id === caseId));
  })();
  const [{ macro, listed }, cases] = await Promise.all([readMacro(api, id), facts]);
  let known = names;
  if (unnamedAssignee(macro, known)) {
    const found = await loadMacroNames(api, [macro]);
    known = { people: new Map([...known.people, ...found.people]) };
    if (unnamedAssignee(macro, known)) throw Object.assign(refused("person"), { listed });
  }
  return { macro, listed, cases, names: known, state, print: JSON.stringify([macroPrint(macro), cases]) };
}

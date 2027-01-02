// BUG-UG-SPANISH-CASE-STAGE-ARBITRATION-AND-MEDIATION-STAY-ENGLISH-20261110:
// the one rule for turning a stored case step into words. Stored steps are
// locale-neutral English values. The app-known stages ("Step N", "Intake",
// "Arbitration", "Mediation", "Closed") are named in the reader's language;
// any other value (an organization's own step name, "Loudermill") is shown
// exactly as stored. The coordinator queue, steward caseload, case dashboards,
// member Cases and Home, case signals, casework history, the CSV export and the
// alternate case desk all read it, so a new app-known stage is added here once.
const KNOWN_STAGES = Object.freeze([
  [/^step\s*(\d+)$/i, (match) => ({ key: "coordinator.stepN", vars: { n: match[1] } })],
  [/^intake$/i, () => ({ key: "coordinator.stepIntake" })],
  [/^arbitration$/i, () => ({ key: "coordinator.stepArbitration" })],
  [/^mediation$/i, () => ({ key: "coordinator.stepMediation" })],
  [/^closed$/i, () => ({ key: "coordinator.stepClosed" })],
]);

// The catalogue key (and its variables) for an app-known stage, else null.
/**
 * @param {unknown} step
 * @returns {{key:"coordinator.stepN", vars:{n:string}} | {key:"coordinator.stepIntake"|"coordinator.stepMediation"|"coordinator.stepArbitration"|"coordinator.stepClosed"} | null}
 */
export function knownCaseStep(step) {
  const value = typeof step === "string" ? step.trim() : "";
  for (const [pattern, name] of KNOWN_STAGES) {
    const match = pattern.exec(value);
    if (match) return name(match);
  }
  return null;
}

// A step stored as a key: "filing", "step_1", "department-meeting", "STEP_1".
// Capitals count only with an underscore; free text such as "PRE-ARB" stays.
const isStepKey = (value) => value === "filing" || /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/u.test(value) || /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/u.test(value);

// A step for which only the stored value is at hand. A key says nothing
// about the name a union gives the step today, so it is never shown and never
// turned into a number; typed text such as "Step 1" stays.
export function caseStepLabel(step, t) {
  const stored = typeof step === "string" ? step.trim() : "";
  return isStepKey(stored) ? t("coordinator.stepUnnamed") : storedStepLabel(step, t);
}

// The step of a row of cases. A desk that reads the procedures gives each row
// `stepLabel` (useStepNamedRows): the name, "…" while it is read, and null for
// a key that no procedure names now.
export function caseRowStep({ step, stepLabel } = {}, t) {
  if (stepLabel === null) return t("coordinator.stepUnnamed");
  return stepLabel ? procedureStepLabel(stepLabel, t) : caseStepLabel(step, t);
}

// A step as it is stored: an app-known stage in the reader's language, anything
// else as written. For a closed case in a file, and for a name a union gave.
function storedStepLabel(step, t) {
  const known = knownCaseStep(step);
  return known ? t(known.key, known.vars) : step;
}

// A step in a case's history, named by the case's procedure
// (procedureStepNames), null when none could be read. A coordinator can rename
// a step and its key stays, so key "step_1" may be called "Step 2" today; and a
// new procedure can use the keys of the one before it for other steps. So its
// names count for a move made at or after its own start (`at`), and a key
// without a name is never turned into a number. The step a case stands on now
// has no `at`.
/** @typedef {{names: ReadonlyMap<string, string>, since: string | null}} StepNames */
/** @type {StepNames} */
export const STEP_NAMES_LOADING = Object.freeze({ names: new Map(), since: null });
/** @param {unknown} procedure @returns {StepNames | null} */
export function procedureStepNames(procedure) {
  const { steps, created_at: since = null } = /** @type {any} */ (procedure) ?? {};
  if (!Array.isArray(steps)) return null;
  return { since, names: new Map(steps.filter((step) => step?.key && String(step.label ?? "").trim()).map((step) => [step.key, step.label])) };
}
/**
 * @param {unknown} step
 * @param {(key: string, vars?: any) => string} t
 * @param {StepNames | null} [procedure]
 * @param {unknown} [at] when the move was made
 */
export function historyStepLabel(step, t, procedure = null, at = undefined) {
  const stored = typeof step === "string" ? step.trim() : "";
  const counts = at === undefined || !procedure?.since || Date.parse(String(at)) >= Date.parse(procedure.since);
  const own = counts ? procedure?.names.get(stored) : undefined;
  if (own) return procedureStepLabel(own, t);
  if (procedure === STEP_NAMES_LOADING && isStepKey(stored)) return "…";
  return String(caseStepLabel(step, t) ?? "");
}

// The seeded procedures' named steps, which the phone already
// names through its catalogue. The website's next-step list and
// procedure tree read them in the reader's language; an organization's own
// step name still shows exactly as stored.
const NAMED_STEPS = Object.freeze({
  "Intake and investigation": "coordinator.stepNamed.intakeInvestigation",
  "Step 1 — Supervisor meeting": "coordinator.stepNamed.step1Supervisor",
  "Step 2 — Department head": "coordinator.stepNamed.step2DepartmentHead",
  "Step 3 — County Labor Relations": "coordinator.stepNamed.step3CountyLaborRelations",
  "Step 1 — Site director": "coordinator.stepNamed.step1SiteDirector",
  "Step 2 — Brightwater Human Resources": "coordinator.stepNamed.step2BrightwaterHr",
  "Arbitration referral": "coordinator.stepNamed.arbitrationReferral",
  "Investigatory interview (Weingarten)": "coordinator.stepNamed.weingartenInterview",
  "Loudermill hearing": "coordinator.stepNamed.loudermillHearing",
});

// A procedure step's label as a reader sees it: an app-known stage or a seeded
// named step in the reader's language, any other label as stored.
export function procedureStepLabel(label, t) {
  const value = typeof label === "string" ? label.trim() : "";
  const named = Object.prototype.hasOwnProperty.call(NAMED_STEPS, value) ? NAMED_STEPS[value] : null;
  return named ? t(named) : storedStepLabel(label, t);
}

// A configured label or a recognized legacy stage is safe to read aloud.
// Unlabeled machine keys are ambiguous; older free-text step names can stay.
/**
 * @param {unknown} step
 * @param {(key: string, vars?: any) => string} t
 * @param {unknown} [configuredLabel]
 * @returns {string}
 */
export function caseMilestoneLabel(step, t, configuredLabel) {
  const label = typeof configuredLabel === "string" ? configuredLabel.trim() : "";
  if (label && label !== step) return label;
  const value = typeof step === "string" ? step.trim() : "";
  const known = knownCaseStep(value);
  if (known) return t(known.key, known.vars);
  return isMachineStep(value) ? "" : value;
}

// A step stored as a key ("step_2_appeal"), which no reader should see.
/** @param {string} value */
function isMachineStep(value) {
  return /^[a-z0-9_-]+$/u.test(value) || /^[a-z\d]+(?:[-_][a-z\d]+)+$/iu.test(value);
}

// The funnel reads in escalation order (Intake, Step 1, Step 2, ...,
// Arbitration, then any stage an organization named itself), never by count.
// Read through the one step-name rule (src/lib/caseStepName.js); mediation
// sits before arbitration and closed after it.
const ESCALATION_RANK = { "coordinator.stepIntake": 0, "coordinator.stepMediation": 999, "coordinator.stepArbitration": 1000, "coordinator.stepClosed": 1001 };
function escalationRank(step) {
  const known = knownCaseStep(step);
  if (!known) return 2000;
  return known.key === "coordinator.stepN" ? Number(known.vars.n) : ESCALATION_RANK[known.key] ?? 2000;
}
/**
 * @template {{ step: string }} T
 * @param {readonly T[]} rows
 * @returns {T[]}
 */
export function escalationOrder(rows) {
  return [...rows].sort((a, b) => escalationRank(a.step) - escalationRank(b.step));
}

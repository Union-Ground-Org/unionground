// What an author must fix before a decision guide can be attached.
// readDecisionGuide (decisionGuide.js) is the gate the server mirrors; this
// names each reason it would refuse, so the editor can say what to fix
// instead of only refusing. Shared by the website and the phone apps.
import { DECISION_GUIDE_LIMITS, readDecisionGuide } from "./decisionGuide.js";

const trimmed = (value) => (typeof value === "string" ? value.trim() : "");

/** The guide with every line trimmed, as it will be sent. */
export function normalizeDecisionGuide(guide) {
  const steps = (list) => list.map((step) => step.type === "decision"
    ? { type: "decision", label: trimmed(step.label), branches: step.branches.map((branch) => ({ label: trimmed(branch.label), steps: steps(branch.steps) })) }
    : { type: "action", label: trimmed(step.label) });
  return { version: 1, title: trimmed(guide.title), start: trimmed(guide.start), finish: trimmed(guide.finish), steps: steps(guide.steps ?? []) };
}

/**
 * Problem codes, in the order an author reads the form:
 * title, start, finish, steps, blank, branchEmpty, sameAnswers, tooMany,
 * tooDeep, tooLong, control. Empty when the normalized guide is valid.
 */
export function decisionGuideProblems(guide) {
  const value = normalizeDecisionGuide(guide);
  const found = new Set();
  let count = 0;
  const line = (text) => {
    if (!text) found.add("blank");
    else if ([...text].length > DECISION_GUIDE_LIMITS.label) found.add("tooLong");
    if (/\p{Cc}/u.test(text)) found.add("control");
  };
  for (const [code, text] of [["title", value.title], ["start", value.start], ["finish", value.finish]]) {
    if (!text) found.add(code);
    else line(text);
  }
  if (value.steps.length === 0) found.add("steps");
  function walk(steps, depth) {
    if (depth > DECISION_GUIDE_LIMITS.depth) found.add("tooDeep");
    for (const step of steps) {
      count += 1;
      line(step.label);
      if (step.type !== "decision") continue;
      for (const branch of step.branches) {
        line(branch.label);
        if (branch.steps.length === 0) found.add("branchEmpty");
        walk(branch.steps, depth + 1);
      }
      const [first, second] = step.branches;
      if (first.label && first.label.toLowerCase() === second.label.toLowerCase()) found.add("sameAnswers");
    }
  }
  walk(value.steps, 0);
  if (count > DECISION_GUIDE_LIMITS.nodes) found.add("tooMany");
  const order = ["title", "start", "finish", "steps", "blank", "branchEmpty", "sameAnswers", "tooMany", "tooDeep", "tooLong", "control"];
  const problems = order.filter((code) => found.has(code));
  // The checks above mirror readDecisionGuide; if they ever drift, the guide
  // is still refused rather than sent.
  if (problems.length === 0 && !readDecisionGuide(value)) return ["blank"];
  return problems;
}

/**
 * Whether a decision's path holds something to fix that the author cannot
 * see from the level above: an empty line, a path with no steps, or two
 * answers named alike, at any depth. The editor marks that path's button.
 */
export function branchNeedsFix(branch) {
  return blankOrBroken(branch.steps) || branch.steps.length === 0;
}

function blankOrBroken(steps) {
  return steps.some((step) => !trimmed(step.label) || (step.type === "decision" && (
    step.branches.some((branch) => !trimmed(branch.label) || branchNeedsFix(branch))
    || trimmed(step.branches[0].label).toLowerCase() === trimmed(step.branches[1].label).toLowerCase())));
}

/** Whether another decision can be added in the list at this path depth. */
export function canNestDecision(pathLength) {
  return pathLength < DECISION_GUIDE_LIMITS.depth;
}

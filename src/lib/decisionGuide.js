// This model has no audience, person, voting, or response fields. The
// containing record owns read access. Only the authoring surface can edit it.
export const DECISION_GUIDE_LIMITS = Object.freeze({ label: 120, nodes: 32, depth: 4 });
const { label: MAX_LABEL, nodes: MAX_NODES, depth: MAX_DEPTH } = DECISION_GUIDE_LIMITS;

function plainText(value) {
  return typeof value === "string" && value.length > 0 && [...value].length <= MAX_LABEL &&
    value === value.trim() && !/\p{Cc}/u.test(value);
}

function hasKeys(object, keys) {
  return object !== null && typeof object === "object" && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every((key) => Object.hasOwn(object, key));
}

/** Refuse invalid content instead of showing a partial or invented path. */
export function readDecisionGuide(value) {
  if (!hasKeys(value, ["version", "title", "start", "finish", "steps"]) || value.version !== 1 ||
    ![value.title, value.start, value.finish].every(plainText)) return null;
  let count = 0;
  function stepsAreValid(steps, depth) {
    return Array.isArray(steps) && depth <= MAX_DEPTH &&
      steps.every((step) => {
        if (++count > MAX_NODES || !plainText(step?.label)) return false;
        if (step.type === "action") return hasKeys(step, ["type", "label"]);
        if (step.type !== "decision" || !hasKeys(step, ["type", "label", "branches"]) || !Array.isArray(step.branches) ||
          step.branches.length !== 2) return false;
        for (const branch of step.branches) {
          if (!hasKeys(branch, ["label", "steps"]) || !plainText(branch.label) || !Array.isArray(branch.steps) ||
            branch.steps.length === 0 || !stepsAreValid(branch.steps, depth + 1)) return false;
        }
        return step.branches[0].label.toLowerCase() !== step.branches[1].label.toLowerCase();
      });
  }
  return stepsAreValid(value.steps, 0) ? value : null;
}

export function newDecisionGuide() {
  return { version: 1, title: "", start: "", finish: "", steps: [] };
}

export function newGuideDecision(firstLabel, secondLabel) {
  return {
    type: "decision", label: "",
    branches: [{ label: firstLabel, steps: [] }, { label: secondLabel, steps: [] }],
  };
}

/** Paths consist of pairs [decision index, branch index] from the root. */
export function guideStepsAt(guide, path) {
  return path.reduce((list, [index, branch]) => list[index].branches[branch].steps, guide.steps);
}

export function guideWithStepsAt(guide, path, steps) {
  function replace(list, depth) {
    if (depth === path.length) return steps;
    const [nodeIndex, branchIndex] = path[depth];
    return list.map((node, index) => index !== nodeIndex ? node : {
      ...node,
      branches: node.branches.map((branch, branchNumber) => branchNumber !== branchIndex ? branch : {
        ...branch, steps: replace(branch.steps, depth + 1),
      }),
    });
  }
  return { ...guide, steps: replace(guide.steps, 0) };
}

export function countGuideSteps(steps) {
  return steps.reduce((total, step) => total + 1 + (step.type === "decision" ?
    step.branches.reduce((sum, branch) => sum + countGuideSteps(branch.steps), 0) : 0), 0);
}

export function startGuideWalkthrough(guide) {
  return {
    current: { type: "start", label: guide.start },
    upcoming: [...guide.steps, { type: "finish", label: guide.finish }],
    previous: [],
  };
}

/** The selected branch returns to the remaining steps in the parent path. */
export function advanceGuideWalkthrough(walk, branchIndex) {
  if (!walk.current) return walk;
  let upcoming = walk.upcoming;
  if (walk.current.type === "decision") {
    if (branchIndex !== 0 && branchIndex !== 1) return walk;
    upcoming = [...walk.current.branches[branchIndex].steps, ...upcoming];
  } else if (branchIndex !== undefined) return walk;
  const [current = null, ...remaining] = upcoming;
  return { current, upcoming: remaining, previous: [...walk.previous, { current: walk.current, upcoming: walk.upcoming }] };
}

export function backGuideWalkthrough(walk) {
  const frame = walk.previous.at(-1);
  return frame ? { ...frame, previous: walk.previous.slice(0, -1) } : walk;
}

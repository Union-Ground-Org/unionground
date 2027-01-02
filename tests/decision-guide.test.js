import { describe, expect, it } from "vitest";

import {
  advanceGuideWalkthrough,
  backGuideWalkthrough,
  countGuideSteps,
  DECISION_GUIDE_LIMITS,
  guideStepsAt,
  guideWithStepsAt,
  newDecisionGuide,
  newGuideDecision,
  readDecisionGuide,
  startGuideWalkthrough,
} from "../src/lib/decisionGuide.js";

const action = (label) => ({ type: "action", label });
const decision = (label, first, second) => ({
  type: "decision", label,
  branches: [
    { label: "Works for me", steps: first },
    { label: "Need an alternative", steps: second },
  ],
});
const sample = () => ({
  version: 1, title: "Understand the options", start: "Read the proposal", finish: "Make your choice",
  steps: [
    decision("Can you attend?", [action("Review the meeting time")], [
      decision("Is a second time possible?", [action("Read the alternate time")], [action("Ask for another option")]),
    ]),
    action("Compare what you learned"),
  ],
});

describe("decision guides", () => {
  it("follows nested branches, rejoins the parent, and can take a different path on Back", () => {
    const guide = sample();
    expect(readDecisionGuide(guide)).toBe(guide);
    let walk = advanceGuideWalkthrough(startGuideWalkthrough(guide));
    expect(advanceGuideWalkthrough(walk)).toBe(walk);
    walk = advanceGuideWalkthrough(walk, 1);
    expect(walk.current.label).toBe("Is a second time possible?");
    walk = advanceGuideWalkthrough(walk, 0);
    expect(walk.current.label).toBe("Read the alternate time");
    walk = advanceGuideWalkthrough(backGuideWalkthrough(walk), 1);
    expect(walk.current.label).toBe("Ask for another option");
    walk = advanceGuideWalkthrough(walk);
    expect(walk.current.label).toBe("Compare what you learned");
    walk = advanceGuideWalkthrough(walk);
    expect(walk.current).toEqual({ type: "finish", label: "Make your choice" });
    expect(advanceGuideWalkthrough(walk).current).toBeNull();
  });

  it("edits a single nested draft branch without changing the reviewed version", () => {
    const reviewed = sample();
    const path = [[0, 1], [0, 0]];
    const draft = guideWithStepsAt(reviewed, path, [action("Read the new time")]);
    expect(guideStepsAt(reviewed, path)).toEqual([action("Read the alternate time")]);
    expect(guideStepsAt(draft, path)).toEqual([action("Read the new time")]);
    expect(readDecisionGuide(draft)).toEqual(draft);
  });

  it("refuses unknown fields, malformed branches and unbounded content rather than showing a misleading route", () => {
    const wrongBranch = sample();
    wrongBranch.steps[0].branches[0].steps = [];
    const repeatedBranchName = sample();
    repeatedBranchName.steps[0].branches[1].label = "works for me";
    const tooDeep = sample();
    tooDeep.steps = [action("Leaf")];
    for (let i = 0; i < 5; i += 1) {
      tooDeep.steps = [decision("Another decision?", tooDeep.steps, [action("Stop")])];
    }
    for (const invalid of [
      { ...sample(), version: 2 },
      { ...sample(), responseId: "not allowed" },
      { ...sample(), title: "a".repeat(121) },
      { ...sample(), title: "\u00a0Proposal" },
      { ...sample(), title: "Proposal\u0085text" },
      { ...sample(), finish: "New\nline" },
      { ...sample(), steps: Array.from({ length: 33 }, () => action("Review")) },
      wrongBranch, repeatedBranchName, tooDeep,
    ]) {
      expect(readDecisionGuide(invalid)).toBeNull();
    }
    const translated = { ...sample(), title: "Décision\u00a0du jour" };
    expect(readDecisionGuide(translated)).toBe(translated);
  });

  it("builds blank authoring nodes and counts every step against the published limits", () => {
    expect(DECISION_GUIDE_LIMITS).toEqual({ label: 120, nodes: 32, depth: 4 });
    expect(Object.isFrozen(DECISION_GUIDE_LIMITS)).toBe(true);
    const blank = newDecisionGuide();
    expect(blank).toEqual({ version: 1, title: "", start: "", finish: "", steps: [] });
    expect(readDecisionGuide(blank)).toBeNull();
    expect(newGuideDecision("Yes", "No")).toEqual({
      type: "decision", label: "",
      branches: [{ label: "Yes", steps: [] }, { label: "No", steps: [] }],
    });
    expect(newDecisionGuide()).not.toBe(blank);
    expect(countGuideSteps([])).toBe(0);
    expect(countGuideSteps(sample().steps)).toBe(6);
    const atLimit = { ...sample(), steps: Array.from({ length: DECISION_GUIDE_LIMITS.nodes }, () => action("Review")) };
    expect(countGuideSteps(atLimit.steps)).toBe(DECISION_GUIDE_LIMITS.nodes);
    expect(readDecisionGuide(atLimit)).toBe(atLimit);
  });
});

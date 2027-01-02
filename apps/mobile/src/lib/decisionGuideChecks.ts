// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): what a
// steward must fix before a guide can go out with a notice. The website's
// reader (src/lib/decisionGuide.js, readDecisionGuide) is the gate the server
// mirrors; this names the first thing it would refuse and where it is, so the
// composer can say what to fix instead of only refusing.
import { DECISION_GUIDE_LIMITS, readDecisionGuide, type DecisionGuide, type GuidePath, type GuideStep } from '../../../../src/lib/decisionGuide.js';
import type { NativeUiKey } from './nativeUiCopy';

export type GuideProblem = { key: NativeUiKey; values?: Record<string, string | number>; path: GuidePath };

const CONTROL = /\p{Cc}/gu;

/** A label as typed: control characters (a pasted line break) become spaces. */
export function guideInputText(value: string): string {
  return value.replace(CONTROL, ' ');
}

/** The guide with every line trimmed, as it is sent. */
export function normalizeDecisionGuide(guide: DecisionGuide): DecisionGuide {
  const steps = (list: GuideStep[]): GuideStep[] => list.map((step) => step.type === 'decision'
    ? { type: 'decision', label: step.label.trim(), branches: [
      { label: step.branches[0].label.trim(), steps: steps(step.branches[0].steps) },
      { label: step.branches[1].label.trim(), steps: steps(step.branches[1].steps) },
    ] }
    : { type: 'action', label: step.label.trim() });
  return { version: 1, title: guide.title.trim(), start: guide.start.trim(), finish: guide.finish.trim(), steps: steps(guide.steps) };
}

export function countGuideNodes(steps: readonly GuideStep[]): number {
  return steps.reduce((total, step) => total + 1 + (step.type === 'decision'
    ? countGuideNodes(step.branches[0].steps) + countGuideNodes(step.branches[1].steps) : 0), 0);
}

const tooLong = (text: string) => [...text].length > DECISION_GUIDE_LIMITS.label;

/** The first problem, in the order the steward reads the editor; null when the guide can be sent. */
export function decisionGuideProblem(draft: DecisionGuide): GuideProblem | null {
  const guide = normalizeDecisionGuide(draft);
  if (!guide.title) return { key: 'Give the guide a name.', path: [] };
  if (!guide.start) return { key: 'Say how the guide starts.', path: [] };
  if (!guide.finish) return { key: 'Say how every path finishes.', path: [] };
  for (const text of [guide.title, guide.start, guide.finish]) {
    if (tooLong(text)) return { key: 'Shorten each line of the guide to {max} characters.', values: { max: DECISION_GUIDE_LIMITS.label }, path: [] };
  }
  if (guide.steps.length === 0) return { key: 'Add at least one step to the guide.', path: [] };
  if (countGuideNodes(guide.steps) > DECISION_GUIDE_LIMITS.nodes) {
    return { key: 'A guide can have up to {max} steps. Remove some to send it.', values: { max: DECISION_GUIDE_LIMITS.nodes }, path: [] };
  }
  function walk(steps: GuideStep[], path: GuidePath, where: string | null): GuideProblem | null {
    for (const [index, step] of steps.entries()) {
      const number = index + 1;
      if (!step.label) {
        return where === null ? { key: 'Step {number} needs a label.', values: { number }, path }
          : { key: 'Step {number} on the path “{path}” needs a label.', values: { number, path: where }, path };
      }
      if (tooLong(step.label)) return { key: 'Shorten each line of the guide to {max} characters.', values: { max: DECISION_GUIDE_LIMITS.label }, path };
      if (step.type !== 'decision') continue;
      const [first, second] = step.branches;
      if (!first.label || !second.label) return { key: 'Name both paths of the decision “{label}”.', values: { label: step.label }, path };
      if (tooLong(first.label) || tooLong(second.label)) return { key: 'Shorten each line of the guide to {max} characters.', values: { max: DECISION_GUIDE_LIMITS.label }, path };
      if (first.label.toLowerCase() === second.label.toLowerCase()) return { key: 'Give the two paths of “{label}” different names.', values: { label: step.label }, path };
      for (const [branchIndex, branch] of step.branches.entries()) {
        const branchPath: GuidePath = [...path, [index, branchIndex === 0 ? 0 : 1]];
        if (branch.steps.length === 0) return { key: 'Add a step to the path “{path}” of “{label}”.', values: { path: branch.label, label: step.label }, path: branchPath };
        const nested = walk(branch.steps, branchPath, branch.label);
        if (nested) return nested;
      }
    }
    return null;
  }
  const found = walk(guide.steps, [], null);
  if (found) return found;
  // The checks above mirror the reader; if they ever drift, the guide is still refused.
  return readDecisionGuide(guide) ? null : { key: 'This guide cannot be sent as it is. Check each step.', path: [] };
}

/** Whether a decision can be added in the list at this path (the reader allows {depth} levels). */
export function canNestDecision(path: GuidePath): boolean {
  return path.length < DECISION_GUIDE_LIMITS.depth;
}

// #14696: why a notice sent with a decision guide was refused. The guide
// writer (publish_notice_with_decision_guide, 20261218170200) commits the
// notice, its guide and the retry receipt together, so each of these means
// nothing was posted and the draft and guide are kept.
export const GUIDE_SEND_INVALID = 'The decision guide was refused. Check each step, then send again.';
export const GUIDE_SEND_NOT_ATTACHED = 'The notice was not sent because its guide could not be attached. Send it again.';
export const GUIDE_SEND_UNAVAILABLE = 'Notices with a decision guide cannot be sent yet. Remove the guide to send this notice now, or try again later.';

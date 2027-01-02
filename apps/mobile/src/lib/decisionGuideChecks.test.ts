// #14696: the steward's decision guide checks name what to fix and where,
// and agree with the website's reader on what can be sent.
import { describe, expect, it } from 'vitest';

import { readDecisionGuide, type DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import { canNestDecision, countGuideNodes, decisionGuideProblem, guideInputText, normalizeDecisionGuide } from './decisionGuideChecks';
import { nativeUiSpanish } from './nativeUiCopy';

const ready: DecisionGuide = {
  version: 1, title: ' Meeting time ', start: 'Read the times', finish: 'Answer the poll',
  steps: [
    { type: 'action', label: 'Check your shift' },
    { type: 'decision', label: 'Thursday?', branches: [
      { label: 'Yes', steps: [{ type: 'action', label: 'Pick Thursday' }] },
      { label: 'No', steps: [{ type: 'action', label: 'Pick Saturday ' }] },
    ] },
  ],
};

describe('decisionGuideProblem', () => {
  it('passes a guide the website reader accepts once its lines are trimmed', () => {
    expect(decisionGuideProblem(ready)).toBeNull();
    expect(readDecisionGuide(normalizeDecisionGuide(ready))).not.toBeNull();
    expect(readDecisionGuide(ready)).toBeNull();
  });

  it('names the missing name, start and finish in the order the editor shows them', () => {
    expect(decisionGuideProblem({ ...ready, title: '  ' })?.key).toBe('Give the guide a name.');
    expect(decisionGuideProblem({ ...ready, start: '' })?.key).toBe('Say how the guide starts.');
    expect(decisionGuideProblem({ ...ready, finish: '' })?.key).toBe('Say how every path finishes.');
    expect(decisionGuideProblem({ ...ready, steps: [] })?.key).toBe('Add at least one step to the guide.');
  });

  it('names the step, the path and the decision to fix, and where the editor should open', () => {
    const blankInPath: DecisionGuide = { ...ready, steps: [ready.steps[0]!, { type: 'decision', label: 'Thursday?', branches: [
      { label: 'Yes', steps: [{ type: 'action', label: ' ' }] }, { label: 'No', steps: [{ type: 'action', label: 'Pick Saturday' }] },
    ] }] };
    expect(decisionGuideProblem(blankInPath)).toEqual({ key: 'Step {number} on the path “{path}” needs a label.', values: { number: 1, path: 'Yes' }, path: [[1, 0]] });
    const samePaths: DecisionGuide = { ...ready, steps: [{ type: 'decision', label: 'Thursday?', branches: [
      { label: 'Yes', steps: [{ type: 'action', label: 'a' }] }, { label: 'YES', steps: [{ type: 'action', label: 'b' }] },
    ] }] };
    expect(decisionGuideProblem(samePaths)?.key).toBe('Give the two paths of “{label}” different names.');
    const emptyPath: DecisionGuide = { ...ready, steps: [{ type: 'decision', label: 'Thursday?', branches: [
      { label: 'Yes', steps: [] }, { label: 'No', steps: [{ type: 'action', label: 'b' }] },
    ] }] };
    expect(decisionGuideProblem(emptyPath)).toEqual({ key: 'Add a step to the path “{path}” of “{label}”.', values: { path: 'Yes', label: 'Thursday?' }, path: [[0, 0]] });
  });

  it('refuses more than 32 steps and lines over 120 characters', () => {
    const many: DecisionGuide = { ...ready, steps: Array.from({ length: 33 }, (_, index) => ({ type: 'action' as const, label: `Step ${index}` })) };
    expect(countGuideNodes(many.steps)).toBe(33);
    expect(decisionGuideProblem(many)?.key).toBe('A guide can have up to {max} steps. Remove some to send it.');
    expect(decisionGuideProblem({ ...ready, title: 'x'.repeat(121) })?.key).toBe('Shorten each line of the guide to {max} characters.');
  });

  it('has Spanish for every problem it can name', () => {
    const keys = ['Give the guide a name.', 'Say how the guide starts.', 'Say how every path finishes.', 'Add at least one step to the guide.',
      'Step {number} needs a label.', 'Step {number} on the path “{path}” needs a label.', 'Name both paths of the decision “{label}”.',
      'Give the two paths of “{label}” different names.', 'Add a step to the path “{path}” of “{label}”.',
      'A guide can have up to {max} steps. Remove some to send it.', 'Shorten each line of the guide to {max} characters.',
      'This guide cannot be sent as it is. Check each step.'];
    for (const key of keys) expect(nativeUiSpanish[key as keyof typeof nativeUiSpanish], key).toBeTruthy();
  });
});

describe('editor helpers', () => {
  it('turns pasted line breaks into spaces and stops decisions at the reader’s depth', () => {
    expect(guideInputText('Pick\nThursday\t')).toBe('Pick Thursday ');
    expect(canNestDecision([[0, 0], [0, 1], [0, 0]])).toBe(true);
    expect(canNestDecision([[0, 0], [0, 1], [0, 0], [0, 1]])).toBe(false);
  });
});

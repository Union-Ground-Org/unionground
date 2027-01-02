// @vitest-environment jsdom
// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): the
// decision guide a member opens from a notice or a survey, on the React
// Native stand-in. Timeline shows the whole flow; Guided walks one step at a
// time; neither answers or sends anything; a guide that cannot be loaded or
// shown says so.
import { createElement as h, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import palette from '../theme/palette.json';

// The screen reader's focus: findNodeHandle hands back the node itself, so a
// test reads which heading setAccessibilityFocus was given.
const focused: string[] = [];
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    findNodeHandle: (node: unknown) => node ?? null,
    AccessibilityInfo: { ...standIn.AccessibilityInfo, setAccessibilityFocus: (node: { textContent?: string }) => { focused.push(node.textContent ?? ''); } },
  };
});
vi.mock('../lib/useNativeUi', () => ({
  useNativeUi: () => ({ t: (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match)) }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// The sheet itself has its own tests (bottomSheet.screen.test.tsx): here it shows its body while open.
vi.mock('./BottomSheet', () => ({
  BottomSheet: ({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children?: ReactNode }) => (open
    ? h('div', { role: 'dialog', 'aria-label': title }, h('div', { role: 'button', 'aria-label': 'Close', onClick: onClose }), children)
    : null),
}));
vi.mock('./ui', () => ({
  Button: ({ label, accessibilityLabel, onPress, selected }: { label: string; accessibilityLabel?: string; onPress: () => void; selected?: boolean }) => h('div', {
    role: selected === undefined ? 'button' : 'radio', 'aria-label': accessibilityLabel ?? label, 'aria-checked': selected, onClick: onPress,
  }),
  ButtonRow: ({ children }: { children?: ReactNode }) => h('div', null, children),
  Body: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => h('p', { role: accessibilityRole }, children),
  Heading: ({ children, focusRef }: { children?: ReactNode; focusRef?: unknown }) => h('h3', { role: 'heading', ref: focusRef }, children),
}));

const { AccessibilityInfo } = await import('react-native');
const { render, press, getExposed, exposedNames } = await import('../testing/reactNativeStandIn');
const { DecisionGuideButton } = await import('./DecisionGuideView');
const { DecisionGuideEditorSheet } = await import('../features/DecisionGuideEditor');
const kit = await import('../testing/decisionGuideStories');
const nextFrame = () => new Promise((resolve) => { setTimeout(resolve, 40); });

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; });

async function show(element: ReactNode) {
  const view = await render(element);
  unmount = view.unmount;
  return view.container;
}

describe('Timeline', () => {
  it('shows the start, every step on both paths and the one finish, each read as one line', async () => {
    const container = await show(kit.Timeline.render(kit.Timeline.args));
    const names = exposedNames(container);
    expect(names).toEqual(expect.arrayContaining([
      'Start: Read the two meeting times',
      'Decision with two paths, Yes or No: Can you come on Thursday evening?',
      'If Yes',
      'Action: Note Thursday as your first choice',
      'If No',
      'Decision with two paths, Yes or No: Can you come on Saturday morning?',
      'Action: Tell your committee what time would work',
      'Finish for every path: Answer the meeting poll when you are ready',
    ]));
    // After each decision the two paths meet again (strict round, #15393).
    expect(container.textContent?.split('After either path, go on to the next step.').length).toBe(3);
    expect(getExposed(container, 'Timeline').getAttribute('aria-checked')).toBe('true');
  });
});

describe('Guided', () => {
  it('walks one step at a time, follows the chosen path back to the finish, and steps back', async () => {
    const container = await show(kit.Guided.render(kit.Guided.args));
    expect(container.textContent).toContain('Step 1 · decisionGuide.kind.start');
    await press(getExposed(container, 'Continue'));
    expect(container.textContent).toContain('Can you come on Thursday evening?');
    await press(getExposed(container, 'Take the path: No'));
    expect(container.textContent).toContain('Can you come on Saturday morning?');
    await press(getExposed(container, 'Back a step'));
    expect(container.textContent).toContain('Can you come on Thursday evening?');
    await press(getExposed(container, 'Take the path: No'));
    await press(getExposed(container, 'Take the path: No'));
    expect(container.textContent).toContain('Tell your committee what time would work');
    await press(getExposed(container, 'Continue'));
    expect(container.textContent).toContain('Every path comes back to this step.');
    await press(getExposed(container, 'Finish walkthrough'));
    expect(container.textContent).toContain('You reached the end of this guide.');
    expect(container.textContent).toContain('Nothing you chose here was sent or saved.');
    await press(getExposed(container, 'See the Timeline'));
    expect(getExposed(container, 'Timeline').getAttribute('aria-checked')).toBe('true');
  });
});

describe('the guide on a card', () => {
  it('opens in the sheet and closes back to the card', async () => {
    const guide = kit.Timeline.args.guide;
    const container = await show(h(DecisionGuideButton, { guide }));
    await press(getExposed(container, `Open decision guide: ${guide.title}`));
    expect(getExposed(container, guide.title).getAttribute('role')).toBe('dialog');
    expect(container.textContent).toContain('Reading this guide never answers or sends anything.');
    await press(getExposed(container, 'Close'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says a guide that could not be loaded, offers to load it again, and nothing else', async () => {
    let retried = 0;
    const container = await show(kit.CouldNotLoad.render({ read: { status: 'failed', retry: () => { retried += 1; } } }));
    expect(getExposed(container, 'The decision guide could not be loaded. Everything else here still works.').getAttribute('role')).toBe('alert');
    await press(getExposed(container, 'Load the guide again'));
    expect(retried).toBe(1);
  });

  it('says a guide that cannot be shown instead of drawing part of it', async () => {
    const container = await show(kit.CannotBeShown.render(kit.CannotBeShown.args));
    expect(container.textContent).toBe('This decision guide cannot be shown. Everything else here still works.');
  });
});

describe('the committee member\u2019s guide editor', () => {
  it('moves the screen reader to the new level\u2019s heading when a path opens and when it goes back', async () => {
    const guide = kit.Timeline.args.guide;
    focused.length = 0;
    const container = await show(h(DecisionGuideEditorSheet, {
      open: true, guide, onChange: () => {}, onRemove: () => {}, onClose: () => {}, returnFocusRef: { current: null },
    }));
    await nextFrame();
    expect(focused).toEqual([]);
    await press(getExposed(container, 'Open path “No” · 1 step'));
    await nextFrame();
    expect(focused.at(-1)).toBe('Path “No” of “Can you come on Thursday evening?”');
    await press(getExposed(container, 'Back to the previous level'));
    await nextFrame();
    expect(focused.at(-1)).toBe('Steps');
  });

  // #16457: Remove stands in its step, not under the sheet, so its answer does too.
  it.each([0, 1, 2])('answers Remove in the place of step %i, says it aloud, and gives the step back there', async (index) => {
    const said = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    const names = ['Read the notice', 'Ask the committee', 'Come on Thursday'];
    function Editor() {
      const [guide, setGuide] = useState<DecisionGuide>({ version: 1, title: 'Shifts', start: 'Start', finish: 'Done', steps: names.map((label) => ({ type: 'action', label })) });
      return h(DecisionGuideEditorSheet, { open: true, guide, onChange: setGuide, onRemove: () => {}, onClose: () => {}, returnFocusRef: { current: null } });
    }
    const container = await show(h(Editor));
    const order = () => [...container.querySelectorAll('input, [role="alert"]')].slice(3).map((node) => (node as HTMLInputElement).value ?? node.textContent);
    expect(order()).toEqual(names);
    await press(getExposed(container, `Remove Action ${index + 1}`));
    expect(order()).toEqual(names.map((name, at) => at === index ? 'Step removed.' : name));
    await vi.waitFor(() => { expect(said.mock.calls.map(([words]) => words)).toContain('Step removed.'); });
    await press(getExposed(container, 'Undo'));
    expect(order()).toEqual(names);
    said.mockRestore();
  });
});

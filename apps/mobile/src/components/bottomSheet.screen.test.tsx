// @vitest-environment jsdom
// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// the shared sheet and the Display sheet, run on the React Native stand-in.
import { act, createElement as h, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import type { DisplaySettings, DisplaySpec } from '../lib/displaySettings';
import type { DisplayLabels } from './DisplaySheet';

// Android's Back and the keyboard, as the phone reports them to the sheet.
const phone = vi.hoisted(() => ({ back: () => {}, keyboardOpen: false, keyboardHid: () => {}, keyboardCame: () => {}, dismissed: 0 }));
const dismissal = vi.hoisted(() => ({ hold: false, finish: null as (() => void) | null }));
const port = vi.hoisted(() => ({ focused: [] as unknown[], reduceMotion: false, announced: [] as string[], panEnd: null as null | ((event: { translationY: number; velocityY: number }) => void) }));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    Animated: {
      ...standIn.Animated,
      View: ({ onFocus, ...props }: Parameters<typeof standIn.View>[0] & { onFocus?: () => void }) =>
        h('div', { onFocus }, h(standIn.View, props)),
    },
    Modal: (props: { visible?: boolean; children?: ReactNode; onRequestClose?: () => void; onDismiss?: () => void }) => {
      phone.back = props.onRequestClose ?? (() => {});
      if (dismissal.hold && props.visible === false) {
        dismissal.finish = props.onDismiss ?? null;
        return h(standIn.Modal, { ...props, visible: true });
      }
      return h(standIn.Modal, props);
    },
    Keyboard: {
      dismiss: () => { phone.dismissed += 1; },
      isVisible: () => phone.keyboardOpen,
      addListener: (event: string, heard: () => void) => {
        if (event === 'keyboardDidHide') phone.keyboardHid = heard;
        if (event === 'keyboardDidShow') phone.keyboardCame = heard;
        return { remove: () => { phone.keyboardHid = () => {}; } };
      },
    },
    AccessibilityInfo: { ...standIn.AccessibilityInfo, sendAccessibilityEvent: (node: unknown) => { port.focused.push(node); } },
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// The props each header Text was last drawn with (ledger 1528: the title's word fit).
const headers = vi.hoisted(() => ({ last: new Map<string, Record<string, unknown>>() }));
vi.mock('./Text', async (importOriginal) => {
  // No type argument on importOriginal: Semgrep cannot parse that form (#13756).
  const actual: Record<string, unknown> = await importOriginal();
  return {
    ...actual,
    Text: (props: Record<string, unknown>) => {
      if (props.accessibilityRole === 'header' && typeof props.children === 'string') headers.last.set(props.children, props);
      return h(actual.Text as never, props as never);
    },
  };
});
// The sheet's drag is a native pan; the stand-in keeps its end handler so a
// test can finish a drag by hand.
vi.mock('react-native-gesture-handler', async () => {
  const { View } = await import('../testing/reactNativeStandIn');
  const pan = {
    runOnJS: () => pan, activeOffsetY: () => pan, failOffsetX: () => pan, onUpdate: () => pan,
    onEnd: (handler: (event: { translationY: number; velocityY: number }) => void) => { port.panEnd = handler; return pan; },
  };
  return {
    Gesture: { Pan: () => pan },
    GestureDetector: ({ children }: { children?: ReactNode }) => children,
    GestureHandlerRootView: View,
  };
});
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => port.reduceMotion }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => (message: string) => { port.announced.push(message); return () => undefined; } }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => ({
  Button: ({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) => h('div', { role: 'button', 'aria-label': label, 'data-testid': testID, onClick: onPress }),
}));

const { render, press, getExposed, exposedNames, accessibilityEscape, setPlatform } = await import('../testing/reactNativeStandIn');
const { BottomSheet, backHidesKeyboard, dragCloses, KEYBOARD_BACK_MS, SHEET_DISMISS_DISTANCE } = await import('./BottomSheet');
const { DisplaySheet } = await import('./DisplaySheet');
const { workDisplaySpec } = await import('../lib/workDisplay');

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => { port.focused = []; port.reduceMotion = false; port.announced = []; });
afterEach(async () => {
  await unmount?.(); unmount = null;
  dismissal.hold = false; dismissal.finish = null;
  setPlatform('ios');
  vi.restoreAllMocks();
});

async function frame() {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

function sheet(open: boolean, onClose: () => void, opener?: object, children: ReactNode = h('span', null, 'Body')) {
  return h(BottomSheet, { open, title: 'Display', onClose, returnFocusRef: opener ? { current: opener as never } : undefined, testID: 'sheet', children });
}

describe('the shared bottom sheet', () => {
  it.each<'ios' | 'android'>(['ios', 'android'])('waits for removal even when a frame beats the close commit on %s (#16315)', async (os) => {
    setPlatform(os);
    dismissal.hold = os === 'ios';
    const closed = vi.fn(() => document.querySelector('[role="dialog"]'));
    const draw = (open: boolean) => h(BottomSheet, { open, title: 'More options', onClose: vi.fn(), onClosed: closed, children: 'Remind me' });
    const view = await render(draw(true));
    unmount = view.unmount;
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    // Run the next frame before React flushes updates from the slide completion.
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((run) => { run(0); return 1; });
    await view.rerender(draw(false));
    if (os === 'ios') {
      expect(closed).not.toHaveBeenCalled();
      expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
      await act(async () => { dismissal.finish!(); });
    }
    await view.rerender(draw(false));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(closed).toHaveReturnedWith(null);
  });

  it('waits for a held iOS dismissal before reopening and reports only the new close', async () => {
    setPlatform('ios');
    dismissal.hold = true;
    const shown = vi.fn();
    const closed = vi.fn();
    const draw = (open: boolean) => h(BottomSheet, {
      open, title: 'More options', onClose: vi.fn(), onShown: shown, onClosed: closed, children: 'Share',
    });
    const view = await render(draw(true));
    unmount = view.unmount;
    const dialog = () => view.container.querySelector('[role="dialog"]');
    const first = dialog();
    expect(first).not.toBeNull();
    await view.rerender(draw(false));
    await view.rerender(draw(true));
    expect(dialog()).toBe(first);
    expect(shown).toHaveBeenCalledOnce();
    await act(async () => { dismissal.finish!(); });
    await frame();
    expect(dialog()).not.toBeNull();
    expect(dialog()).not.toBe(first);
    expect(shown).toHaveBeenCalledTimes(2);
    expect(closed).not.toHaveBeenCalled();
    dismissal.hold = false;
    await view.rerender(draw(false));
    await frame();
    expect(dialog()).toBeNull();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('cancels the handoff when a sheet reopens before the next frame', async () => {
    vi.useFakeTimers();
    try {
      const closed = vi.fn();
      const draw = (open: boolean) => h(BottomSheet, { open, title: 'More options', onClose: vi.fn(), onClosed: closed, children: 'Share' });
      const view = await render(draw(true));
      unmount = view.unmount;
      await view.rerender(draw(false));
      await view.rerender(draw(true));
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
      expect(closed).not.toHaveBeenCalled();
      await view.rerender(draw(false));
      await act(async () => { vi.advanceTimersToNextFrame(); });
      expect(closed).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('draws nothing while closed', async () => {
    const view = await render(sheet(false, () => undefined));
    unmount = view.unmount;
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('opens as a modal dialog whose title is the first heading', async () => {
    const view = await render(sheet(true, () => undefined));
    unmount = view.unmount;
    expect(view.container.querySelector('[aria-modal="true"]')).not.toBeNull();
    expect(view.container.querySelector('[role="heading"]')?.textContent).toBe('Display');
    expect(exposedNames(view.container)).toEqual(expect.arrayContaining(['Display', 'Close']));
    expect(view.container.querySelector('[data-testid="sheet"]')?.textContent).toContain('Body');
  });

  it('starts each named step at its top, and keeps the place within a step', async () => {
    const step = (page: number, words: string) => h(BottomSheet, { open: true, title: 'Display', onClose: () => undefined, page, children: h('span', { 'data-body': true }, words) });
    const view = await render(step(0, 'First'));
    unmount = view.unmount;
    const body = () => view.container.querySelector('[data-body]')!.parentElement;
    const first = body();
    await view.rerender(step(0, 'First, typed'));
    expect(body()).toBe(first);
    await view.rerender(step(1, 'Second'));
    expect(body()).not.toBe(first);
  });

  it('hides the grab handle from screen readers, which have Close and the escape scrub', async () => {
    const view = await render(sheet(true, () => undefined));
    unmount = view.unmount;
    expect(exposedNames(view.container).filter((name) => /handle/i.test(name))).toEqual([]);
  });

  it('closes from the labelled Close, a tap outside and the escape scrub', async () => {
    const onClose = vi.fn();
    const view = await render(sheet(true, onClose));
    unmount = view.unmount;
    await press(getExposed(view.container, 'Close'));
    await press(view.container.querySelector('[data-testid="sheet-outside"]')!);
    accessibilityEscape();
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('gives focus back to the control that opened it once it has gone', async () => {
    port.reduceMotion = true;
    const opener = { name: 'Display button' };
    const view = await render(sheet(true, () => undefined, opener));
    unmount = view.unmount;
    await view.rerender(sheet(false, () => undefined, opener));
    await frame();
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(port.focused).toContain(opener);
  });

  // #13754: a screen moves focus to something behind the sheet only
  // once the sheet is gone; while it is still drawn nothing runs.
  it('calls onClosed once, after it has gone and not while it is still drawn', async () => {
    port.reduceMotion = true;
    const closed = vi.fn(() => { expect(document.querySelector('[role="dialog"]')).toBeNull(); });
    const draw = (open: boolean) => h(BottomSheet, { open, title: 'More options', onClose: () => undefined, onClosed: closed, children: h('span', null, 'Body') });
    const view = await render(draw(true));
    unmount = view.unmount;
    expect(closed).not.toHaveBeenCalled();
    await view.rerender(draw(false));
    await frame();
    await frame();
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('closes when the grab handle is dragged down far enough, and not on a short drag', async () => {
    const onClose = vi.fn();
    const view = await render(sheet(true, onClose));
    unmount = view.unmount;
    port.panEnd?.({ translationY: 40, velocityY: 200 });
    expect(onClose).not.toHaveBeenCalled();
    port.panEnd?.({ translationY: SHEET_DISMISS_DISTANCE + 20, velocityY: 0 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // #15872: one Back closed the keyboard and the sheet, and the typed words went with it.
  it('hides only the keyboard on the first Back, and closes on the next', async () => {
    const onClose = vi.fn();
    const view = await render(sheet(true, onClose));
    unmount = view.unmount;
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      phone.keyboardOpen = true;
      phone.back();
      expect(phone.dismissed).toBe(1);
      expect(onClose).not.toHaveBeenCalled();
      // The same press, heard just after the keyboard went.
      phone.keyboardOpen = false;
      phone.keyboardHid();
      phone.back();
      expect(onClose).not.toHaveBeenCalled();
      now.mockReturnValue(10_000 + KEYBOARD_BACK_MS);
      phone.back();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
      phone.keyboardOpen = false;
    }
  });

  // Seen once on Android (Dec 24, 2026): the phone did not say that the keyboard went, and Back was taken for it.
  it('closes on the second Back even when the phone never says that the keyboard went', async () => {
    const onClose = vi.fn();
    const view = await render(sheet(true, onClose));
    unmount = view.unmount;
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      phone.keyboardOpen = true;
      phone.back();
      expect(onClose).not.toHaveBeenCalled();
      now.mockReturnValue(10_000 + KEYBOARD_BACK_MS);
      phone.back();
      expect(onClose).toHaveBeenCalledTimes(1);
      // The keyboard came again: the next Back is its own.
      phone.keyboardCame();
      phone.back();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
      phone.keyboardOpen = false;
    }
  });

  it('gives Back to a newly focused field even if both keyboard meetings were lost', async () => {
    const onClose = vi.fn();
    const view = await render(sheet(true, onClose, undefined, h('input')));
    unmount = view.unmount;
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    try {
      phone.keyboardOpen = true;
      const before = phone.dismissed;
      phone.back();
      now.mockReturnValue(10_000 + KEYBOARD_BACK_MS);
      view.container.querySelector('input')!.focus();
      phone.back();
      expect(onClose).not.toHaveBeenCalled();
      expect(phone.dismissed).toBe(before + 2);
      now.mockReturnValue(10_000 + 2 * KEYBOARD_BACK_MS);
      phone.back();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
      phone.keyboardOpen = false;
    }
  });

  it('leaves Back to the sheet when no keyboard was open', () => {
    expect(backHidesKeyboard(false, -Infinity, 0)).toBe(false);
    expect(backHidesKeyboard(true, -Infinity, 0)).toBe(true);
  });

  it('closes on a long drag or a quick flick down, and springs back otherwise', () => {
    expect(dragCloses(SHEET_DISMISS_DISTANCE + 1, 0)).toBe(true);
    expect(dragCloses(20, 1.5)).toBe(true);
    expect(dragCloses(40, 0.2)).toBe(false);
    expect(dragCloses(-200, -3)).toBe(false);
  });
});

// #16180: above the form a title of three lines left it one line beside the
// keyboard at the largest text size.
describe('where the shared sheet title stands', () => {
  it.each([[1, false], [1.49, false], [1.5, true], [3.571, true]])('at a text size of %s: scrolls with the form: %s', async (fontScale, scrolls) => {
    const standIn = await import('../testing/reactNativeStandIn');
    const spy = vi.spyOn(standIn.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale });
    try {
      const view = await render(sheet(true, () => undefined));
      unmount = view.unmount;
      const words = [...view.container.querySelectorAll('span')].find((node) => node.textContent === 'Body')!;
      const form = words.parentElement!;
      expect(form.textContent).toBe(scrolls ? 'DisplayBody' : 'Body');
      // Close never scrolls away, and the title is there once.
      expect(form.contains(getExposed(view.container, 'Close'))).toBe(false);
      expect(view.container.querySelectorAll('[role="heading"], h1, h2')).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });
});

describe('a change of the text size while a sheet is open', () => {
  it('keeps what is typed in the form', async () => {
    const standIn = await import('../testing/reactNativeStandIn');
    const { act, useState } = await import('react');
    let fontScale = 1.2;
    const spy = vi.spyOn(standIn.Dimensions, 'get').mockImplementation(() => ({ width: 390, height: 844, scale: 3, fontScale }));
    let again = () => {};
    const Field = () => { const [typed, setTyped] = useState('empty'); return h('button', { 'data-typed': typed, onClick: () => setTyped('Room 4') }); };
    const Host = () => { const [, set] = useState(0); again = () => set((n) => n + 1); return h(BottomSheet, { open: true, title: 'Reminder', onClose: () => undefined, children: h(Field) }); };
    try {
      const view = await render(h(Host));
      unmount = view.unmount;
      const field = () => view.container.querySelector<HTMLElement>('[data-typed]')!;
      await act(async () => { field().click(); });
      fontScale = 1.6;
      await act(async () => { again(); });
      expect(field().getAttribute('data-typed')).toBe('Room 4');
    } finally { spy.mockRestore(); }
  });
});

// Tooling ledger 1528: at the largest text size a one-word title ("Assignee")
// broke mid-word. Laid out on its line, the title grows only while its longest
// word fits, and is drawn at an explicit size the way a Heading's word fit is.
describe('the shared sheet title at the largest text size', () => {
  type Drawn = { onLayout?: (event: unknown) => void; allowFontScaling?: boolean; style?: unknown };
  const drawn = (): Drawn => headers.last.get('Assignee') as Drawn;
  const flat = (style: unknown) => Object.assign({}, ...([style].flat(3).filter(Boolean) as object[])) as { fontSize: number; flexGrow?: number };
  it('keeps "Assignee" whole on a narrow line, and at that size on the next layouts', async () => {
    const standIn = await import('../testing/reactNativeStandIn');
    const { act } = await import('react');
    const spy = vi.spyOn(standIn.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.571 });
    try {
      headers.last.clear();
      const view = await render(h(BottomSheet, { open: true, title: 'Assignee', onClose: () => {}, testID: 'sheet', children: h('span', null, 'Body') }));
      unmount = view.unmount;
      expect(typeof drawn().onLayout).toBe('function');
      await act(async () => { drawn().onLayout!({ nativeEvent: { layout: { width: 200, height: 30, x: 0, y: 0 } } }); });
      expect(drawn().allowFontScaling).toBe(false);
      const fitted = flat(drawn().style).fontSize;
      expect(fitted * 0.7 * 'Assignee'.length).toBeLessThanOrEqual(200.001);
      // #13756 r1: the next layouts must not shrink it further. A title that
      // does not grow into its lane is measured at its own drawn width, which is
      // narrower than the fit's conservative 0.7 em per glyph (real glyphs
      // average nearer 0.6 em), so each pass feeds a smaller cap; one that grows
      // into its lane keeps being measured at the lane's 200 pt.
      for (let pass = 0; pass < 3; pass += 1) {
        const style = flat(drawn().style);
        const measured = style.flexGrow === 1 ? 200 : style.fontSize * 0.6 * 'Assignee'.length;
        await act(async () => { drawn().onLayout!({ nativeEvent: { layout: { width: measured, height: 30, x: 0, y: 0 } } }); });
      }
      expect(flat(drawn().style).fontSize).toBeCloseTo(fitted, 5);
    } finally { spy.mockRestore(); }
  });
});

describe('the Display sheet', () => {
  // A list with every kind of choice, to show the part on its own; My work's
  // own spec is checked at the end.
  type V = 'list' | 'board';
  type G = 'status' | 'none';
  type O = 'newest' | 'oldest';
  type P = 'status' | 'type' | 'step';
  const spec: DisplaySpec<V, G, O, P> = {
    views: ['list', 'board'],
    groupings: ['status', 'none'],
    groupedViews: ['list'],
    orderings: ['newest', 'oldest'],
    properties: ['status', 'type', 'step'],
    hasDone: true,
    defaults: { view: 'list', grouping: 'status', ordering: 'newest', showDone: true, properties: ['status', 'type', 'step'] },
  };
  const labels: DisplayLabels<V, G, O, P> = {
    views: { list: 'List', board: 'Board' },
    groupings: { status: 'Open and closed', none: 'No groups' },
    orderings: { newest: 'Newest first', oldest: 'Oldest first' },
    properties: { status: 'Status', type: 'Issue type', step: 'Step' },
    showDone: 'Show Done',
  };

  function display(onChange: (next: DisplaySettings<V, G, O, P>) => Promise<void>, value: DisplaySettings<V, G, O, P> = spec.defaults) {
    return <DisplaySheet open onClose={() => undefined} spec={spec} labels={labels} value={value} onChange={onChange} />;
  }

  it('holds the view, grouping, ordering, done and row choices, with the current choice selected', async () => {
    const view = await render(display(async () => undefined));
    unmount = view.unmount;
    for (const name of ['View', 'Grouping', 'Ordering', 'What a row shows', 'List', 'Board', 'No groups', 'Oldest first', 'Show Done', 'Issue type']) {
      expect(exposedNames(view.container)).toContain(name);
    }
    expect(getExposed(view.container, 'List').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(view.container, 'Board').getAttribute('aria-selected')).toBe('false');
    expect(getExposed(view.container, 'Step').getAttribute('aria-checked')).toBe('true');
  });

  it('explains temporarily disabled choices and keeps links usable', async () => {
    const onChange = vi.fn(async () => undefined);
    const onLink = vi.fn();
    const props = { open: true, onClose: () => undefined, spec, labels, value: spec.defaults, onChange,
      links: { title: 'History', items: [{ key: 'archive', label: 'Archived', onPress: onLink }] } };
    const view = await render(h(DisplaySheet, { ...props, disabledReason: 'Wait for the current action to finish.' }));
    unmount = view.unmount;
    expect(view.container.textContent).toContain('Wait for the current action to finish.');
    for (const name of ['Board', 'No groups', 'Oldest first', 'Show Done', 'Step']) {
      const control = getExposed(view.container, name);
      expect(control.getAttribute('aria-disabled')).toBe('true');
      expect(control.getAttribute('aria-description')).toBe('Wait for the current action to finish.');
      await press(control);
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(getExposed(view.container, 'Archived').getAttribute('aria-disabled')).not.toBe('true');
    await view.rerender(h(DisplaySheet, props));
    await press(getExposed(view.container, 'Oldest first'));
    expect(onChange).toHaveBeenCalledWith({ ...spec.defaults, ordering: 'oldest' });
  });

  // #16015: a link may open another sheet, which an iPhone refuses while this
  // one is still up; Android opens it in the same press, as before.
  it.each<'ios' | 'android'>(['ios', 'android'])('follows a link on %s, even while the choices are held', async (platform) => {
    setPlatform(platform);
    port.reduceMotion = true;
    const drawn: boolean[] = [];
    const onLink = vi.fn(() => { drawn.push(document.querySelector('[role="dialog"]') !== null); });
    function Host() {
      const [open, setOpen] = useState(true);
      return h(DisplaySheet, { open, onClose: () => setOpen(false), spec, labels, value: spec.defaults, onChange: async () => undefined,
        disabledReason: 'Wait for the current action to finish.', links: { title: 'History', items: [{ key: 'archive', label: 'Archived', onPress: onLink }] } });
    }
    const view = await render(h(Host));
    unmount = view.unmount;
    await press(getExposed(view.container, 'Archived'));
    if (platform === 'ios') expect(onLink).not.toHaveBeenCalled();
    await act(async () => { await frame(); await frame(); });
    expect(onLink).toHaveBeenCalledOnce();
    expect(drawn).toEqual([platform === 'android']);
    setPlatform('ios');
  });

  it('saves a choice as the whole new setting', async () => {
    const onChange = vi.fn(async () => undefined);
    const view = await render(display(onChange));
    unmount = view.unmount;
    await press(getExposed(view.container, 'Board'));
    await press(getExposed(view.container, 'Step'));
    expect(onChange).toHaveBeenNthCalledWith(1, { ...spec.defaults, view: 'board' });
    expect(onChange).toHaveBeenNthCalledWith(2, { ...spec.defaults, properties: ['status', 'type'] });
  });

  it('leaves grouping out on the board, which groups by its own columns', async () => {
    const view = await render(display(async () => undefined, { ...spec.defaults, view: 'board' }));
    unmount = view.unmount;
    expect(exposedNames(view.container)).not.toContain('Grouping');
    expect(exposedNames(view.container)).toContain('Ordering');
  });

  it('says in words why a choice did not stick, and reads it out', async () => {
    const view = await render(display(async () => { throw new Error('keychain unavailable'); }));
    unmount = view.unmount;
    await press(getExposed(view.container, 'No groups'));
    const alert = view.container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('This phone could not save that choice, so the list is back as it was. Try again.');
    expect(port.announced).toContain(alert?.textContent);
  });

  it('draws for My work only List or Board, Show Done and what a row shows: its one list sets grouping and order', async () => {
    const view = await render(h(DisplaySheet, {
      open: true,
      onClose: () => undefined,
      spec: workDisplaySpec,
      labels: {
        views: { list: 'List', board: 'Board' },
        groupings: { due: 'By when it is due' },
        orderings: { due: 'By when it is due' },
        properties: { place: 'Kind and place', due: 'Due day', priority: 'Priority' },
        showDone: 'Show Done',
      },
      value: workDisplaySpec.defaults,
      onChange: async () => undefined,
    }));
    unmount = view.unmount;
    const names = exposedNames(view.container);
    for (const name of ['View', 'List', 'Board', 'Show Done', 'What a row shows', 'Kind and place', 'Due day', 'Priority']) expect(names).toContain(name);
    for (const name of ['Grouping', 'Ordering', 'By when it is due']) expect(names).not.toContain(name);
  });
});

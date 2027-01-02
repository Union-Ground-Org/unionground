// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// UX-UNIONGROUND-NATIVE-CHAPTER-TASKS-KEYBOARD-COVERS-SAVE-CURRENT-FILTER-20261130:
// a field given useKeyboardRevealBlocks' handlers lifts its block (the field
// and its buttons) through the page's real ScreenKeyboardReveal, against a
// fake keyboard, scroll view and window frames, on tall, short and narrow
// windows of both platforms (#11076).

type ShowEvent = { endCoordinates: { screenY: number; height: number } };
type Frame = { top: number; height: number };
const native = vi.hoisted(() => ({
  platform: 'ios' as 'ios' | 'android',
  visible: false,
  keyboardTop: 0,
  screenHeight: 874,
  listeners: [] as { event: string; handler: (event: ShowEvent) => void; removed: boolean }[],
  // Window frames before any scroll: the block (from the field's top to its
  // last control) and the field inside it.
  frames: { block: { top: 0, height: 0 }, field: { top: 0, height: 0 } } as Record<'block' | 'field', Frame>,
  layouts: [] as (() => void)[],
}));
const scroll = vi.hoisted(() => ({ offset: { current: 0 }, scrollTo: vi.fn<(options: { y: number; animated: boolean }) => void>() }));
type Measure = (x: number, y: number, width: number, height: number) => void;
const targets = vi.hoisted(() => ({
  block: { measureInWindow: (callback: Measure) => callback(16, native.frames.block.top - scroll.offset.current, 370, native.frames.block.height) },
  field: { measureInWindow: (callback: Measure) => callback(16, native.frames.field.top - scroll.offset.current, 370, native.frames.field.height) },
}));
// One host ref per View ref, as stable as the ref, so a re-render is not an unmount.
const hostRefs = new Map<(node: unknown) => void, (node: HTMLDivElement | null) => void>();
function hostRef(ref: (node: unknown) => void, part: 'block' | 'field') {
  let wrapper = hostRefs.get(ref);
  if (!wrapper) {
    wrapper = (node) => ref(node ? targets[part] : null);
    hostRefs.set(ref, wrapper);
  }
  return wrapper;
}

vi.mock('react-native', () => ({
  Platform: { get OS() { return native.platform; } },
  // A View with testID "block" or "field" measures that frame where the
  // page's scroll has moved it; the Android keyboard spacer is a plain box.
  View: ({ children, ref, onLayout, testID }: PropsWithChildren<{ ref?: (node: unknown) => void; onLayout?: () => void; testID?: 'block' | 'field' }>) => {
    if (onLayout) native.layouts.push(onLayout);
    return createElement('div', { ref: ref && testID ? hostRef(ref, testID) : undefined }, children);
  },
  Keyboard: {
    isVisible: () => native.visible,
    metrics: () => (native.visible ? { screenX: 0, screenY: native.keyboardTop, width: 402, height: native.screenHeight - native.keyboardTop } : undefined),
    addListener: (event: string, handler: (event: ShowEvent) => void) => {
      const entry = { event, handler, removed: false };
      native.listeners.push(entry);
      return { remove: () => { entry.removed = true; } };
    },
  },
}));

import { liftedFrame, REVEAL_FIELD_KEPT, useKeyboardRevealBlocks } from './keyboardRevealBlocks';
import { View } from 'react-native';
import { KEYBOARD_REVEAL_MARGIN, ScreenKeyboardReveal } from './ScreenKeyboardReveal';

let container: HTMLDivElement;
let root: Root;
let field: { onFocus: () => void; onBlur: () => void } | null = null;
function Form() {
  const reveal = useKeyboardRevealBlocks()('form');
  field = reveal.field;
  return createElement(View, { ...reveal.block, testID: 'block' }, createElement(View, { ref: reveal.field.ref as never, testID: 'field' }));
}

type Window = { name: string; platform: 'ios' | 'android'; height: number; keyboard: number; minTop: number };
function showKeyboard(window: Window) {
  const top = window.height - window.keyboard;
  native.visible = true;
  native.keyboardTop = top;
  for (const entry of native.listeners) if (!entry.removed && entry.event === 'keyboardDidShow') entry.handler({ endCoordinates: { screenY: top, height: window.keyboard } });
}
async function mount(window: Window, show = true) {
  native.platform = window.platform;
  native.screenHeight = window.height;
  await act(async () => {
    root.render(createElement(ScreenKeyboardReveal, {
      scrollRef: { current: { scrollTo: scroll.scrollTo } as never },
      scrollOffsetRef: scroll.offset,
      minTop: window.minTop,
      animated: true,
    }, show ? createElement(Form) : null));
  });
}
function liftedBy() {
  return scroll.scrollTo.mock.lastCall?.[0].y ?? 0;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  native.visible = false;
  native.keyboardTop = 0;
  native.listeners = [];
  native.layouts = [];
  scroll.offset.current = 0;
  scroll.scrollTo.mockClear();
  field = null;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

// Windows in points (iOS) and density-independent pixels (Android): the
// window's height, the keyboard with its suggestion strip, and Screen's
// content start line under the status bar and title.
const WINDOWS: Window[] = [
  { name: 'iPhone 18 Pro', platform: 'ios', height: 874, keyboard: 336, minTop: 120 },
  { name: 'iPhone SE (short)', platform: 'ios', height: 667, keyboard: 260, minTop: 80 },
  { name: 'Pixel 9', platform: 'android', height: 923, keyboard: 348, minTop: 64 },
  { name: 'small Android (360 x 640, narrow)', platform: 'android', height: 640, keyboard: 300, minTop: 56 },
];
const LARGEST_SCALE: Record<'ios' | 'android', number> = { ios: 3.12, android: 2 };

// The saved-filter name's block, measured from the field's top. Default text:
// a 48 pt field, then Save current filter (48). The largest text size is
// fontScale 3.12 on iOS (AX5) and 2.0 on Android: the field grows to 76 (iOS)
// or 56 (Android); the near-limit counter and Save wrap to two lines, or
// three on a narrow window at iOS AX5.
type Block = { field: number; primaryBelow: number; restBelow: number };
function savedFilterBlock(window: Window, size: 'default' | 'largest', counter: boolean, rename: boolean): Block {
  const narrow = window.name !== 'iPhone 18 Pro' && window.name !== 'Pixel 9';
  const large = size === 'largest';
  const scale = large ? LARGEST_SCALE[window.platform] : 1;
  const fieldHeight = scale === 1 ? 48 : scale === 2 ? 56 : 76;
  const lines = scale === 1 ? 1 : narrow && scale > 2 ? 3 : 2;
  const line = scale === 1 ? 20 : scale === 2 ? 40 : 62;
  const button = Math.max(48, lines * line + 16);
  const counterHeight = counter ? 8 + (scale === 1 ? 20 : lines * line) : 0;
  const primaryBelow = counterHeight + 8 + button;
  return { field: fieldHeight, primaryBelow, restBelow: rename ? 8 + button : 0 };
}

describe('a field lifts its whole block above the keyboard', () => {
  type Case = { window: Window; size: 'default' | 'largest'; counter: boolean; rename: boolean };
  const SIZES: Case['size'][] = ['default', 'largest'];
  const cases: Case[] = WINDOWS.flatMap((window) => SIZES.flatMap((size) => [
    { window, size, counter: false, rename: false },
    { window, size, counter: true, rename: false },
    { window, size, counter: true, rename: true },
  ]));
  // What cannot fit at all: Save under a counter at iOS AX5 on the short
  // window takes more room than lies between its top line and the keyboard.
  const cannotClear = new Set(['iPhone SE (short) largest counter', 'iPhone SE (short) largest counter rename']);

  it.each(cases.map((entry) => ({ ...entry, label: `${entry.window.name} ${entry.size}${entry.counter ? ' counter' : ''}${entry.rename ? ' rename' : ''}` })))(
    'lifts $label', async ({ window, size, counter, rename, label }) => {
      const block = savedFilterBlock(window, size, counter, rename);
      const keyboardTop = window.height - window.keyboard;
      const height = block.field + block.primaryBelow + block.restBelow;
      // The field starts just clear of the keyboard, with its buttons under it,
      // as when the page's own focus scroll leaves it.
      const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - block.field;
      native.frames = { block: { top, height }, field: { top, height: block.field } };
      await mount(window);
      act(() => field!.onFocus());
      act(() => showKeyboard(window));
      const offset = liftedBy();
      const fieldTop = top - offset;
      const primaryBottom = fieldTop + block.field + block.primaryBelow;
      const blockBottom = fieldTop + height;
      // The field never leaves the page's content line by more than the rows
      // past REVEAL_FIELD_KEPT: a single-line field stays whole.
      expect(fieldTop + block.field - Math.min(block.field, REVEAL_FIELD_KEPT)).toBeGreaterThanOrEqual(window.minTop);
      expect(fieldTop).toBeGreaterThanOrEqual(window.minTop);
      const room = keyboardTop - KEYBOARD_REVEAL_MARGIN;
      if (cannotClear.has(label)) {
        // As far as lifting can go: the field at the top line, Save still under
        // the keyboard. The block then docks its actions on the keyboard
        // (#11096; keyboardActionDock.test.tsx).
        expect(fieldTop).toBe(window.minTop);
        expect(primaryBottom).toBeGreaterThan(room);
        return;
      }
      // Save (Save new name when renaming) always clears the keyboard.
      expect(primaryBottom).toBeLessThanOrEqual(room);
      if (window.minTop + height <= room) expect(blockBottom).toBeLessThanOrEqual(room);
      else expect(fieldTop).toBe(window.minTop);
    },
  );

  it('lets a tall field rise past the top line so its button clears, keeping its last rows', () => {
    // A 200 pt multi-line field: two touch rows stay in view.
    expect(liftedFrame({ y: 300, height: 300 }, { y: 300, height: 200 })).toEqual({ y: 500 - REVEAL_FIELD_KEPT, height: 100 + REVEAL_FIELD_KEPT });
    // A single-line field at the largest text stays whole.
    expect(liftedFrame({ y: 300, height: 356 }, { y: 300, height: 76 })).toEqual({ y: 300, height: 356 });
    // A block that starts below the field's kept rows keeps its own top.
    expect(liftedFrame({ y: 450, height: 100 }, { y: 300, height: 200 })).toEqual({ y: 450, height: 100 });
    expect(liftedFrame({ y: 300, height: 100 }, null)).toEqual({ y: 300, height: 100 });
  });

  it.each(WINDOWS)('lifts the block again when it grows while its field is focused, and not after blur ($name)', async (window) => {
    const keyboardTop = window.height - window.keyboard;
    const top = keyboardTop - KEYBOARD_REVEAL_MARGIN - 48;
    native.frames = { block: { top, height: 104 }, field: { top, height: 48 } };
    await mount(window);
    act(() => field!.onFocus());
    act(() => showKeyboard(window));
    const calls = scroll.scrollTo.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    // The page has scrolled there (Screen relays onScroll into this ref).
    scroll.offset.current = liftedBy();
    // A refusal appears under the button.
    native.frames = { block: { top, height: 104 + 8 + 46 }, field: { top, height: 48 } };
    act(() => native.layouts.at(-1)!());
    expect(scroll.scrollTo.mock.calls.length).toBeGreaterThan(calls);
    expect(top - liftedBy() + 158 + KEYBOARD_REVEAL_MARGIN).toBeLessThanOrEqual(keyboardTop);
    const afterGrowth = scroll.scrollTo.mock.calls.length;
    act(() => field!.onBlur());
    native.frames = { block: { top, height: 400 }, field: { top, height: 48 } };
    act(() => native.layouts.at(-1)!());
    expect(scroll.scrollTo.mock.calls.length).toBe(afterGrowth);
  });

  it.each(WINDOWS)('stops following the keyboard when the block unmounts while its field is focused ($name)', async (window) => {
    const top = window.height - window.keyboard - KEYBOARD_REVEAL_MARGIN - 48;
    native.frames = { block: { top, height: 104 }, field: { top, height: 48 } };
    await mount(window);
    act(() => field!.onFocus());
    await mount(window, false);
    act(() => showKeyboard(window));
    expect(scroll.scrollTo).not.toHaveBeenCalled();
  });
});

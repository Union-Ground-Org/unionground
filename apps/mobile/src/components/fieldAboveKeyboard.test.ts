// @vitest-environment jsdom
// Android never scrolls a focused field above the keyboard, so a field whose
// form named no reveal block was typed blind (the case page's Contact log,
// Dec 24, 2026). The shared TextInput now asks its Screen to lift it. This
// runs the real field and the real page against a fake keyboard.
import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Frame = { y: number; height: number };
type FieldProps = { accessibilityLabel?: string; onFocus?: (event: object) => void; onBlur?: (event: object) => void; onLayout?: (event: object) => void; onChange?: (event: object) => void; onSelectionChange?: (event: object) => void; ref?: Ref<object> };
type ShowEvent = { endCoordinates: { screenY: number; height: number } };
const seen = vi.hoisted(() => ({
  platform: 'android', visible: false, top: 0,
  fields: new Map<string, FieldProps>(), frames: new Map<string, Frame>(),
  listeners: new Set<{ event: string; handler: (event: ShowEvent) => void }>(),
}));

vi.mock('react-native', () => ({
  Platform: { get OS() { return seen.platform; }, select: (options: { default?: unknown }) => options.default },
  Dimensions: { get: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }) },
  useWindowDimensions: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }),
  StyleSheet: { create: <T,>(styles: T) => styles, flatten: (style: unknown) => Object.assign({}, ...[style].flat(9).filter(Boolean)) as object, hairlineWidth: 1 },
  Text: ({ children }: { children?: ReactNode }) => h('span', null, children),
  View: ({ style, children }: { style?: { height?: number }; children?: ReactNode }) => (children === undefined ? h('div', { 'data-keyboard-space': String(style?.height ?? '') }) : h('div', null, children)),
  Modal: ({ children }: { children?: ReactNode }) => h('div', null, children),
  TextInput: function Input(props: FieldProps) {
    const name = props.accessibilityLabel ?? '';
    seen.fields.set(name, props);
    useImperativeHandle(props.ref, () => ({
      name, measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => { const at = seen.frames.get(name)!; done(0, at.y, 370, at.height); },
    }), [name]);
    return h('input', { 'aria-label': name });
  },
  Keyboard: {
    isVisible: () => seen.visible,
    metrics: () => (seen.visible ? { screenX: 0, screenY: seen.top, width: 402, height: 874 - seen.top } : undefined),
    addListener: (event: string, handler: (event: ShowEvent) => void) => {
      const entry = { event, handler };
      seen.listeners.add(entry);
      return { remove: () => { seen.listeners.delete(entry); } };
    },
  },
}));

vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
import { Modal } from './AdaptiveModal';
import { KEYBOARD_REVEAL_MARGIN, ScreenKeyboardReveal, useRevealAboveKeyboard, type RevealTarget } from './ScreenKeyboardReveal';
import { TextInput } from './Text';

const scrollTo = vi.fn<(options: { y: number; animated: boolean }) => void>();
const scrollRef = { current: { scrollTo } as never };
let root: Root;
let box: HTMLDivElement;
const space = () => box.querySelector('[data-keyboard-space]')?.getAttribute('data-keyboard-space') ?? null;
const field = (label: string, props: Record<string, unknown> = {}) => h(TextInput, { key: label, accessibilityLabel: label, ...props });
async function page(...children: ReactNode[]) {
  await act(async () => { root.render(h(ScreenKeyboardReveal, { scrollRef, scrollOffsetRef: { current: 0 }, minTop: 100, animated: true }, children)); });
}
function keyboard(event: 'keyboardDidShow' | 'keyboardDidHide', top: number) {
  act(() => {
    seen.visible = event === 'keyboardDidShow';
    seen.top = top;
    for (const entry of [...seen.listeners]) if (entry.event === event) entry.handler({ endCoordinates: { screenY: top, height: 874 - top } });
  });
}
const focus = (label: string) => act(() => { seen.fields.get(label)!.onFocus!({}); });
const blur = (label: string) => act(() => { seen.fields.get(label)!.onBlur!({}); });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(seen, { platform: 'android', visible: false, top: 0 });
  seen.fields.clear(); seen.frames.clear(); seen.listeners.clear();
  scrollTo.mockClear();
  box = document.createElement('div');
  root = createRoot(box);
  seen.frames.set('Note', { y: 600, height: 96 }).set('Purpose', { y: 560, height: 48 }).set('High', { y: 200, height: 48 });
});
afterEach(() => { act(() => root.unmount()); });

const above = (bottom: number, top: number) => bottom + KEYBOARD_REVEAL_MARGIN - top;

it('lifts a covered field that has no block of its own, and gives the page the room', async () => {
  await page(field('Note'));
  focus('Note');
  keyboard('keyboardDidShow', 540);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: above(696, 540), animated: true });
  expect(space()).toBe('334');
});

it('lifts the next field while the keyboard stays up, whichever meeting comes first', async () => {
  await page(field('Purpose'), field('Note'));
  focus('Purpose');
  keyboard('keyboardDidShow', 540);
  scrollTo.mockClear();
  focus('Note');
  blur('Purpose');
  expect(scrollTo).toHaveBeenLastCalledWith({ y: above(696, 540), animated: true });
  scrollTo.mockClear();
  // Note grew by a line while it is focused.
  seen.frames.set('Note', { y: 600, height: 120 });
  act(() => { seen.fields.get('Note')!.onLayout!({}); });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: above(720, 540), animated: true });
});

it('leaves the page alone for a field the keyboard does not cover', async () => {
  await page(field('High'));
  focus('High');
  keyboard('keyboardDidShow', 540);
  expect(scrollTo).not.toHaveBeenCalled();
  expect(space()).toBeNull();
});

it('keeps a form\'s own block, which lifts its buttons too', async () => {
  const block: RevealTarget = { measureInWindow: (done) => done(0, 560, 370, 240) };
  function Form() {
    const { reveal } = useRevealAboveKeyboard();
    return field('Note', { onFocus: () => { reveal(block); } });
  }
  await page(h(Form, { key: 'form' }));
  focus('Note');
  keyboard('keyboardDidShow', 540);
  expect(scrollTo.mock.calls.map(([to]) => to.y)).toEqual([above(800, 540)]);
  scrollTo.mockClear();
  act(() => { seen.fields.get('Note')!.onLayout!({}); });
  expect(scrollTo).not.toHaveBeenCalled();
});

it('stops following a field once it blurs or leaves the page', async () => {
  await page(field('Note'));
  focus('Note');
  blur('Note');
  keyboard('keyboardDidShow', 540);
  expect(scrollTo).not.toHaveBeenCalled();
  keyboard('keyboardDidHide', 874);
  focus('Note');
  await page(field('High'));
  keyboard('keyboardDidShow', 540);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('runs the field\'s own handlers and fills its own ref', async () => {
  const onFocus = vi.fn();
  const onBlur = vi.fn();
  const ref = { current: null as null | { name: string } };
  await page(field('Note', { onFocus, onBlur, ref }));
  focus('Note');
  blur('Note');
  expect([onFocus.mock.calls.length, onBlur.mock.calls.length, ref.current?.name]).toEqual([1, 1, 'Note']);
});

it('never moves the page behind a sheet', async () => {
  await page(h(Modal, { key: 'sheet', visible: true }, field('Note')));
  act(() => { seen.fields.get('Note')!.onFocus?.({}); });
  keyboard('keyboardDidShow', 540);
  expect(scrollTo).not.toHaveBeenCalled();
});

// The note of a case after about 15 lines: taller than the room over the keys.
const select = (label: string, end: number) => act(() => { seen.fields.get(label)!.onSelectionChange!({ nativeEvent: { selection: { start: end, end } } }); });
const write = (label: string, text: string) => act(() => { seen.fields.get(label)!.onChange!({ nativeEvent: { text } }); });
it('shows the last line of a long text while the person writes at its end', async () => {
  seen.frames.set('Note', { y: 150, height: 600 });
  await page(field('Note', { multiline: true, defaultValue: 'x'.repeat(900) }));
  focus('Note');
  keyboard('keyboardDidShow', 540);
  // Where the cursor stands is not known yet: the text keeps its first line.
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 50, animated: true });
  select('Note', 900);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: above(750, 540), animated: true });
  // One more line. On Android the selection moves before the new text is told.
  select('Note', 940);
  write('Note', 'x'.repeat(940));
  seen.frames.set('Note', { y: 150, height: 622 });
  act(() => { seen.fields.get('Note')!.onLayout!({}); });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: above(772, 540), animated: true });
});

it('keeps the first line in view when the cursor stands in the middle of a long text', async () => {
  seen.frames.set('Note', { y: 150, height: 600 });
  await page(field('Note', { multiline: true, value: 'x'.repeat(900) }));
  focus('Note');
  select('Note', 300);
  keyboard('keyboardDidShow', 540);
  select('Note', 301);
  act(() => { seen.fields.get('Note')!.onLayout!({}); });
  for (const [to] of scrollTo.mock.calls) expect(to.y).toBe(50);
  expect(scrollTo).toHaveBeenCalled();
});

it('forgets the cursor on leaving, so a new tap in a long text does not throw the page to its end', async () => {
  seen.frames.set('Note', { y: 150, height: 600 });
  await page(field('Note', { multiline: true, value: 'x'.repeat(900) }), field('Purpose'));
  focus('Note');
  keyboard('keyboardDidShow', 540);
  select('Note', 900);
  focus('Purpose');
  blur('Note');
  scrollTo.mockClear();
  // The keyboard stays up between the two fields.
  focus('Note');
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 50, animated: true });
});

it('runs a long field\'s own change and selection handlers, and asks a one-line field for neither', async () => {
  const onChange = vi.fn();
  const onSelectionChange = vi.fn();
  await page(field('Note', { multiline: true, onChange, onSelectionChange }), field('Purpose'));
  write('Note', 'a');
  select('Note', 1);
  expect([onChange.mock.calls.length, onSelectionChange.mock.calls.length]).toEqual([1, 1]);
  expect(seen.fields.get('Purpose')).not.toHaveProperty('onSelectionChange');
});

it('leaves iPhone to scroll the field itself', async () => {
  seen.platform = 'ios';
  await page(field('Note'));
  act(() => { seen.fields.get('Note')!.onFocus?.({}); });
  keyboard('keyboardDidShow', 540);
  expect(scrollTo).not.toHaveBeenCalled();
});

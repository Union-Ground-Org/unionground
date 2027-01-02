// @vitest-environment jsdom
// BUG-UNIONGROUND-ANDROID-TIME-PICKER-RESETS-WHILE-OPEN-20261223: on Android a refresh of the screen set an open clock back
// to where it started, and OK then saved a time nobody chose. The stand-in below follows the library's own effect
// (node_modules/@react-native-community/datetimepicker/src/datetimepicker.android.js, 9.1.0): an open dialog takes its
// `value` again whenever `value`, `mode` or `onChange` changes. It is a JavaScript proof, not a device rendering.
import { createRequire } from 'node:module';
import { createElement as h, useEffect, useRef, useState, type ReactElement } from 'react';
import { act } from 'react';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReminderResumeDraft } from '../lib/resumeDraftHolder';
import palette from '../theme/palette.json';

vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../testing/heldClock');
  return { useSessionViewerTimeZone: () => heldClock };
});
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: 'en', dashboard: null, regionalFormats: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn(), error: vi.fn() } }));
const { getExposed, press, render, setPlatform, type } = await import('../testing/reactNativeStandIn');

type PickerProps = { value: Date; mode: string; onChange: (event: { type: string; nativeEvent: { timestamp?: number } }) => void };
const dialog = { mode: '', shows: 0, opened: 0, pickers: 0, open: false, ok: () => {}, late: [] as (() => void)[], first: (_timestamp: number) => {} };
function Picker({ value, mode, onChange }: PickerProps) {
  const timestamp = value.getTime();
  useEffect(() => {
    dialog.mode = mode; dialog.shows = timestamp; dialog.opened += 1;
    dialog.ok = () => onChange({ type: 'set', nativeEvent: { timestamp: dialog.shows } });
  }, [timestamp, mode, onChange]);
  // The library closes the dialog of a picker that is removed; that dialog answers "dismissed" a moment later.
  const answer = useRef(onChange);
  useEffect(() => { answer.current = onChange; }, [onChange]);
  useEffect(() => {
    dialog.open = true;
    if (dialog.pickers === 0) { const own = answer.current; dialog.first = (chosenAt) => own({ type: 'set', nativeEvent: { timestamp: chosenAt } }); }
    dialog.pickers += 1;
    return () => { dialog.open = false; const last = answer.current; dialog.late.push(() => last({ type: 'dismissed', nativeEvent: {} })); };
  }, []);
  return null;
}
// The iPhone's own picker moves only when its `date` changes, never for a new callback
// (ios/fabric/RNDateTimePickerComponentView.mm, updatePropsForPicker, 9.1.0).
const wheel = { shows: 0, moved: 0, choose: (_timestamp: number) => {} };
function Wheel({ value, onChange }: PickerProps) {
  const timestamp = value.getTime();
  useEffect(() => { wheel.shows = timestamp; wheel.moved += 1; }, [timestamp]);
  useEffect(() => { wheel.choose = (next) => { wheel.shows = next; onChange({ type: 'set', nativeEvent: { timestamp: next } }); }; }, [onChange]);
  return null;
}
let phone: 'android' | 'ios' = 'android';
const SystemPicker = (props: PickerProps) => h(phone === 'ios' ? Wheel : Picker, props);
const nativeRequire = createRequire(import.meta.url);
const pickerPath = nativeRequire.resolve('@react-native-community/datetimepicker');
const previous = nativeRequire.cache[pickerPath];
Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: { id: pickerPath, filename: pickerPath, loaded: true, exports: { default: SystemPicker } } });
const { DateField } = await import('./DateField');
const { DateTimeField } = await import('./DateTimeField');
const { ReminderPicker } = await import('./ReminderPicker');
afterAll(() => {
  if (previous) Object.defineProperty(nativeRequire.cache, pickerPath, { configurable: true, writable: true, value: previous });
  else Reflect.deleteProperty(nativeRequire.cache, pickerPath);
});

let screen: Awaited<ReturnType<typeof render>> | null = null;
let refresh: () => void;
const saved = { value: null as unknown };
function Screen({ draw }: { draw: () => ReactElement }) {
  const [, again] = useState(0);
  refresh = () => again((count) => count + 1);
  return draw();
}
// A screen's background read: it draws again a moment later, with a new callback, as every parent does.
async function refreshScreen() {
  vi.setSystemTime(Date.now() + 7_000);
  await act(async () => { refresh(); });
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-23T22:23:00-05:00')); phone = 'android'; setPlatform('android'); saved.value = null; wheel.moved = 0; dialog.open = false; dialog.late = []; dialog.pickers = 0; });
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); vi.useRealTimers(); });

const chosen = new Date('2026-12-30T14:22:00-05:00').getTime();

it('keeps the day and the time chosen for a deadline while its screen refreshes', async () => {
  screen = await render(h(Screen, { draw: () => h(DateTimeField, { label: 'Due', value: null, onChange: (value: Date) => { saved.value = value; } }) }));
  await press(getExposed(screen.container, 'Due: Choose date and time'));
  dialog.shows = chosen;
  await refreshScreen();
  expect(dialog).toMatchObject({ mode: 'date', shows: chosen });
  await act(async () => { dialog.ok(); });
  expect(dialog).toMatchObject({ mode: 'time', shows: chosen });
  const later = chosen + 3_600_000;
  dialog.shows = later;
  await refreshScreen();
  await refreshScreen();
  expect(dialog.shows).toBe(later);
  await act(async () => { dialog.ok(); });
  expect(saved.value).toEqual(new Date(later));
});

it('runs the newest callback, not the one the dialog opened with', async () => {
  let round = 0;
  screen = await render(h(Screen, { draw: () => { round += 1; const drawn = round; return h(DateTimeField, { label: 'Day', mode: 'date', value: null, onChange: () => { saved.value = drawn; } }); } }));
  await press(getExposed(screen.container, 'Day: Choose a date'));
  await refreshScreen();
  await act(async () => { dialog.ok(); });
  expect(saved.value).toBe(2);
});

it('keeps the day chosen in an empty date field', async () => {
  screen = await render(h(Screen, { draw: () => h(DateField, { label: 'Started', value: '', onChange: (value: string) => { saved.value = value; }, fallback: null }) }));
  await press(getExposed(screen.container, 'Started: not selected'));
  dialog.shows = chosen;
  await refreshScreen();
  expect(dialog.shows).toBe(chosen);
  await act(async () => { dialog.ok(); });
  expect(saved.value).toBe('2026-12-30');
});

it('keeps the day chosen for a reminder', async () => {
  screen = await render(h(Screen, { draw: () => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn() }) }));
  await press(getExposed(screen.container, /^Reminder time, currently /));
  expect(dialog.mode).toBe('date');
  dialog.shows = chosen;
  await refreshScreen();
  expect(dialog.shows).toBe(chosen);
});

it('keeps a reminder’s day and note when the screen passes a new starting time on every draw, as a message does', async () => {
  screen = await render(h(Screen, { draw: () => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), initialDate: new Date(Date.now() + 86_400_000) }) }));
  await press(getExposed(screen.container, /^Reminder time, currently /));
  dialog.shows = chosen;
  await act(async () => { dialog.ok(); });
  await act(async () => { dialog.ok(); });
  const said = () => getExposed(screen!.container, /^Reminder time, currently /).getAttribute('aria-label');
  const before = said();
  const note = () => getExposed(screen!.container, 'Reminder note') as HTMLInputElement;
  await type(note(), 'Bring the roster');
  expect(before).toContain('Dec 30, 2026');
  await refreshScreen();
  expect(said()).toBe(before);
  expect(note().value).toBe('Bring the roster');
});

it('opens a new dialog on the next press after one the system closed without an answer', async () => {
  screen = await render(h(Screen, { draw: () => h(DateTimeField, { label: 'Day', mode: 'date', value: new Date(chosen), onChange: vi.fn() }) }));
  const field = () => getExposed(screen!.container, /^Day: /);
  await press(field());
  const first = dialog.opened;
  await press(field());
  expect(dialog.opened).toBe(first + 1);
});

it('keeps the dialog open after a quick double tap, and saves what is chosen in it', async () => {
  const fields: [string | RegExp, () => ReactElement][] = [
    [/^Day: /, () => h(DateTimeField, { label: 'Day', mode: 'date', value: null, onChange: (value: Date) => { saved.value = value; } })],
    [/^Started: /, () => h(DateField, { label: 'Started', value: '', onChange: (value: string) => { saved.value = value; }, fallback: null })],
  ];
  const results: unknown[] = [];
  for (const [name, draw] of fields) {
    dialog.late = []; dialog.pickers = 0;
    screen = await render(h(Screen, { draw }));
    await press(getExposed(screen.container, name));
    await press(getExposed(screen.container, name));
    await act(async () => { for (const answer of dialog.late.splice(0)) answer(); });
    // Each press has a picker of its own: the real dialog answers only the handler it was opened with.
    expect(dialog.pickers).toBe(2);
    expect(dialog.open).toBe(true);
    dialog.shows = chosen;
    await act(async () => { dialog.ok(); });
    expect(dialog.open).toBe(false);
    results.push(saved.value);
    await screen.unmount(); screen = null;
  }
  expect(results).toEqual([new Date(chosen), '2026-12-30']);
});

it('saves what is chosen in the first dialog when two presses came too close for the library to replace it', async () => {
  const fields: [string | RegExp, () => ReactElement][] = [
    [/^Day: /, () => h(DateTimeField, { label: 'Day', mode: 'date', value: null, onChange: (value: Date) => { saved.value = value; } })],
    [/^Started: /, () => h(DateField, { label: 'Started', value: '', onChange: (value: string) => { saved.value = value; }, fallback: null })],
  ];
  const results: unknown[] = [];
  for (const [name, draw] of fields) {
    saved.value = null; dialog.pickers = 0;
    screen = await render(h(Screen, { draw }));
    await press(getExposed(screen.container, name));
    await press(getExposed(screen.container, name));
    await act(async () => { dialog.first(chosen); });
    results.push(saved.value);
    await screen.unmount(); screen = null;
  }
  expect(results).toEqual([new Date(chosen), '2026-12-30']);
});

it('leaves the iPhone picker where it is while the screen refreshes, and saves the time chosen there', async () => {
  phone = 'ios'; setPlatform('ios');
  const fields: [string | RegExp, () => ReactElement][] = [
    ['Due: Choose date and time', () => h(DateTimeField, { label: 'Due', value: null, onChange: (value: Date) => { saved.value = value; } })],
    ['Started: not selected', () => h(DateField, { label: 'Started', value: '', onChange: (value: string) => { saved.value = value; }, fallback: null })],
    [/^Reminder time, currently /, () => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn() })],
  ];
  const results: unknown[] = [];
  for (const [name, draw] of fields) {
    wheel.moved = 0; saved.value = null;
    screen = await render(h(Screen, { draw }));
    await press(getExposed(screen.container, name));
    await refreshScreen();
    await refreshScreen();
    expect(wheel.moved).toBe(1);
    await act(async () => { wheel.choose(chosen); });
    results.push(saved.value);
    await screen.unmount(); screen = null;
  }
  expect(results).toEqual([new Date(chosen), '2026-12-30', null]);
});

// #15891: the open picker could write the draft while the reminder was on its way, and it was then not sent.
it('takes the iPhone picker away while a reminder is being saved or waits for its retry', async () => {
  phone = 'ios'; setPlatform('ios');
  const onChange = vi.fn();
  const value: ReminderResumeDraft = { open: true, date: chosen, chosen: true, note: '', step: 'datetime' };
  const draft = { value, onChange, failed: '', retryLabel: '', discardLabel: '', onDiscard: vi.fn() };
  const sheet = (state: { pending: boolean; locked: boolean }) => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), retained: { ...draft, ...state } });
  screen = await render(sheet({ pending: false, locked: false }));
  expect(wheel.moved).toBe(1);
  const late = wheel.choose;
  await act(async () => { late(chosen + 60_000); });
  expect(onChange).toHaveBeenCalled();
  for (const state of [{ pending: true, locked: false }, { pending: false, locked: true }]) {
    onChange.mockClear(); wheel.choose = () => { throw new Error('no picker on screen'); };
    await screen.rerender(sheet(state));
    expect(() => wheel.choose(chosen)).toThrow('no picker on screen');
    expect(onChange).not.toHaveBeenCalled();
  }
});

it('leaves the reminder as it was sent when an Android dialog answers while it is being saved or waits for its retry', async () => {
  for (const state of [{ pending: true, locked: false }, { pending: false, locked: true }]) {
    dialog.pickers = 0; dialog.late = [];
    const onChange = vi.fn();
    const value: ReminderResumeDraft = { open: true, date: chosen, chosen: true, note: '', step: 'time' };
    const draft = { value, onChange, failed: '', retryLabel: '', discardLabel: '', onDiscard: vi.fn() };
    const sheet = (now: { pending: boolean; locked: boolean }) => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm: vi.fn(), retained: { ...draft, ...now } });
    screen = await render(sheet({ pending: false, locked: false }));
    expect(dialog.open).toBe(true);
    await screen.rerender(sheet(state));
    expect(dialog.open).toBe(false);
    await act(async () => { dialog.first(chosen + 60_000); for (const answer of dialog.late) answer(); });
    expect(onChange).not.toHaveBeenCalled();
    await screen.unmount(); screen = null;
  }
});

// Review of the repair above: the iPhone puts a waiting correction into the note as its field is switched off.
it('leaves the note as it was sent when the keyboard corrects it after Set reminder', async () => {
  phone = 'ios'; setPlatform('ios');
  const onChange = vi.fn();
  let finish = () => {};
  const onConfirm = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const value: ReminderResumeDraft = { open: true, date: chosen, chosen: true, note: 'Bring teh roster', step: null };
  const draft = { value, onChange, failed: '', retryLabel: '', discardLabel: '', onDiscard: vi.fn() };
  const sheet = (state: { pending: boolean; locked: boolean }) => h(ReminderPicker, { visible: true, onClose: vi.fn(), onConfirm, retained: { ...draft, ...state } });
  screen = await render(sheet({ pending: false, locked: false }));
  const note = () => getExposed(screen!.container, 'Reminder note');
  const correct = () => type(note(), `Bring the roster ${onChange.mock.calls.length}`);
  await correct();
  expect(onChange).toHaveBeenCalledTimes(1);
  onChange.mockClear();
  const button = screen.container.querySelector<HTMLElement>('[role="button"][aria-label="Set reminder"], button[aria-label="Set reminder"]');
  // The press and the correction before the sheet has drawn again.
  await act(async () => { button?.click(); void correct(); });
  expect(onConfirm).toHaveBeenCalledWith({ iso: new Date(chosen).toISOString(), note: 'Bring teh roster' });
  await correct();
  await act(async () => { finish(); });
  for (const state of [{ pending: true, locked: false }, { pending: false, locked: true }]) {
    await screen.rerender(sheet(state));
    await correct();
  }
  expect(onChange).not.toHaveBeenCalled();
});

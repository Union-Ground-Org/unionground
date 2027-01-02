// @vitest-environment jsdom
// #14235: the iOS isolated picker of DateTimeField, opted in by passing isolatedPickerInsets (the Steward
// timer's end-time correction). The native picker is sized the way iOS does it: its first layout is 0 x 0
// and the real size arrives in a later layout, so the field measures an inert slot of the size an
// invisible probe reports. These tests drive that order explicitly: sized() delivers the probe's size.
import { act, createElement as h, forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

const port = vi.hoisted(() => ({
  x: 16, y: 420, width: 358, height: 0, forced: null as null | number[], hold: false,
  pending: [] as (() => void)[], probes: [] as ((size?: { width: number; height: number }) => void)[], slots: [] as (() => void)[],
  styles: {} as Record<string, Record<string, unknown>>, announced: [] as string[], focus: [] as unknown[],
  pickerProps: [] as { mode: string; onChange: (event: unknown) => void }[], language: 'en',
  retain: false, retained: [] as (() => void)[],
}));
vi.mock('react-native', async () => {
  const base = await import('../testing/reactNativeStandIn');
  const flat = (style: unknown) => Object.assign({}, ...([style].flat(Infinity).filter(Boolean) as object[])) as Record<string, unknown>;
  const View = forwardRef((props: Parameters<typeof base.View>[0] & { testID?: string; style?: unknown; onLayout?: (event: unknown) => void }, ref) => {
    if (props.testID) port.styles[props.testID] = flat(props.style);
    const probe = props.testID === 'compact-picker-probe';
    const slotHeight = props.testID === 'compact-picker-spacer' ? flat(props.style).height as number : undefined;
    const size = () => probe ? { width: port.height > 0 ? port.width : 0, height: port.height } : { width: port.width, height: slotHeight ?? 48 };
    const latest = useRef({ onLayout: props.onLayout, size });
    latest.current = { onLayout: props.onLayout, size };
    useImperativeHandle(ref, () => ({ measureInWindow: (done: (...values: number[]) => void) => {
      const run = () => { const s = latest.current.size(); if (port.forced) done(...port.forced); else done(port.x, port.y, s.width, s.height); };
      if (port.hold) port.pending.push(run); else run();
    } }), []);
    useEffect(() => {
      const emit = (forced?: { width: number; height: number }) => latest.current.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, ...(forced ?? latest.current.size()) } } });
      if (probe) port.probes.push(emit);
      if (slotHeight !== undefined) port.slots.push(() => emit());
      if (probe || slotHeight !== undefined) emit();
    }, []);
    return base.View(props);
  });
  function Modal(props: { visible?: boolean; onDismiss?: () => void; children?: unknown }) {
    const was = useRef(props.visible);
    useEffect(() => { if (was.current && !props.visible) props.onDismiss?.(); was.current = props.visible; }, [props.visible]);
    return props.visible === false ? null : h('div', { role: 'dialog' }, props.children as never);
  }
  return { ...base, View, Modal, findNodeHandle: () => 42,
    AccessibilityInfo: { ...base.AccessibilityInfo, setAccessibilityFocus: (node: unknown) => { port.focus.push(node); } } };
});
// The real Body forwards accessibilityRole; the stand-in drops it, so this one forwards it.
vi.mock('./ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const rn = await import('../testing/reactNativeStandIn');
  return { ...ui, Body: ({ children, accessibilityRole }: { children?: unknown; accessibilityRole?: string }) => h(rn.Text as never, { accessibilityRole }, children as never) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: port.language }) }));
vi.mock('../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme('union-ground', false) };
});
vi.mock('../lib/announce', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useAccessibilityAnnouncementQueue: () => (message: string) => { port.announced.push(message); return () => {}; },
}));
vi.mock('../lib/nativeDateTimePicker', () => ({
  loadNativeDateTimePicker: () => (props: { mode: string; value: Date; onChange: (event: unknown) => void }) => {
    port.pickerProps.push(props);
    // port.retain holds the native event with the handler of this render, to be delivered late.
    const send = (event: unknown) => { if (port.retain) port.retained.push(() => props.onChange(event)); else props.onChange(event); };
    return h('div', null,
      h('button', { onClick: () => send({ type: 'set', nativeEvent: { timestamp: Date.parse('2026-12-10T18:45:00Z') } }) }, 'pick:' + props.mode),
      h('button', { onClick: () => send({ type: 'dismissed', nativeEvent: { timestamp: props.value.getTime() } }) }, 'dismiss:' + props.mode));
  },
}));
import { DateTimeField } from './DateTimeField';

const EN = 'The picker isn’t ready. Tap the field to try again.';
const ES = 'El selector no está listo. Toca el campo para volver a intentarlo.';
const START = new Date('2026-12-10T18:30:00.000Z');
let screen: Rendered | undefined;
let changes: string[] = [];
const q = (selector: string) => screen!.container.querySelector(selector);
const live = () => q('[data-testid="compact-picker-anchor"]');
const slot = () => q('[data-testid="compact-picker-spacer"]');
const dialogs = () => screen!.container.querySelectorAll('[role="dialog"]').length;
const alerts = () => [...screen!.container.querySelectorAll('[role="alert"]')].map((element) => element.textContent);
const buttonIn = (root: Element | null, text: string) => [...(root?.querySelectorAll('button') ?? [])].find((button) => button.textContent === text);
const field = (props: Record<string, unknown> = {}) => h(DateTimeField, {
  label: 'End', value: START, timeZone: 'America/New_York', onChange: (date: Date) => { changes.push(date.toISOString()); },
  isolatedPickerInsets: { top: 59, bottom: 34 }, ...props,
});
async function flush() { await act(async () => { for (let i = 0; i < 6; i += 1) { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); } }); }
async function sized(height = 36) { port.height = height; await act(async () => { port.probes.at(-1)?.(); }); await flush(); }
async function tap() { await press(getExposed(screen!.container, /^End:/)); await flush(); }
async function mount(props: Record<string, unknown> = {}) { screen = await render(field(props)); await flush(); }
afterEach(async () => { await screen?.unmount(); screen = undefined; vi.useRealTimers(); });
beforeEach(() => {
  setPlatform('ios'); changes = [];
  Object.assign(port, { x: 16, y: 420, height: 0, forced: null, hold: false, pending: [], probes: [], slots: [], styles: {}, announced: [], focus: [], pickerProps: [], language: 'en', retain: false, retained: [] });
});

describe('DateTimeField isolated picker (#14235, iOS, opted in)', () => {
  it('opens over the measured slot in its own modal layer; probe, slot and backdrop stay hidden', async () => {
    await mount(); await sized(); await tap();
    expect(live()?.getAttribute('aria-modal')).toBe('true');
    expect(port.styles['compact-picker-anchor']?.top).toBe(420);
    expect(port.styles['compact-picker-spacer']?.height).toBe(36);
    expect(exposedNames(screen!.container).filter((name) => name === 'pick:datetime')).toHaveLength(1);
    for (const id of ['compact-picker-probe', 'compact-picker-spacer', 'compact-picker-backdrop']) {
      expect(q(`[data-testid="${id}"]`)?.closest('[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it('a dismissal over the backdrop changes nothing and returns focus once the layer is gone; a pick changes once and stays open until its clock closes', async () => {
    await mount(); await sized(); await tap();
    await press(q('[data-testid="compact-picker-backdrop"]')!); await flush();
    expect([dialogs(), changes, port.focus]).toEqual([0, [], [42]]);
    await tap();
    await press(buttonIn(live(), 'dismiss:datetime')!); await flush();
    expect([dialogs(), changes]).toEqual([0, []]);
    await tap();
    await press(buttonIn(live(), 'pick:datetime')!); await flush();
    expect([dialogs(), changes]).toEqual([1, ['2026-12-10T18:45:00.000Z']]);
    await press(buttonIn(live(), 'dismiss:datetime')!); await flush();
    expect([dialogs(), changes]).toEqual([0, ['2026-12-10T18:45:00.000Z']]);
  });

  it('a press before the picker is sized shows the failure line, announced once, opens nothing and later opens nothing by itself', async () => {
    await mount();
    await tap();
    expect([live(), slot(), dialogs(), alerts(), port.announced]).toEqual([null, null, 0, [EN], [EN]]);
    await sized();
    expect([live(), dialogs(), port.announced.length]).toEqual([null, 0, 1]);
    await tap();
    expect([!!live(), alerts(), port.announced.length]).toEqual([true, [], 1]);
  });

  it('a picker that never gets a size: each press keeps the line, announces once and retries; no timer, no change', async () => {
    await mount();
    vi.useFakeTimers();
    for (let i = 0; i < 3; i += 1) await act(async () => { await press(getExposed(screen!.container, /^End:/)); });
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
    await flush();
    expect([live(), dialogs(), alerts(), port.announced, changes, port.probes.length]).toEqual([null, 0, [EN], [EN, EN, EN], [], 4]);
  });

  it.each([['0 x 0', [16, 420, 0, 0]], ['width without height', [16, 420, 358, 0]], ['not finite', [16, Number.NaN, 358, 36]]])('an invalid measurement of a sized slot (%s) closes at once with the line, announced once', async (_name, forced) => {
    await mount(); await sized();
    port.forced = forced as number[];
    await tap();
    expect([live(), slot(), dialogs(), alerts(), port.announced]).toEqual([null, null, 0, [EN], [EN]]);
    port.forced = null;
    await tap();
    expect([!!live(), alerts()]).toEqual([true, []]);
  });

  it('a late measurement from an open layer that arrives after a dismissal, a disable or an unmount never reopens it', async () => {
    await mount(); await sized(); await tap();
    port.hold = true;
    await act(async () => { port.slots.at(-1)!(); });               // the slot lays out again (it moved)
    await press(q('[data-testid="compact-picker-backdrop"]')!); await flush();
    await act(async () => { port.pending.splice(0).forEach((run) => run()); }); await flush();
    expect([live(), dialogs(), changes]).toEqual([null, 0, []]);
    port.hold = false; await tap(); port.hold = true;
    await act(async () => { port.slots.at(-1)!(); });
    await screen!.rerender(field({ disabled: true })); await flush();
    await act(async () => { port.pending.splice(0).forEach((run) => run()); }); await flush();
    expect([live(), dialogs()]).toEqual([null, 0]);
    await screen!.rerender(field()); await flush();
    port.hold = false; await tap(); port.hold = true;
    await act(async () => { port.slots.at(-1)!(); });
    await screen!.unmount(); screen = undefined;
    expect(() => port.pending.splice(0).forEach((run) => run())).not.toThrow();
  });

  it('refits the open picker when the side bar moves across the window', async () => {
    port.x = 95;
    await mount(); await sized(); await tap();
    await screen!.rerender(field({ isolatedPickerInsets: { top: 0, bottom: 20, left: 54, right: 0 } })); await flush();
    expect(port.styles['compact-picker-anchor']).toMatchObject({ left: 54, width: 336 });
    await screen!.rerender(field({ isolatedPickerInsets: { top: 0, bottom: 20, left: 0, right: 54 } })); await flush();
    expect(port.styles['compact-picker-anchor']).toMatchObject({ left: 0, width: 336 });
    expect(dialogs()).toBe(1);
    expect(changes).toEqual([]);
  });

  it('follows updated insets: a slot near the bottom moves the least needed and re-anchors when the insets change', async () => {
    port.y = 820;
    await mount(); await sized(); await tap();
    const height = (await import('../testing/reactNativeStandIn')).Dimensions.get().height;
    expect(port.styles['compact-picker-anchor']?.top).toBe(Math.max(59, Math.min(820, height - 34 - 36)));
    await screen!.rerender(field({ isolatedPickerInsets: { top: 59, bottom: 120 } })); await flush();
    expect(port.styles['compact-picker-anchor']?.top).toBe(Math.max(59, Math.min(820, height - 120 - 36)));
  });

  it('stale callbacks change nothing: a closed picker\'s late meeting, an old probe\'s layout, the probe\'s own picker', async () => {
    await mount(); await sized(); await tap();
    const closedLive = port.pickerProps.at(-1)!;
    await press(q('[data-testid="compact-picker-backdrop"]')!); await flush();
    await act(async () => { closedLive.onChange({ type: 'set', nativeEvent: { timestamp: Date.parse('2026-12-10T19:00:00Z') } }); }); await flush();
    expect([changes, dialogs(), alerts()]).toEqual([[], 0, []]);
    await press(buttonIn(q('[data-testid="compact-picker-probe"]'), 'pick:datetime')!); await flush();
    expect(changes).toEqual([]);
    port.height = 0; await act(async () => { port.probes.at(-1)!({ width: 0, height: 0 }); }); await flush();
    await tap();                                                    // unsized: the probe is replaced
    const old = port.probes.at(-2)!;
    await act(async () => { old({ width: 358, height: 36 }); }); await flush();
    await tap();
    expect([live(), alerts()]).toEqual([null, [EN]]);
  });

  // Ledger 1770: an event the native picker of an earlier open delivers late, with that open's handler.
  async function retainFromLive(button: 'pick:datetime' | 'dismiss:datetime') {
    port.retain = true;
    await act(async () => { buttonIn(live(), button)!.click(); });
    port.retain = false;
    return port.retained.splice(0);
  }
  const deliver = async (held: (() => void)[]) => { await act(async () => { held.forEach((run) => run()); }); await flush(); };

  it('an earlier open\'s late pick or dismissal never acts on a newer open: the newer one stays open and changes once', async () => {
    await mount(); await sized(); await tap();
    const latePick = await retainFromLive('pick:datetime');
    const lateDismiss = await retainFromLive('dismiss:datetime');
    await press(q('[data-testid="compact-picker-backdrop"]')!); await flush();
    await tap();
    await deliver(latePick);
    await deliver(lateDismiss);
    expect([!!live(), dialogs(), changes]).toEqual([true, 1, []]);
    await press(buttonIn(live(), 'pick:datetime')!); await flush();
    expect([!!live(), dialogs(), changes]).toEqual([true, 1, ['2026-12-10T18:45:00.000Z']]);
  });

  it('a late pick after the field is disabled changes nothing and closes the layer; re-enabled, a pick changes once', async () => {
    await mount(); await sized(); await tap();
    const latePick = await retainFromLive('pick:datetime');
    await screen!.rerender(field({ disabled: true })); await flush();
    await deliver(latePick);
    expect([live(), dialogs(), changes]).toEqual([null, 0, []]);
    await screen!.rerender(field()); await flush();
    await tap();
    await press(buttonIn(live(), 'pick:datetime')!); await flush();
    expect(changes).toEqual(['2026-12-10T18:45:00.000Z']);
  });

  it('a late pick after the field is unmounted while open reaches no caller', async () => {
    await mount(); await sized(); await tap();
    const latePick = await retainFromLive('pick:datetime');
    await screen!.unmount(); screen = undefined;
    await deliver(latePick);
    expect(changes).toEqual([]);
  });

  it('the current open: an unchanged dismissal changes nothing, a deliberate pick changes exactly once and a repeat of it is ignored', async () => {
    await mount(); await sized(); await tap();
    await press(buttonIn(live(), 'dismiss:datetime')!); await flush();
    expect([live(), changes]).toEqual([null, []]);
    await tap();
    const pick = await retainFromLive('pick:datetime');
    await deliver([...pick, ...pick]);
    expect([!!live(), dialogs(), changes]).toEqual([true, 1, ['2026-12-10T18:45:00.000Z']]);
  });

  it('Spanish: the line and its announcement come from the catalog', async () => {
    port.language = 'es';
    await mount();
    await tap();
    expect([alerts(), port.announced]).toEqual([[ES], [ES]]);
  });
});

describe('DateTimeField without the opt-in keeps the inline picker', () => {
  it('iOS without insets: no probe, no layer, no line; the inline picker shows on press', async () => {
    await mount({ isolatedPickerInsets: undefined });
    expect(q('[data-testid="compact-picker-probe"]')).toBeNull();
    await tap();
    expect([dialogs(), slot(), alerts()]).toEqual([0, null, []]);
    await press(buttonIn(screen!.container, 'pick:datetime')!); await flush();
    expect(changes).toEqual(['2026-12-10T18:45:00.000Z']);
  });
  it('Android with insets: unchanged two-step inline dialogs', async () => {
    setPlatform('android');
    await mount();
    expect(q('[data-testid="compact-picker-probe"]')).toBeNull();
    await tap();
    await press(buttonIn(screen!.container, 'pick:date')!); await flush();
    expect(port.pickerProps.at(-1)?.mode).toBe('time');
    expect([dialogs(), alerts()]).toEqual([0, []]);
  });
});

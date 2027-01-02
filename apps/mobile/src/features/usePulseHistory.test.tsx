// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PulseCard } from '../lib/pulseCatalog';

// Tooling ledger 1500 (b) (#13699): the weekly history cards already
// shown stay only while Load older weeks reads a longer window. A return to
// the screen, a refresh, a failed read and a sign-out read with nothing kept,
// as before #13699, so no snapshot the current read would withhold is drawn.
const runtime = vi.hoisted(() => ({
  focused: true, focusVersion: 0,
  app: { mode: 'authenticated', session: { user: { id: 'member-a' } } as unknown, sessionRestricted: false },
  load: vi.fn<(session: unknown, hat: string, weeks: number, signal: AbortSignal) => Promise<{ cards: PulseCard[]; canLoadOlder: boolean }>>(),
}));
vi.mock('expo-router', async () => {
  const react = await import('react');
  return {
    useFocusEffect: (callback: () => (() => void) | void) => react.useEffect(
      () => (runtime.focused ? callback() : undefined), [callback, runtime.focused, runtime.focusVersion]),
  };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => runtime.app }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: 'en' }) }));
vi.mock('../services/pulseHistory', () => ({ loadPulseHistory: runtime.load }));

import { usePulseHistory } from './usePulseHistory';

const card = (id: string, rows = 1): PulseCard => ({
  id, title: id, category: 'meetings', period: 'Weeks', countedFrom: '', notCounted: '',
  rows: Array.from({ length: rows }, (_, index) => ({ label: `Week ${index + 1}`, value: 10 + index })),
});
function held<T>() {
  let release!: (value: T) => void, refuse!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => { release = resolve; refuse = reject; });
  return { promise, release, refuse };
}

let root: Root, host: HTMLDivElement;
let latest: ReturnType<typeof usePulseHistory>;
function Probe() {
  latest = usePulseHistory('member', 0);
  return null;
}
async function draw() { await act(async () => { root.render(createElement(Probe)); }); }
async function settle() { await act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); }); }
async function blur() { runtime.focused = false; await draw(); }
async function refocus() { runtime.focused = true; runtime.focusVersion += 1; await draw(); }
const shown = () => latest.cards.map(({ id }) => id);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  runtime.focused = true; runtime.focusVersion = 0;
  runtime.app = { mode: 'authenticated', session: { user: { id: 'member-a' } }, sessionRestricted: false };
  runtime.load.mockReset();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe('weekly history cards kept only through Load older weeks', () => {
  it('keeps the shown cards while older weeks load, then shows the longer window', async () => {
    const older = held<{ cards: PulseCard[]; canLoadOlder: boolean }>();
    runtime.load.mockResolvedValueOnce({ cards: [card('first')], canLoadOlder: true }).mockReturnValueOnce(older.promise);
    await draw(); await settle();
    expect(shown()).toEqual(['first']);
    await act(async () => { latest.loadOlder(); });
    expect(runtime.load.mock.lastCall?.[2]).toBe(24);
    expect(shown()).toEqual(['first']);
    expect(latest.busy).toBe(true);
    await act(async () => { older.release({ cards: [card('longer', 2)], canLoadOlder: false }); }); await settle();
    expect(shown()).toEqual(['longer']);
    expect(latest.busy).toBe(false);
  });

  it('keeps nothing while the screen re-reads on a later return to it', async () => {
    const again = held<{ cards: PulseCard[]; canLoadOlder: boolean }>();
    runtime.load.mockResolvedValueOnce({ cards: [card('first')], canLoadOlder: true }).mockReturnValueOnce(again.promise);
    await draw(); await settle();
    expect(shown()).toEqual(['first']);
    await blur(); await refocus();
    expect(runtime.load).toHaveBeenCalledTimes(2);
    expect(shown()).toEqual([]);
    expect(latest.busy).toBe(true);
    await act(async () => { again.release({ cards: [card('fresh')], canLoadOlder: false }); }); await settle();
    expect(shown()).toEqual(['fresh']);
  });

  it('keeps nothing when the screen leaves during the longer read and comes back later', async () => {
    const older = held<{ cards: PulseCard[]; canLoadOlder: boolean }>();
    const reread = held<{ cards: PulseCard[]; canLoadOlder: boolean }>();
    runtime.load.mockResolvedValueOnce({ cards: [card('first')], canLoadOlder: true })
      .mockReturnValueOnce(older.promise).mockReturnValueOnce(reread.promise);
    await draw(); await settle();
    await act(async () => { latest.loadOlder(); });
    expect(shown()).toEqual(['first']);
    await blur(); await refocus();
    expect(runtime.load).toHaveBeenCalledTimes(3);
    expect(runtime.load.mock.lastCall?.[2]).toBe(24);
    expect(shown()).toEqual([]);
  });

  it('keeps nothing after a failed longer read, nor on the retry after it', async () => {
    const older = held<{ cards: PulseCard[]; canLoadOlder: boolean }>();
    const retry = held<{ cards: PulseCard[]; canLoadOlder: boolean }>();
    runtime.load.mockResolvedValueOnce({ cards: [card('first')], canLoadOlder: true })
      .mockReturnValueOnce(older.promise).mockReturnValueOnce(retry.promise);
    await draw(); await settle();
    await act(async () => { latest.loadOlder(); });
    await act(async () => { older.refuse(new Error('offline')); }); await settle();
    expect(latest.failed).toBe(true);
    expect(shown()).toEqual([]);
    await act(async () => { latest.retry(); });
    expect(latest.busy).toBe(true);
    expect(shown()).toEqual([]);
  });

  it('keeps nothing once the person signs out or the session is restricted', async () => {
    runtime.load.mockResolvedValueOnce({ cards: [card('first')], canLoadOlder: true }).mockReturnValueOnce(new Promise(() => {}));
    await draw(); await settle();
    await act(async () => { latest.loadOlder(); });
    expect(shown()).toEqual(['first']);
    runtime.app = { ...runtime.app, sessionRestricted: true };
    await draw(); await settle();
    expect(shown()).toEqual([]);
    expect(latest.busy).toBe(false);
  });

  it('keeps a history card with no week to show while older weeks can be loaded (ledger 1500 (a))', async () => {
    runtime.load.mockResolvedValueOnce({ cards: [card('withheld', 0)], canLoadOlder: true });
    await draw(); await settle();
    expect(latest.cards[0]).toMatchObject({ id: 'withheld', rows: [], open: true });
  });
});

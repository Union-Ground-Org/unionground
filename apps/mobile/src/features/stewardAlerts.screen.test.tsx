// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { press, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// #15838: a member's urgent alert on the phones' Steward Home and in Member
// requests, as on the website.
const SENT = '2026-12-24T07:33:13.123456+00:00';
const port = vi.hoisted(() => ({
  refresh: vi.fn(),
  organizationID: 'org-1' as string | null,
  language: 'en' as 'en' | 'es',
  answers: [] as Array<{ status: string; alerts: unknown[] }>,
  reads: 0,
  hold: null as Promise<void> | null,
  pushed: [] as string[],
  focus: [] as Array<() => void>,
  spoken: [] as string[],
  appState: { currentState: 'active', listeners: new Set<(next: string) => void>() },
}));

vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native', async () => ({
  ...await import('../testing/reactNativeStandIn'),
  AppState: {
    get currentState() { return port.appState.currentState; },
    addEventListener: (_: string, listener: (next: string) => void) => { port.appState.listeners.add(listener); return { remove: () => { port.appState.listeners.delete(listener); } }; },
  },
}));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: (path: string) => { port.pushed.push(path); } }),
  useFocusEffect: (effect: () => void) => { React.useEffect(() => { port.focus = [effect]; return effect(); }, [effect]); },
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(async () => undefined) } }));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: (message: string | null, attempt?: unknown) => { React.useEffect(() => { if (message) port.spoken.push(message); }, [message, attempt]); } }));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: port.language, locale: port.language === 'es' ? 'es-US' : 'en-US', t: nativeUiText(port.language) }) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  dashboard: { member: { id: 'steward-1', chapterID: 'ch-1' } }, authorizedRoles: ['steward'], organizationID: port.organizationID, refresh: port.refresh,
  organizationRoles: [], chapterRoles: ['steward'], chapterMemberships: [{ chapterID: 'ch-1', selected: true }],
}) }));
vi.mock('../services/stewardAlerts', () => ({
  loadStewardAlerts: async () => {
    const answer = port.answers[Math.min(port.reads++, port.answers.length - 1)];
    if (port.hold) await port.hold;
    return answer;
  },
}));

import { alertForRequest } from '../../../../src/features/memberSupport/openStewardAlerts.js';
import { stewardAlertFromSource } from '../lib/stewardAlertLink';
import { RequestAlertMark, StewardAlertStrip, StewardAlertsAboveRequests, useStewardAlerts } from './StewardAlerts';

const h = React.createElement;
const alert = (extra = {}) => ({ id: 'a1', memberUserId: 'm1', memberLabel: 'Rosa Delgado', scenario: 'disciplinary_meeting', alertedAt: SENT, ...extra });
const textOf = (view: Rendered) => view.container.textContent ?? '';
const flush = () => React.act(async () => { for (let round = 0; round < 4; round += 1) await new Promise((done) => { setTimeout(done, 0); }); });
const appBecomes = (next: string) => React.act(() => { port.appState.currentState = next; for (const listener of [...port.appState.listeners]) listener(next); });
const mounted: Rendered[] = [];
async function show(element: React.ReactElement) { const view = await render(element); mounted.push(view); return view; }
function Requests() { return h(StewardAlertsAboveRequests, { state: useStewardAlerts(true) }); }
const button = (view: Rendered, label: string) => [...view.container.querySelectorAll('button,[role=button]')]
  .find((node) => (node.getAttribute('aria-label') ?? node.textContent) === label) as HTMLElement;

beforeEach(() => { port.refresh.mockClear(); port.organizationID = 'org-1'; port.language = 'en'; port.answers = [{ status: 'ready', alerts: [alert()] }]; port.reads = 0; port.pushed = []; port.spoken = []; port.appState.currentState = 'active'; port.hold = null; });
afterEach(async () => { for (const view of mounted.splice(0)) await view.unmount(); });

describe('the strip on the committee member Home', () => {
  it('waits for the signed-in organization before reading on Home', async () => {
    port.organizationID = null;
    port.answers = [{ status: 'failed', alerts: [] }];
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    expect(port.reads).toBe(0);
    expect(port.spoken).toEqual([]);
    port.organizationID = 'org-1';
    port.answers = [{ status: 'ready', alerts: [alert()] }];
    await view.rerender(h(StewardAlertStrip, { active: true }));
    await flush();
    expect(textOf(view)).toContain('Rosa Delgado');
  });

  it('offers a real refresh if the organization never loads', async () => {
    port.organizationID = null;
    vi.useFakeTimers();
    try {
      const view = await show(h(StewardAlertStrip, { active: true }));
      expect(textOf(view)).toBe('Checking for open committee member alerts');
      await React.act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
      await press(button(view, 'Try again'));
      expect(port.refresh).toHaveBeenCalledWith('user-refresh');
      expect(port.reads).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('names the alert, says it aloud once and opens Worker support', async () => {
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    expect(textOf(view)).toContain('Urgent');
    expect(textOf(view)).toContain('Rosa Delgado');
    expect(textOf(view)).toContain('Disciplinary meeting');
    expect(textOf(view)).toMatch(/Alert sent .*Dec 24, 2026/);
    expect(port.spoken).toEqual(['1 open committee member alert']);
    await press(button(view, 'Open alert: Rosa Delgado, Disciplinary meeting'));
    // To that alert, not to the top of Member support.
    expect(port.pushed).toEqual(['/feature/member-support?source=steward-alert-a1']);
    expect(stewardAlertFromSource('steward-alert-a1')).toBe('a1');
    expect(stewardAlertFromSource('onboarding')).toBeUndefined();
  });

  it('with several, says how many and shows the newest only', async () => {
    port.answers = [{ status: 'ready', alerts: [alert(), alert({ id: 'a2', memberLabel: 'Older Alert' })] }];
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    expect(textOf(view)).toContain('2 open committee member alerts. The newest:');
    expect(textOf(view)).not.toContain('Older Alert');
  });

  it('is gone on the way back once the alert was resolved', async () => {
    port.answers = [{ status: 'ready', alerts: [alert()] }, { status: 'ready', alerts: [] }];
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    expect(textOf(view)).toContain('Rosa Delgado');
    React.act(() => { port.focus[0]!(); });
    await flush();
    expect(textOf(view)).toBe('');
  });

  it('shows a new alert when Home refreshes, without leaving the screen', async () => {
    port.answers = [{ status: 'ready', alerts: [] }, { status: 'ready', alerts: [alert()] }];
    const view = await show(h(StewardAlertStrip, { active: true, reload: 'first' }));
    await flush();
    expect(textOf(view)).toBe('');
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 'first' }));
    await flush();
    expect(port.reads).toBe(1);
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 'refreshed' }));
    await flush();
    expect(textOf(view)).toContain('Rosa Delgado');
  });

  it('shows a new alert when the phone is unlocked with Home open, and reads nothing in the background', async () => {
    port.answers = [{ status: 'ready', alerts: [] }, { status: 'ready', alerts: [alert()] }];
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    appBecomes('background');
    await flush();
    expect(port.reads).toBe(1);
    appBecomes('active');
    await flush();
    expect(textOf(view)).toContain('Rosa Delgado');
  });

  it('says that it is checking until the first answer, in both languages', async () => {
    const lines: Array<{ language: 'en' | 'es'; words: string }> = [
      { language: 'en', words: 'Checking for open committee member alerts' }, { language: 'es', words: 'Comprobando si hay alertas al comité abiertas' },
    ];
    for (const { language, words } of lines) {
      port.language = language; port.answers = [{ status: 'ready', alerts: [] }]; port.reads = 0;
      let answer!: () => void;
      port.hold = new Promise((done) => { answer = done; });
      const view = await show(h(StewardAlertStrip, { active: true }));
      await flush();
      expect(textOf(view)).toBe(words);
      const list = await show(h(Requests));
      await flush();
      expect(textOf(list)).toBe(words);
      answer();
      await flush();
      expect(textOf(view)).toBe('');
      expect(textOf(list)).toBe('');
    }
  });

  it('says it again only when a later reading takes long', async () => {
    port.answers = [{ status: 'ready', alerts: [] }];
    const view = await show(h(StewardAlertStrip, { active: true, reload: 1 }));
    await flush();
    vi.useFakeTimers();
    try {
      port.hold = new Promise(() => undefined);
      await view.rerender(h(StewardAlertStrip, { active: true, reload: 2 }));
      expect(textOf(view)).toBe('');
      await React.act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
      expect(textOf(view)).toBe('Checking for open committee member alerts');
    } finally { vi.useRealTimers(); }
  });

  it('keeps a known alert when a later reading fails, and says so', async () => {
    port.answers = [{ status: 'ready', alerts: [alert()] }, { status: 'failed', alerts: [] }];
    const view = await show(h(StewardAlertStrip, { active: true, reload: 1 }));
    await flush();
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 2 }));
    await flush();
    expect(textOf(view)).toContain('Rosa Delgado');
    expect(textOf(view)).toContain('Open committee member alerts could not be loaded.');
    expect(button(view, 'Try again')).toBeTruthy();
  });

  it('says when the alerts could not be loaded, and tries again', async () => {
    port.answers = [{ status: 'failed', alerts: [] }, { status: 'ready', alerts: [alert()] }];
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    expect(textOf(view)).toContain('Open committee member alerts could not be loaded. A worker may be waiting for help.');
    await press(button(view, 'Try again'));
    await flush();
    expect(textOf(view)).toContain('Rosa Delgado');
  });

  // #16076: Home reads again with every check for unread messages.
  it.each(['failed', 'refused'])('leaves a %s answer where it is while Home reads again by itself, and says it once', async (status) => {
    port.answers = [{ status, alerts: [] }];
    const view = await show(h(StewardAlertStrip, { active: true, reload: 1 }));
    await flush();
    const words = textOf(view);
    expect(words).not.toBe('');
    let answer!: () => void;
    port.hold = new Promise((done) => { answer = done; });
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 2 }));
    await flush();
    expect(port.reads).toBe(2);
    expect(textOf(view)).toBe(words);
    answer();
    await flush();
    expect(textOf(view)).toBe(words);
    expect(port.spoken).toHaveLength(1);
  });

  it('says that it is checking, and a new failure again, when the committee member presses Try again', async () => {
    port.answers = [{ status: 'failed', alerts: [] }];
    const view = await show(h(StewardAlertStrip, { active: true }));
    await flush();
    let answer!: () => void;
    port.hold = new Promise((done) => { answer = done; });
    await press(button(view, 'Try again'));
    expect(textOf(view)).toBe('Checking for open committee member alerts');
    answer();
    await flush();
    expect(port.spoken).toHaveLength(2);
  });

  it('reads the alerts when Home starts to refresh, also when that refresh brings nothing', async () => {
    port.answers = [{ status: 'ready', alerts: [] }, { status: 'ready', alerts: [alert()] }];
    const view = await show(h(StewardAlertStrip, { active: true, reload: 1, refreshing: false }));
    await flush();
    expect(textOf(view)).toBe('');
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 1, refreshing: true }));
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 1, refreshing: false }));
    await flush();
    expect(port.reads).toBe(2);
    expect(textOf(view)).toContain('Rosa Delgado');
  });

  it('speaks another worker\'s alert when the number stays the same, and the same alert once', async () => {
    port.answers = [{ status: 'ready', alerts: [alert()] }, { status: 'ready', alerts: [alert()] }, { status: 'ready', alerts: [alert({ id: 'a2', memberLabel: 'Newer worker' })] }];
    const view = await show(h(StewardAlertStrip, { active: true, reload: 1 }));
    await flush();
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 2 }));
    await flush();
    expect(port.spoken).toEqual(['1 open committee member alert']);
    await view.rerender(h(StewardAlertStrip, { active: true, reload: 3 }));
    await flush();
    expect(textOf(view)).toContain('Newer worker');
    expect(port.spoken).toEqual(['1 open committee member alert', '1 open committee member alert']);
  });

  it('reads nothing for another role', async () => {
    const view = await show(h(StewardAlertStrip, { active: false }));
    await flush();
    expect(port.reads).toBe(0);
    expect(textOf(view)).toBe('');
  });
});

describe('Worker requests', () => {
  it('lists every open alert, in Spanish too', async () => {
    port.language = 'es';
    port.answers = [{ status: 'ready', alerts: [alert(), alert({ id: 'a2', scenario: 'unsafe_work' })] }];
    const view = await show(h(Requests));
    await flush();
    expect(textOf(view)).toContain('Alertas abiertas de miembro del comité');
    expect(textOf(view)).toContain('Urgente');
    expect(textOf(view)).toContain('Reunión disciplinaria');
    expect(textOf(view)).toContain('Trabajo inseguro');
    expect(button(view, 'Abrir alerta: Rosa Delgado, Trabajo inseguro')).toBeTruthy();
  });

  it('marks only the request the alert created', async () => {
    const open = [alert()];
    expect(alertForRequest(open, { userId: 'm1', createdAt: SENT })).toBe(open[0]);
    expect(alertForRequest(open, { userId: 'm1', createdAt: '2026-12-20T07:00:00+00:00' })).toBeNull();
    // The server's link: an earlier try of the open alert is marked, a resolved one is not.
    expect(alertForRequest(open, { userId: 'm1', createdAt: '2026-12-20T07:00:00+00:00', alertId: open[0]!.id, alertOpen: true })).toBe(open[0]);
    expect(alertForRequest(open, { userId: 'm1', createdAt: SENT, alertId: open[0]!.id, alertOpen: false })).toBeNull();
    const view = await show(h(RequestAlertMark, { alert: open[0]! }));
    expect(textOf(view)).toContain('From an open committee member alert: Disciplinary meeting');
  });
});

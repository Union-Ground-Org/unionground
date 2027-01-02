// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, View, Text, Pressable, type Rendered } from '../testing/reactNativeStandIn';
import type { ConnectedReminder } from '../lib/connectedWorkflows';

const port = vi.hoisted(() => ({
  language: 'en', list: vi.fn(), update: vi.fn(), history: vi.fn(), push: vi.fn(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ Redirect: () => null, useRouter: () => ({ push: port.push }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: staffCaseTestSession('member-a'), organizationID: 'org-a', authorizedRoles: [], chapterRoles: [], organizationRoles: [], dashboard: { member: { chapterID: 'chapter-a', language: port.language } } }) }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}) }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => ({ listReminders: port.list, updateReminder: port.update }) }));
vi.mock('../../../../src/features/messaging/remindHere.js', () => ({ listChannelHereReminders: port.history }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ children }: PropsWithChildren) => h(View, null, children) }));
vi.mock('../components/ReminderPicker', () => ({ ReminderPicker: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../components/ui', () => ({
  Screen: ({ children }: PropsWithChildren) => h(View, null, children),
  Card: ({ children }: PropsWithChildren) => h(View, { testID: 'reminder-card' }, children),
  ButtonRow: ({ children }: PropsWithChildren) => h(View, null, children),
  Heading: ({ children }: PropsWithChildren) => h(Text, { accessibilityRole: 'header' }, children),
  Body: ({ children }: PropsWithChildren) => h(Text, null, children),
  StateMessage: ({ title, body }: { title: string; body: string }) => h(Text, null, title, body),
  Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) => h(Pressable, { accessibilityLabel: label, onPress, disabled }, h(Text, null, label)),
}));

import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import RemindersRoute from '../../app/reminders';

const reminder = (id: string, fields: Partial<ConnectedReminder> = {}): ConnectedReminder => ({
  id, kind: 'event', sourceId: id, remindAt: '2026-11-19T15:00:00Z', note: '',
  status: 'scheduled', snoozeCount: 0, completedAt: null, createdAt: '', updatedAt: '',
  available: true, sourceState: 'available', href: '/m/events', title: null, ...fields,
});
let screen: Rendered | null = null;
beforeEach(() => {
  vi.clearAllMocks(); port.language = 'en'; port.history.mockResolvedValue([]);
  port.list.mockResolvedValue({ items: [], nextCursor: null });
  port.update.mockResolvedValue({ available: false });
});
afterEach(async () => { await screen?.unmount(); screen = null; vi.unstubAllEnvs(); setPlatform('ios'); });

describe.each(['ios', 'android'] as const)('Reminders context on %s', (os) => {
  it('distinguishes two meeting reminders by their source titles and preserves their notes and actions', async () => {
    setPlatform(os);
    vi.stubEnv('TZ', 'America/New_York');
    port.list.mockResolvedValue({ items: [
      reminder('shift', { title: 'Quillmere shift meeting', note: 'Bring the schedule proposal' }),
      reminder('safety', { title: 'Quillmere safety meeting', note: 'Bring the inspection notes' }),
    ], nextCursor: null });
    screen = await render(h(RemindersRoute));
    const cards = screen.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]');
    expect(cards).toHaveLength(2);
    expect(cards.item(0).textContent).toContain('Quillmere shift meeting');
    expect(cards.item(0).textContent).toContain('Bring the schedule proposal');
    expect(cards.item(1).textContent).toContain('Quillmere safety meeting');
    expect(cards.item(1).textContent).toContain('Bring the inspection notes');
    expect(cards.item(0).textContent).toMatch(/10:00\sAM\u00a0ET/);
    await press(getExposed(cards.item(0), 'Open original'));
    expect(port.update).toHaveBeenCalledWith('shift', 'open', undefined);
  });

  // #12334: with no zone name from Intl, the row names its UTC offset
  // rather than a bare clock.
  it('shows a valid stored reminder time with its UTC offset when Intl cannot name the zone', async () => {
    setPlatform(os);
    vi.stubEnv('TZ', 'America/New_York');
    const real = Intl.DateTimeFormat.prototype.formatToParts;
    const parts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(function unnamed(this: Intl.DateTimeFormat, at) {
      return real.call(this, at).filter((part) => part.type !== 'timeZoneName');
    });
    try {
      port.list.mockResolvedValue({ items: [
        reminder('valid', { remindAt: '2026-11-19 15:00:00.123456+00' }),
        reminder('invalid', { remindAt: 'unreadable' }),
      ], nextCursor: null });
      screen = await render(h(RemindersRoute));
      const cards = screen.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]');
      expect(cards.item(0).textContent).toMatch(/Nov 19, 2026, 10:00\sAM\u00a0GMT-5/);
      expect(cards.item(0).textContent).not.toContain('Time unavailable');
      expect(cards.item(1).textContent).toContain('Time unavailable');
    } finally {
      parts.mockRestore();
    }
  });

  it.each(['en', 'es'])('uses honest %s fallbacks for missing or unavailable metadata while retaining a worker note', async (language) => {
    setPlatform(os); port.language = language;
    port.list.mockResolvedValue({ items: [
      reminder('untitled', { title: '  ' }),
      reminder('removed', { available: false, title: 'Stale source title', note: 'My retained note' }),
    ], nextCursor: null });
    screen = await render(h(RemindersRoute));
    const cards = screen.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]');
    expect(cards.item(0).textContent).toContain(language === 'es' ? 'Recordatorio' : 'Reminder');
    expect(cards.item(1).textContent).toContain(language === 'es' ? 'Origen no disponible' : 'Original unavailable');
    expect(cards.item(1).textContent).toContain('My retained note');
    expect(screen.container.textContent).not.toContain('Stale source title');
  });

  it('keeps channel context, deduplicates owned history and offers only channel management actions', async () => {
    setPlatform(os);
    port.list.mockResolvedValue({ items: [reminder('channel', { kind: 'channel_here', title: 'shift-team', note: 'Channel note' })], nextCursor: null });
    port.history.mockResolvedValue([
      { id: 'channel', mine: true, spaceName: 'shift-team', note: 'Channel note' },
      { id: 'received', mine: false, authorName: 'Alex', spaceName: '#shift-team', note: 'Received note' },
    ]);
    screen = await render(h(RemindersRoute));
    const cards = screen.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]');
    expect(cards).toHaveLength(2);
    expect(screen.container.textContent?.match(/Channel note/g)).toHaveLength(1);
    expect(screen.container.textContent).toContain('Alex · #shift-team');
    expect(screen.container.textContent).toContain('Received note');
    expect(screen.container.textContent).not.toContain('Open original');
    expect(screen.container.textContent).not.toContain('Snooze');
    await press(getExposed(screen.container, 'Complete'));
    expect(port.update).toHaveBeenCalledWith('channel', 'complete', undefined);
  });


  it('shows a valid stored reminder time when Intl cannot name the zone', async () => {
    setPlatform(os);
    vi.stubEnv('TZ', 'America/New_York');
    const parts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockReturnValue([]);
    try {
      port.list.mockResolvedValue({ items: [
        reminder('valid', { remindAt: '2026-11-19 15:00:00.123456+00' }),
        reminder('invalid', { remindAt: 'unreadable' }),
      ], nextCursor: null });
      screen = await render(h(RemindersRoute));
      const cards = screen.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]');
      expect(cards.item(0).textContent).toMatch(/Nov 19, 2026, 10:00\sAM/);
      expect(cards.item(0).textContent).not.toMatch(/Time unavailable| · /);
      expect(cards.item(1).textContent).toContain('Time unavailable');
    } finally {
      parts.mockRestore();
    }
  });
});

it.each<['en' | 'es', string, string]>([
  ['en', 'Checking for channel staff reminders…', 'No active reminders.'],
  ['es', 'Buscando recordatorios para el equipo del canal…', 'No hay recordatorios activos.'],
])('waits for both reminder lists before claiming there are none in %s', async (language, pendingCopy, emptyCopy) => {
  setPlatform('android');
  port.language = language;
  let finish!: (rows: unknown[]) => void;
  port.history.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  screen = await render(h(RemindersRoute));
  expect(screen.container.textContent).toContain(pendingCopy);
  expect(screen.container.textContent).not.toContain(emptyCopy);
  await act(async () => { finish([]); });
  expect(screen.container.textContent).not.toContain(pendingCopy);
  expect(screen.container.textContent).toContain(emptyCopy);
});

it.each([
  ['en', 'More reminders', 'More reminders could not be loaded', 'Retry loading more reminders'],
  ['es', 'Más recordatorios', 'No se pudieron cargar más recordatorios', 'Volver a cargar más recordatorios'],
])('retries the failed reminder cursor without replacing loaded rows (%s)', async (language, more, failed, retry) => {
  port.language = language;
  const first = reminder('first', { title: 'First reminder' });
  port.list.mockReset()
    .mockResolvedValueOnce({ items: [first], nextCursor: 'next-page' })
    .mockRejectedValueOnce(new Error('fixture offline'))
    .mockResolvedValueOnce({ items: [first, reminder('second', { title: 'Second reminder' })], nextCursor: null });

  screen = await render(h(RemindersRoute));
  await press(getExposed(screen.container, more));
  expect(screen.container.textContent).toContain(failed);
  expect(screen.container.textContent).not.toMatch(/Action could not be confirmed|No se pudo confirmar la acción/);
  expect(screen.container.textContent).toContain('First reminder');

  await press(getExposed(screen.container, retry));
  expect(port.list.mock.calls).toEqual([[], ['next-page'], ['next-page']]);
  expect(screen.container.textContent).not.toContain(failed);
  expect(screen.container.textContent?.match(/First reminder/g)).toHaveLength(1);
  expect(screen.container.textContent?.match(/Second reminder/g)).toHaveLength(1);
  expect(port.history).toHaveBeenCalledTimes(1);
});

describe('reminder delivery while the list stays open', () => {
  const now = Date.parse('2026-11-25T12:00:00Z');
  const future = reminder('future', { title: 'Future meeting', remindAt: '2026-11-25T13:00:00Z' });
  const due = reminder('due', { title: 'Meeting due soon', remindAt: '2026-11-25T12:00:01Z' });
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); port.list.mockReset(); });
  afterEach(async () => { await screen?.unmount(); screen = null; port.list.mockReset(); vi.useRealTimers(); });

  it('checks delivery on the already loaded page and preserves its current cursor', async () => {
    let finish!: (page: { items: ConnectedReminder[]; nextCursor: string | null }) => void;
    port.list
      .mockResolvedValueOnce({ items: [future], nextCursor: 'second-page' })
      .mockResolvedValueOnce({ items: [due], nextCursor: 'third-page' })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ items: [reminder('third', { title: 'Third meeting' })], nextCursor: null });
    screen = await render(h(RemindersRoute));
    await press(getExposed(screen.container, 'More reminders'));
    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(port.list.mock.calls).toEqual([[], ['second-page']]);

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.container.textContent).toContain('Time passed, not delivered yet');
    expect(port.list).toHaveBeenLastCalledWith('second-page');
    await act(async () => finish({ items: [{ ...due, status: 'delivered' }], nextCursor: 'different-cursor' }));

    expect(screen.container.textContent).toContain('Delivered. Set for');
    expect(screen.container.textContent).toContain('Future meeting');
    expect(screen.container.textContent).toContain('Meeting due soon');
    await press(getExposed(screen.container, 'More reminders'));
    expect(port.list.mock.calls).toEqual([[], ['second-page'], ['second-page'], ['third-page']]);
    expect(screen.container.textContent).toContain('Third meeting');
  });

  it('waits for the real deadline when the first timer reaches its delay limit', async () => {
    const limit = 2_147_483_647;
    const far = { ...due, remindAt: new Date(now + limit + 1_000).toISOString() };
    port.list
      .mockResolvedValueOnce({ items: [far], nextCursor: null })
      .mockResolvedValueOnce({ items: [{ ...far, status: 'delivered' }], nextCursor: null });
    screen = await render(h(RemindersRoute));

    await act(async () => { await vi.advanceTimersByTimeAsync(limit); });
    expect(port.list).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('Scheduled for');

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(port.list).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('Delivered. Set for');
  });

  it('stops checking an undelivered reminder after the one- and five-minute rechecks', async () => {
    port.list.mockResolvedValue({ items: [due], nextCursor: null });
    screen = await render(h(RemindersRoute));

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(port.list).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(port.list).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(239_999); });
    expect(port.list).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(port.list).toHaveBeenCalledTimes(4);

    await screen.rerender(h(RemindersRoute));
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(port.list).toHaveBeenCalledTimes(4);
    expect(screen.container.textContent).toContain('Time passed, not delivered yet');
  });

  it('keeps a due reminder readable after a failed background check and checks again', async () => {
    port.list
      .mockResolvedValueOnce({ items: [due], nextCursor: null })
      .mockRejectedValueOnce(new Error('fixture offline'))
      .mockResolvedValueOnce({ items: [{ ...due, status: 'delivered' }], nextCursor: null });
    screen = await render(h(RemindersRoute));

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.container.textContent).toContain('Time passed, not delivered yet');
    expect(screen.container.textContent).toContain('Meeting due soon');
    expect(screen.container.textContent).not.toMatch(/could not be loaded|could not be confirmed/);

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.container.textContent).toContain('Delivered. Set for');
    expect(port.list).toHaveBeenCalledTimes(3);
  });
});

// BUG-UNIONGROUND-PHONE-CHANNEL-REMINDERS-AND-QUESTION-QUEUE-FAILED-READ-LOOKS-EMPTY-20261125
// (#9941, carved from #9465): when the channel staff reminders failed to load,
// the "For channel staff" heading and its reminders vanished, as if there were none.
const CHANNEL_FAILURE_CASES: Array<[string, string, string, string]> = [
  ['en', 'For channel staff', 'Channel staff reminders could not be loaded.', 'Try again'],
  ['es', 'Para el equipo del canal', 'No se pudieron cargar los recordatorios del equipo del canal.', 'Reintentar'],
];
describe.each(CHANNEL_FAILURE_CASES)('a failed channel reminder read, in %s', (language, heading, failed, retry) => {
  it('says the channel reminders could not be loaded and loads them on Try again', async () => {
    port.language = language;
    port.history.mockRejectedValueOnce(new Error('fixture offline')).mockResolvedValue([
      { id: 'received', mine: false, authorName: 'Alex', spaceName: 'shift-team', note: 'Received note' },
    ]);
    screen = await render(h(RemindersRoute));
    expect(screen.container.textContent).toContain(heading);
    expect(screen.container.textContent).toContain(failed);
    expect(screen.container.textContent).not.toContain('Received note');
    expect(port.list).toHaveBeenCalledTimes(1);
    await press(getExposed(screen.container, retry));
    expect(port.history).toHaveBeenCalledTimes(2);
    // Only the channel read runs again; the person's own reminders are not re-read.
    expect(port.list).toHaveBeenCalledTimes(1);
    expect(screen.container.textContent).toContain('Received note');
    expect(screen.container.textContent).not.toContain(failed);
  });

  it('keeps the section away when the channel read answers with none', async () => {
    port.language = language;
    screen = await render(h(RemindersRoute));
    expect(screen.container.textContent).not.toContain(heading);
    expect(screen.container.textContent).not.toContain(failed);
  });
});

// UX-UNIONGROUND-REMINDER-LISTS-HIDE-DELIVERY-AND-DUE-STATE-20261125 (iPhone walk row R29):
// the list showed only each reminder's time, so a delivered one and one whose
// time passed without delivery read as still to come. The state now leads the
// same text element as the time. A personal row has no delivery time, so a
// delivered one names its time as the time it was set for.
const STATE_NOW = Date.parse('2026-11-25T12:00:00Z');
const STATE_CASES: Array<[string, string, string, string, string]> = [
  ['en', 'Delivered', 'Set for', 'Time passed, not delivered yet', 'Scheduled'],
  ['es', 'Entregado', 'Programado para', 'Ya pasó la hora, aún no entregado', 'Programado'],
];
const lineOf = (card: HTMLElement, pattern: RegExp) => [...card.querySelectorAll<HTMLElement>('*')]
  .filter((node) => node.children.length === 0 && pattern.test(node.textContent ?? ''));
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const STATE_PLATFORMS: Array<'ios' | 'android'> = ['ios', 'android'];
describe.each(STATE_PLATFORMS)('Reminder state on %s', (os) => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(STATE_NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(STATE_CASES)('in %s, says delivered (set for its time), time passed without delivery, or scheduled on the time line', async (language, delivered, setFor, due, scheduled) => {
    setPlatform(os); port.language = language;
    vi.stubEnv('TZ', 'America/New_York');
    port.list.mockResolvedValue({ items: [
      reminder('delivered', { status: 'delivered', remindAt: '2026-11-19T15:00:00Z', title: 'Delivered one' }),
      reminder('due', { status: 'scheduled', remindAt: '2026-11-25 11:00:00.123456+00', title: 'Passed one' }),
      reminder('future', { status: 'scheduled', remindAt: '2026-11-25T13:00:00Z', title: 'Future one' }),
      reminder('channel-due', { kind: 'channel_here', status: 'scheduled', remindAt: '2026-11-19T15:00:00Z', title: 'shift-team', note: 'Channel note' }),
    ], nextCursor: null });
    port.history.mockResolvedValue([
      { id: 'received', mine: false, authorName: 'Alex', spaceName: 'shift-team', note: 'Received note', deliveredAt: '2026-11-19T15:00:00Z' },
    ]);
    screen = await render(h(RemindersRoute));
    const cards = [...screen.container.querySelectorAll<HTMLElement>('[data-testid="reminder-card"]')];
    const card = (text: string) => cards.find((node) => node.textContent?.includes(text)) as HTMLElement;
    // One text element holds the state, then the time with its zone.
    expect(lineOf(card('Delivered one'), new RegExp(`^${escaped(delivered)}\\. ${escaped(setFor)} .*2026.*\u00a0ET$`))).toHaveLength(1);
    expect(lineOf(card('Passed one'), new RegExp(`^${escaped(due)}\\. .*2026.*\u00a0ET$`))).toHaveLength(1);
    expect(lineOf(card('Future one'), new RegExp(`^${escaped(scheduled)} (?:for|para) .*2026.*\u00a0ET$`))).toHaveLength(1);
    expect(card('Future one').textContent).not.toContain(due);
    expect(card('Future one').textContent).not.toContain(delivered);
    expect(lineOf(card('Channel note'), new RegExp(`^${escaped(due)}\\. `))).toHaveLength(1);
    // A channel reminder received from someone else carries its true delivery time.
    expect(lineOf(card('Received note'), new RegExp(`^${escaped(delivered)}\\. [^]*2026.*\u00a0ET$`))).toHaveLength(1);
    expect(card('Received note').textContent).not.toContain(setFor);
  });

  it('adds no state to a status the open list does not hold, or to an unreadable time', async () => {
    setPlatform(os);
    port.list.mockResolvedValue({ items: [
      reminder('done', { status: 'completed', title: 'Done one' }),
      reminder('unreadable', { status: 'scheduled', remindAt: 'unreadable', title: 'Unreadable one' }),
    ], nextCursor: null });
    screen = await render(h(RemindersRoute));
    const text = screen.container.textContent ?? '';
    expect(text).not.toMatch(/Delivered|Time passed|Scheduled/);
    expect(text).toContain('Time unavailable');
  });
});


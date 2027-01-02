// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { weeklyCheckInCopy } from '../../../../src/features/pulse/weeklyCheckIn.js';
import { WeeklyCheckInHost } from '../components/WeeklyCheckInHost';
import { plusChoiceHandler, type PlusTab } from '../lib/plusChooser';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { usePlusChooser } from './usePlusChooser';
import { resetWeeklyCheckIn } from './weeklyCheckInAccess';
import { WeeklyCheckInWeeks } from './WeeklyCheckInWeeks';

// #13762 area 7: Check in on Pulse's + and the closed weeks on Pulse, over the
// real chooser, host, sheet and transport; only the database's answers and the
// device are supplied.
const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(),
  push: vi.fn(), current: true, active: new Set<(state: string) => void>(),
}));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return {
    ...rn,
    AppState: { currentState: 'active', addEventListener: (_event: string, listener: (state: string) => void) => {
      port.active.add(listener);
      return { remove: () => { port.active.delete(listener); } };
    } },
  };
});
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: vi.fn(), push: port.push }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../components/ui', async () => ({ ...(await import('../testing/uiStandIn')), useOutcomeAnnouncement: () => undefined }));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ children, onClose, open, title }: { children: ReactNode; onClose: () => void; open: boolean; title: string }) =>
    open ? h('section', { role: 'dialog' }, h('h2', null, title), children, h('button', { onClick: onClose }, 'Close')) : null,
}));
vi.mock('./appFeedbackSession', () => ({ appFeedbackLogin: (session: { login?: string } | null) => session?.login ?? null }));
// Stable per person, as the real hooks memoize them.
vi.mock('../lib/useBusinessWriter', () => {
  const client = async () => ({ rpc: port.rpc });
  const writers = new Map<string | null, unknown>();
  const login = { current: () => port.current, client };
  return {
    useBusinessWriter: () => {
      const userId = (port.app.session as { user?: { id?: string } } | null)?.user?.id ?? null;
      if (!writers.has(userId)) writers.set(userId, { userId, client });
      return writers.get(userId);
    },
    useLoginBoundWriter: () => login,
  };
});

const PERIOD = '11111111-1111-4111-8111-111111111111';
const PAST = '22222222-2222-4222-8222-222222222222';
const revision = (n: number) => `33333333-3333-4333-8333-33333333333${n}`;
type Answer = Record<string, unknown>;
const week = (answer: Answer = { kind: 'empty', revision: PERIOD }) => ({
  period: PERIOD, chapter: 'north', monday: '2026-12-21', closes: new Date(Date.now() + 86_400_000).toISOString(), minimum: 40, answer,
});
const on = (checkIn: unknown, weeks: unknown[] = []) => ({ released: true, checkIn, weeks });
const shown = { monday: '2026-12-14', figures: [5, 10, 15, 20, 0, 10, 40, 30], own: null };
const hidden = { monday: '2026-12-07', figures: null, own: null };
const member = {
  mode: 'authenticated', session: { user: { id: 'a' }, login: 'login-1' }, memberLanguage: 'en',
  sampleHat: null, storeDemo: false, sessionRestricted: false, locked: false, privacyCovered: false,
  dashboard: { member: { id: 'a', chapterID: 'north' } }, organizationID: 'org',
  chapterMemberships: [{ chapterID: 'north', selected: true, organizationID: 'org' }],
  chosenStaffRole: null, authorizedRoles: [], chapterRoles: [], organizationRoles: [],
};
let reads: unknown[] = [];
let saves: unknown[] = [];
const reply = (value: unknown) => {
  if (value instanceof Error) return Promise.reject(value);
  const refused = value !== null && typeof value === 'object' && 'error' in value ? value.error : null;
  return Promise.resolve(refused ? { data: null, error: refused } : { data: value, error: null });
};

function Host({ tab = 'campaign', enabled = true, attempt = 0 }: { tab?: PlusTab; enabled?: boolean; attempt?: number }) {
  const { choices, choose } = usePlusChooser(tab);
  return h('main', null,
    choices.map((choice) => h('button', { key: choice.key, onClick: () => choose(choice.key) }, choice.label)),
    h(WeeklyCheckInHost, { enabled, tab }), h(WeeklyCheckInWeeks, { attempt }));
}
let screen: Rendered;
const names = () => exposedNames(screen.container);
const control = (label: string | RegExp) => getExposed(screen.container, label);
const settle = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
async function show(props: Parameters<typeof Host>[0] = {}) {
  screen = await render(h(Host, props));
  await settle();
}
async function tap(...labels: string[]) {
  for (const label of labels) { await press(control(label)); await settle(); }
}
const calls = (name: string) => port.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
/** The other + choices ask their own questions (Reminder reads the group's clock), so only the check-in's own calls count. */
const checkInCalls = () => port.rpc.mock.calls.filter(([called]) => String(called).endsWith('_weekly_checkin'));

beforeEach(async () => {
  await import('./WeeklyCheckInSheet');
  await import('./WeeklyCheckInOwner');
  port.app = member;
  port.current = true;
  port.push.mockReset();
  reads = [on(week())];
  saves = [];
  port.rpc.mockReset().mockImplementation((name) => name === 'get_weekly_checkin' ? reply(reads.length > 1 ? reads.shift() : reads[0])
    : name === 'save_weekly_checkin' ? reply(saves.shift()) : reply(null));
});
afterEach(async () => { await screen?.unmount(); resetWeeklyCheckIn(); setPlatform('ios'); });

describe.each([['ios', 'en'], ['android', 'es']] as const)('Check in from Pulse’s + on %s in %s', (os, language) => {
  const t = weeklyCheckInCopy[language];
  it('is Pulse’s first choice, opens the sheet, and sends the reviewed answers once', async () => {
    setPlatform(os);
    port.app = { ...member, memberLanguage: language };
    reads = [on(week()), on(week({ kind: 'answered', revision: revision(1), workload: 'heavier', safety: 'skip' }))];
    saves = [{ status: 'confirmed', revision: revision(1) }];
    await show();
    expect(calls('get_weekly_checkin')).toEqual([{ p_hat: 'member' }]);
    expect(names()[0]).toBe(t.open);
    await tap(t.open);
    const sheet = () => screen.container.querySelector('[role="dialog"]')?.textContent ?? '';
    for (const line of [t.title, t.privacy, t.shared.replace('{count}', '40'), t.limit, t.warning]) expect(sheet()).toContain(line);
    await tap(t.heavier, t.skip, t.review);
    expect(calls('save_weekly_checkin')).toEqual([]);
    await tap(t.send);
    expect(calls('save_weekly_checkin')).toEqual([{ p_period: PERIOD, p_operation: 'send', p_expected: PERIOD, p_workload: 'heavier', p_safety: 'skip' }]);
    expect(sheet()).toContain(t.answered);
    // Closing asks again, and the next visit starts from the saved response.
    await tap('Close');
    expect(calls('get_weekly_checkin')).toHaveLength(2);
    await tap(t.open);
    expect(sheet()).toContain(t.answered);
    expect(calls('save_weekly_checkin')).toHaveLength(1);
  });

  it('shows the closed weeks one at a time, with Hidden and one reason where there are no figures', async () => {
    setPlatform(os);
    port.app = { ...member, memberLanguage: language };
    reads = [on(null, [shown, hidden])];
    await show();
    expect(names()).not.toContain(t.open);
    const text = () => screen.container.textContent ?? '';
    expect(names()).toEqual(expect.arrayContaining([`${t.sumLighter}: 5`, `${t.sumDidNotAnswer}: 40`, `${t.sumAnswered}: 30`]));
    expect(text()).toContain(t.rounded);
    await tap(t.older);
    expect(text()).toContain(t.hiddenReason);
    expect(text()).not.toContain(t.sumLighter);
    await tap(t.newer);
    expect(text()).toContain(t.sumLighter);
  });
});

it('offers nothing off Pulse, on a pushed screen, or under a staff hat, which still sees the closed weeks', async () => {
  for (const tab of ['home', 'home', 'work'] as const) {
    await show({ tab });
    expect(names()).not.toContain('Check in');
    expect(plusChoiceHandler('checkin')).toBeNull();
    await screen.unmount();
  }
  expect(checkInCalls()).toEqual([]);
  await show({ enabled: false });
  expect(checkInCalls()).toEqual([]);
  await screen.unmount();
  for (const [role, hat] of [['steward', 'steward'], ['coordinator', 'coordinator'], ['vp', 'vp']] as const) {
    port.rpc.mockClear();
    port.app = { ...member, authorizedRoles: [role], chapterRoles: [role], chosenStaffRole: role };
    reads = [on(null, [shown])];
    await show();
    expect(calls('get_weekly_checkin')).toEqual([{ p_hat: hat }]);
    expect(names()).not.toContain('Check in');
    expect(screen.container.textContent).toContain('Weekly check-in summary');
    await screen.unmount();
  }
});

it.each([
  ['held or off', { released: false, checkIn: null, weeks: [] }],
  ['missing from the database', { error: { code: 'PGRST202', message: 'missing' } }],
  ['missing from the database (42883)', { error: { code: '42883', message: 'missing' } }],
  ['unreachable', new Error('offline')],
  ['unreadable', { released: true, checkIn: { period: 'x' }, weeks: [] }],
])('shows nothing while the check-in is %s', async (_label, answer) => {
  reads = [answer];
  await show();
  expect(calls('get_weekly_checkin')).toHaveLength(1);
  expect(names()).not.toContain('Check in');
  expect(screen.container.textContent).not.toContain('Weekly check-in');
});

it('asks nothing for the shared demo, a restricted, locked, covered or signed-out session, or no campaign', async () => {
  for (const change of [{ sampleHat: 'member' }, { storeDemo: true }, { sessionRestricted: true }, { locked: true }, { privacyCovered: true }, { signOutBusy: true },
    { assuranceUnavailable: true }, { mode: 'mfaRequired' }, { session: null }, { organizationID: null }, { dashboard: null }, { dashboard: { member: { id: 'a', chapterID: null } } },
    { dashboard: { member: { id: 'b', chapterID: 'north' } } }, { chapterMemberships: [{ chapterID: 'south', selected: true, organizationID: 'org' }] }]) {
    port.app = { ...member, ...change };
    await show();
    expect(names()).not.toContain('Check in');
    await screen.unmount();
  }
  expect(checkInCalls()).toEqual([]);
});

it('drops the sheet and the answers when the person, sign-in, campaign or role changes, or the phone is covered', async () => {
  for (const change of [{ session: { user: { id: 'b' }, login: 'login-1' }, dashboard: { member: { id: 'b', chapterID: 'north' } } }, { session: { user: { id: 'a' }, login: 'login-2' } },
    { dashboard: { member: { id: 'a', chapterID: 'south' } }, chapterMemberships: [{ chapterID: 'south', selected: true, organizationID: 'org' }] },
    { authorizedRoles: ['steward'], chosenStaffRole: 'steward' }, { privacyCovered: true }]) {
    port.app = member;
    reads = [on(week()), new Error('offline')];
    await show();
    await tap('Check in', 'Heavier', 'No');
    port.app = { ...member, ...change };
    await screen.rerender(h(Host, {}));
    await settle();
    expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
    expect(names()).not.toContain('Check in');
    await screen.unmount();
  }
  expect(calls('save_weekly_checkin')).toEqual([]);
});

it('stays closed on return to Pulse, and opens on the answers the server has now', async () => {
  reads = [on(week()), on(week({ kind: 'answered', revision: revision(1), workload: 'heavier', safety: 'skip' }))];
  await show();
  await tap('Check in');
  const dialog = () => screen.container.querySelector('[role="dialog"]');
  expect(dialog()).not.toBeNull();
  // A notification opens another screen over Pulse.
  await screen.rerender(h(Host, { enabled: false }));
  await settle();
  expect(dialog()).toBeNull();
  await screen.rerender(h(Host, {}));
  await settle();
  expect(dialog()).toBeNull();
  await tap('Check in');
  expect(dialog()?.textContent).toContain('Your response this week');
});

it('never sends for a sign-in that has ended, and says the check-in is unavailable', async () => {
  await show();
  await tap('Check in', 'Same', 'Yes', 'Review');
  port.current = false;
  await tap('Send');
  expect(calls('save_weekly_checkin')).toEqual([]);
  expect(screen.container.textContent).toContain('This week’s check-in is unavailable.');
});

it('asks the server after a lost answer, and never reports a refused or unreadable save as saved', async () => {
  saves = [new Error('network'), { status: 'odd' }, { error: { code: '42501', message: 'unavailable' } }];
  await show();
  await tap('Check in', 'Same', 'No', 'Review', 'Send');
  expect(screen.container.textContent).toContain('We couldn’t confirm the change.');
  await tap('Check response', 'Send again');
  expect(screen.container.textContent).toContain('We couldn’t confirm the change.');
  await tap('Check response', 'Send again');
  expect(screen.container.textContent).toContain('This week’s check-in is unavailable.');
  expect(screen.container.textContent).not.toContain('Your response this week');
  expect(calls('save_weekly_checkin')).toHaveLength(3);
});

it('reads again on return to the app and on Pulse’s refresh, and says so when a later read fails', async () => {
  reads = [on(week(), [shown]), on(week(), [shown]), new Error('offline'), on(week(), [shown])];
  await show();
  await act(async () => { for (const listener of port.active) listener('active'); });
  await settle();
  expect(calls('get_weekly_checkin')).toHaveLength(2);
  await screen.rerender(h(Host, { attempt: 1 }));
  await settle();
  expect(calls('get_weekly_checkin')).toHaveLength(3);
  expect(screen.container.textContent).toContain('We couldn’t load the weekly check-in.');
  expect(names()).not.toContain('Check in');
  await tap('Try again');
  expect(names()).toContain('Check in');
  expect(screen.container.textContent).toContain('Answered');
});

it('opens Be heard from the help line with nothing sent', async () => {
  await show();
  await tap('Check in', 'Get help separately in Be heard');
  expect(port.push).toHaveBeenCalledExactlyOnceWith('/feature/voice');
  expect(screen.container.querySelector('[role="dialog"]')).toBeNull();
  expect(calls('save_weekly_checkin')).toEqual([]);
});

it('deletes the worker’s own answers for a closed week only after a confirmation', async () => {
  const own = { period: PAST, revision: revision(7), workload: 'heavier', safety: 'no' };
  reads = [on(null, [{ ...shown, own }]), on(null, [{ ...shown, own }]), on(null, [shown])];
  saves = [new Error('network'), { status: 'confirmed', revision: revision(8) }];
  await show();
  expect(screen.container.textContent).toContain('Workload: Heavier');
  await tap('Delete my answers', 'Cancel');
  expect(calls('save_weekly_checkin')).toEqual([]);
  await tap('Delete my answers', 'Delete');
  expect(screen.container.textContent).toContain('We couldn’t confirm your answers were deleted.');
  await tap('Delete my answers', 'Delete');
  expect(screen.container.textContent).toContain('Your answers for that week were deleted.');
  expect(screen.container.textContent).not.toContain('Workload: Heavier');
  expect(calls('save_weekly_checkin')[1]).toEqual({ p_period: PAST, p_operation: 'delete', p_expected: revision(7), p_workload: null, p_safety: null });
});

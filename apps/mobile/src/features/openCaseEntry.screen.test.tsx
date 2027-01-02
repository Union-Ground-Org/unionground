// @vitest-environment jsdom
// #15869: a member opens a case from + on every tab and from My work's Cases.
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memberCaseFilingScope, OPEN_CASE_LINK } from '../lib/memberCaseFilingAccess';
import { PLUS_CHOICE_ORDER, type PlusTab } from '../lib/plusChooser';
import { useTabStrip } from '../lib/tabBarAction';
import type { MyWorkKindsRead } from '../services/myWorkKinds';
import type { MyWorkTask } from '../services/myWorkTasks';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { usePlusChooser } from './usePlusChooser';
import WorkScreen from './WorkScreen';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  navigate: vi.fn(), push: vi.fn(),
  load: vi.fn<() => Promise<MyWorkTask[]>>(),
  kinds: vi.fn<() => Promise<MyWorkKindsRead>>(),
  readDisplay: vi.fn<() => Promise<string | null>>(),
  route: {} as { view?: string },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: () => null }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ navigate: port.navigate, push: port.push, setParams: vi.fn() }),
  useIsFocused: () => true,
  useLocalSearchParams: () => port.route,
}));
vi.mock('expo-secure-store', () => ({ getItemAsync: port.readDisplay }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../components/DateField', () => ({ DateField: () => null }));
vi.mock('../components/StaffQuickCapture', () => ({ StaffQuickCapture: () => null }));
vi.mock('../components/StaffRolePicker', () => ({ StaffRolePicker: () => null }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({ subscribe: () => () => {}, getVersion: () => 0 }) }));
vi.mock('../lib/chrome', () => ({ useNativeTabContentInset: () => 0 }));
vi.mock('../services/memberSwitches', () => ({ useMemberSwitchRead: () => null, useMemberChapterLabel: () => undefined }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeOrgStartGuide: () => null }));
vi.mock('./guideLayers/StaffGuides', () => ({ NativeStaffGuides: () => null }));
vi.mock('./mi1/neuroMapSwitch', () => ({ NEURO_MAP_SWITCH_KEY: 'neuro' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({}), captureSessionWriter: () => ({}) }));
vi.mock('../services/myWorkKinds', () => ({ loadMyWorkKinds: port.kinds }));
vi.mock('../services/myWorkTasks', async (original) => ({
  ...(await original() as typeof import('../services/myWorkTasks')), loadMyWorkTasks: port.load,
}));

const SENTENCE = 'Say what happened, and check who can see it before you send it.';
const NONE: MyWorkKindsRead = { forms: [], templates: [], reminders: [], personalReminders: [], ballots: [], appointments: [] };
const memberCase = {
  id: 'case-1', reference: 'GR-2026-41960', title: 'Overtime denied, night shift', status: 'active',
  caseType: 'Pay', step: 'Step 2', updatedAt: '2026-12-01T14:00:00Z', deadline: '2026-12-11', ulpDeadline: null,
};
const task: MyWorkTask = {
  id: 'task-1', title: 'Call Luis about overtime', status: 'to_do', priority: 'high', workstream: 'Night shift',
  dueDate: '2026-12-11', doneAt: null, updatedAt: '2026-12-01T14:00:00Z',
};
const here = { chapterID: 'chapter-a', organizationID: 'org-a', selected: true };
const person = (over: Record<string, unknown> = {}) => ({
  mode: 'authenticated', memberLanguage: 'en', session: { user: { id: 'member-a' } }, organizationID: 'org-a',
  confirmedMembershipScope: [here], chapterMemberships: [here], authorizedRoles: [], chapterRoles: [], organizationRoles: [], staffRoleChoices: [],
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [] as unknown[] },
  chosenStaffRole: null, sampleHat: null, regionalFormats: null, refresh: vi.fn(),
  privacyCovered: false, locked: false, assuranceUnavailable: false, sessionRestricted: false, sessionRestrictionPending: false, ...over,
});
const withCases = (over: Record<string, unknown> = {}) => person({
  dashboard: { member: { id: 'member-a', chapterID: 'chapter-a', language: 'en' }, cases: [memberCase] }, ...over,
});
const steward = { authorizedRoles: ['steward'], chapterRoles: ['steward'] };

let screen: Rendered | null = null;
beforeEach(() => {
  port.app = person();
  port.route = {};
  port.readDisplay.mockResolvedValue(null);
  port.kinds.mockResolvedValue(NONE);
  port.load.mockResolvedValue([]);
});
afterEach(async () => { await screen?.unmount(); screen = null; vi.clearAllMocks(); });

function Chooser({ tab }: { tab: PlusTab }) {
  const { choices, choose } = usePlusChooser(tab);
  return choices.map((choice) => h('button', { key: choice.key, onClick: () => choose(choice.key) }, choice.label));
}
const Strip = () => useTabStrip('work');
const chooser = async (tab: PlusTab) => { screen = await render(h(Chooser, { tab })); return screen.container; };
async function work() {
  screen = await render(h('div', null, h(WorkScreen), h(Strip)));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return screen.container;
}
// The desks below have a Cases heading of their own.
const filters = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-testid="my-work-kinds"]') ?? container;
const card = () => screen?.container.textContent.includes(SENTENCE);

describe('Open an issue under +', () => {
  it.each(['home', 'work', 'campaign'] as const)('is offered to a worker on %s and opens the form on My issues', async (tab) => {
    const container = await chooser(tab);
    await press(getExposed(container, 'Open an issue'));
    expect(port.navigate.mock.calls).toEqual([[OPEN_CASE_LINK]]);
  });

  it('says to a person in a staff hat that it is their own issue, in English and Spanish', async () => {
    port.app = person(steward);
    expect(exposedNames(await chooser('home'))).toContain('Open your own issue');
    await screen?.unmount();
    port.app = person({ ...steward, memberLanguage: 'es' });
    expect(exposedNames(await chooser('home'))).toContain('Abrir tu propio asunto');
  });

  it('says so too before a person with several staff roles has chosen one', async () => {
    port.app = person({ authorizedRoles: ['steward', 'coordinator'], chapterRoles: ['steward', 'coordinator'], staffRoleChoices: ['steward', 'coordinator'] });
    expect(exposedNames(await chooser('home'))).toContain('Open your own issue');
    await screen?.unmount();
    await work();
    expect(card()).toBe(false);
  });

  const refusals: [string, Record<string, unknown>][] = [
    ['no confirmed campaign', { confirmedMembershipScope: [] }],
    ['an organization-only membership', { confirmedMembershipScope: [{ ...here, chapterID: null }] }],
    ['two campaigns at once', { confirmedMembershipScope: [here, { ...here, chapterID: 'chapter-b' }] }],
    ['a campaign of another organization', { confirmedMembershipScope: [{ ...here, organizationID: 'org-b' }] }],
    ['another person’s workspace', { dashboard: { member: { id: 'member-b', chapterID: 'chapter-a' }, cases: [] } }],
    ['no workspace yet', { dashboard: null }],
    ['a signed-out phone', { mode: 'signedOut' }],
    ['the app lock', { locked: true }],
    ['the privacy cover', { privacyCovered: true }],
    ['a restricted session', { sessionRestricted: true }],
    ['a session still being checked', { sessionRestrictionPending: true }],
    ['an unread sign-in level', { assuranceUnavailable: true }],
  ];
  it.each(refusals)('is not offered with %s', async (_why, over) => {
    port.app = person(over);
    expect(memberCaseFilingScope(port.app as never)).toBeNull();
    expect(exposedNames(await chooser('work'))).not.toContain('Open an issue');
  });

  it('never takes the place of a screen’s usual add', () => {
    expect(PLUS_CHOICE_ORDER.indexOf('case')).toBe(PLUS_CHOICE_ORDER.indexOf('message') - 1);
  });
});

describe('Open an issue on My work', () => {
  it('stands under a worker’s empty list with its sentence', async () => {
    const container = await work();
    expect(container.textContent).toContain('Nothing to do');
    expect(card()).toBe(true);
    await press(getExposed(container, 'Open an issue'));
    expect(port.navigate.mock.calls).toEqual([[OPEN_CASE_LINK]]);
  });

  it('stands under a list that holds only issues, which has no Issues filter', async () => {
    port.app = withCases();
    const container = await work();
    // Below the list, so its arrival moves no row.
    expect(container.textContent.indexOf('Overtime denied, night shift')).toBeLessThan(container.textContent.indexOf(SENTENCE));
    expect(card()).toBe(true);
  });

  it('moves under the Issues filter once there is one, in the list and on the board', async () => {
    port.app = withCases();
    port.load.mockResolvedValue([task]);
    const container = await work();
    expect(card()).toBe(false);
    await press(getExposed(container, 'Issues'));
    expect(card()).toBe(true);
    expect(container.textContent.indexOf(SENTENCE)).toBeLessThan(container.textContent.indexOf('Overtime denied, night shift'));
    await press(getExposed(container, 'Tasks'));
    expect(card()).toBe(false);
    await screen?.unmount();
    port.route = { view: 'board' };
    await press(getExposed(await work(), 'Issues'));
    expect(card()).toBe(true);
  });

  it('waits for the first reads, so it never comes and goes over a list that gains a Issues filter', async () => {
    port.app = withCases();
    let land: (tasks: MyWorkTask[]) => void = () => {};
    port.load.mockReturnValue(new Promise((resolve) => { land = resolve; }));
    const container = await work();
    expect(container.textContent).toContain('Overtime denied, night shift');
    expect(card()).toBe(false);
    await act(async () => { land([task]); });
    expect(card()).toBe(false);
    expect(exposedNames(filters(container))).toContain('Issues');
    // A later refresh keeps the settled page, so the card stays where it is.
    await screen?.unmount();
    port.load.mockResolvedValue([]);
    await work();
    expect(card()).toBe(true);
    port.load.mockReturnValue(new Promise(() => {}));
    port.app = withCases();
    await screen?.rerender(h('div', null, h(WorkScreen), h(Strip)));
    expect(card()).toBe(true);
  });

  it('keeps a staff hat’s own list to the Issues filter', async () => {
    port.app = person(steward);
    await work();
    expect(card()).toBe(false);
    await screen?.unmount();
    port.app = withCases(steward);
    port.load.mockResolvedValue([task]);
    const container = await work();
    expect(card()).toBe(false);
    await press(getExposed(filters(container), 'Issues'));
    expect(getExposed(container, 'Open your own issue')).toBeTruthy();
  });

  it('is absent for a worker with no confirmed campaign', async () => {
    port.app = person({ confirmedMembershipScope: [] });
    await work();
    expect(card()).toBe(false);
  });

  it('reads in Spanish', async () => {
    port.app = person({ memberLanguage: 'es' });
    const container = await work();
    expect(container.textContent).toContain('Cuenta qué pasó y revisa quién puede verlo antes de enviarlo.');
    expect(getExposed(container, 'Abrir un asunto')).toBeTruthy();
  });
});

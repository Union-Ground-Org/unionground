// @vitest-environment jsdom
import { act, createContext, createElement as h, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlusChooser } from './usePlusChooser';
import type { PlusTab } from '../lib/plusChooser';
import type { useApp } from '../state/AppProvider';
import { staffCaseTestSession } from '../testing/staffCaseFixtures';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

type App = ReturnType<typeof useApp>;
type ChooserApp = Pick<App, 'mode' | 'sessionRestricted' | 'locked' | 'privacyCovered' | 'sampleHat'
  | 'chosenStaffRole' | 'authorizedRoles' | 'chapterRoles' | 'organizationRoles' | 'organizationID'> & {
  session: { user: { id: string } } | null;
  dashboard: { member: { chapterID: string | null } } | null;
  chapterMemberships: Pick<App['chapterMemberships'][number], 'chapterID' | 'organizationID' | 'selected'>[];
  memberLanguage: 'en' | 'es';
  refresh: () => Promise<void>;
};

const eventsPort = vi.hoisted(() => ({
  loadEvents: vi.fn<() => Promise<unknown[]>>(),
}));

const memberApp: ChooserApp = {
  mode: 'authenticated',
  session: staffCaseTestSession('member-a'),
  sessionRestricted: false,
  locked: false,
  privacyCovered: false,
  dashboard: { member: { chapterID: 'chapter-a' } },
  sampleHat: null,
  chosenStaffRole: null,
  authorizedRoles: [],
  chapterRoles: [],
  organizationRoles: [],
  organizationID: 'org-a',
  chapterMemberships: [{ organizationID: 'org-a', chapterID: 'chapter-a', selected: true }],
  memberLanguage: 'en',
  refresh: async () => undefined,
};

const stewardApp: ChooserApp = { ...memberApp, authorizedRoles: ['steward'], chapterRoles: ['steward'] };
const coordinatorApp: ChooserApp = { ...memberApp, authorizedRoles: ['coordinator'], chapterRoles: ['coordinator'] };
const ambiguousStaffApp: ChooserApp = { ...memberApp, authorizedRoles: ['steward', 'coordinator'], chapterRoles: ['steward', 'coordinator'] };
const AppContext = createContext<ChooserApp>(memberApp);

const stableWriter = { isCurrent: async () => true, check: async () => 'current', client: async () => ({}) };
const stableRequests = { capture: () => ({ isCurrent: () => true }) };

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({
  useRouter: () => ({ navigate: vi.fn() }),
  usePathname: () => '/home',
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => useContext(AppContext) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../services/supabase', () => ({}));
type UseBusinessWriterModule = typeof import('../lib/useBusinessWriter');
vi.mock('../lib/useBusinessWriter', async (original) => ({
  ...await original<UseBusinessWriterModule>(),
  useBusinessWriter: () => stableWriter,
  useBusinessRequests: () => stableRequests,
}));
vi.mock('../services/haptics', () => ({ haptics: { select: () => Promise.resolve(), success: () => Promise.resolve() } }));
vi.mock('../services/livedIn', () => ({
  loadMobileEventsHistory: () => eventsPort.loadEvents(),
}));
vi.mock('../components/ui', async () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, title, children, onClose, testID }: { open: boolean; title: string; children?: React.ReactNode; onClose: () => void; testID?: string }) => (
    open ? h('section', { 'data-testid': testID ?? 'sheet' }, h('h2', null, title), h('button', { onClick: onClose }, 'Close'), children) : null
  ),
}));
vi.mock('./ScheduleMeetingCard', () => ({
  ScheduleMeetingCard: ({ startOpen, embedded, freshAccess, accessRetired, onDismiss, onScheduled }: {
    startOpen?: boolean; embedded?: boolean; freshAccess?: boolean; accessRetired?: boolean;
    onDismiss?: () => void; onScheduled?: () => Promise<boolean>;
  }) => (
    h('div', {
      'data-start-open': String(Boolean(startOpen)),
      'data-embedded': String(Boolean(embedded)),
      'data-fresh-access': String(Boolean(freshAccess)),
      'data-access-retired': String(Boolean(accessRetired)),
    },
      h('span', null, 'ScheduleMeetingForm'),
      onDismiss ? h('button', { onClick: onDismiss }, 'Cancel') : null,
      onScheduled ? h('button', { onClick: () => { void onScheduled(); } }, 'TriggerRefresh') : null)
  ),
}));

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function Probe({ tab }: { tab: PlusTab }) {
  const { choices, choose } = usePlusChooser(tab);
  return h('div', { id: 'choices' },
    choices.map((choice) => h('button', { key: choice.key, onClick: () => choose(choice.key) }, choice.label)));
}

describe('#13762 Area 4 — Meeting choice in + chooser', () => {
  let screen: Rendered | undefined;

  beforeEach(() => {
    setPlatform('android');
    Platform.Version = 36;
    eventsPort.loadEvents.mockReset().mockResolvedValue([]);
  });

  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
  });

  it('offers Meeting only for a single active eligible staff hat with confirmed user, org, and campaign selection', async () => {
    screen = await render(h(AppContext.Provider, { value: memberApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    await screen.rerender(h(AppContext.Provider, { value: stewardApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).toContain('Meeting');

    await screen.rerender(h(AppContext.Provider, { value: coordinatorApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).toEqual(['Task', 'Meeting', 'Log a call', 'Ask the Guide']);

    // Steward + coordinator with no pick stays Member -> no Meeting
    await screen.rerender(h(AppContext.Provider, { value: ambiguousStaffApp }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    // Coordinator with no selected membership -> no Meeting
    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, chapterMemberships: [] } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    // Coordinator with selected membership only in another organization -> no Meeting
    await screen.rerender(h(AppContext.Provider, {
      value: { ...coordinatorApp, chapterMemberships: [{ organizationID: 'org-other', chapterID: 'chapter-a', selected: true }] },
    }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    // Missing current user -> no Meeting
    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, session: null } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, dashboard: { member: { chapterID: null } } } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, locked: true } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');

    await screen.rerender(h(AppContext.Provider, { value: { ...coordinatorApp, sessionRestricted: true } }, h(Probe, { tab: 'home' })));
    expect(exposedNames(screen.container)).not.toContain('Meeting');
  });

  it('opens Schedule a meeting in the shared BottomSheet, reads Meetings before enabling the form, retries refusal/failure, and closes on lost access', async () => {
    await import('./ScheduleMeetingSheetBody');
    const { ScheduleMeetingSheet } = await import('../components/ScheduleMeetingSheet');

    function Host({ app }: { app: ChooserApp }) {
      return h(AppContext.Provider, { value: app },
        h(Probe, { tab: 'home' }),
        h(ScheduleMeetingSheet, { enabled: true }));
    }

    // Authoritative refusal on Events read retires access and suppresses form until Try again succeeds
    eventsPort.loadEvents.mockRejectedValueOnce({ status: 403, code: '42501', message: 'forbidden' });
    screen = await render(h(Host, { app: coordinatorApp }));
    expect(screen.container.querySelector('[data-testid="schedule-meeting-sheet"]')).toBeNull();

    await press(getExposed(screen.container, 'Meeting'));
    await flush();
    const sheet = () => screen!.container.querySelector('[data-testid="schedule-meeting-sheet"]');
    expect(sheet()).not.toBeNull();
    expect(eventsPort.loadEvents).toHaveBeenCalledTimes(1);
    expect(sheet()!.textContent).toContain('Meetings could not be refreshed.');
    expect(sheet()!.querySelector('[data-fresh-access="false"][data-access-retired="true"]')).not.toBeNull();

    // Retry succeeds -> enables form with freshAccess=true, accessRetired=false
    await press(getExposed(sheet()!, 'Try again'));
    await flush();
    expect(eventsPort.loadEvents).toHaveBeenCalledTimes(2);
    expect(sheet()!.querySelector('[data-start-open="true"][data-embedded="true"][data-fresh-access="true"][data-access-retired="false"]')).not.toBeNull();

    // Cancel closes the sheet
    await press(getExposed(sheet()!, 'Cancel'));
    expect(sheet()).toBeNull();

    // Reopen then lose access (ambiguous multi-role hat, lost membership, or member) -> sheet closes automatically
    await press(getExposed(screen.container, 'Meeting'));
    await flush();
    expect(sheet()).not.toBeNull();
    await screen.rerender(h(Host, { app: ambiguousStaffApp }));
    expect(sheet()).toBeNull();

    await screen.rerender(h(Host, { app: coordinatorApp }));
    await press(getExposed(screen.container, 'Meeting'));
    await flush();
    expect(sheet()).not.toBeNull();
    await screen.rerender(h(Host, { app: { ...coordinatorApp, chapterMemberships: [] } }));
    expect(sheet()).toBeNull();
  });

  it('renders Meeting choice and sheet title in Spanish when memberLanguage is es', async () => {
    await import('./ScheduleMeetingSheetBody');
    const { ScheduleMeetingSheet } = await import('../components/ScheduleMeetingSheet');
    screen = await render(h(AppContext.Provider, { value: { ...coordinatorApp, memberLanguage: 'es' } },
      h(Probe, { tab: 'home' }),
      h(ScheduleMeetingSheet, { enabled: true })));
    expect(exposedNames(screen.container)).toContain('Reunión');
    await press(getExposed(screen.container, 'Reunión'));
    await flush();
    const sheet = screen.container.querySelector('[data-testid="schedule-meeting-sheet"]');
    expect(sheet).not.toBeNull();
    expect(sheet!.textContent).toContain('Programar una reunión');
  });
});

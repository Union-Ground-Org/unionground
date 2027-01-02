// @vitest-environment jsdom
import { act, createElement as h, useImperativeHandle, useRef, type ReactNode, type Ref } from 'react';
import type { ScrollView } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeadershipPulse } from '../lib/leadershipPulse';
import { LEADERSHIP_HATS } from '../lib/leadershipPulse';
import type { PulseCard } from '../lib/pulseCatalog';
import type { SavedChart } from '../lib/savedPulseCharts';
import type { MemberPulse } from '../services/memberPulse';
import type { StewardPulse } from '../services/stewardPulse';
import type { AppMode } from '../state/AppProvider';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  memberPulse: null as MemberPulse | null,
  stewardPulse: null as StewardPulse | null,
  leadershipPulse: null as LeadershipPulse | null,
  savedCharts: [] as SavedChart[],
  savedChartsError: null as Error | null,
  savedChartsPending: false,
  layoutRead: vi.fn<() => Promise<{ data: unknown; error: unknown }>>(),
  chartRead: vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>(),
  pollStatus: 'ready' as 'ready' | 'loading' | 'error',
  pollUnavailable: false,
  historyFailed: false,
  historyBusy: false,
  offset: { current: 0 },
  focus: vi.fn<(field: { focus: () => void }, event: string) => void>(),
  animated: false,
  screenReader: false,
}));

type Measure = (x: number, y: number, width: number, height: number) => void;
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-blur', () => ({ BlurView: () => null }));
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  function TextInput({ ref, ...props }: Parameters<typeof rn.TextInput>[0] & { ref?: Ref<unknown> }) {
    const box = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => ({
      measureInWindow: (measure: Measure) => measure(12, 160 - port.offset.current, 300, 48),
      focus: () => box.current?.querySelector('input')?.focus(),
    }), []);
    return h('div', { ref: box }, h(rn.TextInput, props));
  }
  return {
    ...rn, TextInput,
    Keyboard: { ...rn.Keyboard, isVisible: () => false },
    AccessibilityInfo: { ...rn.AccessibilityInfo, sendAccessibilityEvent: port.focus },
  };
});
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children?: unknown }) => children,
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  initialWindowMetrics: { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } },
}));
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => h('svg', null, children),
  Line: (props: Record<string, unknown>) => h('line', props),
  Path: (props: Record<string, unknown>) => h('path', props),
  Rect: (props: Record<string, unknown>) => h('rect', props),
  Text: ({ children }: { children?: ReactNode }) => h('span', null, children),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
// #14561 made services/savedPulseCharts import lib/config, which loads expo-constants.
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://example.invalid' } }));
vi.mock('expo-router', async () => {
  const react = await import('react');
  return {
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), setParams: vi.fn(), back: vi.fn() }),
    useFocusEffect: (callback: () => (() => void) | void) => react.useEffect(() => callback(), [callback]),
    Redirect: () => null,
  };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => port.screenReader, useScreenReaderKnownOff: () => !port.screenReader }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: 1 }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => () => () => undefined }));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: () => undefined }));
type ChromeModule = typeof import('../lib/chrome');
vi.mock('../lib/chrome', async (original) => ({
  ...await original<ChromeModule>(),
  useNativeTabContentInset: () => 84,
}));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { ScreenKeyboardReveal } = await import('../components/ScreenKeyboardReveal');
  const scrollRef = { current: {
    getNativeScrollRef: () => ({ measureInWindow: (measure: Measure) => measure(0, 0, 390, 844) }),
    scrollTo: ({ y }: { y: number }) => { port.offset.current = y; },
  } as ScrollView };
  return {
    ...ui,
    Screen: ({ children }: { children?: ReactNode }) => h(ScreenKeyboardReveal, {
      scrollRef, scrollOffsetRef: port.offset, minTop: 60, animated: port.animated, bottomReserve: 140,
    }, children),
    StatusPill: ({ label }: { label: string }) => h('span', null, label),
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
  };
});
vi.mock('../components/SavedChartGraphic', () => ({
  SAVED_CHART_WIDTH: 270,
  SavedChartGraphic: ({ title }: { title: string }) => h('div', { 'data-testid': `saved-graphic-${title}` }, title),
  savedChartCaption: () => '',
  savedChartHeight: () => 120,
  savedChartSourceText: (source: string) => source,
}));
vi.mock('../data/useChannels', () => ({
  useChannelStore: () => ({
    subscribe: () => () => undefined,
    getVersion: () => 0,
    channels: () => [{ messages: [], pollUnavailable: port.pollUnavailable }],
    poll: () => null,
    status: () => port.pollStatus,
    refresh: () => Promise.resolve(),
  }),
}));
vi.mock('../services/supabase', () => ({
  createCapturedSessionRpcClient: () => ({
    rpc: (name: string) => {
      const read = port.chartRead(name);
      return Object.assign(read, { abortSignal: () => read });
    },
  }),
}));
vi.mock('../services/haptics', () => ({ haptics: { select: () => Promise.resolve(), success: () => Promise.resolve(), warning: () => Promise.resolve() } }));
vi.mock('../services/memberSwitches', () => ({ useMemberChapterLabel: () => undefined, useMemberNavigationLabels: () => ({ chapterTerm: undefined, chaptersTerm: undefined }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => [] }));
vi.mock('../services/memberPulse', () => ({ loadMemberPulse: async () => port.memberPulse }));
vi.mock('../services/stewardPulse', () => ({
  loadStewardPulse: async () => port.stewardPulse,
  loadPulsePeople: async () => ({ level: 'steward', members: [], groups: [] }),
}));
vi.mock('../services/leadershipPulse', () => ({ loadLeadershipPulse: async () => port.leadershipPulse }));
type PulseLayoutMod = typeof import('../services/pulseLayout');
type SavedPulseChartsMod = typeof import('../services/savedPulseCharts');
vi.mock('../services/pulseLayout', async (original) => {
  const mod = await original<PulseLayoutMod>();
  return {
    ...mod,
    pulseLayoutClient: () => {
      if (!port.layoutRead.getMockImplementation()) throw new Error('offline');
      return { rpc: port.layoutRead };
    },
  };
});
vi.mock('../services/savedPulseCharts', async (original) => {
  const mod = await original<SavedPulseChartsMod>();
  return {
    ...mod,
    pulseChartClient: () => ({ rpc: vi.fn() }),
    listCharts: () => {
      if (port.savedChartsPending) return new Promise<SavedChart[]>(() => undefined);
      if (port.savedChartsError) return Promise.reject(port.savedChartsError);
      return Promise.resolve(port.savedCharts);
    },
    chartOptions: async () => ({ measures: [], breakdowns: [], periods: [], forms: [] }),
  };
});
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/New_York' }) }));
vi.mock('../lib/useZoneCalendarDay', () => ({ useZoneCalendarDay: () => new Date('2026-12-14T12:00:00Z') }));
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./NoChapterYet', () => ({ NoChapterYetMessage: () => null, useConfirmedNoChapter: () => false }));
vi.mock('./PulseOpeningPreference', () => ({
  usePulseOpening: () => ({ value: { opening: 'week' }, failed: false, retry: vi.fn() }),
}));
vi.mock('./usePulseHistory', () => ({
  usePulseHistory: () => ({ cards: [], failed: port.historyFailed, busy: port.historyBusy, canLoadOlder: false, loadOlder: vi.fn(), retry: vi.fn() }),
}));

const { SavedPulseProvider } = await import('./SavedPulseCharts');
const PulseScreen = (await import('./PulseScreen')).default;
const MemberPulseScreen = (await import('./MemberPulseScreen')).default;
const StewardPulseScreen = (await import('./StewardPulseScreen')).default;
const LeadershipPulseScreen = (await import('./LeadershipPulseScreen')).default;
const { useTabStrip } = await import('../lib/tabBarAction');

function savedChartFixture(id: string, title: string, pinned = false): SavedChart {
  return {
    id,
    title,
    scope: 'personal',
    spec: { version: 1, measure: 'my_actions', breakdown: 'month', period: '6m', form: 'bars' },
    pinned,
    home: false,
    owned: true,
    figures: {
      rows: [{ label: 'Nov', value: 4 }, { label: 'Dec', value: 6 }],
      countedFrom: 'Your actions.',
      floor: 10,
      person: true,
      withheld: false,
      locked: false,
      unavailable: false,
    },
  };
}

function figureCard(id: string, title: string, category: PulseCard['category'] = 'chapter'): PulseCard {
  return {
    id,
    title,
    category,
    period: 'Current',
    countedFrom: 'Recorded activity.',
    notCounted: 'Drafts.',
    rows: [{ label: 'Total', value: 5 }],
  };
}

function baseApp(roles: string[] = []) {
  return {
    mode: 'authenticated' as AppMode,
    session: { user: { id: 'user-1' }, access_token: 'synthetic' },
    dashboard: {
      member: { id: 'user-1', firstName: 'Avery', fullName: 'Avery Diaz', initials: 'AD', roleLine: 'Worker', memberSince: 2024, chapterID: 'ch-1', language: 'en' },
      notifications: [],
      cases: [],
      conversations: [],
      weeklyActions: [],
    },
    memberLanguage: 'en' as const,
    authorizedRoles: roles,
    organizationRoles: roles,
    chapterRoles: roles,
    error: null,
    refreshing: false,
    refresh: vi.fn(() => Promise.resolve()),
    sessionRestricted: false,
    organizationID: 'org-1',
    locked: false,
    privacyCovered: false,
    captureAccountSessionGuard: () => ({ isCurrent: () => Promise.resolve(true) }),
  };
}

function Host({ children }: { children: ReactNode }) {
  return h(SavedPulseProvider, null, h('div', { id: 'host' }, children));
}
// Pulse is a screen of its own in this edition, so its tools are in the page.
const stripOf = (container: Element) => container.querySelector('[data-testid="pulse-strip"]')!;

describe('#13762 Area 3 — Pulse search across saved charts, advisor pagination and incomplete reads', () => {
  let screen: Rendered | undefined;

  beforeEach(() => {
    port.offset.current = 0;
    port.focus.mockClear();
    port.animated = false;
    port.screenReader = false;
    setPlatform('android');
    Platform.Version = 36;
    port.savedCharts = [
      savedChartFixture('11111111-1111-4111-8111-111111111111', 'Night shift'),
      savedChartFixture('22222222-2222-4222-8222-222222222222', 'Day shift'),
    ];
    port.savedChartsError = null;
    port.savedChartsPending = false;
    port.layoutRead.mockReset();
    port.chartRead.mockReset();
    port.pollStatus = 'ready';
    port.pollUnavailable = false;
    port.historyFailed = false;
    port.historyBusy = false;
    port.app = baseApp([]);
    port.memberPulse = {
      updatedAt: new Date('2026-12-14T15:00:00Z'),
      next: null,
      nextAvailable: true,
      surveys: [],
      notice: null,
      statisticsLocked: false,
      cards: [figureCard('activity', 'Campaign participation')],
    };
    port.stewardPulse = {
      updatedAt: new Date('2026-12-14T15:00:00Z'),
      cases: [],
      casesTruncated: false,
      deadlines: [],
      deadlinesAvailable: true,
      cards: [figureCard('steward-cases', 'Committee issue load', 'cases')],
    };
    port.leadershipPulse = {
      updatedAt: new Date('2026-12-14T15:00:00Z'),
      week: { title: 'Weekly review', detail: 'Check campaign totals.', needsAttention: false, href: null },
      cards: [
        {
          id: 'health',
          title: 'Campaign health',
          category: 'chapter',
          period: 'Current',
          countedFrom: 'Campaign health scores.',
          notCounted: 'Small campaigns.',
          healthScores: true,
          rows: Array.from({ length: 25 }, (_, i) => ({ label: `Campaign ${i + 1}`, value: 60 + (i % 30) })),
        },
      ],
    };
  });

  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
  });

  it('Worker Pulse: filters saved charts under Your charts and never shows No Pulse charts match beside a matching saved chart', async () => {
    screen = await render(h(Host, null, h(MemberPulseScreen)));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(screen.container, 'Your charts'));
    await press(getExposed(slot(), 'Search'));
    const input = screen.container.querySelector('input')!;
    await type(input, 'Night shift');

    expect(screen.container.textContent).toContain('Night shift');
    expect(screen.container.textContent).not.toContain('Day shift');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
  });

  it('Committee Pulse: filters saved charts and never shows No Pulse charts match beside a matching saved chart', async () => {
    port.app = baseApp(['steward']);
    screen = await render(h(Host, null, h(StewardPulseScreen)));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(slot(), 'Search'));
    const input = screen.container.querySelector('input')!;
    await type(input, 'Night shift');

    expect(screen.container.textContent).toContain('Night shift');
    expect(screen.container.textContent).not.toContain('Day shift');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
  });

  it('Leadership Pulse (Advisor): searches saved charts, finds Campaign 21 across health pages, and paginates matched campaigns', async () => {
    port.app = baseApp(['advisor']);
    screen = await render(h(Host, null, h(LeadershipPulseScreen, { hat: 'advisor' })));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(slot(), 'Search'));
    const input = screen.container.querySelector('input')!;

    // Saved chart match: shows Night shift, hides Day shift, no false empty message.
    await type(input, 'Night shift');
    expect(screen.container.textContent).toContain('Night shift');
    expect(screen.container.textContent).not.toContain('Day shift');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');

    // Chapter 21 lives beyond page 1 (rows 1..20): search must find it on page 1 instead of saying no match.
    await type(input, 'Campaign 21');
    expect(screen.container.textContent).toMatch(/Campaign[\s\u00a0]21/);
    expect(screen.container.textContent).not.toContain('No Pulse charts match');

    // Searching "Chapter" matches all 25 chapters and keeps Next chapters working across the matched pages.
    await type(input, 'Campaign');
    expect(screen.container.textContent).toContain('Campaign page 1 of 2');
    await press(getExposed(screen.container, 'Next campaigns'));
    expect(screen.container.textContent).toContain('Campaign page 2 of 2');
    expect(screen.container.textContent).toMatch(/Campaign[\s\u00a0]21/);
  });

  it.each<[string, number]>([
    ['member', 18], ['steward', 26], ['advisor', 36],
  ])('reveals and focuses %s Search above the viewport on OS %i', async (hat, version) => {
    setPlatform(version === 36 ? 'android' : 'ios');
    Platform.Version = version;
    port.app = baseApp(hat === 'member' ? [] : [hat]);
    port.screenReader = version !== 18;
    screen = await render(h(Host, null, h(PulseScreen)));
    port.offset.current = 1200;
    const search = () => getExposed(stripOf(screen!.container), 'Search');
    await press(search());
    const input = getExposed(screen.container, 'Search Pulse charts');
    expect(160 - port.offset.current).toBeGreaterThanOrEqual(60);
    expect(document.activeElement).toBe(input);
    if (port.screenReader) expect(port.focus.mock.lastCall?.[1]).toBe('focus');
    port.offset.current = 240;
    await type(input, 'test');
    expect(port.offset.current).toBe(240);
    await press(search());
    expect(screen.container.querySelector('input')).toBeNull();
    expect(port.offset.current).toBe(240);
  });

  it('does not move accessibility focus when Search closes during an animated reveal', async () => {
    const { BRING_INTO_VIEW_SETTLE_MS } = await import('../components/ScreenKeyboardReveal');
    port.animated = true;
    port.screenReader = true;
    screen = await render(h(Host, null, h(PulseScreen)));
    const search = () => getExposed(stripOf(screen!.container), 'Search');
    port.offset.current = 1200;
    vi.useFakeTimers();
    try {
      await press(search());
      expect(port.offset.current).toBeLessThan(1200);
      expect(document.activeElement).not.toBe(screen.container.querySelector('input'));
      await press(search());
      await act(async () => { vi.advanceTimersByTime(BRING_INTO_VIEW_SETTLE_MS); });
      expect(port.focus).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['member', 'steward', 'advisor'])('reports an initial failed %s layout as incomplete until Retry succeeds', async (hat) => {
    port.app = baseApp(hat === 'member' ? [] : [hat]);
    port.savedCharts = [];
    port.layoutRead.mockRejectedValue(new Error('layout unavailable'));
    screen = await render(h(Host, null, h(PulseScreen)));
    const retry = getExposed(screen.container, 'Retry your Pulse layout');
    await press(getExposed(stripOf(screen.container), 'Search'));
    await type(screen.container.querySelector('input')!, 'zzz-no-match');
    expect(screen.container.textContent).toContain('results may be incomplete');
    expect(screen.container.textContent).not.toContain('still loading');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
    port.layoutRead.mockResolvedValue({ data: { customized: false, entries: [], options: [] }, error: null });
    await press(retry);
    expect(screen.container.textContent).toContain('No Pulse charts match');
    expect(screen.container.textContent).not.toContain('results may be incomplete');
  });

  it.each(['member', 'steward', 'advisor'])('waits for selected %s Issue work and meeting poll reads independently', async (hat) => {
    port.app = baseApp(hat === 'member' ? [] : [hat]);
    // The selected meeting poll replaces the Member channel poll.
    port.pollStatus = 'error';
    port.pollUnavailable = true;
    const options = ['ready:open-overdue', 'ready:meeting-night-poll'];
    const entries = options.map((key) => ({ key, pinned: false }));
    port.layoutRead.mockResolvedValue({ data: { customized: true, entries, options }, error: null });
    const cases = Promise.withResolvers<{ data: unknown; error: null }>();
    const poll = Promise.withResolvers<{ data: unknown; error: null }>();
    port.chartRead.mockImplementation((name) => name === 'get_pulse_open_overdue' ? cases.promise : poll.promise);
    screen = await render(h(Host, null, h(PulseScreen)));
    expect(port.chartRead).toHaveBeenCalledWith('get_pulse_open_overdue');
    expect(port.chartRead).toHaveBeenCalledWith('get_pulse_meeting_poll');
    await press(getExposed(stripOf(screen.container), 'Search'));
    const input = screen.container.querySelector('input')!;
    await type(input, 'Open and overdue issues');
    expect(screen.container.textContent).toContain('still loading');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
    await act(async () => cases.resolve({ data: { state: 'ready', counts: 'members', open: 20, overdue: 10, resolvedThisMonth: 15 }, error: null }));
    expect(screen.container.textContent).toContain('Open and overdue issues');
    expect(screen.container.textContent).not.toContain('still loading');
    await type(input, 'Thursday');
    expect(screen.container.textContent).toContain('still loading');
    await act(async () => poll.resolve({ data: { state: 'withheld' }, error: null }));
    expect(screen.container.textContent).toContain('No Pulse charts match');
  });

  // #13551, chart 10: the card and the line of At a glance come from one read.
  const glanceAnswers: Record<string, unknown> = {
    get_pulse_open_overdue: { state: 'ready', counts: 'members', open: 41, overdue: 26, resolvedThisMonth: 27 },
    get_pulse_meeting_turnout: { state: 'ready', chapterId: 'ch-1', rows: ['2026-08', '2026-09', '2026-10', '2026-11'].map((month) => ({ month, attended: 44, rsvps: 33 })) },
    get_pulse_member_actions: { state: 'ready', chapterId: 'ch-1', rows: [{ month: '2026-11', value: 55 }] },
  };
  const GLANCE = ['ready:at-a-glance', 'ready:open-overdue', 'ready:meeting-turnout', 'ready:member-actions'];
  const glanceLayout = (keys: string[]) => port.layoutRead.mockResolvedValue({ data: { customized: true, entries: keys.map((key) => ({ key, pinned: true })), options: GLANCE }, error: null });
  const reads = () => port.chartRead.mock.calls.map(([name]) => String(name)).filter((name) => name in glanceAnswers).sort();

  it.each(['member', 'steward', 'advisor'])('reads each chart once for its own card and for At a glance, and a late one is Loading on both (%s)', async (hat) => {
    port.app = baseApp(hat === 'member' ? [] : [hat]);
    glanceLayout(GLANCE);
    const late = Promise.withResolvers<{ data: unknown; error: null }>();
    port.chartRead.mockImplementation((name) => name === 'get_pulse_meeting_turnout' ? late.promise : Promise.resolve({ data: glanceAnswers[name], error: null }));
    screen = await render(h(Host, null, h(PulseScreen)));
    expect(reads()).toEqual(Object.keys(glanceAnswers).sort());
    const text = () => (screen!.container.textContent ?? '').replace(/\s/gu, ' ');
    expect(text()).toContain('Workers with an open issue · today41');
    expect(text()).toContain('Meeting check-ins');
    expect(text()).toContain('Loading');
    expect(text()).toContain('Checking figures…');
    await act(async () => late.resolve({ data: { state: 'withheld' }, error: null }));
    expect(text()).not.toContain('Checking figures…');
    expect(text()).toContain('None yet, or hidden');
    expect(text()).toContain('There is nothing to show yet, or too few people are behind these figures to show them safely.');
    expect(reads()).toHaveLength(3);
  });

  it('reads the three charts for At a glance alone, draws only that card, and says when one of them failed', async () => {
    port.app = baseApp(['advisor']);
    glanceLayout(['ready:at-a-glance']);
    port.chartRead.mockImplementation((name) => Promise.resolve(name === 'get_pulse_open_overdue' ? { data: null, error: new Error('unavailable') } : { data: glanceAnswers[name], error: null }));
    screen = await render(h(Host, null, h(PulseScreen)));
    expect(reads()).toEqual(Object.keys(glanceAnswers).sort());
    const text = (screen.container.textContent ?? '').replace(/\s/gu, ' ');
    expect(text).toContain('At a glance');
    expect(text).toContain('Didn’t load');
    expect(text).toContain('Check-ins · November 2026');
    expect(text).not.toContain('Open and overdue issues');
    expect(text).not.toContain('Meeting turnout');
    await press(getExposed(stripOf(screen.container), 'Search'));
    await type(screen.container.querySelector('input')!, 'zzz-no-match');
    expect(screen.container.textContent).toContain('results may be incomplete');
  });

  it.each(['ready:open-overdue', 'ready:meeting-night-poll'])('distinguishes a pending or failed %s read from zero matches', async (key) => {
    port.app = baseApp(['advisor']);
    port.layoutRead.mockResolvedValue({ data: { customized: true, entries: [{ key, pinned: true }], options: [key] }, error: null });
    const read = Promise.withResolvers<{ data: null; error: Error }>();
    port.chartRead.mockReturnValue(read.promise);
    screen = await render(h(Host, null, h(PulseScreen)));
    await press(getExposed(stripOf(screen.container), 'Search'));
    await type(screen.container.querySelector('input')!, 'Thursday');
    expect.soft(screen.container.textContent).toContain('still loading');
    await act(async () => read.resolve({ data: null, error: new Error('unavailable') }));
    expect(screen.container.textContent).toContain('results may be incomplete');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
  });

  it('reports a failed worker tally even when channels are ready and the poll post is outside the loaded window', async () => {
    const host = () => h(Host, null, h(PulseScreen));
    port.pollUnavailable = true;
    screen = await render(host());
    await press(getExposed(stripOf(screen.container), 'Search'));
    await type(screen.container.querySelector('input')!, 'Thursday');
    expect(screen.container.textContent).toContain('results may be incomplete');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
    port.pollUnavailable = false;
    await screen.rerender(host());
    expect(screen.container.textContent).toContain('No Pulse charts match');
  });

  it('ignores a failed tally when the worker layout excludes the campaign poll', async () => {
    port.pollUnavailable = true;
    port.layoutRead.mockResolvedValue({ data: { customized: true, entries: [], options: ['fixed:poll'] }, error: null });
    screen = await render(h(Host, null, h(PulseScreen)));
    await press(getExposed(stripOf(screen.container), 'Search'));
    await type(screen.container.querySelector('input')!, 'Thursday');
    expect(screen.container.textContent).toContain('No Pulse charts match');
  });

  it('tracks the worker campaign poll until it is ready', async () => {
    const host = () => h(Host, null, h(PulseScreen));
    port.pollStatus = 'loading';
    screen = await render(host());
    await press(getExposed(stripOf(screen.container), 'Search'));
    await type(screen.container.querySelector('input')!, 'Thursday');
    expect(screen.container.textContent).toContain('still loading');
    port.pollStatus = 'error';
    await screen.rerender(host());
    expect(screen.container.textContent).toContain('results may be incomplete');
    port.pollStatus = 'ready';
    await screen.rerender(host());
    expect(screen.container.textContent).toContain('No Pulse charts match');
  });

  it('distinguishes incomplete reads (failed or still loading) from zero matches on Pulse search', async () => {
    port.historyFailed = true;
    screen = await render(h(Host, null, h(MemberPulseScreen)));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(slot(), 'Search'));
    const input = screen.container.querySelector('input')!;
    await type(input, 'zzz-no-match');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
    expect(screen.container.textContent).toContain('incomplete');

    await screen.unmount();
    port.historyFailed = false;
    port.savedChartsPending = true;
    screen = await render(h(Host, null, h(MemberPulseScreen)));
    await press(getExposed(slot(), 'Search'));
    await type(screen.container.querySelector('input')!, 'zzz-no-match');
    expect(screen.container.textContent).not.toContain('No Pulse charts match');
    expect(screen.container.textContent).toContain('still loading');
  });
});

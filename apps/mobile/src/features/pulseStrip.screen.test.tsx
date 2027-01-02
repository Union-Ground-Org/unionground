// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memberStatisticsCards } from '../lib/memberPulse';
import type { PulseCard } from '../lib/pulseCatalog';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import type { MemberPulse } from '../services/memberPulse';
import type { AppMode } from '../state/AppProvider';
import { exposedNames, getExposed, Platform, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  zone: 'America/New_York',
  focused: true,
  push: vi.fn(),
  app: {} as Record<string, unknown>,
  memberPulse: null as MemberPulse | null,
  rank: null as (() => MemberPulse | Promise<MemberPulse>) | null,
  opening: 'week' as 'week' | 'charts',
  pressables: [] as Record<string, unknown>[],
  textInputs: [] as Record<string, unknown>[],
}));

vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  const Pressable = (props: Record<string, unknown>) => {
    port.pressables.push(props);
    return h(rn.Pressable, props as never);
  };
  const TextInput = (props: Record<string, unknown>) => {
    port.textInputs.push(props);
    return h(rn.TextInput, props as never);
  };
  return { ...rn, Pressable, TextInput };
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
vi.mock('expo-router', async () => {
  const react = await import('react');
  return {
    useRouter: () => ({ push: port.push, replace: vi.fn(), setParams: vi.fn(), back: vi.fn() }),
    useFocusEffect: (callback: () => (() => void) | void) => {
      const focused = port.focused;
      react.useEffect(() => focused ? callback() : undefined, [callback, focused]);
    },
    Redirect: () => null,
  };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => false, useScreenReaderKnownOff: () => true }));
vi.mock('../lib/useChartArrival', () => ({ useChartArrival: () => ({ ref: { current: null }, elapsed: 1 }) }));
type ChromeModule = typeof import('../lib/chrome');
vi.mock('../lib/chrome', async (original) => ({
  ...await original<ChromeModule>(),
  useNativeTabContentInset: () => 84,
}));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return {
    ...ui,
    StateMessage: ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => h('section', null, title, body, action),
  };
});
vi.mock('../data/useChannels', () => ({
  useChannelStore: () => ({
    subscribe: () => () => undefined,
    getVersion: () => 0,
    channels: () => [],
    poll: () => null,
    status: () => 'ready',
    refresh: () => Promise.resolve(),
  }),
}));
vi.mock('../services/supabase', () => ({}));
vi.mock('../services/haptics', () => ({ haptics: { select: () => Promise.resolve(), success: () => Promise.resolve(), warning: () => Promise.resolve() } }));
vi.mock('../services/memberSwitches', () => ({ useMemberChapterLabel: () => undefined, useMemberNavigationLabels: () => ({ chapterTerm: undefined, chaptersTerm: undefined }) }));
vi.mock('../services/memberPulse', () => ({ loadMemberPulse: async () => port.rank?.() ?? port.memberPulse }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: port.zone }) }));
type ZoneDay = typeof import('../lib/useZoneCalendarDay');
vi.mock('../lib/useZoneCalendarDay', async (original) => {
  const real = await original<ZoneDay>();
  // The open-across-midnight cases rank for themselves and keep the real clock.
  return { useZoneCalendarDay: (zones: Parameters<ZoneDay['useZoneCalendarDay']>[0]) => { const now = real.useZoneCalendarDay(zones); return port.rank ? now : new Date('2026-12-14T12:00:00Z'); } };
});
vi.mock('./guideLayers/GuideLayers', () => ({ NativeFeatureGuide: () => null }));
vi.mock('./PulseOpeningPreference', () => ({
  usePulseOpening: () => ({ value: { opening: port.opening }, failed: false, retry: vi.fn() }),
}));
vi.mock('./SavedPulseCharts', () => ({
  SavedChartSlot: () => null,
  chartCardDetails: () => '',
  useSavedPulseChartCount: () => 0,
  useSavedPulseChartWritePending: () => false,
  useSavedPulseCharts: () => null,
  useSavedPulseChartsStatus: () => 'known',
}));
vi.mock('./usePulseHistory', () => ({
  usePulseHistory: () => ({ cards: [], failed: false, busy: false, canLoadOlder: false, loadOlder: vi.fn(), retry: vi.fn() }),
}));
vi.mock('./LeadershipPulseScreen', () => ({
  LayoutNotices: () => null,
  PulseAddChartCard: () => null,
  pulseSessionKey: () => 'member-session',
  useChapterPulseCards: (_hat: string, _attempt: number, fixed: PulseCard[]) => ({
    layout: { open: false, setOpen: vi.fn(), current: null },
    pinned: [],
    shown: fixed,
    order: null,
    savedDrawn: () => 0,
    customize: null,
  }),
}));

const MemberPulseScreen = (await import('./MemberPulseScreen')).default;
const { useTabStrip } = await import('../lib/tabBarAction');

function trendCard(id: string, title: string): PulseCard {
  return {
    id,
    title,
    category: 'chapter',
    period: 'Last 4 weeks',
    countedFrom: 'Campaign actions.',
    notCounted: 'Drafts.',
    trend: {
      series: 'actions',
      latest: 'this week',
      marks: [
        { axis: 'W1', name: 'Week 1', spoken: 'Week 1' },
        { axis: 'W2', name: 'Week 2', spoken: 'Week 2' },
        { axis: 'W3', name: 'Week 3', spoken: 'Week 3' },
      ],
    },
    rows: [
      { label: 'Week 1', value: 4 },
      { label: 'Week 2', value: 7 },
      { label: 'Week 3', value: 9 },
    ],
  };
}

function figureCard(id: string, title: string): PulseCard {
  return {
    id,
    title,
    category: 'cases',
    period: 'Current',
    countedFrom: 'Open issues.',
    notCounted: 'Closed issues.',
    rows: [{ label: 'Open issues', value: 2 }],
  };
}

function baseApp(language: 'en' | 'es' = 'en') {
  return {
    mode: 'authenticated' as AppMode,
    session: { user: { id: 'member-1' }, access_token: 'synthetic' },
    dashboard: {
      member: { id: 'member-1', firstName: 'Avery', fullName: 'Avery Diaz', initials: 'AD', roleLine: 'Worker', memberSince: 2024, chapterID: 'ch-1', language },
      notifications: [],
      cases: [],
      conversations: [],
      weeklyActions: [],
    },
    memberLanguage: language,
    authorizedRoles: [] as string[],
    organizationRoles: [] as string[],
    chapterRoles: [] as string[],
    error: null,
    refreshing: false,
    refresh: vi.fn(() => Promise.resolve()),
    sessionRestricted: false,
    organizationID: 'org-1',
    locked: false,
    privacyCovered: false,
  };
}

function PulseHost() {
  return h('div', { id: 'host' }, h(MemberPulseScreen));
}
// Pulse is a screen of its own in this edition, so its tools are in the page.
const stripOf = (container: Element) => container.querySelector('[data-testid="pulse-strip"]') ?? document.createElement('div');

describe('#13762 Area 3 — Pulse strip', () => {
  let screen: Rendered | undefined;

  beforeEach(() => {
    setPlatform('android');
    Platform.Version = 36;
    port.opening = 'week';
    port.rank = null;
    port.zone = 'America/New_York';
    port.push.mockReset();
    port.focused = true;
    port.pressables = [];
    port.textInputs = [];
    port.app = baseApp('en');
    port.memberPulse = {
      updatedAt: new Date('2026-12-14T15:00:00Z'),
      next: null,
      nextAvailable: true,
      surveys: [],
      notice: null,
      statisticsLocked: false,
      cards: [trendCard('activity', 'Weekly participation'), figureCard('cases', 'Active issue count')],
    };
  });

  afterEach(async () => {
    await screen?.unmount();
    screen = undefined;
    vi.useRealTimers();
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'America/New_York', 'Oct 31', 'Nov 1'], ['es', 'America/New_York', '31 oct', '1 nov'],
    ['en', 'Asia/Tokyo', 'Nov 1', 'Oct 31'], ['es', 'Asia/Tokyo', '1 nov', '31 oct'],
  ])('names the day an open vote closes on the group\'s clock (%s, %s)', async (language, zone, day, otherDay) => {
    port.zone = zone;
    port.app = baseApp(language);
    port.memberPulse!.next = { kind: 'open_vote', urgency: 'info', ballot: { id: 'b1', title: 'Test', closesAt: '2030-11-01T02:00:00Z' }, action: { kind: 'vote', ballotId: 'b1' } };
    screen = await render(h(PulseHost));
    expect(screen.container.textContent).toContain(day);
    expect(screen.container.textContent).not.toContain(otherDay);
  });

  const languages: ('en' | 'es')[] = ['en', 'es'];
  const DAY = 86_400_000;
  // A case whose deadline is the day before the midnight a test waits for.
  const openWeek = async (language: 'en' | 'es', at: number) => {
    const { rankWhatMattersNow } = await import('../lib/whatMattersShared');
    vi.useFakeTimers({ now: at });
    const app = baseApp(language);
    const cases = [{ id: 'own', reference: 'A', title: 'Test', deadline: '2027-01-31', caseType: 'Pay', step: 'intake', status: 'active', updatedAt: '2027-01-01T00:00:00Z', timeZone: 'America/New_York' }];
    port.app = { ...app, dashboard: { ...app.dashboard, cases } };
    const base = port.memberPulse!;
    port.rank = () => ({ ...base, next: rankWhatMattersNow({ cases, ballots: [], events: [], now: new Date() }) });
    screen = await render(h(PulseHost));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    return { text: () => screen!.container.textContent!, wait: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }) };
  };


  it('keeps what the worker opened and typed through the refresh at midnight, and never shows the day-old line while it reads', async () => {
    const midnight = Date.parse('2027-02-01T05:00:00Z');
    port.memberPulse = { ...port.memberPulse!, surveys: ['Overtime'], notice: { title: 'Meeting', unread: 1, limited: false } };
    const week = await openWeek('en', midnight - 1000);
    await press(getExposed(screen!.container, 'See all 3'));
    await press(getExposed(stripOf(screen!.container), 'Search'));
    const field = screen!.container.querySelector('input')!;
    await type(field, 'participation');
    const ranked = port.rank!;
    let finish: (value: MemberPulse) => void = () => undefined;
    port.rank = () => new Promise((resolve) => { finish = resolve; });
    await week.wait(1000);
    expect(week.text()).not.toContain('due today');
    expect(week.text()).toContain('Loading your figures');
    expect(screen!.container.querySelector('input')).toBe(field);
    await act(async () => { finish(await ranked()); });
    expect(getExposed(screen!.container, 'Show fewer')).toBeTruthy();
    expect(screen!.container.querySelector('input')).toBe(field);
    expect(field.value).toBe('participation');
    // A refresh that fails withholds the line; it never leaves yesterday's.
    port.rank = () => Promise.reject(new Error('offline'));
    await week.wait(DAY);
    expect(week.text()).toContain('Your next action didn’t load');
    expect(screen!.container.querySelector('input')).toBe(field);
  });

  // #15725 (#16991 r3a2, r4a1): a survey can close at midnight, and Pulse keeps only its title.
  it.each(languages)('never offers the surveys of the day before while it reads at midnight or after that read fails (%s)', async (language) => {
    const es = language === 'es';
    const midnight = Date.parse('2027-02-01T05:00:00Z');
    const offered = /Overtime|Schedules|surveys? to answer|encuestas? por responder|Open surveys|Abrir encuestas/;
    port.memberPulse = { ...port.memberPulse!, surveys: ['Overtime', 'Schedules'], notice: { title: 'Crew meeting', unread: 1, limited: false } };
    const week = await openWeek(language, midnight - 1000);
    await press(getExposed(screen!.container, es ? 'Ver los 4' : 'See all 4'));
    expect(week.text()).toMatch(es ? /2 encuestas por responder · Overtime/ : /2 surveys to answer · Overtime/);
    await press(getExposed(stripOf(screen!.container), es ? 'Buscar' : 'Search'));
    const field = screen!.container.querySelector('input')!;
    await type(field, 'participation');
    const ranked = port.rank!;
    port.rank = () => new Promise(() => undefined);
    await week.wait(1000);
    expect(week.text()).not.toMatch(offered);
    expect(week.text()).toContain('Crew meeting');
    await week.wait(READ_DEADLINE_MS);
    expect(week.text()).toContain(es ? 'No se cargó tu próxima acción' : 'Your next action didn’t load');
    expect(week.text()).not.toMatch(offered);
    expect(week.text()).toContain('Crew meeting');
    expect(screen!.container.querySelector('input')).toBe(field);
    expect(field.value).toBe('participation');
    // The next midnight's read succeeds: its own surveys show, and See all is still open.
    port.rank = async () => ({ ...await ranked(), surveys: ['Schedules'] });
    await week.wait(DAY - READ_DEADLINE_MS);
    expect(week.text()).toContain(es ? '1 encuesta por responder · Schedules' : '1 survey to answer · Schedules');
    expect(week.text()).not.toContain('Overtime');
    expect(getExposed(screen!.container, es ? 'Mostrar menos' : 'Show fewer')).toBeTruthy();
    expect(screen!.container.querySelector('input')).toBe(field);
  });

  describe.each(languages)('an issue with a date (%s)', (language) => {
    const es = language === 'es';
    const review = es ? 'Revisar el asunto' : 'Review issue';
    const reason = es ? 'Posibles represalias relacionadas con la seguridad laboral' : 'Possible workplace safety retaliation';
    const reviews = () => exposedNames(screen!.container).filter((name) => name.startsWith(review));
    it('names its one action without a second name', async () => {
      const { rankWhatMattersNow } = await import('../lib/whatMattersShared');
      port.app = baseApp(language);
      port.memberPulse!.next = rankWhatMattersNow({ cases: [{ id: 'own-1', reference: 'GR-1', status: 'active', deadline: '2026-12-15' }], ballots: [], events: [], now: new Date('2026-12-14T15:00:00Z') });
      screen = await render(h(PulseHost));
      expect(screen.container.textContent).not.toContain(reason);
      expect(reviews()).toEqual([review]);
    });
  });

  it('publishes Search, This week, Columns and Trend, filters cards, toggles This week, and switches Columns <-> Trend', async () => {
    screen = await render(h(PulseHost));
    const slot = () => stripOf(screen!.container);
    expect(exposedNames(slot())).toEqual(['Search', 'This week', 'Columns', 'Trend']);

    // Starts in Columns with This week open
    expect(screen.container.querySelector('[data-testid="pulse-chart-columns"]')).not.toBeNull();
    expect(screen.container.textContent).toContain('No action is due');

    // Switch chart to Trend
    await press(getExposed(slot(), 'Trend'));
    expect(screen.container.querySelector('[data-testid="pulse-chart-trend"]')).not.toBeNull();
    expect(getExposed(slot(), 'Trend').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(slot(), 'Columns').getAttribute('aria-selected')).toBe('false');

    // Toggle This week off and back on
    await press(getExposed(slot(), 'This week'));
    expect(screen.container.textContent).not.toContain('No action is due');
    expect(getExposed(slot(), 'This week').getAttribute('aria-selected')).toBe('false');
    await press(getExposed(slot(), 'This week'));
    expect(screen.container.textContent).toContain('No action is due');
    expect(getExposed(slot(), 'This week').getAttribute('aria-selected')).toBe('true');

    // Open Search and filter cards
    await press(getExposed(slot(), 'Search'));
    const input = screen.container.querySelector('input')!;
    expect(input).not.toBeNull();
    await type(input, 'participation');
    expect(screen.container.textContent).toContain('Weekly participation');
    expect(screen.container.textContent).not.toContain('Active issue count');

    // No match shows honest empty state with reset
    await type(input, 'zzz-no-match');
    expect(screen.container.textContent).toContain('No Pulse charts match');
    await press(getExposed(screen.container, 'Show all charts'));
    expect(screen.container.textContent).toContain('Active issue count');
  });

  it.each<'en' | 'es'>(['en', 'es'])('matches the localized month and spoken year shown on the %s actions chart', async (language) => {
    port.app = baseApp(language);
    const [actions] = memberStatisticsCards({
      available: true, privacyFloor: 10,
      actions: { withheld: false, months: [{ month: '2026-11', count: 14 }, { month: '2026-12', count: 23 }] },
    }, 'open', language);
    port.memberPulse = { ...port.memberPulse!, cards: [actions!] };
    screen = await render(h(PulseHost));
    const plot = () => screen!.container.querySelector('[data-testid="pulse-chart-columns"]');
    const month = language === 'es' ? 'Diciembre' : 'December';
    const spoken = actions!.trend!.marks[0]!.spoken;
    expect(screen.container.textContent).toContain(month);
    expect(plot()?.getAttribute('aria-label')).toContain(spoken);
    await press(getExposed(screen.container, language === 'es' ? 'Buscar' : 'Search'));
    const field = screen.container.querySelector('input')!;
    for (const term of [month.toLowerCase(), spoken, language === 'es' ? 'DICIÉMBRE' : 'DECEMBER']) {
      await type(field, term);
      expect(plot(), term).not.toBeNull();
    }
    await type(field, '2025');
    expect(plot()).toBeNull();
  });

  it('withdraws the strip on blur and returns without the previous search or chart override', async () => {
    screen = await render(h(PulseHost));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(slot(), 'Trend'));
    await press(getExposed(slot(), 'Search'));
    await type(screen.container.querySelector('input')!, 'Weekly participation');
    port.focused = false;
    await screen.rerender(h(PulseHost));
    expect(exposedNames(slot())).toEqual([]);
    port.focused = true;
    await screen.rerender(h(PulseHost));
    expect(getExposed(slot(), 'Columns').getAttribute('aria-selected')).toBe('true');
    expect(getExposed(slot(), 'Search').getAttribute('aria-selected')).toBe('false');
    expect(screen.container.textContent).toContain('Active issue count');
  });

  it('breaks the trend at a withheld week and keeps the hidden slot', async () => {
    const card = trendCard('activity', 'Weekly participation');
    card.rows[1] = { label: 'Week 2', value: 0, hidden: true };
    port.memberPulse = { ...port.memberPulse!, cards: [card] };
    screen = await render(h(PulseHost));
    await press(getExposed(screen.container, 'Trend'));
    const plot = screen.container.querySelector('[data-testid="pulse-chart-trend"]')!;
    expect(plot.querySelectorAll('rect[rx="4"]')).toHaveLength(2);
    expect(plot.querySelectorAll('rect[stroke-dasharray]')).toHaveLength(1);
    expect([...plot.querySelectorAll('path')].some((path) => path.getAttribute('d')?.includes('L'))).toBe(false);
  });

  it('leaves Columns and Trend off the strip when no chart can switch', async () => {
    port.memberPulse = { ...port.memberPulse!, cards: [figureCard('cases', 'Active issue count')] };
    screen = await render(h(PulseHost));
    const slot = stripOf(screen.container);
    expect(exposedNames(slot)).toEqual(['Search', 'This week']);
  });

  it('shows Spanish labels and 48pt targets on the Pulse strip', async () => {
    port.app = baseApp('es');
    screen = await render(h(PulseHost));
    const slot = stripOf(screen.container);
    expect(exposedNames(slot)).toEqual(['Buscar', 'Esta semana', 'Columnas', 'Tendencia']);
    const stripButtons = port.pressables.filter((props) => typeof props.testID === 'string' && props.testID.startsWith('pulse-strip-'));
    expect(stripButtons).toHaveLength(4);
    for (const button of stripButtons) {
      expect(button.accessibilityRole).toBe('button');
      const styleFn = button.style as (state: { pressed: boolean }) => unknown;
      const styles = Array.isArray(styleFn({ pressed: false })) ? styleFn({ pressed: false }) as Record<string, unknown>[] : [];
      const merged: Record<string, unknown> = Object.assign({}, ...styles);
      expect(merged.minHeight).toBeGreaterThanOrEqual(48);
      expect(merged.minWidth).toBeGreaterThanOrEqual(48);
    }
  });

  it('drops Columns and Trend when search leaves only non-switchable charts or cards drawn as horizontal bars', async () => {
    screen = await render(h(PulseHost));
    const slot = () => stripOf(screen!.container);
    expect(exposedNames(slot())).toEqual(['Search', 'This week', 'Columns', 'Trend']);

    // Searching "Active case" leaves only the single-figure card; nothing drawn can switch.
    await press(getExposed(slot(), 'Search'));
    const input = screen.container.querySelector('input')!;
    await type(input, 'Active issue');
    expect(screen.container.textContent).toContain('Active issue count');
    expect(exposedNames(slot())).toEqual(['Search', 'This week']);

    // Clearing restores the trend card and the Columns / Trend switch.
    await type(input, '');
    expect(exposedNames(slot())).toEqual(['Search', 'This week', 'Columns', 'Trend']);

    // A 2-row card whose localized labels exceed the column plot width draws NamedBars, not columns -> no switch.
    port.memberPulse = {
      ...port.memberPulse!,
      cards: [{
        id: 'wide-labels',
        title: 'Worksite attendance breakdown',
        category: 'chapter',
        period: 'Current',
        countedFrom: 'Attendance.',
        notCounted: 'None.',
        rows: [
          { label: 'Very long regional department name one that cannot fit under a column', value: 12 },
          { label: 'Very long regional department name two that cannot fit under a column', value: 18 },
        ],
      }],
    };
    await screen.unmount();
    screen = await render(h(PulseHost));
    expect(exposedNames(slot())).toEqual(['Search', 'This week']);
  });

  it('gives the Pulse search input a 48pt minimum touch target', async () => {
    screen = await render(h(PulseHost));
    const slot = () => stripOf(screen!.container);
    await press(getExposed(slot(), 'Search'));
    const searchInput = port.textInputs.find((props) => props.accessibilityLabel === 'Search Pulse charts');
    expect(searchInput).toBeDefined();
    const flatten = (value: unknown): Record<string, unknown>[] => (
      Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value as Record<string, unknown>] : []
    );
    const merged: Record<string, unknown> = Object.assign({}, ...flatten(searchInput!.style));
    expect(merged.minHeight).toBeGreaterThanOrEqual(48);
  });
});

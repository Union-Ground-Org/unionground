// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, useEffect, type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { TextStyle, ViewStyle } from 'react-native';

import HomeScreen from '../../../app/(tabs)/home';
import { button } from '../../theme/buttonSystem';
import { forgetHomeReturnDecisions } from '../../services/memberHomeReturn';
import { nativeUiText, type NativeLanguage, type NativeUiKey } from '../../lib/nativeUiCopy';
import { wordFitMultiplier } from '../../lib/wordFit';
import { getExposed, press, render, setPlatform } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';

type GridLayoutHandler = (event: { nativeEvent: { layout: { width: number } } }) => void;

const fixture = vi.hoisted(() => ({
  session: null as null | { user: { id: string }; access_token: string },
  focused: false,
  listeners: new Set<(state: string) => void>(),
  rpc: vi.fn<(name: string) => Promise<{ data: unknown; error: unknown }>>(),
  language: 'en' as NativeLanguage,
  roles: [] as string[],
  release: false,
  releaseRead: vi.fn<(name: string) => Promise<{ data: unknown }>>(),
  capture: () => () => true,
  workspaceError: null as string | null,
  showMemberUpdate: false,
  width: 402,
  fontScale: 1,
  autoMeasureGrid: true,
  captureNativeStyles: false,
  onGridLayout: undefined as GridLayoutHandler | undefined,
  tileStyles: new Map<string, ViewStyle>(),
  labelStyles: new Map<string, { style: TextStyle; allowFontScaling?: boolean }>(),
  push: vi.fn<(href: string | { pathname: string; params: Record<string, string> }) => void>(),
}));

vi.mock('react-native', async () => {
  const native = await import('../../testing/reactNativeStandIn');
  const flatten = <Style extends object>(style: unknown): Style => Object.assign({}, ...(Array.isArray(style) ? style.flat(Infinity) : [style]));
  return {
    ...native,
    // The next-deadline card catches its countdown up when the app returns (#13168).
    AppState: { currentState: 'active', addEventListener: (_event: string, listener: (state: string) => void) => {
      fixture.listeners.add(listener);
      return { remove: () => fixture.listeners.delete(listener) };
    } },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    StyleSheet: { ...native.StyleSheet, flatten },
    useWindowDimensions: () => ({ width: fixture.width, height: 874, scale: 3, fontScale: fixture.fontScale }),
    View: (props: ComponentProps<typeof native.View>) => {
      const onLayout = props.onLayout as GridLayoutHandler | undefined;
      useEffect(() => {
        if (!onLayout) return;
        fixture.onGridLayout = onLayout;
        if (fixture.autoMeasureGrid) onLayout({ nativeEvent: { layout: { width: fixture.width - 32 } } });
      }, [onLayout]);
      const view = createElement(native.View, props);
      return fixture.captureNativeStyles
        ? createElement('div', { 'data-native-style': JSON.stringify(flatten<ViewStyle>(props.style)) }, view)
        : view;
    },
    Pressable: (props: ComponentProps<typeof native.Pressable>) => {
      const style = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
      if (props.accessibilityLabel) fixture.tileStyles.set(props.accessibilityLabel, flatten<ViewStyle>(style));
      return createElement(native.Pressable, props);
    },
    Text: (props: ComponentProps<typeof native.Text> & { allowFontScaling?: boolean }) => {
      if (typeof props.children === 'string') {
        // Kept by the words a person reads, without the unseen character that holds a role name together.
        fixture.labelStyles.set(props.children.replaceAll('\u2060', ''), { style: flatten<TextStyle>(props.style), allowFontScaling: props.allowFontScaling });
      }
      return createElement(native.Text, props);
    },
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useFocusEffect: () => undefined, useIsFocused: () => fixture.release || fixture.focused, useRouter: () => ({ push: fixture.push }) }));
vi.mock('../../services/supabase', () => ({ createCapturedSessionRpcClient: () => ({ rpc: fixture.rpc }), getSupabaseClient: () => null, captureSessionWriter: () => stubSessionWriter(() => ({ rpc: fixture.releaseRead }), 'fixture') }));
vi.mock('../../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => fixture.release }));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../../theme/tokens');
  const theme = resolveTheme(defaultThemeKey);
  return { useTheme: () => theme };
});
vi.mock('../../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', memberLanguage: fixture.language, chapterMemberships: [], authorizedRoles: fixture.roles, chapterRoles: [], organizationRoles: [],
    error: fixture.workspaceError, staffRoleChoices: [],
    session: fixture.session,
    ...(fixture.release ? {
      session: { user: { id: 'fixture' } }, notificationHistoryScope: 'fixture-login', organizationID: 'org',
      chapterMemberships: [{ chapterID: 'chapter', organizationID: 'org', selected: true }],
      chapterRoles: ['steward'], staffScopeAvailable: true, captureAuthenticatedSessionGuard: fixture.capture,
    } : {}),
    dashboard: fixture.workspaceError ? null : {
      member: { id: 'fixture', chapterID: 'chapter', firstName: 'Avery', initials: 'AM', roleLine: 'Worker' },
      notifications: [], cases: [], conversations: [], weeklyActions: [],
    },
  }),
}));
vi.mock('../../data/useChannels', () => ({
  useChannelStore: () => ({ subscribe: () => () => undefined, getVersion: () => 0, channels: () => [], status: () => 'ready' }),
}));
vi.mock('../../components/ChapterRail', () => ({ ChapterRail: () => null }));
vi.mock('../../components/HomeCarousel', () => ({ HomeCarousel: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../../components/HomeHandleRow', () => ({ HomeHandleRow: () => createElement('div', { 'data-testid': 'drawer-handle-row' }) }));
vi.mock('../../components/NumberFlow', () => ({ NumberFlow: () => null }));
vi.mock('../../components/StaffTwoStepNotice', () => ({ StaffTwoStepNotice: () => null }));
vi.mock('../../features/StewardFinderSheet', () => ({ StewardFinderSheet: () => null }));
vi.mock('../../features/NativeLearningPeriod', () => ({ NativeLearningPeriodBanner: () => null }));
vi.mock('../../features/IssueSignalHomeCard', () => ({ IssueSignalHomeCard: () => 'fixture-issue-signal-card' }));
vi.mock('../../features/LegalAcceptanceCard', () => ({ LegalAcceptanceCard: () => null }));
vi.mock('../../features/SavedPulseCharts', () => ({ SavedPulseProvider: () => null, SavedChartSlot: () => null }));
vi.mock('../../features/guideLayers/GuideLayers', () => ({ NativeCoachMark: () => null }));
vi.mock('../../features/home/ChoosePasswordNudge', () => ({ ChoosePasswordNudge: () => null }));
vi.mock('../../features/home/HomeNudge', () => ({ HomeNudge: () => null }));
vi.mock('../../features/home/HomeTakeoverCards', () => ({
  HomeTakeoverCards: ({ render }: { render: (updates: { message: null; broadcast: null; broadcastID: null; isBroadcastDismissed: (id: string) => boolean }) => React.ReactNode }) =>
    render({ message: null, broadcast: null, broadcastID: null, isBroadcastDismissed: () => false }),
  HomeTakeoverUpdates: () => fixture.showMemberUpdate ? createElement('article', { 'data-testid': 'member-update' }, 'Campaign announcement') : null,
}));
vi.mock('../../features/home/StaffDeskHomeCard', () => ({ StaffDeskHomeCard: () => null }));
vi.mock('../../features/home/useStaffDeskNumbers', () => ({ useStaffDeskNumbers: () => null }));
vi.mock('../../features/home/useMemberRecruitedCount', () => ({ useMemberRecruitedCount: () => null }));
// #14120: the Coordinator, Advisor and Admin Home's period figures.
vi.mock('../../features/home/useStaffDeskTrends', () => ({ useStaffDeskTrends: () => null }));
vi.mock('../../features/home/StaffDeskFiguresCard', () => ({ StaffDeskFiguresCard: () => null }));
vi.mock('../../features/home/WhatMattersNow', () => ({ WhatMattersNowSection: () => null, useWhatMattersNow: () => ({ enabled: false, rank: () => ({ item: null }) }) }));
vi.mock('../../features/home/NavUsage', () => ({ MostUsedRow: () => null, useNativeNavUsage: () => ({ enabled: false }) }));
vi.mock('../../features/learning/LearningHomeCard', () => ({ LearningHomeCard: () => null }));
vi.mock('../../features/onboardingGuide/OnboardingGuideCard', () => ({ OnboardingGuideHomeSlot: () => null, GuidedListToggle: () => null }));
vi.mock('../../features/onboardingGuide/useOnboardingGuide', () => ({ useOnboardingGuide: () => ({ guide: { applies: false, progressiveDisclosureActive: false } }) }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 24, left: 0 }),
}));
vi.mock(import('../../lib/chrome'), async (original) => {
  const chrome = await original();
  return { ...chrome, useNativeTabContentInset: () => 0 };
});
vi.mock('../../components/FunctionDeck', () => ({ FunctionDeck: () => null }));
vi.mock('../../services/haptics', () => ({ haptics: { impact: vi.fn() } }));
vi.mock('../../services/homeGreeting', () => ({ homeGreetingShown: () => false }));

const quickLabels: readonly NativeUiKey[] = [
  'Notifications', 'Messages', 'Ask the Guide', 'My work', 'Campaign resources', 'Account', 'Find my committee contact',
];

it.each<'ios' | 'android'>(['ios', 'android'])('records only visible Home visits across personal midnight on %s', async (os) => {
  setPlatform(os);
  fixture.language = 'en';
  fixture.session = { user: { id: 'fixture' }, access_token: 'first' };
  fixture.focused = true;
  let visits = 0;
  let zone = 'Asia/Tokyo';
  fixture.rpc.mockImplementation(async (name) => {
    if (name === 'get_group_time_zones') return { data: {
      released: true, personTimeZone: zone, organization: { timeZone: 'Europe/Berlin' },
      chapters: [{ chapterId: 'selected', timeZone: 'America/Phoenix' }],
      memberClock: { chapterId: 'selected', timeZone: 'America/Los_Angeles' },
    }, error: null };
    expect(name).toBe('record_member_home_return');
    visits += 1;
    return { data: { enabled: true, welcomeBack: visits === 2 }, error: null };
  });
  const resume = () => act(async () => { for (const listener of fixture.listeners) listener('active'); });
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-08T14:59Z') });
  const screen = await render(<HomeScreen />);
  try {
    expect(visits).toBe(1);
    vi.setSystemTime(new Date('2026-03-08T15:00Z'));
    fixture.session = { ...fixture.session, access_token: 'refreshed' };
    await screen.rerender(<HomeScreen />);
    expect(visits).toBe(1);
    await resume();
    expect(visits).toBe(2);
    await press(getExposed(screen.container, 'Show my full Home'));
    zone = 'America/Los_Angeles';
    await resume();
    expect(visits).toBe(2);
    fixture.focused = false;
    await screen.rerender(<HomeScreen />);
    vi.setSystemTime(new Date('2026-03-10T07:00Z'));
    await resume();
    expect(visits).toBe(2);
    fixture.focused = true;
    await screen.rerender(<HomeScreen />);
    expect(visits).toBe(3);
    expect(screen.container.textContent).not.toContain('Show my full Home');
  } finally {
    await screen.unmount();
    fixture.session = null;
    fixture.focused = false;
    fixture.rpc.mockReset();
    forgetHomeReturnDecisions();
    vi.useRealTimers();
  }
});

it.each<[NativeLanguage, string]>([
  ['en', 'Your worker workspace could not be loaded securely. Check your connection and try again.'],
  ['es', 'Tu espacio de trabajador no se pudo cargar de forma segura. Revisa tu conexión y vuelve a intentarlo.'],
])('shows the Home workspace failure in %s before a dashboard is available', async (language, message) => {
  fixture.language = language;
  fixture.workspaceError = 'Your worker workspace could not be loaded securely. Check your connection and try again.';
  const screen = await render(<HomeScreen />);
  try {
    expect(screen.container.textContent).toContain(message);
    if (language === 'es') expect(screen.container.textContent).not.toContain(fixture.workspaceError);
  } finally {
    fixture.workspaceError = null;
    await screen.unmount();
  }
});

it.each<[NativeLanguage, 'ios' | 'android', string]>([
  ['en', 'ios', 'Account'],
  ['es', 'android', 'Cuenta'],
])('names the Home quick action for the Account screen in %s', async (language, os, label) => {
  setPlatform(os);
  fixture.language = language;
  fixture.push.mockClear();
  const screen = await render(<HomeScreen />);
  try {
    const quickActions = getExposed(screen.container, nativeUiText(language)('Quick actions')).parentElement!;
    await press(getExposed(quickActions, label));
    expect(fixture.push).toHaveBeenCalledExactlyOnceWith('/account');
  } finally {
    await screen.unmount();
  }
});

// #14107: Home is a known origin, so full Compass opened from its quick
// action offers only what fits Home, which is nothing.
it.each<[NativeLanguage, 'ios' | 'android']>([
  ['en', 'ios'],
  ['es', 'android'],
])('opens full Guide from Home naming Home as its origin in %s on %s', async (language, os) => {
  setPlatform(os);
  fixture.language = language;
  fixture.push.mockClear();
  const screen = await render(<HomeScreen />);
  try {
    const quickActions = getExposed(screen.container, nativeUiText(language)('Quick actions')).parentElement!;
    await press(getExposed(quickActions, nativeUiText(language)('Ask the Guide')));
    expect(fixture.push).toHaveBeenCalledExactlyOnceWith({ pathname: '/compass', params: { from: 'home' } });
  } finally {
    await screen.unmount();
    setPlatform('ios');
  }
});

it.each<[NativeLanguage, 'ios' | 'android', string]>([
  ['en', 'ios', 'Campaign resources'],
  ['es', 'android', 'Recursos de la campaña'],
])('labels the Home shortcut with the My campaign page name in %s', async (language, os, label) => {
  setPlatform(os);
  fixture.language = language;
  fixture.push.mockClear();
  const screen = await render(<HomeScreen />);
  try {
    await press(getExposed(screen.container, label));
    expect(fixture.push).toHaveBeenCalledExactlyOnceWith('/campaign');
  } finally {
    await screen.unmount();
  }
});

it.each<['android' | 'ios', number]>([
  ['android', Node.DOCUMENT_POSITION_FOLLOWING],
  ['ios', Node.DOCUMENT_POSITION_PRECEDING],
])('keeps the drawer row clear of worker updates on %s', async (os, expectedOrder) => {
  setPlatform(os);
  fixture.showMemberUpdate = true;
  const screen = await render(<HomeScreen />);
  try {
    const row = screen.container.querySelector('[data-testid="drawer-handle-row"]')!;
    const update = screen.container.querySelector('[data-testid="member-update"]')!;
    expect(row.compareDocumentPosition(update)).toBe(expectedOrder);
  } finally {
    fixture.showMemberUpdate = false;
    setPlatform('ios');
    await screen.unmount();
  }
});

// #12824 (ios-steward-074, ios-admin-069, android-advisor-009 and the rest):
// staff hats were offered the member's Find my steward on Home.
describe('Home Quick actions by the hat worn', () => {
  it.each([
    { roles: [] as string[], finder: true },
    { roles: ['steward'], finder: false },
    { roles: ['coordinator'], finder: false },
    { roles: ['admin'], finder: false },
  ])('offers Find my committee contact only to a worker (roles $roles)', async ({ roles, finder }) => {
    for (const language of ['en', 'es'] satisfies ('en' | 'es')[]) {
      Object.assign(fixture, { language, roles, width: 402, fontScale: 1 });
      fixture.tileStyles.clear();
      const screen = await render(<HomeScreen />);
      try {
        const t = nativeUiText(language);
        expect(fixture.tileStyles.has(t('Find my committee contact'))).toBe(finder);
        expect(fixture.tileStyles.has(t('Account'))).toBe(true);
      } finally {
        await screen.unmount();
        fixture.roles = [];
      }
    }
  });
});

// #12824 (ios-advisor-020, ios-admin-375, ios-vp-021, android-advisor-010):
// the member's own issue banner showed under every staff hat.
it.each([
  { roles: [] as string[], banner: true },
  { roles: ['advisor'], banner: false },
  { roles: ['admin'], banner: false },
  { roles: ['vp'], banner: false },
])('shows the worker issue banner only without a staff hat (roles $roles)', async ({ roles, banner }) => {
  Object.assign(fixture, { language: 'en', roles, width: 402, fontScale: 1 });
  const screen = await render(<HomeScreen />);
  try {
    expect((screen.container.textContent ?? '').includes('fixture-issue-signal-card')).toBe(banner);
  } finally {
    await screen.unmount();
    fixture.roles = [];
  }
});

describe('Home Quick actions at larger system text sizes', () => {

  it.each([
    { os: 'ios', width: 402, fontScale: 1, tileWidth: '48%' },
    { os: 'ios', width: 402, fontScale: 3.571, tileWidth: '100%' },
    { os: 'ios', width: 320, fontScale: 3.571, tileWidth: '100%' },
    { os: 'android', width: 320, fontScale: 2, tileWidth: '100%' },
  ] satisfies { os: 'ios' | 'android'; width: number; fontScale: number; tileWidth: string }[])('sets tile widths and label font sizes on $os at $width pt and $fontScale×', async ({ os, width, fontScale, tileWidth }) => {
    setPlatform(os);
    for (const language of ['en', 'es'] satisfies ('en' | 'es')[]) {
      Object.assign(fixture, { language, width, fontScale });
      fixture.tileStyles.clear();
      fixture.labelStyles.clear();
      const screen = await render(<HomeScreen />);
      try {
        const t = nativeUiText(language);
        for (const key of quickLabels) {
          const label = t(key);
          const tile = fixture.tileStyles.get(label);
          const text = fixture.labelStyles.get(label);
          expect(tile?.width, label).toBe(tileWidth);
          const role = key === 'Ask the Guide' ? button.primary : button.secondary;
          expect(tile, label).toMatchObject({
            backgroundColor: role.fill, borderColor: role.edge, borderWidth: button.edgeWidth,
            borderRadius: button.radius, minHeight: 104,
          });
          expect(text?.style.color, label).toBe(role.label);
          expect(tile?.height, label).toBeUndefined();
          expect(tile?.maxHeight, label).toBeUndefined();
          const availableWidth = (width - 32) * Number.parseFloat(tileWidth) / 100 - 32 - 2 * button.edgeWidth;
          const allowedScale = wordFitMultiplier(label, 16, availableWidth) ?? 1;
          const actualFontSize = (text?.style.fontSize ?? 0) * (text?.allowFontScaling === false ? 1 : fontScale);
          expect(actualFontSize, label).toBeCloseTo(16 * Math.min(fontScale, allowedScale), 3);
        }
      } finally {
        await screen.unmount();
      }
    }
  });

  it('discards the old grid measurement on rotation before a new layout arrives', async () => {
    setPlatform('ios');
    Object.assign(fixture, { language: 'en', width: 402, fontScale: 1, autoMeasureGrid: false, onGridLayout: undefined });
    const screen = await render(<HomeScreen />);
    try {
      const narrowLayout = { nativeEvent: { layout: { width: 196 } } };
      const portraitLayoutHandler = fixture.onGridLayout;
      await act(async () => { portraitLayoutHandler?.(narrowLayout); });
      expect(fixture.tileStyles.get('Notifications')?.width).toBe('100%');

      fixture.width = 800;
      await screen.rerender(<HomeScreen />);
      expect(fixture.tileStyles.get('Notifications')?.width).toBe('23.5%');
      await act(async () => { portraitLayoutHandler?.(narrowLayout); });
      expect(fixture.tileStyles.get('Notifications')?.width).toBe('23.5%');

      fixture.width = 402;
      await screen.rerender(<HomeScreen />);
      expect(fixture.tileStyles.get('Notifications')?.width).toBe('48%');
      await act(async () => { fixture.onGridLayout?.(narrowLayout); });
      expect(fixture.tileStyles.get('Notifications')?.width).toBe('100%');
    } finally {
      fixture.autoMeasureGrid = true;
      fixture.onGridLayout = undefined;
      await screen.unmount();
    }
  });
});

it.each([402, 768, 1440])('keeps the mounted Android Home feed at full height at width %i as navigation minimizes and returns', async (width) => {
  const { HomeCarousel } = await vi.importActual<typeof import('../../components/HomeCarousel')>('../../components/HomeCarousel');
  const { resetHomeScrollOffset, syncHomeAwayFromTop } = await import('../../lib/chrome');
  setPlatform('android');
  const previous = { width: fixture.width, autoMeasureGrid: fixture.autoMeasureGrid };
  fixture.width = width;
  fixture.captureNativeStyles = true;
  fixture.autoMeasureGrid = false;
  let screen: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const mounted = await render(createElement(HomeCarousel, null, createElement('p', null, 'Home feed')));
    screen = mounted;
    const bottomMargin = () => {
      const box: ViewStyle = JSON.parse(mounted.container.firstElementChild?.getAttribute('data-native-style') ?? '{}');
      return box.marginBottom ?? 0;
    };
    expect(mounted.container.textContent).toContain('Home feed');
    expect(bottomMargin()).toBe(0);
    await act(async () => { syncHomeAwayFromTop(320); });
    expect(bottomMargin()).toBe(0);
    await act(async () => { syncHomeAwayFromTop(0); });
    expect(bottomMargin()).toBe(0);
  } finally {
    await screen?.unmount();
    resetHomeScrollOffset();
    fixture.captureNativeStyles = false;
    Object.assign(fixture, previous);
    setPlatform('ios');
  }
});


it.each(['android', 'ios'] satisfies ('android' | 'ios')[])('reserves one in-feed drawer row clear of the Android tab overlay on %s', async (os) => {
  setPlatform(os);
  const screen = await render(<HomeScreen />);
  try {
    const rows = screen.container.querySelectorAll('[data-testid="drawer-handle-row"]');
    const summary = [...screen.container.querySelectorAll('[aria-label]')].find((view) =>
      ['Worker summary', 'Resumen del trabajador'].includes(view.getAttribute('aria-label') ?? ''));
    expect(rows).toHaveLength(1);
    expect(summary).toBeTruthy();
    const order = rows[0]!.compareDocumentPosition(summary!);
    expect(order).toBe(os === 'android' ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING);
  } finally {
    await screen.unmount();
    setPlatform('ios');
  }
});

describe('Home spacing (record 12862, Home area)', () => {
  it('lets quick action tiles fill the row to the content edge, so an odd last tile spans the row', () => {
    const home = readFileSync(join(__dirname, '../../../app/(tabs)/home.tsx'), 'utf8');
    expect(home).toContain("quick: { flexGrow: 1, minHeight: 104,");
  });

  it('puts each announcement and steward-message icon on the eyebrow\'s first line', () => {
    const cards = readFileSync(join(__dirname, 'HomeTakeoverCards.tsx'), 'utf8');
    expect(cards).toContain("head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },");
    expect(cards).toContain('headIcon: { marginTop: (EYEBROW_LINE_HEIGHT - EYEBROW_ICON_SIZE) / 2 },');
    expect(cards.match(/style=\{styles\.headIcon\}/gu)).toHaveLength(2);
  });
});

describe('Rights spacing (record 12862, feature rights area)', () => {
  it('keeps the lesson link\'s 48 pt target without adding its empty half-height to the card', () => {
    const controls = readFileSync(join(__dirname, '../learning/LearningControls.tsx'), 'utf8');
    expect(controls).toContain('marginVertical: -(minimumTouchTarget - LINK_LINE_HEIGHT) / 2 },');
    expect(controls).toContain('link: { minHeight: minimumTouchTarget,');
  });

  it('puts a meta row\'s chip on the eyebrow\'s first line', () => {
    const lived = readFileSync(join(__dirname, '../LiveLivedInScreens.tsx'), 'utf8');
    expect(lived).toContain("meta: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },");
  });
});

describe('Account spacing (record 12862, account area)', () => {
  it('anchors the avatar to the name, puts the Refresh row in a card', () => {
    const account = readFileSync(join(__dirname, '../../../app/(tabs)/account.tsx'), 'utf8');
    expect(account).toContain("identity: { flexDirection: 'row', alignItems: 'flex-start' },");
    expect(account).toMatch(/<Card>\n\s+<SettingRow icon="refresh-outline" title=\{refreshButtonLabel\} body=\{refreshButtonDescription\} divider=\{false\}>/u);
  });

  it('keeps the haptic status line silent and spaceless until it speaks, and centres the test button', () => {
    const haptic = readFileSync(join(__dirname, '../HapticPreferencesCard.tsx'), 'utf8');
    expect(haptic).toContain('statusLine ? null : styles.silentStatus]');
    expect(haptic).toContain("silentStatus: { height: 0, marginTop: -spacing.sm, overflow: 'hidden' },");
    expect(haptic).toContain("testButton: { alignItems: 'center', borderRadius: button.radius,");
  });
});

describe('Meetings spacing (record 12862, feature meetings area)', () => {
  it('starts the record-actions words on the text column and closes the meeting card with them', () => {
    const actions = readFileSync(join(__dirname, '../../components/ConnectedRecordActions.tsx'), 'utf8');
    expect(actions).toContain("trigger: { minHeight: minimumTouchTarget, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: spacing.sm, marginLeft: -spacing.sm },");
    const lived = readFileSync(join(__dirname, '../LiveLivedInScreens.tsx'), 'utf8');
    const card = lived.slice(lived.indexOf("<MetaRow label={t('EVENT')}"), lived.indexOf('</Card>; };'));
    expect(card.indexOf('<WorkflowActions kind="event"')).toBeGreaterThan(card.indexOf("accessibilityRole=\"radiogroup\""));
  });

  // #13103 (ios-coordinator-383): the 48 pt trigger row centres its words, so
  // 14 pt of it sat empty under "Event actions" on top of the card padding.
  it('takes back the empty half of the trigger row where it ends the meeting card', () => {
    const actions = readFileSync(join(__dirname, '../../components/ConnectedRecordActions.tsx'), 'utf8');
    expect(actions).toContain('triggerText: { fontSize: 15, lineHeight: 20,');
    const lived = readFileSync(join(__dirname, '../LiveLivedInScreens.tsx'), 'utf8');
    expect(lived).toContain('const RECORD_ACTIONS_TRIGGER_LINE = 20;');
    expect(lived).toContain('eventActionsEnd: { marginBottom: -(minimumTouchTarget - RECORD_ACTIONS_TRIGGER_LINE) / 2 },');
    const card = lived.slice(lived.indexOf("<MetaRow label={t('EVENT')}"), lived.indexOf('</Card>; };'));
    expect(card).toMatch(/<EventActionsEnd>\s*<WorkflowActions kind="event"[^>]*\/>\s*<\/EventActionsEnd>\s*$/);
    // #13414: WorkflowActions draws nothing when signed out or
    // when the draft reads failed; the overlap then goes, so the card keeps
    // its whole 16 pt bottom padding.
    expect(lived).toContain("style={empty ? null : styles.eventActionsEnd} onLayout={(event) => setEmpty(event.nativeEvent.layout.height === 0)}");
    // The style sits after the points chip's styles, under its own comment.
    expect(lived).toMatch(/pillFigureText: \{[^}]*\},\n  \/\/ The record-actions trigger's line height[^\n]*\n  eventActionsEnd:/);
    // The negative margin is smaller than the card's padding, so the whole
    // 48 pt target stays inside the card.
    expect((48 - 20) / 2).toBeLessThan(16);
  });
});

describe('Activity spacing (record 12862, notifications area)', () => {
  it('keeps the 48 pt targets without dead bands, and holds the dot and chevron in place', () => {
    const activity = readFileSync(join(__dirname, '../../../app/notifications.tsx'), 'utf8');
    expect(activity).toContain('marginVertical: -(minimumTouchTarget - META_ACTION_LINE_HEIGHT) / 2 },');
    expect(activity).toContain("rowTitleTarget: { minHeight: minimumTouchTarget, justifyContent: 'center', marginVertical: -(minimumTouchTarget - TITLE_LINE_HEIGHT) / 2 },");
    expect(activity).toContain("titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm },");
    expect(activity.match(/: <View style=\{styles\.chevronSlot\} \/>\}/gu)).toHaveLength(2);
  });
});

describe('Remaining spacing (record 12862, closing pass)', () => {
  const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');

  it('draws no empty pinned Pulse slot and keeps striped Home cards on the shared text edge', () => {
    expect(read('../SavedPulseCharts.tsx')).toContain("if (position !== 'catalogue' && !shown.length && !errorText && !chartNotice && !(canBuild && editing) && !sharing) return panel;");
    const why = read('./WhatMattersNow.tsx');
    // #12869: the stripe is the Card's accent inside its clip, so the card keeps
    // the shared padding and draws no left border.
    expect(why).toContain("card: { gap: spacing.xs },");
    expect(why).toContain('<Card hero={hero} accent={accent} style={styles.card}>');
    expect(why).toContain('headIcon: { marginTop: (REASON_LINE_HEIGHT - REASON_ICON_SIZE) / 2 },');
    expect(read('./HomeTakeoverCards.tsx')).toContain('card: { gap: spacing.sm, borderRadius: radii.md },');
    expect(read('./HomeTakeoverCards.tsx')).not.toContain('borderLeftWidth');
  });
});

describe('Forms spacing (record 13103, forms and questions area)', () => {
  // android-steward-137: a long form name wrapped the shared row and dropped
  // its status chip under the title on the left.
  it('keeps a form card status chip on the first line of a long name', () => {
    const screens = readFileSync(join(__dirname, '../LiveFeatureScreens.tsx'), 'utf8');
    const card = screens.slice(screens.indexOf("<Heading level={2}>{t('Your forms')}</Heading>"), screens.indexOf("t('Download filing copy')"));
    expect(card).toContain('<View style={[styles.titleRow, largerText ? styles.titleStack : null]}>');
    expect(card).toContain("<View style={largerText ? null : styles.titleText}><Heading level={3}>{formName(form) || t('Form name unavailable')}</Heading></View>");
    expect(card).not.toContain('<View style={styles.row}>');
    expect(screens).toContain("  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },");
    expect(screens).toContain('  titleText: { flex: 1, minWidth: 0 },');
    // #12808: the chip is the shared StatusPill (24 pt: a 16 pt line plus 4 pt
    // above and below), one heading-3 line tall give or take a point.
    expect(screens).toContain('return <StatusPill label={label} tone={tone} />;');
    const pill = readFileSync(join(__dirname, '../../components/StatusPill.tsx'), 'utf8');
    expect(pill).toContain('export const STATUS_PILL_HEIGHT = 24;');
    expect(pill).toContain('pillText: { fontSize: 12, lineHeight: 16,');
    expect(readFileSync(join(__dirname, '../../components/ui.tsx'), 'utf8')).toContain('heading3: { ...typeface.heading, fontSize: 17, lineHeight: 23 },');
  });
});

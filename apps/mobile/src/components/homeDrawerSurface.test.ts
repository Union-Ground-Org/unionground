import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as React from 'react';
import { TabRouter } from 'expo-router/build/react-navigation/routers/TabRouter';
import { getItemAsync } from 'expo-secure-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { contrastRatio } from '../theme/contrast';
import palette from '../theme/palette.json';
import { featureGroupsForRoles, MEMBER_FEATURE_GROUPS, type HatFunctionGroup } from '../lib/hatFunctions';
import { guidedDestinationGroups, INACTIVE_ONBOARDING_GUIDE, type OnboardingGuide } from '../lib/onboardingGuide';

// Execute the shipped components, replacing only native/context boundaries.
// The tiny hook host rerenders FunctionDeck after its real edit action. Storage
// hydration is deliberately outside this render/action test's scope.
const runtime = vi.hoisted(() => ({
  peerUnread: 0, os: 'ios', pathname: '/home', bottom: 34, hidden: true, reveal: { value: 1 }, awayFromTop: false, screenReader: false,
  states: [] as unknown[], cursor: 0, fontScale: 1, effects: [] as (() => unknown)[],
  themeKey: 'union-ground-dark' as keyof typeof palette,
  push: vi.fn((_href: string): void => undefined),
}));
vi.mock('react', async (original) => ({
  ...await original<typeof React>(),
  useContext: () => null,
  useMemo: (factory: () => unknown) => factory(),
  useCallback: <T,>(callback: T) => callback,
  // Effects are recorded, not run, so a test can run the ones it checks.
  useEffect: (effect: () => unknown) => { runtime.effects.push(effect); },
  useSyncExternalStore: (_subscribe: () => () => void, getSnapshot: () => unknown) => getSnapshot(),
  useState: (initial: unknown) => {
    const index = runtime.cursor++;
    if (index >= runtime.states.length) runtime.states[index] = initial;
    return [runtime.states[index], (next: unknown) => {
      runtime.states[index] = typeof next === 'function' ? next(runtime.states[index]) : next;
    }];
  },
}));
vi.mock('react-native', () => ({
  Keyboard: { dismiss: () => {} },
  Platform: { get OS() { return runtime.os; } },
  Animated: { View: 'Animated.View' },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView',
  useWindowDimensions: () => ({ width: 393, height: 852, scale: 3, fontScale: runtime.fontScale }),
}));
vi.mock('expo-router/unstable-native-tabs', () => ({
  NativeTabs: Object.assign(() => null, {
    Trigger: Object.assign(() => null, { Icon: () => null, Label: () => null, Badge: () => null }),
  }),
}));
vi.mock('expo-router', () => ({
  usePathname: () => runtime.pathname, useRouter: () => ({ push: runtime.push }),
  useNavigation: () => ({ getState: () => ({ routes: [{ key: 'tabs', name: '(tabs)' }] }) }),
  useRoute: () => ({ key: 'tabs' }),
}));
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaInsetsContext: (await import('react')).createContext(null), useSafeAreaInsets: () => ({ top: 59, bottom: runtime.bottom, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// #13762: + and its choices are the chooser's own tests; this one is the drawer.
vi.mock('./PlusChooser', () => ({ PlusChooser: () => null }));
vi.mock('./PersonalReminderSheet', () => ({ PersonalReminderSheet: () => null }));
vi.mock('./AppFeedbackSheet', () => ({ AppFeedbackSheet: () => null }));
vi.mock('../features/usePlusChooser', () => ({ usePlusChooser: () => ({ choices: [], choose: () => undefined }) }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(async () => undefined) }));
vi.mock('../lib/chrome', () => ({
  homeDrawerReveal: runtime.reveal, requestHomeScrollToTop: vi.fn(),
  useDockSuppressed: () => runtime.hidden, useHomeAwayFromTop: () => runtime.awayFromTop,
}));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => runtime.screenReader }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  dashboard: runtime.peerUnread ? { member: { id: 'reader', chapterID: 'chapter' } } : null,
  session: runtime.peerUnread ? { user: { id: 'reader' } } : null,
  mode: runtime.peerUnread ? 'authenticated' : 'signedOut', previewHat: null,
}) }));
vi.mock('../features/PeerInbox', () => ({ usePeerInbox: () => ({
  items: runtime.peerUnread ? [{ id: 'pair', peerName: 'Rosa Dale', peerInitials: 'RD', messages: [], unreadCount: runtime.peerUnread }] : [],
}) }));
vi.mock('../data/useChannels', () => ({
  useChannelStore: () => ({
    subscribe: () => () => undefined,
    getVersion: () => 0,
    // The tab host settles its badge on the store status
    // (BUG-UG-MOBILE-MESSAGES-TAB-BADGE-COUNTS-DIRECT-THREADS-ONLY-20260914).
    status: () => 'ready',
    channels: () => [],
  }),
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette[runtime.themeKey] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), impact: vi.fn() } }));
vi.mock('../services/supabase', () => ({}));
vi.mock('../services/memberSwitches', () => ({ useMemberNavigationLabels: () => ({}) }));
vi.mock('./PressableScale', () => ({ PressableScale: () => null }));
vi.mock('./ui', () => ({ Body: () => null, SearchField: () => null }));
vi.mock('./Text', () => ({ Text: 'Text', TextInput: 'TextInput' })); // the app's Text, as the react-native stand-in draws it (#8928)

const { default: TabLayout } = await import('../../app/(tabs)/_layout');
const { syncTabRootScroll } = await import('../lib/tabRootScroll');
const { FunctionDeck } = await import('./FunctionDeck');
const { FontScaleRelayout } = await import('./FontScaleRelayout');
type Element = React.ReactElement<{
  children?: React.ReactNode; accessibilityLabel?: string; onPress?: () => void;
  value?: string; onChangeText?: (value: string) => void;
  style?: unknown; name?: string; disableAutomaticContentInsets?: boolean; minimizeBehavior?: string; hidden?: boolean;
  backBehavior?: Parameters<typeof TabRouter>[0]['backBehavior'];
}>;
function elements(node: React.ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
function text(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  return React.isValidElement(node) ? text((node as Element).props.children) : '';
}
function renderDeck(groups: HatFunctionGroup[] = []) {
  runtime.cursor = 0;
  return FunctionDeck({ width: 298.68, height: 852, topPad: 67, bottomPad: 114, groups, onHome: vi.fn(), shortcutScope: 'test' });
}
function control(tree: React.ReactNode, label: string) {
  const result = elements(tree).find(node => node.props.accessibilityLabel === label);
  if (!result) throw new Error(`Missing control: ${label}`);
  return result;
}
beforeEach(() => {
  runtime.os = 'ios'; runtime.pathname = '/home'; runtime.bottom = 34;
  runtime.screenReader = false;
  runtime.hidden = true; runtime.states = []; runtime.cursor = 0; runtime.awayFromTop = false; runtime.effects = [];
  runtime.themeKey = 'union-ground-dark'; runtime.fontScale = 1;
  runtime.peerUnread = 0;
  runtime.push.mockClear();
  // Node's JSX transform may use classic React; Expo uses the same element API.
  vi.stubGlobal('React', React);
});
afterEach(() => vi.unstubAllGlobals());

function tabRouterForLayout() {
  const tabBar = elements(TabLayout()).find(node => node.props.minimizeBehavior !== undefined);
  if (!tabBar) throw new Error('Missing native tab host');
  const routeNames = elements(tabBar.props.children).flatMap(node => node.props.name ? [node.props.name] : []);
  // Expo NativeTabs delegates tab actions to TabRouter and defaults to initialRoute.
  const router = TabRouter({ initialRouteName: 'home', backBehavior: tabBar.props.backBehavior ?? 'initialRoute' });
  const options = { routeNames, routeParamList: {}, routeGetIdList: {} };
  function apply(state: ReturnType<typeof router.getInitialState>, action: Parameters<typeof router.getStateForAction>[1]) {
    const next = router.getStateForAction(state, action, options);
    if (next?.stale !== false) throw new Error(`TabRouter did not produce a complete state for ${action.type}`);
    return next;
  }
  return { router, options, apply };
}

describe('native tab Back on Android', () => {
  it('returns to the previously selected tab on Android system Back after starting at Home', () => {
    runtime.os = 'android';
    const { router, options, apply } = tabRouterForLayout();
    const home = router.getInitialState(options);
    const messages = apply(home, { type: 'JUMP_TO', payload: { name: 'campaign' } });
    const work = apply(messages, { type: 'JUMP_TO', payload: { name: 'work' } });
    const backToMessages = apply(work, { type: 'GO_BACK' });
    expect(backToMessages.routes[backToMessages.index]?.name).toBe('campaign');
    const backToHome = apply(backToMessages, { type: 'GO_BACK' });
    expect(backToHome.routes[backToHome.index]?.name).toBe('home');
  });

  it('returns to Home from a directly opened tab without prior history', () => {
    runtime.os = 'android';
    runtime.pathname = '/work';
    const { router, options, apply } = tabRouterForLayout();
    const direct = router.getRehydratedState({ routes: [{ name: 'work' }] }, options);
    const afterBack = apply(direct, { type: 'GO_BACK' });
    expect(afterBack.routes[afterBack.index]?.name).toBe('home');
  });
});

describe('native drawer bottom surface', () => {
  it('keeps all Android tabs reachable after scrolling Home with TalkBack on', () => {
    runtime.os = 'android';
    runtime.hidden = false;
    const renderTabs = () => {
      runtime.cursor = 0;
      const tree = elements(TabLayout());
      const tabs = tree.find(node => node.props.minimizeBehavior !== undefined);
      if (!tabs) throw new Error('Missing native tab host');
      return { tree, tabs };
    };
    runtime.awayFromTop = true;
    const minimized = renderTabs();
    expect(minimized.tabs.props.hidden).toBe(true);
    expect(control(minimized.tree, 'Home, navigation minimized')).toBeTruthy();

    // #12788 (option B): on Android the native bar always stays hidden; the
    // floating tab capsule carries all five tabs, and with TalkBack on Home
    // never condenses, so the capsule stays.
    const capsuleTabs = (tree: ReturnType<typeof renderTabs>['tree']) =>
      ((tree.find(node => Array.isArray((node.props as { tabs?: unknown }).tabs))?.props as { tabs?: { name: string }[] } | undefined)?.tabs)?.map(tab => tab.name) ?? null;
    expect(capsuleTabs(minimized.tree)).toBeNull();
    runtime.screenReader = true;
    const accessible = renderTabs();
    expect(accessible.tabs.props.hidden).toBe(true);
    expect(capsuleTabs(accessible.tree)).toEqual(['home', 'work', 'compass', 'campaign', 'account']);
    expect(elements(accessible.tabs.props.children).flatMap(node => node.props.name ?? []))
      .toEqual(['home', 'work', 'compass', 'campaign', 'account']);
    expect(accessible.tree.some(node => node.props.accessibilityLabel === 'Home, navigation minimized')).toBe(false);

    runtime.hidden = true;
    const drawer = renderTabs();
    expect(drawer.tabs.props.hidden).toBe(true);
    expect(capsuleTabs(drawer.tree)).toBeNull();
  });

  it('does not cover the bottom arc of the full-height iPhone Home scene', () => {
    expect(elements(TabLayout()).filter(node => node.type === 'Animated.View')).toHaveLength(0);
    expect(elements(TabLayout()).find(node => node.props.name === 'home')!.props.disableAutomaticContentInsets).not.toBe(true);
  });
  it.each([
    { bottom: 24, hidden: true }, { bottom: 48, hidden: true },
    { bottom: 24, hidden: false }, { bottom: 48, hidden: false },
  ])('opts every Android tab scene out of the bottom inset of the host with $bottom-point inset and hidden=$hidden', ({ bottom, hidden }) => {
    runtime.os = 'android'; runtime.bottom = bottom; runtime.hidden = hidden;
    const tree = elements(TabLayout());
    // Removing this option reintroduces Expo's bottom SafeAreaView, shrinking
    // the actual scene above system navigation even when the tabs are hidden.
    expect(tree.find(node => node.props.name === 'home')!.props.disableAutomaticContentInsets).toBe(true);
    // Once the real layers extend underneath system navigation, a filler band
    // would cover their lower corner, recreating the iPhone clipping defect.
    expect(tree.filter(node => node.type === 'Animated.View')).toHaveLength(0);
    // The October four-tab contract moves Compass, My union and Account
    // out of this host. All four opt out: beside an open foldable's column no
    // capsule hides the edge the inset would cut (record 15462).
    expect(tree.filter(node => node.props.name).map(node => node.props.name))
      .toEqual(['home', 'work', 'compass', 'campaign', 'account']);
    for (const name of ['work', 'compass', 'campaign', 'account']) {
      expect(tree.find(node => node.props.name === name)!.props.disableAutomaticContentInsets).toBe(true);
    }
  });
  it('brings the full iPhone tab bar back when Home returns to its top (#9607)', () => {
    runtime.hidden = false;
    const minimize = () => {
      runtime.cursor = 0;
      return elements(TabLayout()).find(node => node.props.minimizeBehavior)!.props.minimizeBehavior;
    };
    // At rest and while Home scrolls down, iOS condenses the bar on its own.
    expect(minimize()).toBe('onScrollDown');
    runtime.awayFromTop = true;
    expect(minimize()).toBe('onScrollDown');
    // Back at the top the bar is told 'never' for a moment, which expands it;
    // on Main it stayed the lone Home control until that control was tapped.
    runtime.awayFromTop = false;
    expect(minimize()).toBe('never');
    // Scrolling away again condenses it at once.
    runtime.awayFromTop = true;
    expect(minimize()).toBe('onScrollDown');
  });
  // #13568: every tab folds, not only Home.
  it('lets every iPhone tab root fold the bar and keeps pushed screens at the full bar', () => {
    runtime.hidden = false;
    const minimize = (pathname: string) => {
      runtime.pathname = pathname; runtime.cursor = 0; runtime.states = [];
      return elements(TabLayout()).find(node => node.props.minimizeBehavior)!.props.minimizeBehavior;
    };
    for (const tab of ['/home', '/work', '/compass', '/campaign', '/account']) expect(minimize(tab), tab).toBe('onScrollDown');
    expect(minimize('/conversation/1')).toBe('never');
    runtime.screenReader = true;
    expect(minimize('/messages')).toBe('never');
  });
  it('does not paint drawer chrome over a non-Home tab', () => {
    runtime.os = 'android'; runtime.pathname = '/account';
    expect(elements(TabLayout()).filter(node => node.type === 'Animated.View')).toHaveLength(0);
  });
});

// #12780 (ios-advisor-412, ios-coordinator-168, ios-steward-294): the list
// started below the status bar with its own clipped edge, so a scrolled card
// was cut flat under an empty band. It now runs to the screen's top edge.
describe('native drawer top edge', () => {
  const flat = (style: unknown): Record<string, unknown> => Array.isArray(style)
    ? Object.assign({}, ...style.map(flat)) : style && typeof style === 'object' ? style as Record<string, unknown> : {};

  it('lets the drawer list scroll under the status bar instead of clipping below it', () => {
    const scroll = elements(renderDeck()).find(node => node.type === 'ScrollView') as React.ReactElement<{ style?: unknown; contentContainerStyle?: unknown }>;
    expect(flat(scroll.props.style).marginTop ?? 0).toBe(0);
    const content = flat(scroll.props.contentContainerStyle);
    // The status bar space is the content's own padding, so nothing moves at rest.
    expect(content.paddingTop).toBe(67);
    expect(content.minHeight).toBe(852 - 114);
  });
});

describe('visible shortcut customization', () => {
  it.each(['chapter', 'organization'])('shows one membership and roles destination for %s administrators', (scope) => {
    const groups = scope === 'chapter' ? featureGroupsForRoles(['admin']) : featureGroupsForRoles([], ['admin']);
    const tree = renderDeck(groups);
    expect(elements(tree).filter((node) => node.props.accessibilityLabel === 'Roles & access')).toHaveLength(1);
    expect(elements(tree).filter((node) => node.props.accessibilityLabel === 'Campaign memberships')).toHaveLength(0);
    control(tree, 'Roles & access').props.onPress!();
    expect(runtime.push).toHaveBeenCalledExactlyOnceWith('/feature/chapter-memberships');
  });

  it('keeps a saved Roles & access shortcut and finds the same destination by its other name', async () => {
    const groups = featureGroupsForRoles(['admin']);
    vi.mocked(getItemAsync).mockResolvedValueOnce(JSON.stringify(['chapter-memberships']));
    renderDeck(groups);
    for (const effect of runtime.effects.splice(0)) effect();
    await Promise.resolve();
    control(renderDeck(groups), 'Customize shortcuts').props.onPress!();
    expect(control(renderDeck(groups), 'Remove Roles & access shortcut')).toBeTruthy();
    control(renderDeck(groups), 'Done customizing shortcuts').props.onPress!();
    for (const formerName of ['campaign roles', 'roles y acceso']) {
      control(renderDeck(groups), 'Search features').props.onChangeText!(formerName);
      const results = renderDeck(groups);
      expect(elements(results).filter((node) => node.props.accessibilityLabel === 'Roles & access')).toHaveLength(1);
      expect(elements(results).filter((node) => node.props.accessibilityLabel === 'Campaign memberships')).toHaveLength(0);
    }
  });

  it('keeps a saved Scan check-ins shortcut and finds one Meetings desk in both languages', async () => {
    const groups = featureGroupsForRoles(['steward']);
    vi.mocked(getItemAsync).mockResolvedValueOnce(JSON.stringify(['steward-checkins']));
    renderDeck(groups);
    for (const effect of runtime.effects.splice(0)) effect();
    await Promise.resolve();
    control(renderDeck(groups), 'Customize shortcuts').props.onPress!();
    expect(control(renderDeck(groups), 'Remove Meetings desk shortcut')).toBeTruthy();
    control(renderDeck(groups), 'Done customizing shortcuts').props.onPress!();
    for (const formerName of ['Scan check-ins', 'Escanear registros de asistencia']) {
      control(renderDeck(groups), 'Search features').props.onChangeText!(formerName);
      const results = renderDeck(groups);
      expect(elements(results).filter((node) => node.props.accessibilityLabel === 'Meetings desk')).toHaveLength(1);
      control(results, 'Meetings desk').props.onPress!();
      expect(runtime.push).toHaveBeenLastCalledWith('/feature/events-desk');
    }
  });

  it.each<{ spotlight: OnboardingGuide['spotlight']; showAll: boolean; expected: string }>([
    { spotlight: 'member-support', showAll: false, expected: '/feature/member-support?source=onboarding' },
    { spotlight: 'member-support', showAll: true, expected: '/feature/member-support?source=onboarding' },
    { spotlight: 'events', showAll: false, expected: '/feature/member-support' },
    { spotlight: null, showAll: false, expected: '/feature/member-support' },
  ])('opens Worker support once from its shortcut and once after unpinning: $spotlight / $showAll', ({ spotlight, showAll, expected }) => {
    const union = MEMBER_FEATURE_GROUPS.find((group) => group.key === 'union')!;
    const sourceGroups = [{ ...union, items: union.items.filter((item) => item.key === 'member-support') }];
    const groups = guidedDestinationGroups(sourceGroups, {
      ...INACTIVE_ONBOARDING_GUIDE, spotlight, progressiveDisclosureActive: spotlight !== null,
    }, showAll);
    const targets = elements(renderDeck(groups)).filter((node) => node.props.accessibilityLabel === 'Worker support');
    expect(targets).toHaveLength(1);
    for (const target of targets) target.props.onPress!();
    control(renderDeck(groups), 'Customize shortcuts').props.onPress!();
    control(renderDeck(groups), 'Remove Worker support shortcut').props.onPress!();
    control(renderDeck(groups), 'Done customizing shortcuts').props.onPress!();
    const unpinned = elements(renderDeck(groups)).filter((node) => node.props.accessibilityLabel === 'Worker support');
    expect(unpinned).toHaveLength(1);
    unpinned[0]!.props.onPress!();
    expect(runtime.push.mock.calls).toEqual([[expected], [expected]]);
    expect(sourceGroups[0]!.items[0]!.href).toBe('/feature/member-support');
  });

  it.each(Object.keys(palette) as (keyof typeof palette)[])('keeps pressed text readable in %s', (key) => {
    runtime.themeKey = key;
    const edit = control(renderDeck(), 'Customize shortcuts');
    const style = Object.assign({}, ...(edit.props.style as (state: { pressed: boolean }) => object[])({ pressed: true })) as { opacity?: number; backgroundColor: string };
    const label = elements(edit.props.children).find(node => node.type === 'Text');
    expect(label).toBeDefined();
    const foreground = Object.assign({}, ...(label!.props.style as object[])).color as string;
    // A Pressable's opacity composites the whole pill over the drawer canvas.
    const composite = (hex: string) => '#' + [1, 3, 5].map(offset => {
      const alpha = style.opacity ?? 1;
      const value = parseInt(hex.slice(offset, offset + 2), 16) * alpha
        + parseInt(palette[key].muted.slice(offset, offset + 2), 16) * (1 - alpha);
      return Math.round(value).toString(16).padStart(2, '0');
    }).join('');
    expect(contrastRatio(composite(style.backgroundColor), composite(foreground))).toBeGreaterThanOrEqual(4.5);
  });
  it('labels the edit action, enters editing, and visibly offers Done to return', () => {
    const edit = control(renderDeck(), 'Customize shortcuts');
    expect(text(edit.props.children)).toContain('Customize');
    edit.props.onPress!();
    const done = control(renderDeck(), 'Done customizing shortcuts');
    expect(text(done.props.children)).toContain('Done');
    done.props.onPress!();
    expect(text(control(renderDeck(), 'Customize shortcuts').props.children)).toContain('Customize');
  });
  // Record 14723: at the largest text size the Customize label split as
  // "Personaliz / ar" and rows as "Rewar / ds". Each label grows only while its
  // longest word fits its line; the rows share one size; neither line is read
  // from the label's own width, so the fit cannot shrink itself.
  it('keeps every longest word whole at the largest size, with one size for all rows', () => {
    runtime.fontScale = 3.12;
    const groups = featureGroupsForRoles(['steward']);
    type FitProps = { allowFontScaling?: boolean; onLayout?: (event: { nativeEvent: { layout: { width: number; height: number; x: number; y: number } } }) => void; style?: object[]; children?: unknown };
    const flat = (props: FitProps) => Object.assign({}, ...((props.style ?? []) as object[])) as { fontSize: number };
    const edit = elements(control(renderDeck(groups), 'Customize shortcuts').props.children).find(node => node.type === 'Text')!.props as FitProps;
    expect(edit.allowFontScaling).toBe(false);
    expect(flat(edit).fontSize).toBeGreaterThan(14);
    expect(flat(edit).fontSize * 'Customize'.length * 0.7).toBeLessThanOrEqual(393 - 2 * 16 - 2 * 12 - 16 - 4 + 0.001);
    const rowTexts = () => elements(renderDeck(groups)).filter(node => node.type === 'Text' && (node.props as FitProps).onLayout).map(node => node.props as FitProps);
    // #14727: before any row reports its width the rows are
    // already fitted, from the row's own geometry, so the first frame never
    // draws an uncapped word.
    const first = rowTexts();
    expect(first.every(row => row.allowFontScaling === false)).toBe(true);
    const firstLine = 393 - 2 * 16 - 2 - 2 * 12 - 36 - 2 * 12 - 18;
    for (const row of first) {
      const longest = Math.max(...String(row.children).split(/\s+/u).map(word => word.length));
      expect(flat(row).fontSize * longest * 0.7).toBeLessThanOrEqual(firstLine + 0.001);
    }
    rowTexts()[0]!.onLayout!({ nativeEvent: { layout: { width: 200, height: 40, x: 0, y: 0 } } });
    const rows = rowTexts();
    expect(rows.length).toBeGreaterThan(3);
    const sizes = new Set(rows.map(row => flat(row).fontSize));
    expect(sizes.size).toBe(1);
    const [size] = [...sizes];
    for (const row of rows) {
      expect(row.allowFontScaling).toBe(false);
      const longest = Math.max(...String(row.children).split(/\s+/u).map(word => word.length));
      expect(size! * longest * 0.7).toBeLessThanOrEqual(200 + 0.001);
    }
  });
  // Record 14763: SHORTCUTS split as SHORTCUT / S at the largest size. The
  // all-capitals headings take the rows' whole-word fit with the caps letter
  // width, on the whole rail line; every group name shares one size.
  it('keeps the all-capitals drawer headings whole at the largest size and unchanged at the default', () => {
    const groups = featureGroupsForRoles(['steward']);
    type FitProps = { allowFontScaling?: boolean; style?: object | object[]; children?: unknown };
    const flat = (props: FitProps) => Object.assign({}, ...[props.style ?? []].flat(Infinity) as object[]) as { fontSize: number; textTransform?: string };
    const headings = () => elements(renderDeck(groups)).filter(node => node.type === 'Text' && flat(node.props as FitProps).textTransform === 'uppercase').map(node => node.props as FitProps);
    runtime.fontScale = 1;
    const resting = headings();
    expect(resting.some(heading => heading.children === 'Shortcuts')).toBe(true);
    expect(resting.length).toBeGreaterThan(2);
    for (const heading of resting) { expect(heading.allowFontScaling).toBeUndefined(); expect(flat(heading).fontSize).toBe(13); }
    runtime.fontScale = 3.12;
    const largest = headings();
    // The deck's rail line: the drawer (298.68 in renderDeck) less the page padding.
    const line = 298.68 - 2 * 16;
    const drawn = (heading: FitProps) => heading.allowFontScaling === false ? flat(heading).fontSize : 13 * 3.12;
    for (const heading of largest) {
      const longest = Math.max(...String(heading.children).split(/\s+/u).map(word => word.length));
      expect(drawn(heading) * longest * 0.85, String(heading.children)).toBeLessThanOrEqual(line + 0.001);
      expect(drawn(heading)).toBeGreaterThan(13);
    }
    // SHORTCUTS needs the fit at this size: on Main it drew at the full system size and split.
    const shortcuts = largest.find(heading => heading.children === 'Shortcuts')!;
    expect(shortcuts.allowFontScaling).toBe(false);
    const groupSizes = new Set(largest.filter(heading => heading.children !== 'Shortcuts').map(drawn));
    expect(groupSizes.size).toBe(1);
  });
  it('gives the visible edit label a token-paired surface and full-height touch target', () => {
    const edit = control(renderDeck(), 'Customize shortcuts');
    const styles = (edit.props.style as (state: { pressed: boolean }) => object[])({ pressed: false });
    expect(Object.assign({}, ...styles)).toMatchObject({ minHeight: 48, backgroundColor: palette['union-ground-dark'].secondary });
    const label = elements(edit.props.children).find(node => node.type === 'Text');
    expect(label).toBeDefined();
    expect(Object.assign({}, ...(label!.props.style as object[]))).toMatchObject({ color: palette['union-ground-dark'].secondaryForeground });
  });


  it('keeps a saved Campaign memberships shortcut and finds the same destination by its former name', async () => {
    const groups = featureGroupsForRoles(['admin']);
    vi.mocked(getItemAsync).mockResolvedValueOnce(JSON.stringify(['chapter-memberships']));
    renderDeck(groups);
    for (const effect of runtime.effects.splice(0)) effect();
    await Promise.resolve();
    control(renderDeck(groups), 'Customize shortcuts').props.onPress!();
    expect(control(renderDeck(groups), 'Remove Roles & access shortcut')).toBeTruthy();
    control(renderDeck(groups), 'Done customizing shortcuts').props.onPress!();
    for (const formerName of ['Campaign memberships', 'Afiliaciones a campañas']) {
      control(renderDeck(groups), 'Search features').props.onChangeText!(formerName);
      const results = renderDeck(groups);
      expect(elements(results).filter((node) => node.props.accessibilityLabel === 'Roles & access')).toHaveLength(1);
      expect(elements(results).filter((node) => node.props.accessibilityLabel === 'Campaign memberships')).toHaveLength(0);
    }
  });
});

// BUG-UG-NATIVE-IOS-PILLS-KEEP-LAUNCH-TEXT-SIZE-FRAME-20261103 (#6976):
// launched at the largest iPhone text size and lowered to the default with the
// app open, the Customize pill kept its 274x145 pt launch frame. The drawer
// sits outside Screen's relayout, so its content now mounts again at a size
// change, and the decrease takes a fresh key like any other change.
describe('text size lowered while the app is open (#6976)', () => {
  // React Native's fontScale at the largest iPhone accessibility size.
  const LARGEST = 3.571;
  function mountedAt(fontScale: number) {
    runtime.fontScale = fontScale;
    const deck = renderDeck(MEMBER_FEATURE_GROUPS);
    const relayout = elements(deck).find(node => node.type === FontScaleRelayout);
    if (!relayout) throw new Error('Missing FontScaleRelayout');
    return { deck, mounted: FontScaleRelayout(relayout.props) as Element };
  }

  it('mounts the Customize pill again when the size drops from the largest to the default', () => {
    const largest = mountedAt(LARGEST).mounted;
    expect(control(largest, 'Customize shortcuts').type).toBe('Pressable');
    const lowered = mountedAt(1).mounted;
    expect(control(lowered, 'Customize shortcuts').type).toBe('Pressable');
    expect(lowered.key).toBe('font-scale-1000');
    expect(lowered.key).not.toBe(largest.key);
    // A re-render at the same size keeps the key, so nothing remounts.
    expect(mountedAt(1).mounted.key).toBe(lowered.key);
  });

  it('keeps an upward change remounting and the whole drawer page under the key', () => {
    const lowered = mountedAt(1);
    const raised = mountedAt(LARGEST);
    expect(raised.mounted.key).not.toBe(lowered.mounted.key);
    // The scroll view stays outside the key; every control inside it is under it.
    const scroll = elements(raised.deck).find(node => node.type === 'ScrollView')!;
    expect(React.Children.toArray(scroll.props.children).filter(React.isValidElement).map(node => node.type)).toEqual([FontScaleRelayout]);
    for (const label of ['Close and return to home', 'Customize shortcuts', 'Search features']) control(raised.mounted, label);
  });

  it('holds the search text above the remount, so a size change keeps it', () => {
    control(mountedAt(LARGEST).mounted, 'Search features').props.onChangeText!('vot');
    expect(control(mountedAt(1).mounted, 'Search features').props.value).toBe('vot');
  });
});

describe('Android native tab hit testing at prebuild', () => {
  const require = createRequire(import.meta.url);
  const { repairHiddenTabHitTesting } = require('../../plugins/with-android-hidden-tab-hit-testing.js') as {
    repairHiddenTabHitTesting: (source: string) => string;
  };
  const screensRoot = dirname(require.resolve('react-native-screens/package.json'));
  const bar = readFileSync(join(screensRoot,
    'android/src/main/java/com/swmansion/rnscreens/gamma/tabs/container/CustomBottomNavigationView.kt'), 'utf8');

  it('lets React Native traverse the bar only while it is visible', () => {
    const repaired = repairHiddenTabHitTesting(bar);
    expect(repaired).toContain('import com.facebook.react.uimanager.ReactPointerEventsView');
    expect(repaired).toContain('BottomNavigationView(context), ReactPointerEventsView');
    expect(repaired).toContain('get() = if (visibility == VISIBLE) PointerEvents.AUTO else PointerEvents.NONE');
    expect(repaired).toContain('super.setSelectedItemId(itemId)');
    expect(repairHiddenTabHitTesting(repaired)).toBe(repaired);
  });

  it('rejects changed anchors and partial applications', () => {
    expect(() => repairHiddenTabHitTesting(bar.replace('BottomNavigationView(context)', 'NewNavigationView(context)')))
      .toThrow(/anchors changed/);
    const patched = repairHiddenTabHitTesting(bar);
    expect(() => repairHiddenTabHitTesting(patched.replace('PointerEvents.NONE', 'PointerEvents.AUTO')))
      .toThrow(/anchors changed/);
    const partial = patched.replace(/import com\.facebook\.react\.uimanager\.(PointerEvents|ReactPointerEventsView)\n/g, '');
    expect(() => repairHiddenTabHitTesting(partial))
      .toThrow(/incomplete/);
  });
});

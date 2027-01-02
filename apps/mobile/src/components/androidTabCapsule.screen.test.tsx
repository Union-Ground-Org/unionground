// @vitest-environment jsdom
import { createContext, createElement as h, useContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { PeerInbox } from '../features/PeerInbox';
import { peerConversationsFrom } from '../lib/peerConversations';
import { resetSettledBadgeForTests } from '../lib/tabBadgeSettled';
import palette from '../theme/palette.json';

// BUG-UNIONGROUND-AUDIT-APPS-BOTTOM-BAR-OVERLAP-20261207 (#12788, option B):
// Android's tab bar is a floating capsule, not a full-width band. It carries
// the four tabs with their places, the selected tab, the Messages badge and
// 48dp targets, and asks the layout to switch or to scroll Home to its top.
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  // The stand-in View, widened once so it takes the recorded props as given.
  const standInView: unknown = rn.View;
  const BaseView = standInView as (props: Record<string, unknown>) => ReturnType<typeof h>;
  const View = (props: { style?: unknown } & Record<string, unknown>) =>
    h('div', { 'data-style': JSON.stringify(rn.StyleSheet.flatten(props.style as never) ?? {}) }, h(BaseView, props));
  return { ...rn, View };
});
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../services/supabase', () => ({}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./Text', () => ({ Text: ({ children }: { children?: ReactNode }) => h('span', null, children) }));

const { AndroidTabCapsule } = await import('./AndroidTabCapsule');
const { ANDROID_NATIVE_TAB_BAR_HEIGHT, ANDROID_TAB_CAPSULE_BOTTOM_GAP, ANDROID_TAB_CAPSULE_HEIGHT, tabRootContentInset, CHROME_CLEARANCE } = await import('../lib/chromeGeometry');

const TABS: Parameters<typeof AndroidTabCapsule>[0]['tabs'] = [
  { name: 'home', label: 'Home', accessibilityLabel: 'Home, 1 of 5', icon: 'home-outline', selectedIcon: 'home' },
  { name: 'work', label: 'My work', accessibilityLabel: 'My work, 2 of 5', icon: 'briefcase-outline', selectedIcon: 'briefcase', badge: 7 },
  { name: 'compass', label: 'Guide', accessibilityLabel: 'Guide, 3 of 5', icon: 'compass-outline', selectedIcon: 'compass' },
  { name: 'campaign', label: 'Campaign', accessibilityLabel: 'Campaign, 4 of 5', icon: 'flag-outline', selectedIcon: 'flag' },
  { name: 'account', label: 'Account', accessibilityLabel: 'Account, 5 of 5', icon: 'person-circle-outline', selectedIcon: 'person-circle' },
];

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

describe('Android floating tab capsule (#12788)', () => {
  it('is a tab list of five tabs with their places, the selected one marked, and a badge', async () => {
    const onSelect = vi.fn();
    screen = await render(h(AndroidTabCapsule, { tabs: TABS, current: 'work', onSelect }));
    const { container } = screen;
    expect(container.querySelector('[role="tablist"]')).not.toBeNull();
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(TABS.map((tab) => tab.accessibilityLabel));
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false', 'false']);
    expect(getExposed(container, 'My work, 2 of 5').textContent).toContain('7');
    expect(container.querySelector('[data-icon="briefcase"]')).not.toBeNull();
    expect(container.querySelector('[data-icon="home-outline"]')).not.toBeNull();
  });

  it('switches tabs, and on the selected tab says it is already selected', async () => {
    const onSelect = vi.fn();
    screen = await render(h(AndroidTabCapsule, { tabs: TABS, current: 'home', onSelect }));
    await press(getExposed(screen.container, 'Campaign, 4 of 5'));
    expect(onSelect).toHaveBeenLastCalledWith('campaign', false);
    await press(getExposed(screen.container, 'Home, 1 of 5'));
    expect(onSelect).toHaveBeenLastCalledWith('home', true);
  });

  it('floats as a capsule inside the band every tab root reserves, with 48dp targets', async () => {
    screen = await render(h(AndroidTabCapsule, { tabs: TABS, current: 'home', onSelect: vi.fn() }));
    const styles: Record<string, unknown>[] = [...screen.container.querySelectorAll('[data-style]')]
      .map((node): Record<string, unknown> => JSON.parse(node.getAttribute('data-style') ?? '{}') as Record<string, unknown>);
    const capsule = styles.find((style) => style.borderRadius === 999 && style.flexDirection === 'row');
    expect(capsule).toMatchObject({ minHeight: ANDROID_TAB_CAPSULE_HEIGHT, backgroundColor: palette['union-ground'].card });
    // Not a full-width band: the host sits in from both edges and above the gesture area.
    expect(styles.find((style) => style.position === 'absolute')).toMatchObject({ left: 12, right: 12, bottom: 24 + ANDROID_TAB_CAPSULE_BOTTOM_GAP });
    expect(ANDROID_TAB_CAPSULE_BOTTOM_GAP + ANDROID_TAB_CAPSULE_HEIGHT).toBeLessThanOrEqual(ANDROID_NATIVE_TAB_BAR_HEIGHT);
    expect(ANDROID_TAB_CAPSULE_HEIGHT).toBeGreaterThanOrEqual(48);
    // A tab root's last row clears the capsule by the chrome clearance.
    expect(tabRootContentInset(24, 'android')).toBe(24 + ANDROID_NATIVE_TAB_BAR_HEIGHT + CHROME_CLEARANCE);
  });
});

// Ledger 1742: mount the tab host and the real Android capsule. Only the
// platform-owned NativeTabs primitives and the data sources are stand-ins.
const port = vi.hoisted(() => ({
  language: 'en', reader: 'reader', chapter: 'a' as string | null | undefined, channelStatus: 'ready', direct: 1, channelUnread: 0,
  organization: 'org', dashboard: true, member: null as string | null, restricted: false, signedIn: true, mode: 'authenticated',
  confirmedMembership: false, folded: false, mayAdd: false, strip: false,
  stack: { index: 0, routes: [] as { key: string; name: string; params?: { show: string } }[] },
}));
const HostRoute = createContext<(typeof port.stack.routes)[number]>({ key: 'main-tabs', name: '(tabs)' });
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: port.mode, memberLanguage: port.language, session: port.signedIn ? { user: { id: port.reader } } : null,
  sessionRestricted: port.restricted, organizationID: port.organization,
  confirmedMembershipScope: port.confirmedMembership ? [{ chapterID: port.chapter, organizationID: port.organization }] : null,
  dashboard: port.dashboard ? { member: { id: port.member ?? port.reader, chapterID: port.chapter }, conversations: [
    { id: 'steward', title: 'Sam', unreadCount: port.direct },
  ] } : null,
}) }));
vi.mock('../data/useChannels', () => ({ useChannelStore: () => ({
  subscribe: () => () => {}, getVersion: () => 0, status: () => port.channelStatus,
  channels: () => port.channelUnread ? [{ id: 'space', name: 'Updates', topic: '', unread: port.channelUnread, messages: [] }] : [],
}) }));
vi.mock('expo-router', () => ({
  usePathname: () => '/work',
  useRouter: () => ({ navigate: vi.fn() }),
  useNavigation: () => ({ getState: () => port.stack }),
  useRoute: () => useContext(HostRoute),
  useLocalSearchParams: () => useContext(HostRoute).params ?? {},
}));
vi.mock('../lib/chrome', () => ({ useDockSuppressed: () => false, useHomeAwayFromTop: () => false }));
vi.mock('../lib/screenReader', () => ({ useScreenReader: () => false }));
vi.mock('../lib/tabRootScroll', () => ({ useTabRootFolded: () => port.folded, useTabRootPillCondensed: () => false }));
vi.mock('../lib/tabBarAction', () => ({ barCarriesPageAction: () => port.mayAdd, useWorkStrip: () => null, useTabStrip: () => port.strip ? h('button', { 'aria-label': 'Filter messages' }) : null }));
vi.mock('./PlusChooser', () => ({ PlusChooser: () => h('button', { 'aria-label': 'Add' }) }));
vi.mock('./PersonalReminderSheet', () => ({ PersonalReminderSheet: () => null }));
vi.mock('./AppFeedbackSheet', () => ({ AppFeedbackSheet: () => null }));
vi.mock('../features/usePlusChooser', () => ({ usePlusChooser: () => ({
  choices: port.mayAdd ? [{ key: 'message', label: 'Message', icon: 'chatbubble-outline', systemImage: 'message' }] : [],
  choose: () => undefined,
}) }));
vi.mock('./PressableScale', () => ({
  PressableScale: ({ accessibilityLabel }: { accessibilityLabel: string }) => h('button', { 'aria-label': accessibilityLabel }),
}));
vi.mock('expo-router/unstable-native-tabs', () => {
  type Props = { children?: ReactNode; hidden?: boolean; accessibilityLabel?: string };
  const visible = ({ children, hidden }: Props) => hidden ? null : h('span', null, children);
  const trigger = ({ children, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel }, children);
  const accessory = ({ children }: Props) => h('div', { 'data-accessory': '' }, children);
  return { NativeTabs: Object.assign(visible, {
    BottomAccessory: Object.assign(accessory, { usePlacement: () => 'regular' }),
    Trigger: Object.assign(trigger, { Icon: () => null, Label: visible, Badge: visible }),
  }) };
});
import TabLayout from '../../app/(tabs)/_layout';
import { ReadingRegions } from '../lib/readingRegions';

describe('Add on Messages opened from an issue (ledger 1816)', () => {
  afterEach(() => {
    port.folded = false;
    port.mayAdd = false;
    port.stack = { index: 0, routes: [] };
    setPlatform('ios');
  });

  it.each<{ os: 'ios' | 'android'; folded: boolean; tabLabel: string }>([
    { os: 'ios', folded: false, tabLabel: 'My work, 2 of 5' },
    { os: 'android', folded: false, tabLabel: 'My work, 2 of 5' },
    { os: 'android', folded: true, tabLabel: 'My work, navigation minimized' },
  ])('hides Add on the pushed host on $os (folded: $folded)', async ({ os, folded, tabLabel }) => {
    setPlatform(os);
    port.folded = folded;
    port.mayAdd = true;
    const ordinary = { key: 'main-tabs', name: '(tabs)', params: { show: 'case' } };
    const pushed = { key: 'case-tabs', name: '(tabs)', params: { show: 'case' } };
    const host = (route: typeof ordinary) => h(HostRoute.Provider, { key: route.key, value: route },
      h('div', { 'data-host': route.key }, h(TabLayout)));
    const inHost = (key: string) => {
      const container = screen?.container.querySelector(`[data-host="${key}"]`);
      if (!container) throw new Error(`Expected mounted host: ${key}`);
      return exposedNames(container);
    };

    port.stack = { index: 0, routes: [ordinary] };
    screen = await render(h('div', null, [host(ordinary)]));
    expect(inHost(ordinary.key)).toContain('Add');

    port.stack = { index: 2, routes: [ordinary, { key: 'case-1', name: 'issue/[id]' }, pushed] };
    await screen.rerender(h('div', null, [host(ordinary), host(pushed)]));
    expect(inHost(ordinary.key)).toContain('Add');
    expect(inHost(pushed.key)).toContain(tabLabel);
    expect(inHost(pushed.key)).not.toContain('Add');

    port.stack = { index: 0, routes: [ordinary] };
    await screen.rerender(h('div', null, [host(ordinary)]));
    expect(inHost(ordinary.key)).toContain('Add');
  });
});

describe('an open Android foldable (record 15462)', () => {
  beforeEach(() => {
    setPlatform('android');
    Object.assign(port, { language: 'en', mayAdd: true, folded: false, stack: { index: 0, routes: [{ key: 'main-tabs', name: '(tabs)' }] } });
  });
  afterEach(() => { Object.assign(port, { mayAdd: false, folded: false, strip: false }); setPlatform('ios'); });
  // The regions match the stand-in window; another size would be stale.
  const host = (verticalEdge: 0 | 2) => h(ReadingRegions.Provider, {
    value: { width: 390, height: 844, verticalEdge, divisions: [], occlusions: [] },
  }, h(TabLayout));

  it.each(['en', 'es'])('draws +, then the filters, then the five tabs in one column (%s)', async (language) => {
    port.language = language;
    port.strip = true;
    screen = await render(host(2));
    const rail = screen.container.querySelector('[data-testid="android-tab-rail"]');
    if (!rail) throw new Error('Expected the side column');
    // The unread count is part of the Messages tab, not a control of its own.
    const names = exposedNames(rail).filter(name => name !== '1');
    expect(names.slice(0, 2)).toEqual(['Add', 'Filter messages']);
    expect(names.slice(2)).toEqual(language === 'es'
      ? ['Inicio, 1 de 5', 'Mi trabajo, 2 de 5', 'Guía, 3 de 5', 'Campaña, 4 de 5', 'Cuenta, 5 de 5']
      : ['Home, 1 of 5', 'My work, 2 of 5', 'Guide, 3 of 5', 'Campaign, 4 of 5', 'Account, 5 of 5']);
    expect(exposedNames(screen.container).filter(name => name === 'Add')).toHaveLength(1);
  });

  it('keeps the column while the page scrolls, and goes back to one bottom bar on the cover', async () => {
    port.folded = true;
    screen = await render(host(2));
    expect(exposedNames(screen.container)).toContain('Home, 1 of 5');
    expect(exposedNames(screen.container)).not.toContain('Messages, navigation minimized');
    port.folded = false;
    await screen.rerender(host(0));
    expect(screen.container.querySelector('[data-testid="android-tab-rail"]')).toBeNull();
    expect(screen.container.querySelectorAll('[data-testid="android-tab-home"], [testid="android-tab-home"]').length).toBeLessThanOrEqual(1);
    expect(exposedNames(screen.container)).toContain('Home, 1 of 5');
  });
});

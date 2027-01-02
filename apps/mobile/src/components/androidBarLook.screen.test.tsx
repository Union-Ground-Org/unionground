// @vitest-environment jsdom
// #13762, seen on an Android release build on December 23, 2026: the selected
// tab's highlight was a square on every tab but the first one opened, and the
// strip's chips had no edge over white cards.
import { createElement as h, type ReactElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MyWorkRow } from '../lib/myWorkList';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

const port = vi.hoisted(() => ({
  views: {} as Record<string, { collapsable?: boolean; style?: unknown }>,
  chips: {} as Record<string, unknown>,
}));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  // Android from the start: a style sheet reads the platform once, when its file loads.
  native.setPlatform('android');
  return {
    ...native,
    View: (props: Parameters<typeof native.View>[0] & { testID?: string; collapsable?: boolean }) => {
      if (props.testID) port.views[props.testID] = props;
      return native.View(props);
    },
    Pressable: (props: Parameters<typeof native.Pressable>[0]) => {
      const style: unknown = props.style;
      if (props.accessibilityLabel) port.chips[props.accessibilityLabel] = typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style;
      return native.Pressable(props);
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: 'en' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/tabBarAction', () => ({ usePublishWorkStrip: () => undefined }));
vi.mock('./ScreenKeyboardReveal', () => ({ useRevealAboveKeyboard: () => ({}) }));
vi.mock('./Text', () => ({ Text: ({ children }: { children?: ReactNode }) => h('span', null, children), TextInput: () => null }));
vi.mock('./ui', () => import('../testing/uiStandIn'));

import { AndroidTabCapsule } from './AndroidTabCapsule';
import { MessagesStrip } from './MessagesStrip';
import { PulseStrip } from './PulseStrip';
import { useWorkKindFilter } from '../features/MyWorkFilterBar';
import { StyleSheet } from 'react-native';

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; port.views = {}; port.chips = {}; });

const TABS = [
  { name: 'home', label: 'Home', accessibilityLabel: 'Home, 1 of 5', icon: 'home-outline', selectedIcon: 'home' },
  { name: 'work', label: 'My work', accessibilityLabel: 'My work, 2 of 5', icon: 'briefcase-outline', selectedIcon: 'briefcase' },
] as const;

it('keeps every tab\'s highlight a real rounded view, so it is still a pill once its tab is selected', async () => {
  screen = await render(h(AndroidTabCapsule, { tabs: TABS, current: 'home', onSelect: vi.fn() }));
  for (const name of ['home', 'work']) {
    const highlight = port.views[`android-tab-${name}-highlight`];
    expect(highlight?.collapsable, name).toBe(false);
    expect(StyleSheet.flatten(highlight?.style as never), name).toMatchObject({ borderRadius: 999 });
  }
});

function WorkStrip() {
  const row = { title: 'Row', place: '', due: null, priority: null, status: 'open', done: false, href: '/work' } as const;
  const rows: MyWorkRow[] = [{ ...row, kind: 'form', key: 'form-1' }, { ...row, kind: 'vote', key: 'vote-1' }];
  return useWorkKindFilter(rows, 'owner', false, true, true).strip;
}

it.each<[string, ReactElement, string]>([
  ['Messages', h(MessagesStrip, { options: ['all', 'dms'], selected: 'all', onSelect: vi.fn() }), 'DMs'],
  ['Pulse', h(PulseStrip, { searchOpen: false, onToggleSearch: vi.fn(), weekOpen: true, onToggleWeek: vi.fn(), showChartSwitch: false, chartStyle: 'columns', onSelectChartStyle: vi.fn() }), 'Search'],
  ['My work', h(WorkStrip), 'Forms'],
])('draws an edge around the chips of the %s strip on Android', async (_page, strip, chip) => {
  screen = await render(strip);
  expect(StyleSheet.flatten(port.chips[chip] as never)).toMatchObject({ borderWidth: StyleSheet.hairlineWidth, borderColor: palette['union-ground'].border });
});

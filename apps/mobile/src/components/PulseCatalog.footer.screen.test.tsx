// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import type { PulseCard } from '../lib/pulseCatalog';
import { resolveTheme } from '../theme/tokens';

// #13699: Load older weeks sat inside the card's expand Pressable,
// which a screen reader on iPhone treats as one element, so the button could
// not be reached on its own. The shared stand-in groups a pressable's
// children the same way (its rule 1), so these read what VoiceOver can land on.
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: 'en', dashboard: null }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true, reduceMotionKnown: () => true }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children?: unknown }) => children, SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-svg', async () => {
  const { createElement } = await import('react');
  const group = ({ children }: { children?: ReactNode }) => createElement('g', null, children);
  return { default: group, Text: group, Line: group, Rect: group, Circle: group, Path: group, Polyline: group };
});

import { PulseCatalogCard } from './PulseCatalog';

const card: PulseCard = {
  id: 'history-chapter-meeting_checkins', title: 'Meeting check-ins by week', category: 'meetings', period: 'Since Nov 2',
  countedFrom: 'Meeting check-ins.', notCounted: 'RSVPs.', rows: [{ label: 'Check-ins', value: 27 }],
};

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

it('lets a screen reader reach Load older weeks apart from the card it sits in', async () => {
  const onOpen = vi.fn(), loadOlder = vi.fn();
  screen = await render(h(PulseCatalogCard, { card, onOpen, footerAction: { label: 'Load older weeks', onPress: loadOlder } }));
  const expand = getExposed(screen.container, /^Meeting check-ins by week\. .*Expand/);
  const older = getExposed(screen.container, 'Load older weeks');
  expect(expand.contains(older)).toBe(false);
  await press(older);
  expect(loadOlder).toHaveBeenCalledTimes(1);
  expect(onOpen).not.toHaveBeenCalled();
  await press(expand);
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it('keeps a card with no footer button one control, as before', async () => {
  screen = await render(h(PulseCatalogCard, { card, onOpen: vi.fn() }));
  expect(exposedNames(screen.container).filter((name) => name.startsWith('Meeting check-ins by week'))).toHaveLength(1);
  expect(exposedNames(screen.container)).not.toContain('Load older weeks');
});

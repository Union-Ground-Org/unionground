// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// #16088: beside the two buttons of a minus and plus row, a phone 320 points wide leaves
// about 20 points for the label, and "Starts" or "Empieza" broke between letters.
type Drawn = { style?: unknown; children?: ReactNode };
const phone = vi.hoisted(() => ({ width: 390, fontScale: 1 }));
let views: Record<string, unknown>[] = [];
vi.mock('react-native', async () => {
  const base = await import('../testing/reactNativeStandIn');
  return {
    ...base,
    useWindowDimensions: () => ({ width: phone.width, height: 568, scale: 2, fontScale: phone.fontScale }),
    View: (props: Drawn) => { views.push(base.StyleSheet.flatten([props.style]) as Record<string, unknown>); return h(base.View, props); },
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, push: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
// The row lives in the booking hours card; what the card reads and writes stays out of this test.
vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../services/supabase', () => ({}));
vi.mock('../services/livedIn', () => ({}));
vi.mock('../services/haptics', () => ({ haptics: {} }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (words: string) => words }) }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
const { Stepper } = await import('./AppointmentHoursCard');

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

it.each([
  [320, 1, true], [359, 1, true], [360, 1, false], [390, 1, false], [390, 1.3, true],
])('at %i points and text scale %f the buttons may go under the label: %s', async (width, fontScale, under) => {
  Object.assign(phone, { width, fontScale });
  views = [];
  screen = await render(h(Stepper, {
    label: 'Empieza', value: '9:00 a. m.', earlier: 'Empezar antes', later: 'Empezar después', context: 'lunes', disabled: false,
    onEarlier: () => undefined, onLater: () => undefined,
  }));
  const row = views.filter((style) => style.justifyContent === 'space-between');
  expect(row).toHaveLength(1);
  expect(row[0]?.flexWrap).toBe(under ? 'wrap' : undefined);
  // Under the label the buttons keep the width both of them need, and it fits the narrowest card.
  expect(views.map((style) => style.minWidth)).toContain(228);
});

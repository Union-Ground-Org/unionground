// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-BOX-INSIDE-BOX-20261207 (#12884), feature actions:
// a Button on a Card draws no shadow of its own, so a card never shows a
// second elevation level inside it (ios-member-329: "Join action" and the Pay
// tools buttons cast a shadow on their card). A Button off a card keeps its
// level-1 contact shadow. Read from the style the shared Button renders.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { elevation } from '../theme/elevation';

const pressed = vi.hoisted(() => ({ styles: new Map<string, Record<string, unknown>>(), resting: new Map<string, unknown>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  // Records the flattened style and resting shadow each Button hands its surface.
  PressableScale: ({ style, resting, accessibilityLabel, children }: { style?: unknown; resting?: unknown; accessibilityLabel?: string; children?: ReactNode }) => {
    const flat = ([style].flat(Infinity) as (Record<string, unknown> | null)[])
      .reduce<Record<string, unknown>>((merged, part) => (part ? { ...merged, ...part } : merged), {});
    pressed.styles.set(String(accessibilityLabel), flat);
    pressed.resting.set(String(accessibilityLabel), resting);
    return h('div', { role: 'button', 'aria-label': accessibilityLabel }, children);
  },
}));
const { render } = await import('../testing/reactNativeStandIn');
const { Button, Card } = await import('./ui');

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; pressed.styles.clear(); pressed.resting.clear(); });

describe('a Button on a Card', () => {
  it('rests flat on the card and keeps its contact shadow off a card', async () => {
    const view = await render(h('div', null,
      h(Card, null, h(Button, { label: 'Join action', onPress: () => undefined }), h(Button, { label: 'Compare rates', variant: 'secondary', onPress: () => undefined })),
      h(Button, { label: 'Off the card', onPress: () => undefined }),
    ));
    unmount = () => view.unmount();
    for (const label of ['Join action', 'Compare rates']) {
      const style = pressed.styles.get(label)!;
      expect(style.shadowOpacity, label).toBe(0);
      expect(style.elevation, label).toBe(0);
      expect(pressed.resting.get(label), label).toBe(elevation.level0);
    }
    const off = pressed.styles.get('Off the card')!;
    expect(off.shadowOpacity).toBe(elevation.level1.shadowOpacity);
    expect(off.elevation).toBe(elevation.level1.elevation);
    expect(pressed.resting.get('Off the card')).toBe(elevation.level1);
    expect(Number(off.shadowOpacity)).toBeGreaterThan(0);
  });
});

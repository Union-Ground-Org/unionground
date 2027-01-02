// @vitest-environment jsdom
// UX-UNIONGROUND-AUDIT-APPS-CARD-EDGES-UNEVEN-20261207 (#12869): a card's
// accent stripe is drawn inside the card's own rounded clip, not as a thick
// left border that bends round the corners and pushes the text column in.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

const drawn = vi.hoisted(() => ({ views: [] as Record<string, unknown>[] }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  const flat = (style: unknown) => Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean));
  // Records every view's flattened style, so the clip and stripe can be read.
  const View = (props: { style?: unknown; children?: ReactNode }) => {
    drawn.views.push(flat(props.style));
    return standIn.View(props as never);
  };
  return { ...standIn, View, Animated: { ...standIn.Animated, View } };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
const { render } = await import('../testing/reactNativeStandIn');
const { Card } = await import('./ui');
const { radii } = await import('../theme/tokens');

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => { await unmount?.(); unmount = null; drawn.views.length = 0; });

async function draw(node: ReturnType<typeof h>) {
  const view = await render(node);
  unmount = () => view.unmount();
}

describe('a card accent stripe', () => {
  it('sits in a clip that follows the card corner, with no left border on the card', async () => {
    await draw(h(Card, { accent: '#0E4034', style: { borderRadius: radii.md } }, 'Committee wrote to you'));
    const card = drawn.views[0]!;
    expect(card.borderLeftWidth).toBeUndefined();
    const clip = drawn.views.find((style) => style.overflow === 'hidden')!;
    expect(clip).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: radii.md });
    const stripe = drawn.views.find((style) => style.backgroundColor === '#0E4034' && style.width === 4)!;
    expect(stripe).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 0 });
  });

  it('takes the card default corner when a screen sets none, and draws nothing without an accent', async () => {
    await draw(h(Card, { accent: '#EFA738' }, 'Announcement'));
    expect(drawn.views.find((style) => style.overflow === 'hidden')?.borderRadius).toBe(radii.lg);
    await unmount?.(); unmount = null; drawn.views.length = 0;
    await draw(h(Card, null, 'Plain'));
    expect(drawn.views.some((style) => style.overflow === 'hidden')).toBe(false);
  });
});

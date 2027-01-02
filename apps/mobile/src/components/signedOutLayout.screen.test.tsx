// @vitest-environment jsdom
import { createElement as h, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveTheme } from '../theme/tokens';

// Tooling ledger 1307; #13542:
// inside SignedOutLayoutContext the shared Button takes the
// package's 10 corner, Card its 16 corner and Screen the column's side padding;
// outside it they keep the pill, 24 and 16. SignedOutLayout sets the context in
// every state, signed in too.
const runtime = vi.hoisted(() => ({
  mode: 'signedOut',
  width: 412,
  buttons: new Map<string, Record<string, unknown>>(),
  cards: new Map<string, Record<string, unknown>>(),
  content: [] as Record<string, unknown>[],
}));
const isStyle = (candidate: unknown): boolean => Boolean(candidate) && typeof candidate === 'object';
const flatten = (style: unknown): Record<string, unknown> => (Array.isArray(style)
  ? Object.assign({}, ...((style.flat(Infinity) as unknown[]).filter(isStyle) as Record<string, unknown>[]))
  : isStyle(style) ? style as Record<string, unknown> : {});

vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  function CardView({ testID, style, children }: PropsWithChildren<{ testID?: string; style?: unknown }>) {
    if (testID) runtime.cards.set(testID, flatten(style));
    return h('div', null, children);
  }
  function ScreenScroll({ contentContainerStyle, children }: PropsWithChildren<{ contentContainerStyle?: unknown }>) {
    runtime.content.push(flatten(contentContainerStyle));
    return h('div', null, children);
  }
  return {
    ...native,
    useWindowDimensions: () => ({ width: runtime.width, height: 915, scale: 3, fontScale: 1 }),
    Animated: { ...native.Animated, View: CardView, ScrollView: ScreenScroll },
  };
});
vi.mock('./PressableScale', () => ({
  PressableScale: ({ accessibilityLabel, style, children }: PropsWithChildren<{ accessibilityLabel?: string; style?: unknown }>) => {
    if (accessibilityLabel) runtime.buttons.set(accessibilityLabel, flatten(style));
    return h('div', null, children);
  },
  usePressSpring: () => ({}),
}));
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaView: (await import('../testing/reactNativeStandIn')).View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground') }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: runtime.mode }) }));

import { render, type Rendered } from '../testing/reactNativeStandIn';
import { radii, spacing } from '../theme/tokens';
import { SignedOutLayoutContext } from '../theme/signedOutLayout';
import { SignedOutLayout } from './SignedOutLayout';
import { ReadingFrame } from '../lib/readingRegions';
import { Button, Card, Screen } from './ui';

let view: Rendered | null = null;
beforeEach(() => {
  runtime.mode = 'signedOut';
  runtime.width = 412;
  runtime.buttons.clear();
  runtime.cards.clear();
  runtime.content = [];
});
afterEach(async () => { await view?.unmount(); view = null; });

const page = () => h(Screen, null,
  h(Card, { testID: 'card' }, h(Button, { label: 'Back to sign in', variant: 'secondary', onPress: () => undefined })));

describe('the shared parts on and off the signed-out screens', () => {
  it('centres the same legal page within its usable pane when the window folds', async () => {
    runtime.width = 951;
    const draw = (width: number) => h(ReadingFrame.Provider, {
      value: { width, height: 669, contentWidth: width - 54 },
    }, h(SignedOutLayout, null, page()));
    view = await render(draw(951));
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(288);
    await view.rerender(draw(452));
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(39);
    await view.rerender(draw(360));
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(20);
  });

  it('keep the pill, the 24 card and the 16 page padding outside the signed-out layout', async () => {
    view = await render(page());
    expect(runtime.buttons.get('Back to sign in')?.borderRadius).toBe(radii.pill);
    expect(runtime.cards.get('card')?.borderRadius).toBe(radii.lg);
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(spacing.lg);
  });

  it('take the 10 control corner, the 16 card corner and the column padding inside it', async () => {
    view = await render(h(SignedOutLayoutContext.Provider, { value: { gutter: 46 } }, page()));
    expect(runtime.buttons.get('Back to sign in')?.borderRadius).toBe(10);
    expect(runtime.cards.get('card')?.borderRadius).toBe(16);
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(46);
  });
});

// Button system B on the signed-out screens only.
describe('button system B on the signed-out screens', () => {
  const inLayout = (child: ReturnType<typeof h>) => h(SignedOutLayoutContext.Provider, { value: { gutter: 46 } }, child);

  it('keeps today\'s mint secondary off the signed-out screens', async () => {
    view = await render(h(Button, { label: 'Sign in with single sign-on', variant: 'secondary', onPress: () => undefined }));
    expect(runtime.buttons.get('Sign in with single sign-on')?.backgroundColor).toBe(resolveTheme('union-ground').secondary);
  });
});

describe('SignedOutLayout, the wrapper of the legal screens and Saved guides and notes', () => {
  it.each([
    [360, 20],
    [412, 46],
  ])('signed out on a %s-wide phone, centres the 320 column with %s on each side', async (width, gutter) => {
    runtime.width = width;
    view = await render(h(SignedOutLayout, null, page()));
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(gutter);
    expect(runtime.buttons.get('Back to sign in')?.borderRadius).toBe(10);
    expect(runtime.cards.get('card')?.borderRadius).toBe(16);
  });

  it.each(['authenticated', 'mfaRequired', 'booting'])('keeps the same column, corners and buttons when the app is %s', async (mode) => {
    runtime.mode = mode;
    view = await render(h(SignedOutLayout, null, page()));
    expect(runtime.content.at(-1)?.paddingHorizontal).toBe(46);
    expect(runtime.buttons.get('Back to sign in')?.borderRadius).toBe(10);
    expect(runtime.buttons.get('Back to sign in')?.backgroundColor).toBe('#FFFDF8');
    expect(runtime.cards.get('card')?.borderRadius).toBe(16);
  });
});

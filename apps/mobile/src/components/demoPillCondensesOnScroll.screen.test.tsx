// @vitest-environment jsdom
// #12784 option A: on Messages, Pulse and Work the
// labelled DEMO pill condenses to the compact corner pill once the tab
// scrolls, and comes back when the tab returns to its top.
import { act, createElement as h, type ComponentProps, type PropsWithChildren } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveTheme } from '../theme/tokens';

const runtime = vi.hoisted(() => ({
  onScroll: null as ((event: NativeSyntheticEvent<NativeScrollEvent>) => void) | null,
  condensed: new Map<string, boolean>(),
}));

vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  function ScreenScroll({ onScroll, children }: PropsWithChildren<{ onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void }>) {
    runtime.onScroll = onScroll ?? null;
    return h('div', null, children);
  }
  return { ...native, Animated: { ...native.Animated, ScrollView: ScreenScroll } };
});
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

import { render, type Rendered } from '../testing/reactNativeStandIn';
import { DEMO_PILL_CONDENSE_OFFSET, demoPillCondensed } from '../lib/chromeGeometry';
import { setFocusedTabPath, useTabRootPillCondensed } from '../lib/tabRootScroll';
import { Screen } from './ui';

function Probe({ path }: { path: string }) {
  runtime.condensed.set(path, useTabRootPillCondensed(path));
  return null;
}

async function scrollTo(y: number) {
  await act(async () => runtime.onScroll?.({ nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 320, height: 2000 }, layoutMeasurement: { width: 320, height: 600 } } } as NativeSyntheticEvent<NativeScrollEvent>));
}

const probes = () => ['/campaign', '/account', '/work', '/home'].map((path) => h(Probe, { key: path, path }));

let view: Rendered | null = null;
afterEach(async () => {
  await view?.unmount();
  view = null;
  runtime.onScroll = null;
  runtime.condensed.clear();
  setFocusedTabPath(null);
});

describe('DEMO pill on a scrolled tab root', () => {
  it('condenses once the first line reaches the painted pill, not at rest', () => {
    // 28pt content start line less the pill's 18pt below the safe-area line.
    expect(DEMO_PILL_CONDENSE_OFFSET).toBe(10);
    expect(demoPillCondensed(-40)).toBe(false);
    expect(demoPillCondensed(0)).toBe(false);
    expect(demoPillCondensed(10)).toBe(false);
    expect(demoPillCondensed(10.5)).toBe(true);
    expect(demoPillCondensed(Number.NaN)).toBe(false);
  });

  it.each(['/campaign', '/work'])('condenses on %s while scrolled and restores at the top', async (path) => {
    setFocusedTabPath(`${path}/`);
    view = await render(h('div', null, h(Screen, { tabRoot: true }, null), ...probes()));
    expect(runtime.condensed.get(path)).toBe(false);
    await scrollTo(120);
    expect(runtime.condensed.get(path)).toBe(true);
    // The other tabs stay labelled.
    for (const other of ['/campaign', '/account', '/work', '/home'].filter((entry) => entry !== path)) {
      expect(runtime.condensed.get(other)).toBe(false);
    }
    // Pull-to-refresh overscroll is the top.
    await scrollTo(-30);
    expect(runtime.condensed.get(path)).toBe(false);
    await scrollTo(300);
    expect(runtime.condensed.get(path)).toBe(true);
    // A page that leaves (an inbox giving way to a loading state) leaves the pill labelled.
    await view.unmount();
    view = await render(h(Probe, { path }));
    expect(runtime.condensed.get(path)).toBe(false);
  });

  it('keeps momentum after a tab tap with the tab that scrolled', async () => {
    setFocusedTabPath('/campaign');
    view = await render(h('div', null, h(Screen, { tabRoot: true }, null), ...probes()));
    await scrollTo(200);
    // The person taps Pulse while the inbox is still gliding.
    setFocusedTabPath('/account');
    await scrollTo(260);
    expect(runtime.condensed.get('/campaign')).toBe(true);
    expect(runtime.condensed.get('/account')).toBe(false);
    await scrollTo(0);
    expect(runtime.condensed.get('/campaign')).toBe(false);
    expect(runtime.condensed.get('/account')).toBe(false);
  });

  it('ignores Home, pushed screens, sheets and sessions with no pill', async () => {
    setFocusedTabPath('/home');
    view = await render(h('div', null, h(Screen, { tabRoot: true }, null), ...probes()));
    await scrollTo(300);
    expect([...runtime.condensed.values()].some((condensed) => condensed)).toBe(false);
    await view.unmount();

    setFocusedTabPath('/campaign');
    const notReporting: ComponentProps<typeof Screen>[] = [{ tabRoot: true, scrollsTopChrome: true }, { tabRoot: true, layout: 'sheet' }, {}];
    for (const props of notReporting) {
      view = await render(h('div', null, h(Screen, props, null), ...probes()));
      await scrollTo(300);
      expect([...runtime.condensed.values()].some((condensed) => condensed)).toBe(false);
      await view.unmount();
    }

    // No pill mounted (a live account): nothing is learned or reported.
    setFocusedTabPath(null);
    view = await render(h('div', null, h(Screen, { tabRoot: true }, null), ...probes()));
    await scrollTo(300);
    expect([...runtime.condensed.values()].some((condensed) => condensed)).toBe(false);
  });
});

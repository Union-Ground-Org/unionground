// @vitest-environment jsdom
// #13579 area 3: the staff-only Mine | Chapter switch under the My work title.
import { act, createElement as h } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MyWorkScope } from '../lib/myWorkFilters';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';
import { MyWorkFilterBar } from './MyWorkFilterBar';

const port = vi.hoisted(() => ({
  app: { memberLanguage: 'en' } as Record<string, unknown>,
  // Ledger 1699: each segment's layout handler, and the switch's last style.
  layouts: {} as Record<string, (event: { nativeEvent: { layout: { y: number } } }) => void>,
  barStyle: null as unknown,
}));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    Pressable: (props: Parameters<typeof native.Pressable>[0] & { testID?: string; onLayout?: (event: { nativeEvent: { layout: { y: number } } }) => void }) => {
      if (props.testID && props.onLayout) port.layouts[props.testID] = props.onLayout;
      return native.Pressable(props);
    },
    View: (props: Parameters<typeof native.View>[0] & { testID?: string }) => {
      if (props.testID === 'my-work-filters') port.barStyle = props.style;
      return native.View(props);
    },
  };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));

let screen: Rendered | null = null;
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  port.app = { memberLanguage: 'en' };
  port.layouts = {};
  port.barStyle = null;
});

async function bar(scope: MyWorkScope, chapterWord?: string, onScope = vi.fn()) {
  screen = await render(h(MyWorkFilterBar, { scope, onScope, chapterWord }));
  return { container: screen.container, onScope };
}

it('shows Mine and Campaign as two tabs, one selected, and switches with one tap', async () => {
  const { container, onScope } = await bar('mine');
  expect(exposedNames(container)).toEqual(['Whose work', 'Mine', 'Campaign']);
  expect(getExposed(container, 'Mine').getAttribute('aria-selected')).toBe('true');
  expect(getExposed(container, 'Campaign').getAttribute('aria-selected')).toBe('false');
  await press(getExposed(container, 'Campaign'));
  expect(onScope).toHaveBeenCalledWith('chapter');
  // Pressing the choice already in force changes nothing.
  await press(getExposed(container, 'Mine'));
  expect(onScope).toHaveBeenCalledTimes(1);
});

it('names Campaign by the organization\'s own word when it has one', async () => {
  const { container } = await bar('chapter', 'Local');
  expect(getExposed(container, 'Local').getAttribute('aria-selected')).toBe('true');
});

it('reads in Spanish', async () => {
  port.app = { memberLanguage: 'es' };
  const { container } = await bar('chapter');
  expect(exposedNames(container)).toEqual(['De quién es el trabajo', 'Lo mío', 'Campaña']);
  expect(getExposed(container, 'Campaña').getAttribute('aria-selected')).toBe('true');
});

// Ledger 1699: at the largest text sizes Chapter wrapped under Mine inside one
// oversized pill; the switch now stacks the two as full-width rows instead.
it('stacks the two halves when they no longer fit side by side', async () => {
  const { container } = await bar('mine');
  const flat = () => JSON.stringify(port.barStyle);
  expect(flat()).not.toContain('"flexDirection":"column"');
  // Side by side: both halves on the same line, nothing changes.
  await act(async () => {
    port.layouts['my-work-scope-mine']?.({ nativeEvent: { layout: { y: 3 } } });
    port.layouts['my-work-scope-chapter']?.({ nativeEvent: { layout: { y: 3 } } });
  });
  expect(flat()).not.toContain('"flexDirection":"column"');
  // Chapter has wrapped below Mine: the switch stacks, and both stay tabs.
  await act(async () => {
    port.layouts['my-work-scope-chapter']?.({ nativeEvent: { layout: { y: 54 } } });
  });
  expect(flat()).toContain('"flexDirection":"column"');
  expect(exposedNames(container)).toEqual(['Whose work', 'Mine', 'Campaign']);
});


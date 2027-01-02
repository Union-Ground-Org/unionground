// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// The stand-in drops touches; the row listens for the end of one.
type Touch = (event: { nativeEvent: { pageX: number; pageY: number } }) => void;
const touches: { start?: Touch; end?: Touch } = {};
vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  return {
    ...rn,
    View: ({ onTouchStart, onTouchEnd, ...props }: Parameters<typeof rn.View>[0] & { onTouchStart?: Touch; onTouchEnd?: Touch; children?: ReactNode }) => {
      if (onTouchEnd) Object.assign(touches, { start: onTouchStart, end: onTouchEnd });
      return h(rn.View, props);
    },
  };
});
const drag = async (by: number) => act(async () => {
  touches.start?.({ nativeEvent: { pageX: 40, pageY: 10 } });
  touches.end?.({ nativeEvent: { pageX: 40 + by, pageY: 10 } });
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (key: string) => key }) }));
vi.mock('./FontScaleRelayout', () => ({ FontScaleRelayout: ({ children }: { children?: unknown }) => children }));

const { SideToolsFold } = await import('./SideToolsFold');

const strip = (name: string) => h('button', { 'aria-label': name });
const all = strip('All');
const fold = (current = all, hidden = false) => h(SideToolsFold, {
  strip: current, side: 'right', hidden, edges: { left: 0, right: 84 },
  position: { right: 24, top: 118, height: 100, width: 48 },
});

let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

it('opens the page tools from one button and closes them on a choice, a second tap or a tap outside', async () => {
  screen = await render(fold());
  const { container } = screen;
  expect(exposedNames(container)).toEqual(['Tools']);
  await press(getExposed(container, 'Tools'));
  expect(exposedNames(container)).toContain('All');
  expect(getExposed(container, 'Tools').getAttribute('aria-expanded')).toBe('true');

  // Taking a choice publishes a new strip.
  const dms = strip('DMs');
  await screen.rerender(fold(dms));
  expect(exposedNames(container)).toEqual(['Tools']);

  // The tool already chosen publishes nothing, and its tap still closes the
  // row; dragging the row along does not.
  await press(getExposed(container, 'Tools'));
  await drag(30);
  expect(exposedNames(container)).toContain('DMs');
  await drag(1);
  expect(exposedNames(container)).toEqual(['Tools']);

  await press(getExposed(container, 'Tools'));
  await press(getExposed(container, 'Tools'));
  expect(exposedNames(container)).toEqual(['Tools']);

  await press(getExposed(container, 'Tools'));
  await press(container.querySelector('[data-testid="side-tools-outside"]')!);
  expect(exposedNames(container)).toEqual(['Tools']);
});

it('steps aside while + shows its choices', async () => {
  screen = await render(fold());
  await press(getExposed(screen.container, 'Tools'));
  await screen.rerender(fold(all, true));
  expect(exposedNames(screen.container)).toEqual([]);
});

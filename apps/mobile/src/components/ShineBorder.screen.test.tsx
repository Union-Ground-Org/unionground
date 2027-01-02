// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';

type Layout = (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
const port = vi.hoisted(() => ({
  reduceMotion: false, layout: null as Layout | null, started: 0, stopped: 0,
}));

vi.mock('react-native', async () => {
  const rn = await import('../testing/reactNativeStandIn');
  const loop = () => ({ start: () => { port.started += 1; }, stop: () => { port.stopped += 1; } });
  const View = (props: Parameters<typeof rn.View>[0]) => {
    if (typeof props.onLayout === 'function') port.layout = props.onLayout as Layout;
    return rn.View(props);
  };
  const linear = (value: number) => value;
  return { ...rn, View, Easing: { linear, quad: linear, inOut: () => linear }, Animated: { ...rn.Animated, loop } };
});
vi.mock('react-native-svg', () => {
  const group = (name: string) => ({ children }: { children?: ReactNode }) => h(name, null, children);
  return {
    default: group('svg'), Defs: group('defs'), G: group('g'), LinearGradient: group('lineargradient'), Mask: group('mask'),
    Rect: ({ width }: { width?: number }) => h('rect', { 'data-width': width }),
    Stop: ({ stopColor }: { stopColor?: string }) => h('stop', { 'data-color': stopColor }),
  };
});
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => port.reduceMotion }));

const { ShineBorder } = await import('./ShineBorder');

let mounted: Rendered | null = null;
async function mount(paused = false) {
  mounted = await render(h(ShineBorder, { paused }, h('b', null, 'DEMO')));
  await act(async () => { port.layout?.({ nativeEvent: { layout: { width: 140, height: 26 } } }); });
  return mounted.container;
}
afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  Object.assign(port, { reduceMotion: false, layout: null, started: 0, stopped: 0 });
});

it('draws the three colors around the words once it is measured, and stops when it goes', async () => {
  const container = await mount();
  expect(container.textContent).toBe('DEMO');
  const colors = [...container.querySelectorAll('stop')].map((stop) => stop.getAttribute('data-color'));
  expect(new Set(colors)).toEqual(new Set(['#A07CFE', '#FE8FB5', '#FFBE7B']));
  expect(port.started).toBe(1);
  await mounted?.unmount();
  mounted = null;
  expect(port.stopped).toBe(1);
});

it.each([['Reduce Motion', true, false], ['an open menu', false, true]])('draws the same ring but holds it still under %s', async (_why, reduceMotion, paused) => {
  port.reduceMotion = reduceMotion;
  const container = await mount(paused);
  expect(container.querySelectorAll('stop')).not.toHaveLength(0);
  expect(port.started).toBe(0);
});

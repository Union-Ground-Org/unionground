// @vitest-environment jsdom
import { act, createElement as h, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SignatureStrokes } from '../lib/signatureStrokes';
import { gestureOf, panEvent } from '../testing/gestureHandlerStandIn';
import { render, type Rendered } from '../testing/reactNativeStandIn';

const drawn = vi.hoisted(() => ({ layout: null as { width: number; height: number } | null, lines: [] as { points: string; strokeWidth: number; strokeLinecap: string }[] }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  const View = (props: Parameters<typeof native.View>[0] & { onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void }) => {
    useEffect(() => { if (drawn.layout) props.onLayout?.({ nativeEvent: { layout: drawn.layout } }); }, []);
    return h(native.View, props);
  };
  return { ...native, View };
});
vi.mock('react-native-gesture-handler', () => import('../testing/gestureHandlerStandIn'));
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => { drawn.lines = []; return children; },
  Polyline: (props: (typeof drawn.lines)[number]) => { drawn.lines.push(props); return null; },
}));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ foreground: '#111111', border: '#222222', input: '#FFFFFF' }) }));

const { SignaturePad } = await import('./SignaturePad');
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

const drawing = vi.fn<(on: boolean) => void>();
let strokes: SignatureStrokes = [];
function Form({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState<SignatureStrokes>([]);
  strokes = value;
  return h(SignaturePad, { value, onChange: setValue, onDrawingChange: drawing, disabled, label: 'Pad', instructions: 'Draw', clearLabel: 'Clear', clearReason: 'Empty', waitReason: 'Wait', capLabel: 'Full', drawnLabel: 'Drawn' });
}
const pad = () => gestureOf('signature-pad');
const finger = (step: 'onBegin' | 'onUpdate' | 'onFinalize', x = 0, y = 0) => act(async () => { pad().handlers[step]?.(panEvent({ x, y })); });

it('takes the finger natively at its first movement and keeps every point of a stroke', async () => {
  screen = await render(h(Form));
  // Not a slider: a screen reader would offer to change a value that is not there.
  expect(screen.container.querySelector('[aria-label="Pad"]')!.getAttribute('role')).toBe('group');
  const heard = () => screen!.container.querySelector('[aria-label="Pad"]')!.getAttribute('aria-valuetext');
  expect(heard()).toBeNull();
  // Zero distance: the page's own scroller never gets to claim the stroke first.
  expect(pad().config.minDistance).toBe(0);
  await finger('onBegin', 0, 0);
  expect(drawing).toHaveBeenLastCalledWith(true);
  // The stand-in lays nothing out, so the pad is one point wide and high here.
  await finger('onUpdate', 0, 0.5);
  await finger('onUpdate', 0, 1);
  await finger('onFinalize');
  expect(drawing).toHaveBeenLastCalledWith(false);
  expect(strokes).toEqual([[{ x: 0, y: 0 }, { x: 0, y: 500 }, { x: 0, y: 1000 }]]);
  expect(heard()).toBe('Drawn');
  // A second stroke joins the first; a tap becomes a dot the server accepts.
  await finger('onBegin', 0.2, 0.2);
  await finger('onFinalize');
  expect(strokes).toHaveLength(2);
  expect(strokes[1]).toEqual([{ x: 200, y: 200 }, { x: 201, y: 200 }]);
});

it('gives the page back when it goes away under the finger, and says nothing otherwise', async () => {
  screen = await render(h(Form));
  await finger('onBegin', 0, 0);
  await screen.unmount(); screen = null;
  expect(drawing).toHaveBeenLastCalledWith(false);
  screen = await render(h(Form));
  await finger('onBegin', 0, 0); await finger('onFinalize');
  drawing.mockClear();
  await screen.unmount(); screen = null;
  expect(drawing).not.toHaveBeenCalled();
});

it('draws nothing while the form is being saved', async () => {
  screen = await render(h(Form, { disabled: true }));
  expect(pad().config.enabled).toBe(false);
});

it('draws a short tap as a round dot as wide as the line', async () => {
  drawn.layout = { width: 340, height: 180 };
  screen = await render(h(Form));
  drawn.layout = null;
  await finger('onBegin', 34, 90);
  await finger('onFinalize');
  await finger('onBegin', 100, 20);
  await finger('onUpdate', 100, 120);
  await finger('onFinalize');
  const [dot, line] = drawn.lines;
  // In the pad's own points, not stretched: the two points of a tap are a third
  // of a point apart, so the round pen draws a dot of its own width.
  const [from, to] = (dot?.points ?? '').split(' ').map((point) => point.split(',').map(Number));
  expect(from?.[0]).toBeCloseTo(35);
  expect(from?.[1]).toBeCloseTo(89);
  expect((to?.[0] ?? 0) - (from?.[0] ?? 0)).toBeCloseTo(0.335);
  expect(to?.[1]).toBe(from?.[1]);
  expect(dot).toMatchObject({ strokeWidth: 3, strokeLinecap: 'round' });
  expect(line?.strokeWidth).toBe(dot?.strokeWidth);
});

it('keeps a stroke along any edge whole inside the border', async () => {
  drawn.layout = { width: 340, height: 180 };
  screen = await render(h(Form));
  drawn.layout = null;
  await finger('onBegin', 0, 0);
  await finger('onUpdate', 340, 0);
  await finger('onUpdate', 340, 180);
  await finger('onFinalize');
  // The drawing is 338 by 178 points; the pen reaches 1.5 points past each point.
  expect(drawn.lines[0]?.points).toBe('1.5,1.5 336.5,1.5 336.5,176.5');
  // What is saved still runs from edge to edge.
  expect(strokes).toEqual([[{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }]]);
});

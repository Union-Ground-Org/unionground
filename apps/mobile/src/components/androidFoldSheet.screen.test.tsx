// @vitest-environment jsdom
// Record 15462: on an open Android foldable the shared sheet
// stays in one half, and a fold onto a screen of another density measures
// text again without dropping what a form inside the page holds.
import { createElement as h, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';
import { TextDensityContext } from '../lib/textFace';
import { ReadingRegions, type Regions } from '../lib/readingRegions';

const drawn = vi.hoisted((): { style: unknown }[] => []);
const viewport = vi.hoisted(() => ({ width: 852, height: 883 }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    useWindowDimensions: () => ({ ...viewport, scale: 2, fontScale: 1 }),
    KeyboardAvoidingView: (props: { style?: unknown; children?: ReactNode }) => { drawn.push({ style: props.style }); return h('div', null, props.children); },
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-gesture-handler', async () => {
  const { View } = await import('../testing/reactNativeStandIn');
  const pan = { runOnJS: () => pan, activeOffsetY: () => pan, failOffsetX: () => pan, onUpdate: () => pan, onEnd: () => pan };
  return { Gesture: { Pan: () => pan }, GestureDetector: ({ children }: { children?: ReactNode }) => children, GestureHandlerRootView: View };
});
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text }) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/windowInsets', () => ({ useWindowBottomInset: () => 24 }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('./ui', () => ({ Button: ({ label }: { label: string }) => h('button', { 'aria-label': label }) }));

const { render, setPlatform, StyleSheet } = await import('../testing/reactNativeStandIn');
const { BottomSheet } = await import('./BottomSheet');
const { Text } = await import('./Text');
const { WindowEdges } = await import('../lib/readingRegions');

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => { drawn.length = 0; setPlatform('android'); });
afterEach(async () => { await unmount?.(); unmount = null; setPlatform('ios'); });

async function stage(divisions: Regions['divisions']): Promise<Record<string, unknown>> {
  const view = await render(h(WindowEdges.Provider, { value: { top: 24, bottom: 24, left: 0, right: 0 } },
    h(ReadingRegions.Provider, { value: { ...viewport, divisions, occlusions: [] } },
      h(BottomSheet, { open: true, title: 'New task', onClose: () => undefined, children: h('span', null, 'Body') }))));
  unmount = view.unmount;
  return StyleSheet.flatten(drawn.at(-1)?.style as never);
}

it('keeps the sheet on one side of a half-open fold and of a hinge', async () => {
  expect(await stage([{ x: 426, y: 0, width: 0, height: 883 }])).toMatchObject({ marginLeft: 426, marginRight: 0 });
  await unmount?.();
  Object.assign(viewport, { width: 1114, height: 720 });
  expect(await stage([{ x: 540, y: 0, width: 34, height: 720 }])).toMatchObject({ marginLeft: 574, marginRight: 0 });
  Object.assign(viewport, { width: 852, height: 883 });
});

it('ends the sheet at a tabletop fold and leaves a flat screen and an ordinary phone alone', async () => {
  expect(await stage([{ x: 0, y: 441, width: 852, height: 0 }])).toMatchObject({ marginBottom: 883 - 441 - 24, marginLeft: 0 });
  await unmount?.();
  expect(await stage([])).toMatchObject({ marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 });
});

it('mounts only the text again when the density changes, so a form keeps its draft', async () => {
  function Form() {
    const [draft, setDraft] = useState('');
    return h('div', null, h(Text, null, 'Shut-off notice'), h('button', { onClick: () => setDraft('Unsent note') }, 'type'), h('output', null, draft));
  }
  const page = (density: number) => h(TextDensityContext.Provider, { value: density }, h(Form));
  const view = await render(page(2.4));
  unmount = view.unmount;
  const label = () => [...view.container.querySelectorAll('span')].find(node => node.textContent === 'Shut-off notice');
  const before = label();
  const { act } = await import('react');
  await act(async () => { view.container.querySelector('button')?.click(); });
  expect(view.container.querySelector('output')?.textContent).toBe('Unsent note');
  await view.rerender(page(3));
  expect(view.container.querySelector('output')?.textContent).toBe('Unsent note');
  expect(before && label() && label() !== before).toBe(true);
});

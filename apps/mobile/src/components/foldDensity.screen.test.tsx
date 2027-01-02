// @vitest-environment jsdom
// Record 15492: a fold onto a screen of another density draws letters, icons
// and typed lines whole. React Native keys a remembered size by the text's
// attributes and never by its density, so each part must change one of them.
import { createElement as h, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Drawn = { id: string; children?: unknown; minimumFontScale?: number; maxFontSizeMultiplier?: number };
const drawn = vi.hoisted((): Drawn[] => []);
const phone = vi.hoisted(() => ({ width: 402, height: 874, scale: 3, fontScale: 1 }));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null, requireNativeView: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) }));
vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    useWindowDimensions: () => ({ ...phone }),
    Text: (props: Omit<Drawn, 'id'>) => { drawn.push({ ...props, id: props.children === 'Messages' ? 'fitted' : 'text' }); return h(standIn.Text, props as object); },
    TextInput: (props: Omit<Drawn, 'id'>) => { drawn.push({ ...props, id: 'field' }); return h(standIn.TextInput, props as object); },
  };
});
// The icon package's shape: a class that draws one Text from react-native.
vi.mock('@expo/vector-icons', async () => {
  const { Component } = await import('react');
  return { Ionicons: class extends Component<Omit<Drawn, 'id'>> {
    override render() { return h(Letter, this.props); }
  } };
});
function Letter(props: Omit<Drawn, 'id'>) {
  drawn.push({ ...props, id: 'icon' });
  return h('i');
}

const { getExposed, render, setPlatform, type } = await import('../testing/reactNativeStandIn');
const { ReadingRegionsProvider } = await import('./ReadingRegionsProvider');
const { Ionicons } = await import('@expo/vector-icons');
const { Text, TextInput } = await import('./Text');
const { Modal } = await import('./AdaptiveModal');

function Form({ limit }: { limit?: number }) {
  const [draft, setDraft] = useState('');
  return h('div', null, h(Text, null, 'Issue'), h(Ionicons, { name: 'close' }), h(Text, { minimumFontScale: 0.7, children: 'Messages' }),
    h(TextInput, { accessibilityLabel: 'Note', multiline: true, value: draft, onChangeText: setDraft, maxFontSizeMultiplier: limit }));
}
function page(density: number, limit?: number) {
  phone.scale = density;
  return h(ReadingRegionsProvider, null, h(Form, { limit }));
}
const scales = () => ['text', 'icon', 'fitted'].map((id) => last(id)?.minimumFontScale);
const last = (id: string) => drawn.filter((entry) => entry.id === id).at(-1);

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => { drawn.length = 0; phone.fontScale = 1; setPlatform('android'); });
afterEach(async () => { await unmount?.(); unmount = null; setPlatform('ios'); });

// The same text attributes can reuse a measurement made at the old scale
// even when the underlying glyphs are already drawn larger (Pixel, #16082).
it.each<[string, number]>([['Next', 1], ['Next', 2], ['Siguiente', 1], ['Siguiente', 2]])('remeasures %s in an open Android window from scale %s and back', async (label, initial) => {
  phone.fontScale = initial;
  const labelKey = () => drawn.filter(item => item.children === label).at(-1)?.minimumFontScale;
  const sheet = () => h(ReadingRegionsProvider, null, h(Modal, { visible: true }, h(Text, null, label), h(Form)));
  const view = await render(sheet());
  unmount = view.unmount;
  const field = getExposed(view.container, 'Note');
  await type(field, 'Una nota');
  for (const next of [initial === 1 ? 2 : 1, initial]) {
    const before = labelKey();
    const limit = last('field')?.maxFontSizeMultiplier;
    const text = [...view.container.querySelectorAll('span')].find(node => node.textContent === label);
    phone.fontScale = next;
    await view.rerender(sheet());
    expect(labelKey()).not.toBe(before);
    expect(text?.isConnected).toBe(false);
    expect(last('field')?.maxFontSizeMultiplier).not.toBe(limit);
    expect(getExposed(view.container, 'Note')).toBe(field);
    expect((field as HTMLTextAreaElement).value).toBe('Una nota');
  }
});

it('measures letters and icons again and gives each density its own remembered size', async () => {
  const view = await render(page(3));
  unmount = view.unmount;
  const nodes = () => [view.container.querySelector('span'), view.container.querySelector('i')];
  const before = nodes();
  const first = scales()[0];
  expect(first).toBeDefined();
  expect(scales()).toEqual([first, first, first]);
  await view.rerender(page(2.4375));
  const second = scales()[0];
  expect(second).toBeDefined();
  expect(second).not.toBe(first);
  expect(scales()).toEqual([second, second, second]);
  nodes().forEach((node, index) => { expect(node).not.toBeNull(); expect(node).not.toBe(before[index]); });
});

it('draws a field again in place: its words, focus and caret stay', async () => {
  const view = await render(page(3));
  unmount = view.unmount;
  const field = getExposed(view.container, 'Note') as HTMLTextAreaElement;
  field.focus();
  await type(field, 'Unsent note');
  field.setSelectionRange(6, 6);
  const before = last('field')?.maxFontSizeMultiplier;
  await view.rerender(page(2.4375));
  expect(getExposed(view.container, 'Note')).toBe(field);
  expect([field.value, document.activeElement === field, field.selectionStart, field.selectionEnd]).toEqual(['Unsent note', true, 6, 6]);
  // Another limit makes React Native write the lines again; neither is one a
  // phone's text size reaches.
  const after = last('field')?.maxFontSizeMultiplier;
  expect(after).not.toBe(before);
  expect(Math.min(before ?? 0, after ?? 0)).toBeGreaterThan(10);
});

it("draws a field again within a hair of its own text size limit, and changes nothing on an iPhone", async () => {
  const view = await render(page(3, 1.4));
  const before = last('field')?.maxFontSizeMultiplier ?? 0;
  await view.rerender(page(2.4375, 1.4));
  const after = last('field')?.maxFontSizeMultiplier ?? 0;
  // React Native calls two limits equal when they differ by under 0.005.
  expect(Math.abs(before - after)).toBeGreaterThan(0.005);
  for (const limit of [before, after]) { expect(limit).toBeGreaterThanOrEqual(1.4); expect(limit).toBeLessThan(1.5); }
  // Densities a tenth apart are still two screens, and each keeps its own limit.
  await view.rerender(page(2.5, 1.4));
  const near = last('field')?.maxFontSizeMultiplier ?? 0;
  expect(Math.abs(near - after)).toBeGreaterThan(0.005);
  expect(near).toBeLessThan(1.5);
  await view.rerender(page(3, 1.4));
  expect(last('field')?.maxFontSizeMultiplier).toBe(before);
  await view.unmount();
  setPlatform('ios');
  unmount = (await render(page(3, 1.4))).unmount;
  expect(last('field')?.maxFontSizeMultiplier).toBe(1.4);
  expect(scales()).toEqual([undefined, undefined, 0.7]);
});

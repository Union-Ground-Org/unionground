// @vitest-environment jsdom
// REQ-UNIONGROUND-PULSE-CHARTING-REMAINING-20261218 (#14614): past 1.3 times the ordinary text size the score key on Pulse
// is a list, so its names and ranges grow with the reader's text. This mounts the real key and reads what it asks for.
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Drawn = { children?: ReactNode; style?: unknown; numberOfLines?: number; allowFontScaling?: boolean };
const port = vi.hoisted(() => ({ fontScale: 1, texts: [] as { text: string; size: number; lines?: number }[], layout: null as null | ((width: number) => void) }));
const flat = (style: unknown): { fontSize?: number } => Object.assign({}, ...([style].flat(Infinity) as object[]).filter(Boolean));
vi.mock('react-native', () => ({
  View: ({ children, onLayout }: { children?: ReactNode; onLayout?: (event: unknown) => void }) => {
    if (onLayout) port.layout = (width) => onLayout({ nativeEvent: { layout: { width } } });
    return h('div', null, children);
  },
  Text: ({ children, style, numberOfLines, allowFontScaling }: Drawn) => {
    port.texts.push({ text: String(children), size: (flat(style).fontSize ?? 14) * (allowFontScaling === false ? 1 : port.fontScale), lines: numberOfLines });
    return h('span', null, children);
  },
  TextInput: () => null,
  Platform: { OS: 'android', Version: 36 },
  StyleSheet: { create: <T,>(value: T) => value, flatten: flat },
  useWindowDimensions: () => ({ width: 411, height: 915, scale: 2.625, fontScale: port.fontScale }),
}));
vi.mock('../theme/ThemeProvider', async () => { const { resolveTheme } = await import('../theme/tokens'); return { useTheme: () => resolveTheme('union-ground', false) }; });
const { PulseBandLegend } = await import('./PulseBandLegend');

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

async function draw(fontScale: number) {
  port.fontScale = fontScale; port.texts = [];
  await act(async () => { root.render(h(PulseBandLegend, { language: 'es' })); });
  return port.texts.slice(-10);
}

it('is a list at large text: each name and range on its own line, at the size the person chose', async () => {
  const drawn = await draw(2);
  expect(drawn.map(({ text }) => text)).toEqual(['Crítico', '0–24', expect.any(String), '25–44', expect.any(String), '45–64', expect.any(String), '65–84', expect.any(String), '85–100']);
  expect(drawn.every(({ lines, size }) => lines === undefined && size >= 22)).toBe(true);
});

it('stays the row of five, a line for each name and range, up to that size', async () => {
  const drawn = await draw(1.3);
  expect(drawn).toHaveLength(10);
  expect(drawn.every(({ lines }) => lines === 1)).toBe(true);
});
// The list inside a card on the closed iPhone Duo (about 206 points), an ordinary iPhone, and a Pixel.
it.each([[3.571, 206], [3.571, 330], [2, 347]])('at %f times the text in a list %i wide, no name is wider than its line and all are one size', async (fontScale, width) => {
  await draw(fontScale); port.texts = [];
  await act(async () => { port.layout?.(width); });
  const names = port.texts.slice(-10).filter((_, index) => index % 2 === 0), ranges = port.texts.slice(-9).filter((_, index) => index % 2 === 0);
  expect(names[1]!.text).toBe('Preocupante');
  // 0.603 em is the widest a letter of Public Sans measures on the app's long words (src/lib/wordFit.ts).
  for (const { text, size } of names) expect(text.length * size * 0.603).toBeLessThanOrEqual(width - 10 - 8);
  expect(new Set(names.map(({ size }) => size)).size).toBe(1);
  expect(names[0]!.size).toBeGreaterThan(24 - 0.01);
  for (const { text, size } of ranges) expect(text.length * size * 0.683).toBeLessThanOrEqual(width - 10 - 8);
});

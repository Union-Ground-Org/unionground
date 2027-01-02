// @vitest-environment jsdom
// UX-UNIONGROUND-PHONE-SECTION-TABS-BREAK-WORDS-20261223 (#15602) and #15614:
// the shared parts at the largest text size of each phone. The real parts are
// drawn; a row's measured width is delivered by hand and its words are laid out
// at their real Public Sans SemiBold widths, so "whole" means the longest word
// is no wider than the line it is given. The look on both phones is captured
// on the pull request.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { wordEms } from '../testing/fontAdvance';

type Style = Record<string, unknown>;
type Drawn = { style?: unknown; children?: ReactNode; allowFontScaling?: boolean; numberOfLines?: number; maxFontSizeMultiplier?: number; testID?: string; accessibilityRole?: string; accessibilityLabel?: string;
  onLayout?: (event: unknown) => void; onTextLayout?: (event: unknown) => void };
const port = vi.hoisted(() => ({
  fontScale: 1,
  language: 'en' as 'en' | 'es',
  texts: new Map<string, unknown>(),
  views: [] as unknown[],
  pressables: new Map<string, unknown>(),
}));

vi.mock('react-native', async () => {
  const base = await import('../testing/reactNativeStandIn');
  return {
    ...base,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: port.fontScale }),
    View: (props: Parameters<typeof base.View>[0]) => { port.views.push(props); return base.View(props); },
    Text: (props: Parameters<typeof base.Text>[0]) => { if (typeof props.children === 'string') port.texts.set(props.children, props); return base.Text(props); },
    Pressable: (props: Parameters<typeof base.Pressable>[0]) => { port.pressables.set(String(props.accessibilityLabel), props); return base.Pressable(props); },
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: () => undefined, back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  PressableScale: ({ style, accessibilityLabel, children }: { style?: unknown; accessibilityLabel?: string; children?: ReactNode }) => {
    port.pressables.set(String(accessibilityLabel), { style });
    return h('div', { role: 'button', 'aria-label': accessibilityLabel }, children);
  },
}));
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: port.language, dashboard: null, regionalFormats: null }) }));

const { render } = await import('../testing/reactNativeStandIn');
const { StyleSheet, Text, View } = await import('react-native');
const { Avatar, Button } = await import('./ui');
const { SectionSwitch } = await import('./SectionSwitch');
const { SearchResultRow } = await import('./SearchResultRow');
const { WorkRowContent } = await import('./WorkRow');
const { StatusPill } = await import('./StatusPill');
const { useFittedChips } = await import('./useFittedChips');
const { longestTabWordEms } = await import('../lib/tabWords');
const { evenChipColumns } = await import('../lib/lineBreaks');
const { WindowMetrics } = await import('../lib/readingRegions');

const SEMIBOLD = readFileSync(join(__dirname, '../../fonts/PublicSans-SemiBold.ttf'));
// A tab's words are bold; a filter chip's are semibold.
const BOLD = readFileSync(join(__dirname, '../../fonts/PublicSans-Bold.ttf'));
const longestWord = (label: string, face = SEMIBOLD) => Math.max(...label.split(/\s+/).map((word) => wordEms(face, word)));
const flat = (style: unknown): Style => {
  const resolved = typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style;
  return StyleSheet.flatten(resolved as never) as Style;
};
const textOf = (label: string) => port.texts.get(label) as Drawn;
/** The size a Text draws at: its own when it does not scale, the phone's otherwise. */
const drawnSize = (label: string, own?: number) => {
  const text = textOf(label);
  const size = Number(flat(text.style).fontSize ?? own);
  return text.allowFontScaling === false ? size : size * port.fontScale;
};

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.(); unmount = null;
  port.fontScale = 1; port.language = 'en';
  port.texts.clear(); port.pressables.clear(); port.views.length = 0;
});
async function draw(element: ReactNode) {
  const view = await render(h(WindowMetrics.Provider, { value: { width: 390, height: 844, fontScale: port.fontScale } }, element));
  unmount = () => view.unmount();
  return view;
}
async function measured(testID: string, width: number) {
  const view = (port.views as Drawn[]).filter((entry) => entry.testID === testID).at(-1)!;
  await act(async () => { view.onLayout!({ nativeEvent: { layout: { x: 0, y: 0, width, height: 48 } } }); });
}

// A small phone (320 pt), a common one and a large one, less the page's margins.
const WIDTHS = [288, 358, 408];
const LARGE = [1.2, 1.35, 2, 3.571];
// At the ordinary size and up, on the narrowest phones each system still offers (360 and 375 pt).
const TAB_WIDTHS = [328, 343, 358, 380, 408];
const TAB_SCALES = [1, 1.1, ...LARGE];
const SECTIONS: readonly (readonly string[])[] = [
  ['Overview'], ['Union', 'Employer'], ['Sindicato', 'Empleador'], ['Overview', 'Details', 'History'], ['Resumen', 'Detalles', 'Historial'],
  ['Resumen', 'Pasos', 'Archivos', 'Herramientas'], ['Charts', 'Neuro Map', 'Timeline', 'Connections'],
  ['Status', 'Timeline', 'Evidence', 'Safety'], ['Estado', 'Cronología', 'Pruebas', 'Seguridad'],
  ['Gráficos', 'Mapa de relaciones', 'Cronología', 'Conexiones'], ['Representación', 'Correspondencia'],
];

describe('section tabs (#15602)', () => {
  const sections = (labels: readonly string[], orientation?: 'vertical') =>
    h(SectionSwitch<string>, { options: labels.map((label) => ({ key: label, label })), selected: labels[0]!, onSelect: () => undefined, testID: 'sections', orientation });
  const track = () => flat((port.views as Drawn[]).filter((entry) => entry.testID === 'sections').at(-1)!.style);
  function expectWhole(labels: readonly string[], width: number) {
    const column = track().flexDirection === 'column';
    const inner = width - 2 * Number(track().padding);
    const segment = column ? inner : (inner - (labels.length - 1) * Number(track().gap)) / labels.length;
    for (const label of labels) {
      const line = segment - 2 * Number(flat((port.pressables.get(label) as Drawn).style).paddingHorizontal);
      expect(longestWord(label, BOLD) * drawnSize(label), `${label} on ${width} at ${port.fontScale}`).toBeLessThanOrEqual(line);
      expect(textOf(label).numberOfLines).toBeUndefined();
    }
    // One size for the whole set, never under 11 pt.
    expect(new Set(labels.map((label) => drawnSize(label))).size).toBe(1);
    expect(drawnSize(labels[0]!)).toBeGreaterThanOrEqual(11);
    if (port.fontScale >= 1.35) expect(drawnSize(labels[0]!)).toBeGreaterThan(14);
  }

  it.each(SECTIONS)('keeps every word whole at every text size: %s, %s', async (...labels) => {
    for (const width of TAB_WIDTHS) for (const scale of TAB_SCALES) {
      port.fontScale = scale;
      await draw(sections(labels));
      await measured('sections', width);
      expectWhole(labels, width);
      await unmount!(); unmount = null;
    }
  });

  // The fourth tab of a case in Spanish, on an iPhone at the ordinary text size (#15526's line).
  it('keeps "Herramientas" whole in one row of equal tabs at the ordinary text size', async () => {
    const labels = ['Resumen', 'Pasos', 'Archivos', 'Herramientas'];
    await draw(sections(labels));
    await measured('sections', 361);
    expect(longestWord('Herramientas', BOLD) * 14).toBeGreaterThan((361 - 8 - 12) / 4 - 8);
    expect(track().flexDirection).toBe('row');
    expectWhole(labels, 361);
    expect(drawnSize('Herramientas')).toBeGreaterThan(11);
    for (const label of labels) expect(flat((port.pressables.get(label) as Drawn).style)).toMatchObject({ flexGrow: 1, width: '0%' });
  });

  it('returns the same measured tabs to equal shares after stacking at large text (#15752)', async () => {
    const labels = ['Gráficos', 'Mapa de relaciones', 'Cronología', 'Conexiones'];
    const page = () => h(WindowMetrics.Provider, { value: { width: 390, height: 844, fontScale: port.fontScale } }, sections(labels));
    const view = await render(page());
    unmount = () => view.unmount();
    await measured('sections', 358);
    const buttons = () => [...view.container.querySelectorAll('[role="tablist"] > [role="button"]')];
    const original = buttons();
    expect(original).toHaveLength(labels.length);
    for (const scale of [3.571, 1, 3.571]) {
      port.fontScale = scale;
      await view.rerender(page());
      expect(track().flexDirection).toBe(scale === 1 ? 'row' : 'column');
      const current = buttons();
      labels.forEach((label, index) => {
        expect(current[index]).toBe(original[index]);
        const style = flat((port.pressables.get(label) as Drawn).style);
        expect(style).toMatchObject(scale === 1 ? { width: '0%', flexGrow: 1 } : { width: '100%', flexGrow: 0 });
        expect(style.flex ?? 0).toBe(0);
        expect(style.flexBasis ?? 'auto').toBe('auto');
      });
      expectWhole(labels, 358);
    }
  });

  it('keeps one row while the words fit, and stacks full-width rows, still large, where they do not', async () => {
    port.fontScale = 3.571;
    const view = await draw(sections(['Overview', 'Details', 'History']));
    await measured('sections', 358);
    expect(track().flexDirection).toBe('column');
    expect(drawnSize('Overview')).toBeGreaterThan(2 * 14);
    // The reading order and the names are the row's.
    expect([...view.container.querySelectorAll('[role="tablist"] > [role="button"]')].map((tab) => [tab.textContent, tab.getAttribute('aria-selected')]))
      .toEqual([['Overview', 'true'], ['Details', 'false'], ['History', 'false']]);
    await unmount!(); unmount = null;
    port.fontScale = 1.35;
    await draw(sections(['Union', 'Employer']));
    await measured('sections', 358);
    expect(track().flexDirection).toBe('row');
    expect(textOf('Union').allowFontScaling).toBe(true);
  });

  // #15667: at 130% these tabs drew at 11 to 12 points, under the ordinary 14.
  it.each([1.15, 1.3])('stacks a set with a long word at %s, never under the ordinary size, and keeps one row where the words fit', async (scale) => {
    port.fontScale = scale;
    for (const labels of [['Resumen', 'Pasos', 'Archivos', 'Herramientas'], ['Charts', 'Neuro Map', 'Timeline', 'Connections']]) {
      await draw(sections(labels));
      await measured('sections', 343);
      expect(track().flexDirection).toBe('column');
      expectWhole(labels, 343);
      expect(drawnSize(labels[0]!)).toBeCloseTo(14 * scale, 5);
      await unmount!(); unmount = null;
    }
    await draw(sections(['Union', 'Employer']));
    await measured('sections', 343);
    expect(track().flexDirection).toBe('row');
    expect(drawnSize('Union')).toBeCloseTo(14 * scale, 5);
  });

  it('draws words that fit as before at the ordinary text size', async () => {
    for (const labels of [['Overview'], ['Union', 'Employer'], ['Overview', 'Details', 'History'], ['Status', 'Timeline', 'Evidence', 'Safety']]) for (const width of [358, 408]) {
      await draw(sections(labels));
      await measured('sections', width);
      expect(track().flexDirection).toBe('row');
      for (const label of labels) {
        expect(flat((port.pressables.get(label) as Drawn).style)).toMatchObject({ flexGrow: 1, width: '0%', paddingHorizontal: 4 });
        expect(textOf(label).allowFontScaling).toBe(true);
        expect(drawnSize(label)).toBe(14);
      }
      await unmount!(); unmount = null;
    }
  });

  it('keeps words whole in the column beside a selection too', async () => {
    port.fontScale = 2;
    const labels = ['Representación', 'Correspondencia'];
    await draw(sections(labels, 'vertical'));
    await measured('sections', 240);
    expectWhole(labels, 240);
  });
});

describe('the width a tab word is counted at (lib/tabWords.ts)', () => {
  it('is never under what either bold face draws, and at most a sixth over', () => {
    for (const word of [...SECTIONS.flat(), 'Workplace', 'Workers', 'Mensajes'].flatMap((label) => label.split(' ')).filter((word) => word.length > 3)) {
      const drawn = wordEms(BOLD, word);
      expect(longestTabWordEms([word]), word).toBeGreaterThanOrEqual(drawn);
      expect(longestTabWordEms([word]), word).toBeLessThanOrEqual(drawn * 1.17);
    }
  });
});

describe('an avatar (#15602)', () => {
  it('keeps its initials inside the circle at the largest text, and draws the default as before', async () => {
    for (const size of [28, 38, 40, 44, 52]) for (const initials of ['WM', 'AR', '·']) {
      for (const scale of [1, 2, 3.571]) {
        port.fontScale = scale;
        await draw(h(Avatar, { initials, size }));
        const font = drawnSize(initials);
        if (scale === 1) expect(font).toBe(size < 40 ? 13 : 16);
        // The capitals' box: its corners stay inside the circle, unless the default size already filled it.
        const reach = Math.hypot((wordEms(SEMIBOLD, initials) * font) / 2, (0.72 * font) / 2);
        if (font > (size < 40 ? 13 : 16)) expect(reach, `${initials} in ${size} at ${scale}`).toBeLessThanOrEqual(size / 2);
        await unmount!(); unmount = null;
      }
    }
    port.fontScale = 3.571;
    await draw(h(Avatar, { initials: 'AR', size: 52 }));
    expect(drawnSize('AR')).toBeGreaterThan(20);
  });
});

describe('a work row beside a stage (#15602)', () => {
  const row = h(SearchResultRow, { mark: 'C', title: 'Overtime denied on the night shift', meta: 'GR-2026-92042 · Issue', stage: { step: 'In review', tone: 'info' }, opens: true });
  const wrapping = h(WorkRowContent, { title: 'Overtime denied on the night shift', meta: 'Issue · Tamarack Campaign', titleLines: undefined, end: h(StatusPill, { label: 'In review', tone: 'info' }) });
  const wraps = () => (port.views as Drawn[]).map((entry) => flat(entry.style ?? {})).filter((style) => style.flexWrap === 'wrap');

  it('gives a wrapping row three quarters of its width at large text, the stage below, in the same reading order', async () => {
    port.fontScale = 3.571;
    const view = await draw(wrapping);
    expect(textOf('Overtime denied on the night shift').numberOfLines).toBeUndefined();
    expect(wraps()[0]).toMatchObject({ flex: 1, flexDirection: 'row' });
    expect((port.views as Drawn[]).some((entry) => flat(entry.style ?? {}).width === '75%')).toBe(true);
    expect(view.container.textContent).toBe('Overtime denied on the night shiftIssue · Tamarack CampaignIn review');
    await unmount!(); unmount = null; port.views.length = 0; port.fontScale = 1;
    await draw(wrapping);
    expect(wraps()).toEqual([]);
  });

  // "O..." beside a stage becomes the whole title.
  it('keeps a Search result on one line until large text, then wraps it with the stage below', async () => {
    for (const scale of [1, 1.3]) {
      port.fontScale = scale;
      await draw(row);
      expect(textOf('Overtime denied on the night shift').numberOfLines).toBe(1);
      expect(textOf('GR-2026-92042 · Issue').numberOfLines).toBe(1);
      expect(wraps()).toEqual([]);
      await unmount!(); unmount = null; port.views.length = 0;
    }
    for (const scale of [1.35, 3.571]) {
      port.fontScale = scale;
      const view = await draw(row);
      expect(textOf('Overtime denied on the night shift').numberOfLines).toBeUndefined();
      expect(textOf('GR-2026-92042 · Issue').numberOfLines).toBeUndefined();
      expect(wraps()[0]).toMatchObject({ flex: 1, flexDirection: 'row' });
      expect(view.container.textContent).toBe('COvertime denied on the night shiftGR-2026-92042 · IssueIn review');
      await unmount!(); unmount = null; port.views.length = 0;
    }
  });

  it.each([1, 1.35, 2, 3.571])('keeps the kind letter inside its square, and the square inside its 48 pt lead, at %s', async (scale) => {
    port.fontScale = scale;
    await draw(row);
    const box = (port.views as Drawn[]).map((entry) => flat(entry.style ?? {})).find((style) => style.borderRadius === 6)!;
    const line = Number(flat(textOf('C').style).lineHeight);
    expect(textOf('C').allowFontScaling).toBe(false);
    expect(line).toBeLessThanOrEqual(Number(box.height));
    expect(wordEms(SEMIBOLD, 'W') * drawnSize('C')).toBeLessThanOrEqual(Number(box.width));
    expect(Number(box.height)).toBeLessThanOrEqual(40);
    if (scale === 1) expect(box).toMatchObject({ width: 24, height: 24 });
    else expect(Number(box.width)).toBeGreaterThan(24);
  });
});

describe('a chosen Button whose words wrap (#15602)', () => {
  it('is never wider than its column, chosen or not', async () => {
    await draw(h('div', null,
      h(Button, { label: 'Every notice from my campaign', selected: true, onPress: () => undefined }),
      h(Button, { label: 'Only urgent notices', selected: false, onPress: () => undefined })));
    for (const label of ['Every notice from my campaign', 'Only urgent notices']) expect(flat((port.pressables.get(label) as Drawn).style).maxWidth, label).toBe('100%');
  });
});

describe('the check of a chosen Button (#15602)', () => {
  it.each<[number, number | undefined]>([[1, undefined], [2, 1], [3.571, 1]])('at text size %s leaves the label a shrink of %s, so the check keeps the padding', async (scale, shrink) => {
    port.fontScale = scale;
    await draw(h(Button, { label: 'Every notice from my campaign', selected: true, onPress: () => undefined }));
    expect(flat(textOf('Every notice from my campaign').style).flexShrink).toBe(shrink);
    await unmount!(); unmount = null;
    await draw(h(Button, { label: 'Only urgent notices', selected: false, onPress: () => undefined }));
    expect(flat(textOf('Only urgent notices').style).flexShrink).toBeUndefined();
  });
});

describe('a set of filter chips (#15614)', () => {
  // 16 pt, a wrapped pill's, and the 1 pt edge on each side: Steward Pulse at 14 pt, Member Pulse at 16 pt.
  const PILLS = [{ gap: 8, padding: 17, fontSize: 14 }, { gap: 8, padding: 17, fontSize: 16, lineHeight: 20 }];
  function Chips({ labels, metrics }: { labels: readonly string[]; metrics: (typeof PILLS)[number] }) {
    const { onLayout, cell, fitted, allowFontScaling } = useFittedChips(labels, evenChipColumns(labels), metrics);
    return h(View, { testID: 'chips', onLayout }, labels.map((label) => h(View, { key: label, testID: 'chip', style: cell },
      h(Text, { allowFontScaling, style: [{ fontSize: metrics.fontSize }, fitted] }, label))));
  }
  const cellWidth = () => flat((port.views as Drawn[]).filter((entry) => entry.testID === 'chip').at(-1)!.style ?? {}).width;

  it.each<{ labels: readonly string[] }>([
    { labels: ['All', 'Campaign', 'Issues', 'Meetings', 'Voice'] }, { labels: ['Todo', 'Campaña', 'Asuntos', 'Reuniones', 'Voz'] },
    { labels: ['All', 'Department', 'Issues', 'Meetings', 'Voice'] }, { labels: ['Your workers', 'Campaign', 'Local'] }, { labels: ['Tus trabajadores', 'Campaña', 'Sindicato local'] },
  ])('keeps every word whole on small and large phones: $labels', async ({ labels }) => {
    for (const metrics of PILLS) for (const width of WIDTHS) for (const scale of LARGE) {
      port.fontScale = scale;
      await draw(h(Chips, { labels, metrics }));
      await measured('chips', width);
      const count = cellWidth() === '31%' ? 3 : cellWidth() === '48%' ? 2 : 1;
      const line = (width - (count - 1) * metrics.gap) / count - 2 * metrics.padding;
      for (const label of labels) {
        const size = drawnSize(label);
        expect(size).toBeGreaterThanOrEqual(metrics.fontSize);
        if (size > metrics.fontSize) expect(longestWord(label) * size, `${label} on ${width} at ${scale}`).toBeLessThanOrEqual(line);
      }
      await unmount!(); unmount = null;
    }
  });

  it('goes to two to a row for "Campaign" on a Pixel at 200%, and changes nothing at the default size', async () => {
    const labels = ['All', 'Campaign', 'Issues', 'Meetings', 'Voice'];
    port.fontScale = 2;
    await draw(h(Chips, { labels, metrics: PILLS[0]! }));
    expect(cellWidth()).toBe('31%');
    await measured('chips', 379);
    expect(cellWidth()).toBe('48%');
    await unmount!(); unmount = null;
    port.fontScale = 1;
    await draw(h(Chips, { labels, metrics: PILLS[0]! }));
    await measured('chips', 379);
    expect(cellWidth()).toBe('31%');
    expect(textOf('Campaign').allowFontScaling).toBe(true);
    expect(drawnSize('Campaign')).toBe(14);
  });
});

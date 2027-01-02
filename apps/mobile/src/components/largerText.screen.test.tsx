// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { flattenTextStyle } from '../lib/textFace';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import palette from '../theme/palette.json';

// iPhone walk, December 24, 2026: at the largest text sizes long words broke between
// letters on every screen that had not asked for the word fit. The shared Text fits them.
type Drawn = {
  style?: unknown; children?: ReactNode; allowFontScaling?: boolean; numberOfLines?: number;
  onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
  onTextLayout?: (event: { nativeEvent: { lines: object[] } }) => void;
};
const phone = vi.hoisted(() => ({ scale: 3.5, width: 402 }));
let drawn: Drawn[] = [];
vi.mock('react-native', async () => {
  const base = await import('../testing/reactNativeStandIn');
  return {
    ...base,
    PixelRatio: { getFontScale: () => phone.scale },
    useWindowDimensions: () => ({ width: phone.width, height: 874, scale: 3, fontScale: phone.scale }),
    Text: (props: Drawn) => { drawn.push(props); return h('span', null, props.children); },
    TextInput: (props: Drawn) => { drawn.push(props); return h('input'); },
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, push: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (words: string) => words }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
const { Text, TextInput } = await import('./Text');
const { Heading } = await import('./ui');
const { Platform, setPlatform } = await import('../testing/reactNativeStandIn');

let screen: Rendered | null = null;
beforeEach(() => { phone.scale = 3.5; phone.width = 402; drawn = []; });
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

const last = () => drawn.at(-1)!;
const sizes = () => {
  const style = [last().style].flat(5).filter(Boolean).reduce<Record<string, unknown>>((all, part) => ({ ...all, ...(part as object) }), {});
  return { fontSize: style.fontSize, lineHeight: style.lineHeight };
};
async function lays(width: number, lines: number) {
  await act(async () => {
    last().onLayout?.({ nativeEvent: { layout: { width } } });
    last().onTextLayout?.({ nativeEvent: { lines: Array.from({ length: lines }, () => ({})) } });
  });
}
const text = (words: ReactNode, props: object = {}) => h(Text, { style: { fontSize: 16, lineHeight: 23 }, ...props }, words);

describe('the shared Text above the ordinary text size', () => {
  it('grows only as far as its longest word fits the line it wrapped in, and keeps that while its words change', async () => {
    screen = await render(text('Preguntas y seguimiento de asuntos'));
    expect(sizes()).toEqual({ fontSize: 16, lineHeight: 23 });
    await lays(338, 4);
    const fit = 338 / (11 * 16 * 0.65);
    expect(last().allowFontScaling).toBe(false);
    expect(sizes().fontSize).toBeCloseTo(16 * fit, 5);
    expect(sizes().lineHeight).toBeCloseTo(23 * fit, 5);
    await screen.rerender(text('Preguntas y seguimiento de asuntos'));
    expect(sizes().fontSize).toBeCloseTo(16 * fit, 5);
  });

  it('leaves a text that did not wrap, and one whose words already fit, at the size the person chose', async () => {
    screen = await render(text('Visualización'));
    await lays(338, 1);
    expect([last().allowFontScaling, sizes().fontSize]).toEqual([undefined, 16]);
    await screen.unmount();
    screen = await render(text('Tus asuntos y su plazo'));
    await lays(338, 3);
    expect([last().allowFontScaling, sizes().fontSize]).toEqual([undefined, 16]);
  });

  it('does not bring a paragraph back to a small size for one long address, and measures a hyphenated name by its parts', async () => {
    screen = await render(text('Escribe a delegadosyrepresentantes@sindicato.example.org hoy'));
    await lays(338, 5);
    expect(last().allowFontScaling).toBeUndefined();
    await screen.unmount();
    screen = await render(text('Fabiola Jean-Baptiste'));
    await lays(338, 2);
    expect(sizes().fontSize).toBe(16);
  });

  // #15876: a column that follows its text's own size fed the fitted size back into the
  // next reading until the floor dropped it, and the text swung between two sizes.
  it.each([
    ['a keyword beside a button that gives way too', 'grievance', (size: number) => Math.round(141 * (0.55 + 0.45 * (size / 56)))],
    ['a bubble as wide as its words', 'Buenas tardes compañeras', (size: number) => Math.round(10 * 0.55 * size)],
  ])('changes size once, and settles, in %s', async (_name, words, width) => {
    screen = await render(text(words));
    const seen: number[] = [];
    for (let turn = 0; turn < 12; turn += 1) {
      const { fontSize } = sizes(); const drawnAt = last().allowFontScaling === false ? Number(fontSize) : 16 * phone.scale;
      seen.push(Math.round(drawnAt));
      await lays(width(drawnAt), 2);
    }
    expect(new Set(seen.slice(1)).size).toBe(1);
    // In a column of its own, as a keyword has at larger text, the settled size holds the whole word.
    await screen!.unmount();
    screen = await render(text(words));
    await lays(338, 2);
    const longest = Math.max(...words.split(' ').map((word) => word.length));
    expect((last().allowFontScaling === false ? Number(sizes().fontSize) : 56) * longest * 0.65).toBeLessThanOrEqual(338.5);
  });

  it('leaves lines a person typed at the size the person chose, and reads the column again when the window turns', async () => {
    screen = await render(text('Gracias\nSaludos'));
    await lays(215, 2);
    expect(last().allowFontScaling).toBeUndefined();
    await screen.unmount();
    screen = await render(text('Preguntas y seguimiento'));
    await lays(338, 3);
    expect(last().allowFontScaling).toBe(false);
    phone.width = 874;
    await screen.rerender(text('Preguntas y seguimiento'));
    expect(last().allowFontScaling).toBeUndefined();
  });

  it('never draws a text larger than Android does, which grows a large text less', async () => {
    setPlatform('android'); phone.scale = 2;
    const { Version } = Platform; Object.assign(Platform, { Version: 35 });
    screen = await render(h(Heading, null, 'Planificación de acciones'));
    await lays(370, 2);
    Object.assign(Platform, { Version });
    expect(last().allowFontScaling).toBeUndefined();
  });

  // #16989: the lock page's title read "Union Ground es…" on an iPhone 16e, without the word that says it is locked.
  it.each<['ios' | 'android', number, number, string]>([
    ['ios', 3.571, 342, 'Union Ground está bloqueado'], ['ios', 3.571, 342, 'Union Ground is locked'],
    ['android', 2, 312, 'Union Ground está bloqueado'], ['android', 2, 312, 'Union Ground is locked'],
  ])('gives the lock page title every line it needs on %s at text size %s, %s points wide: %s', async (platform, scale, width, title) => {
    setPlatform(platform); phone.scale = scale;
    screen = await render(h(Heading, { whole: true, children: title }));
    await lays(width, 4);
    expect(screen.container.textContent).toBe(title);
    expect(last().numberOfLines).toBeUndefined();
    const drawnAt = last().allowFontScaling === false ? Number(sizes().fontSize) : 22 * scale;
    expect(drawnAt).toBeGreaterThanOrEqual(22 * 2);
    expect(drawnAt * Math.max(...title.split(' ').map((word) => word.length)) * 0.7).toBeLessThanOrEqual(width + 0.5);
  });

  it('measures an issue number whole, which no phone ends a line in', async () => {
    screen = await render(text('GR-2026-74029 · Paso 1'));
    await lays(300, 3);
    expect(sizes().fontSize).toBeCloseTo(300 / (13 * 0.65), 5);
  });

  it('keeps the halves of a Spanish time beside their figure', async () => {
    screen = await render(text('Actualizado: 1 dic 2026 · 5:14 p. m. ET'));
    expect(screen.container.textContent).toBe('Actualizado: 1 dic 2026 · 5:14\u00a0p.\u00a0m. ET');
    await screen.rerender(text('Asuntos activos'));
    expect(screen.container.textContent).toBe('Asuntos activos');
  });

  it('fits a large title further than reading text, which stops at 22 points', async () => {
    screen = await render(h(Text, { style: { fontSize: 30, lineHeight: 36 } }, 'Tarjeta de membresía válida'));
    await lays(230, 5);
    expect(sizes().fontSize).toBeCloseTo(230 / (9 * 0.65), 5);
    await screen.unmount();
    screen = await render(text('Tarjeta de membresía válida'));
    await lays(100, 5);
    expect(last().allowFontScaling).toBeUndefined();
  });

  it.each([['a line limit', { numberOfLines: 2 }], ['a cap', { maxFontSizeMultiplier: 1.4 }], ['its own shrinking', { adjustsFontSizeToFit: true }], ['its own measuring', { onLayout: () => undefined }]])('keeps the rule of a text with %s', async (_name, props) => {
    screen = await render(text('Preguntas y seguimiento de asuntos', props));
    await lays(338, 4);
    expect(last().allowFontScaling).toBeUndefined();
  });

  it('keeps the words of a page title whole within its two lines', async () => {
    screen = await render(h(Heading, null, 'Planificación de acciones'));
    const size = Number(sizes().fontSize);
    await lays(370, 2);
    expect((last() as { numberOfLines?: number }).numberOfLines).toBe(2);
    expect(Number(sizes().fontSize)).toBeGreaterThan(size);
    expect(Number(sizes().fontSize)).toBeLessThan(size * 3.5);
  });

  it('adds nothing at the ordinary size, or to a text inside another', async () => {
    phone.scale = 1;
    screen = await render(text('Preguntas y seguimiento de asuntos'));
    expect([last().onLayout, last().onTextLayout]).toEqual([undefined, undefined]);
    await screen.unmount();
    phone.scale = 3.5; drawn = [];
    screen = await render(text(['Acepta los ', h(Text, { key: 'link', style: { fontWeight: '700' } }, 'términos de confidencialidad')]));
    expect(drawn.map((entry) => entry.onTextLayout)).toEqual([undefined, undefined]);
    expect(flattenTextStyle(drawn[1]!.style).fontWeight).toBe('700');
  });
});

describe('a one-line field with a long value', () => {
  const field = (props: object = {}) => h(TextInput, { style: { fontSize: 16, lineHeight: 22 }, ...props });
  it('has no line height on the iPhone, where one made the value wrap onto the label below', async () => {
    screen = await render(field());
    expect(sizes()).toEqual({ fontSize: 16, lineHeight: undefined });
  });

  it('keeps it in a field of several lines, and on Android', async () => {
    screen = await render(field({ multiline: true }));
    expect(sizes().lineHeight).toBe(22);
    await screen.unmount();
    setPlatform('android');
    screen = await render(field());
    expect(sizes().lineHeight).toBe(22);
  });
});

describe('places that left a word no room at larger text', () => {
  const source = (path: string) => readFileSync(join(__dirname, path), 'utf8');
  it('draws only the chosen place, change and role solid where an Admin changes roles', () => {
    const choices = source('../features/DirectoryRoleTools.tsx').match(/<Button [^>]*?accessibilityRole="radio".*/g)!;
    expect(choices).toHaveLength(3);
    for (const choice of choices) expect(choice).toContain('variant="secondary"');
  });

  it('stands the title of a record’s actions above its Close at the accessibility sizes, on the full width', () => {
    // The shared sheet's own title scrolls with its form there (bottomSheet.screen.test.tsx).
    const actions = source('ConnectedRecordActions.tsx');
    expect(actions).toContain('useTextScale() >= STACKED_HEAD_TEXT_SCALE');
    expect(actions).toContain('largerText ? styles.sheetHeadStacked : null');
    expect(actions).toContain("sheetHeadStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 0");
  });

  it('gives organization cards the full width, a form its name above its status, and the initials their circle', () => {
    expect(source('OrganizationChartGrid.tsx')).toContain('useTextScale() >= 1.3 ? 1 : organizationChartColumns(');
    expect(source('../features/LiveFeatureScreens.tsx')).toContain("titleStack: { flexDirection: 'column' },");
    expect(source('../../app/(tabs)/account.tsx')).toContain('<Text maxFontSizeMultiplier={1.4} style={[styles.initials,');
    expect(source('../features/FeatureScreen.tsx')).toContain("<View style={[styles.workChipRow, { flexWrap: 'wrap' }]}><Heading level={3}>{copy.bindingTitle}</Heading>");
    expect(source('ChannelControls.tsx')).toContain('style={[styles.keywordRow, largerText ? styles.keywordStack : null]}');
    expect(source('../features/LiveLivedInScreens.tsx')).toContain('<View style={[styles.meta, stacked && styles.metaStacked]}><Text style={[styles.eyebrow');
    expect(source('../features/FeatureScreen.tsx')).toContain('healthPortfolioBand: { flexShrink: 1,');
    expect(source('../../app/issue/[id].tsx')).toMatch(/chip: \{[^}]*maxWidth: '100%'/u);
  });
});

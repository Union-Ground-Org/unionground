// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FLOATING_CONTROL_GUTTER,
  FLOATING_CONTROL_HIT_WIDTH,
  FLOATING_CONTROL_SIZE,
  floatingControlHitHeight,
  floatingControlTop,
} from '../lib/chromeGeometry';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { minimumTouchTarget, spacing } from '../theme/tokens';

// #8680: Exit demo is drawn where the DEMO pill
// is not, needs no role or session, and says so when it cannot close.
// Ledger 1792 & 1835: narrow (320pt) English and Spanish large-text (fontScale
// 2.0) behaviour verified directly against rendered styles, anchor geometry,
// Pressable fill, and glyph advances measured from the shipped TTF font files.
const port = vi.hoisted(() => ({
  pathname: '/home',
  width: 390,
  fontScale: 1,
}));

type StandInModule = typeof import('../testing/reactNativeStandIn');
type StyleValue = Record<string, unknown>;
type StyledHostProps = {
  style?: unknown;
  children?: ReactNode;
  numberOfLines?: number;
  maxFontSizeMultiplier?: number;
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
};

vi.mock('react-native', async () => {
  const rn: StandInModule = await import('../testing/reactNativeStandIn');
  const flatten = (style: unknown): StyleValue => {
    const resolved = typeof style === 'function'
      ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : style;
    return (rn.StyleSheet.flatten(resolved) ?? {}) as StyleValue;
  };
  const wrapView = (Base: typeof rn.View) => function StyledView(props: Parameters<typeof rn.View>[0]) {
    return h('div', { 'data-style': JSON.stringify(flatten(props.style)) }, h(Base, props));
  };
  const wrapPressable = (Base: typeof rn.Pressable) => function StyledPressable(props: Parameters<typeof rn.Pressable>[0]) {
    return h('div', { 'data-style': JSON.stringify(flatten(props.style)) }, h(Base, props));
  };
  const wrapText = (Base: typeof rn.Text) => function StyledText(props: Parameters<typeof rn.Text>[0] & StyledHostProps) {
    return h('div', {
      'data-style': JSON.stringify(flatten(props.style)),
      'data-number-of-lines': props.numberOfLines === undefined ? undefined : String(props.numberOfLines),
      'data-max-font-size-multiplier': props.maxFontSizeMultiplier === undefined ? undefined : String(props.maxFontSizeMultiplier),
      'data-adjusts-font-size-to-fit': props.adjustsFontSizeToFit === undefined ? undefined : String(props.adjustsFontSizeToFit),
      'data-minimum-font-scale': props.minimumFontScale === undefined ? undefined : String(props.minimumFontScale),
    }, h(Base, props));
  };
  const View = wrapView(rn.View);
  const Text = wrapText(rn.Text);
  const Pressable = wrapPressable(rn.Pressable);
  return {
    ...rn,
    View,
    Text,
    Pressable,
    useWindowDimensions: () => ({ ...rn.Dimensions.get(), width: port.width, fontScale: port.fontScale }),
  };
});

const INSETS = { top: 32, bottom: 24, left: 0, right: 0 } as const;
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => INSETS }));
// A tab root draws the labelled pill; a pushed screen's compact capsule is
// also placed alongside titles in storeDemoExitClearsTitles.screen.test.tsx.
vi.mock('expo-router', () => ({ usePathname: () => port.pathname }));
vi.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name, size }: { name: string; size?: number }) => h('i', { 'data-icon': name, 'data-icon-size': size === undefined ? undefined : String(size) }),
}));
vi.mock('../theme/ThemeProvider', async () => {
  const { resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme() };
});
vi.mock('./ui', async () => {
  const { Text } = await import('../testing/reactNativeStandIn');
  return { Body: Text, useOutcomeAnnouncement: () => {} };
});
let app: { storeDemo: boolean; exitStoreDemo: () => Promise<void>; storeDemoExitBusy: boolean; memberLanguage: string | null; mode?: string; session?: null };
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
import { StoreDemoExit } from './StoreDemoExit';
import { ReadingRegions } from '../lib/readingRegions';

// Minimal TrueType advance-width reader over the shipped font files so fit
// checks derive widths from the rendered text, fontSize, fontWeight,
// letterSpacing, maxFontSizeMultiplier, and icon size rather than frozen numbers.
type FontMeasurer = (text: string, fontSize: number, letterSpacing: number) => number;

function loadFontMeasurer(relativePath: string): FontMeasurer {
  const buf = readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)));
  const numTables = buf.readUInt16BE(4);
  const tables: Record<string, { offset: number; length: number }> = {};
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    const tag = buf.toString('ascii', off, off + 4);
    tables[tag] = { offset: buf.readUInt32BE(off + 8), length: buf.readUInt32BE(off + 12) };
  }
  const unitsPerEm = buf.readUInt16BE(tables.head!.offset + 18);
  const numHMetrics = buf.readUInt16BE(tables.hhea!.offset + 34);
  const hmtxOff = tables.hmtx!.offset;
  const advanceOf = (gid: number): number => (
    gid < numHMetrics
      ? buf.readUInt16BE(hmtxOff + gid * 4)
      : buf.readUInt16BE(hmtxOff + (numHMetrics - 1) * 4)
  );
  const cmapOff = tables.cmap!.offset;
  const numSub = buf.readUInt16BE(cmapOff + 2);
  let subOff = -1;
  for (let i = 0; i < numSub; i += 1) {
    const rec = cmapOff + 4 + i * 8;
    const pid = buf.readUInt16BE(rec);
    const eid = buf.readUInt16BE(rec + 2);
    const off = cmapOff + buf.readUInt32BE(rec + 4);
    if (buf.readUInt16BE(off) === 4 && ((pid === 3 && eid === 1) || pid === 0)) {
      subOff = off;
      break;
    }
  }
  if (subOff < 0) throw new Error(`Missing format-4 cmap in ${relativePath}`);
  const segCount = buf.readUInt16BE(subOff + 6) / 2;
  const endCodes = subOff + 14;
  const startCodes = endCodes + segCount * 2 + 2;
  const idDeltas = startCodes + segCount * 2;
  const idRangeOffsets = idDeltas + segCount * 2;
  const glyphId = (cp: number): number => {
    for (let i = 0; i < segCount; i += 1) {
      const end = buf.readUInt16BE(endCodes + i * 2);
      if (cp <= end) {
        const start = buf.readUInt16BE(startCodes + i * 2);
        if (cp < start) return 0;
        const delta = buf.readInt16BE(idDeltas + i * 2);
        const ro = buf.readUInt16BE(idRangeOffsets + i * 2);
        if (ro === 0) return (cp + delta) & 0xffff;
        const g = buf.readUInt16BE(idRangeOffsets + i * 2 + ro + (cp - start) * 2);
        return g === 0 ? 0 : (g + delta) & 0xffff;
      }
    }
    return 0;
  };
  return (text: string, fontSize: number, letterSpacing: number): number => {
    const chars = [...text];
    let total = 0;
    for (let i = 0; i < chars.length; i += 1) {
      const cp = chars[i]!.codePointAt(0) ?? 0;
      total += (advanceOf(glyphId(cp)) / unitsPerEm) * fontSize;
      if (i > 0) total += letterSpacing;
    }
    return total;
  };
}

const FONT_FAMILIES: Readonly<Record<'bold' | 'semibold' | 'regular', readonly FontMeasurer[]>> = {
  bold: [
    loadFontMeasurer('../../fonts/PublicSans-Bold.ttf'),
  ],
  semibold: [
    loadFontMeasurer('../../fonts/PublicSans-SemiBold.ttf'),
  ],
  regular: [
    loadFontMeasurer('../../fonts/PublicSans-Regular.ttf'),
  ],
};

function styleOf(element: Element | null | undefined): StyleValue {
  const raw = element?.getAttribute('data-style');
  return raw ? JSON.parse(raw) as StyleValue : {};
}

function numeric(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

function absoluteHost(element: Element): Element {
  for (let node = element.parentElement?.closest('[data-style]') ?? null; node; node = node.parentElement?.closest('[data-style]') ?? null) {
    if (styleOf(node).position === 'absolute') return node;
  }
  throw new Error('Missing absolutely positioned anchor host');
}

function outerTextWrapper(button: Element): Element {
  const wrapper = button.querySelector('[data-max-font-size-multiplier]');
  if (!wrapper) throw new Error('Missing Text wrapper inside Exit demo control');
  return wrapper;
}

function capsuleStyle(button: Element): StyleValue {
  const candidates = [button.closest('[data-style]'), ...button.querySelectorAll('[data-style]')];
  const painted = candidates.find((node) => typeof styleOf(node).borderWidth === 'number');
  if (!painted) throw new Error('Missing painted Exit demo capsule');
  return styleOf(painted);
}

// Compute the actual painted one-line width of the control's text (plus inline
// icon if present) from its rendered style, text content, cap, and fontScale.
function measureRenderedLabelWidth(button: Element, fontScale: number): number {
  const textNode = outerTextWrapper(button);
  const style = styleOf(textNode);
  const baseFontSize = numeric(style.fontSize);
  expect(baseFontSize, 'rendered label must set numeric fontSize').toBeGreaterThan(0);
  const capAttr = textNode.getAttribute('data-max-font-size-multiplier');
  const cap = capAttr === null ? Infinity : Number(capAttr);
  const effectiveScale = Math.min(fontScale, cap);
  const fontSize = baseFontSize * effectiveScale;
  const letterSpacing = numeric(style.letterSpacing, 0);
  const weight = String(style.fontWeight ?? '400');
  const bucket = weight === '700' || weight === 'bold' ? 'bold' : weight === '600' ? 'semibold' : 'regular';
  const text = button.textContent ?? '';
  const textWidth = Math.max(...FONT_FAMILIES[bucket].map((measure) => measure(text, fontSize, letterSpacing)));
  const icon = button.querySelector('[data-icon-size]');
  const iconSize = icon ? Number(icon.getAttribute('data-icon-size')) * effectiveScale : 0;
  return textWidth + iconSize;
}

// Deliverable tap height derived from the actual rendered anchor and Pressable
// fill (if Pressable drops flex:1, its tap height collapses to the 26pt capsule).
function renderedDeliverableTapHeight(button: Element, safeAreaTop: number): number {
  const anchor = styleOf(absoluteHost(button));
  const target = styleOf(button.closest('[data-style]'));
  const capsule = capsuleStyle(button);
  const top = numeric(anchor.top, -1);
  const anchorHeight = numeric(anchor.height, 0);
  const capsuleHeight = Math.max(numeric(capsule.height, 0), numeric(capsule.minHeight, 0));
  const pressableHeight = target.flex === 1 ? Math.max(anchorHeight, capsuleHeight) : capsuleHeight;
  return top + pressableHeight - Math.max(top, safeAreaTop);
}

let screen: Rendered | null = null;
beforeEach(() => {
  setPlatform('ios');
  port.pathname = '/home';
  port.width = 390;
  port.fontScale = 1;
  app = { storeDemo: true, exitStoreDemo: vi.fn(async () => undefined), storeDemoExitBusy: false, memberLanguage: null, mode: 'mfaRequired', session: null };
});
afterEach(async () => { await screen?.unmount(); screen = null; });

describe('Exit demo outside the DEMO pill', () => {
  it.each(['floating', 'inline'] as const)('is drawn %s with no role or session and leaves the demo with one tap', async (placement) => {
    screen = await render(h(StoreDemoExit, { placement }));
    expect(screen.container.textContent).toContain('DEMO · Exit demo');
    await press(getExposed(screen.container, 'Exit demo'));
    expect(app.exitStoreDemo).toHaveBeenCalledOnce();
  });

  // Across an unfolded iPhone Duo's fold the
  // floating control sits in one pane, as the role pill's menu does, never on
  // the fold; without a fold it keeps the window's full width.
  it('keeps the floating control in one pane across an iPhone Duo fold', async () => {
    port.width = 951;
    const regions = { width: 951, height: 844, divisions: [{ x: 466, y: 0, width: 19, height: 844 }], occlusions: [] };
    screen = await render(h(ReadingRegions.Provider, { value: regions }, h(StoreDemoExit, { placement: 'floating' })));
    const anchor = styleOf(absoluteHost(getExposed(screen.container, 'Exit demo')));
    expect([anchor.left, anchor.right]).toEqual([485, 0]);
    expect(capsuleStyle(getExposed(screen.container, 'Exit demo')).maxWidth).toBe(466 - 2 * FLOATING_CONTROL_GUTTER);
    await screen.unmount();
    screen = await render(h(StoreDemoExit, { placement: 'floating' }));
    expect([styleOf(absoluteHost(getExposed(screen.container, 'Exit demo'))).left, styleOf(absoluteHost(getExposed(screen.container, 'Exit demo'))).right]).toEqual([0, 0]);
  });

  it('draws nothing outside the store demo', async () => {
    app.storeDemo = false;
    screen = await render(h(StoreDemoExit, { placement: 'floating' }));
    expect(screen.container.textContent).toBe('');
  });

  it('says so when the demo could not close, in the worker language', async () => {
    app.memberLanguage = 'es';
    app.exitStoreDemo = vi.fn(async () => { throw new Error('keychain'); });
    screen = await render(h(StoreDemoExit, { placement: 'inline' }));
    await press(getExposed(screen.container, 'Salir de la demostración'));
    await act(async () => { await Promise.resolve(); });
    expect(screen.container.textContent).toContain('No se pudo cerrar la demostración. Vuelve a intentarlo.');
  });

  it('holds while an exit is under way, keeping full accessible meaning on the shortened floating pill', async () => {
    app.storeDemoExitBusy = true;
    screen = await render(h(StoreDemoExit, { placement: 'floating' }));
    const button = getExposed(screen.container, 'Exit demo');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-description')).toBe('Closing the demo…');
    expect(screen.container.textContent).toBe('DEMO · Closing…');
  });
});

const NARROW_WIDTH = 320;
const LARGE_FONT_SCALE = 2.0;
const LOCK_COVER_PADDING = spacing.xl; // app/_layout.tsx styles.locked padding: 24 each side

const COPY: Readonly<Record<'en' | 'es', {
  accessibleName: string;
  hint: string;
  busyHint: string;
  idleLabel: string;
  floatingBusyLabel: string;
  inlineBusyLabel: string;
}>> = {
  en: {
    accessibleName: 'Exit demo',
    hint: 'Returns to the Union Ground sign-in.',
    busyHint: 'Closing the demo…',
    idleLabel: 'DEMO · Exit demo',
    floatingBusyLabel: 'DEMO · Closing…',
    inlineBusyLabel: 'DEMO · Closing the demo…',
  },
  es: {
    accessibleName: 'Salir de la demostración',
    hint: 'Vuelve al inicio de sesión de Union Ground.',
    busyHint: 'Cerrando la demostración…',
    idleLabel: 'DEMO · Salir de la demostración',
    floatingBusyLabel: 'DEMO · Cerrando…',
    inlineBusyLabel: 'DEMO · Cerrando la demostración…',
  },
};

describe.each<'ios' | 'android'>(['ios', 'android'])('StoreDemoExit narrow 320pt large-text (fontScale 2.0) on %s', (os) => {
  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    const copy = COPY[language];

    it('floating tab-root pill preserves label, accessible name, 48pt deliverable target, and real font fit at 320pt / 2.0x', async () => {
      setPlatform(os);
      port.pathname = '/home';
      port.width = NARROW_WIDTH;
      port.fontScale = LARGE_FONT_SCALE;
      app.memberLanguage = language;

      screen = await render(h(StoreDemoExit, { placement: 'floating' }));
      const button = getExposed(screen.container, copy.accessibleName);
      expect(button.getAttribute('role')).toBe('button');
      expect(button.getAttribute('aria-label')).toBe(copy.accessibleName);
      expect(button.getAttribute('aria-description')).toBe(copy.hint);
      expect(button.textContent).toBe(copy.idleLabel);

      const anchor = styleOf(absoluteHost(button));
      const target = styleOf(button.closest('[data-style]'));
      const controlTop = floatingControlTop(INSETS.top, spacing.xs);
      expect(numeric(anchor.top)).toBe(controlTop);
      expect(numeric(anchor.height)).toBe(floatingControlHitHeight(INSETS.top, controlTop));
      expect(anchor.alignItems).toBe('center');
      expect(target.flex).toBe(1);
      expect(renderedDeliverableTapHeight(button, INSETS.top)).toBeGreaterThanOrEqual(minimumTouchTarget);

      const capsule = capsuleStyle(button);
      expect(numeric(capsule.height)).toBe(FLOATING_CONTROL_SIZE);
      expect(numeric(capsule.minWidth)).toBeGreaterThanOrEqual(minimumTouchTarget);
      expect(numeric(capsule.maxWidth)).toBe(NARROW_WIDTH - 2 * FLOATING_CONTROL_GUTTER);

      const textNode = outerTextWrapper(button);
      expect(textNode.getAttribute('data-max-font-size-multiplier')).toBe('1.4');
      expect(textNode.getAttribute('data-number-of-lines')).toBe('1');
      expect(textNode.getAttribute('data-adjusts-font-size-to-fit')).toBeNull();

      const innerMaxWidth = numeric(capsule.maxWidth) - 2 * numeric(capsule.paddingHorizontal) - 2 * numeric(capsule.borderWidth);
      expect(measureRenderedLabelWidth(button, LARGE_FONT_SCALE)).toBeLessThanOrEqual(innerMaxWidth);

      await press(button);
      expect(app.exitStoreDemo).toHaveBeenCalledOnce();
    });

    it('floating tab-root busy pill fits shortened visible copy with full accessible meaning at 320pt / 2.0x (ledger 1835)', async () => {
      setPlatform(os);
      port.pathname = '/home';
      port.width = NARROW_WIDTH;
      port.fontScale = LARGE_FONT_SCALE;
      app.memberLanguage = language;
      app.storeDemoExitBusy = true;

      screen = await render(h(StoreDemoExit, { placement: 'floating' }));
      const button = getExposed(screen.container, copy.accessibleName);
      expect(button.textContent).toBe(copy.floatingBusyLabel);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.getAttribute('aria-description')).toBe(copy.busyHint);

      const capsule = capsuleStyle(button);
      const innerMaxWidth = numeric(capsule.maxWidth) - 2 * numeric(capsule.paddingHorizontal) - 2 * numeric(capsule.borderWidth);
      expect(measureRenderedLabelWidth(button, LARGE_FONT_SCALE)).toBeLessThanOrEqual(innerMaxWidth);
    });

    it('floating pushed-screen compact pill preserves DEMO + exit glyph, trailing slot, 48pt target, and avoids Android shrink-to-fit at 320pt / 2.0x (ledger 1835)', async () => {
      setPlatform(os);
      port.pathname = '/offline';
      port.width = NARROW_WIDTH;
      port.fontScale = LARGE_FONT_SCALE;
      app.memberLanguage = language;

      screen = await render(h(StoreDemoExit, { placement: 'floating' }));
      const button = getExposed(screen.container, copy.accessibleName);
      expect(button.getAttribute('role')).toBe('button');
      expect(button.getAttribute('aria-label')).toBe(copy.accessibleName);
      expect(button.getAttribute('aria-description')).toBe(copy.hint);
      expect(button.textContent?.trim()).toBe('DEMO');
      expect(button.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('exit-outline');

      const target = styleOf(button.closest('[data-style]'));
      const anchor = styleOf(absoluteHost(button));
      const controlTop = floatingControlTop(INSETS.top, spacing.xs);
      expect(numeric(anchor.top)).toBe(controlTop);
      expect(anchor.alignItems).toBe('flex-end');
      expect(numeric(anchor.paddingRight)).toBe(FLOATING_CONTROL_GUTTER);
      expect(numeric(anchor.height)).toBe(floatingControlHitHeight(INSETS.top, controlTop));
      expect(target.flex).toBe(1);
      expect(renderedDeliverableTapHeight(button, INSETS.top)).toBeGreaterThanOrEqual(minimumTouchTarget);

      const capsule = capsuleStyle(button);
      expect(numeric(capsule.height)).toBe(FLOATING_CONTROL_SIZE);
      expect(numeric(capsule.paddingHorizontal)).toBe(spacing.xs);
      expect(numeric(target.width)).toBe(numeric(capsule.width));
      expect(numeric(target.width)).toBeGreaterThanOrEqual(minimumTouchTarget);

      const textNode = outerTextWrapper(button);
      expect(textNode.getAttribute('data-max-font-size-multiplier')).toBe('1.27');
      expect(textNode.getAttribute('data-number-of-lines')).toBe('1');
      if (os === 'android') {
        expect(textNode.getAttribute('data-adjusts-font-size-to-fit')).toBe('false');
        const innerWidth = numeric(capsule.width) - 2 * numeric(capsule.paddingHorizontal) - 2 * numeric(capsule.borderWidth);
        expect(innerWidth).toBeGreaterThanOrEqual(measureRenderedLabelWidth(button, LARGE_FONT_SCALE));
      } else {
        expect(numeric(capsule.width)).toBe(58);
        expect(textNode.getAttribute('data-adjusts-font-size-to-fit')).toBe('true');
        expect(textNode.getAttribute('data-minimum-font-scale')).toBe('0.8');
      }

      await press(button);
      expect(app.exitStoreDemo).toHaveBeenCalledOnce();
    });

    it('floating pushed-screen compact pill shows hourglass icon and disabled busy state when exiting', async () => {
      setPlatform(os);
      port.pathname = '/offline';
      port.width = NARROW_WIDTH;
      port.fontScale = LARGE_FONT_SCALE;
      app.memberLanguage = language;
      app.storeDemoExitBusy = true;

      screen = await render(h(StoreDemoExit, { placement: 'floating' }));
      const button = getExposed(screen.container, copy.accessibleName);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.getAttribute('aria-description')).toBe(copy.busyHint);
      expect(button.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('hourglass-outline');
    });

    it.each<'idle' | 'busy'>(['idle', 'busy'])('inline cover %s pill wraps and grows cleanly inside a 320pt lock cover at 2.0x (ledger 1835)', async (state) => {
      setPlatform(os);
      port.pathname = '/home';
      port.width = NARROW_WIDTH;
      port.fontScale = LARGE_FONT_SCALE;
      app.memberLanguage = language;
      app.storeDemoExitBusy = state === 'busy';

      screen = await render(h(StoreDemoExit, { placement: 'inline' }));
      const button = getExposed(screen.container, copy.accessibleName);
      expect(button.getAttribute('role')).toBe('button');
      expect(button.getAttribute('aria-label')).toBe(copy.accessibleName);
      expect(button.getAttribute('aria-description')).toBe(state === 'busy' ? copy.busyHint : copy.hint);
      expect(button.textContent).toBe(state === 'busy' ? copy.inlineBusyLabel : copy.idleLabel);
      if (state === 'busy') {
        expect(button.getAttribute('aria-disabled')).toBe('true');
        expect(button.getAttribute('aria-busy')).toBe('true');
      }

      const pill = capsuleStyle(button);
      expect(numeric(pill.minHeight)).toBeGreaterThanOrEqual(minimumTouchTarget);
      expect(numeric(pill.paddingHorizontal)).toBe(spacing.lg);
      expect(pill.maxWidth).toBe('100%');
      expect(numeric(pill.paddingVertical)).toBeGreaterThan(0);

      const textNode = outerTextWrapper(button);
      expect(textNode.getAttribute('data-max-font-size-multiplier')).toBe('1.4');
      // Wrapping is allowed (no numberOfLines=1 clamp) so Spanish idle/busy and
      // English busy grow vertically instead of overflowing the 238pt lock-cover width.
      const wraps = textNode.getAttribute('data-number-of-lines') === null;
      const lockCoverInnerWidth = (NARROW_WIDTH - 2 * LOCK_COVER_PADDING) - 2 * numeric(pill.paddingHorizontal) - 2 * numeric(pill.borderWidth);
      const renderedWidth = measureRenderedLabelWidth(button, LARGE_FONT_SCALE);
      expect(wraps || renderedWidth <= lockCoverInnerWidth).toBe(true);
      expect(wraps).toBe(true);
      expect(styleOf(textNode).textAlign).toBe('center');

      if (state === 'idle') {
        await press(button);
        expect(app.exitStoreDemo).toHaveBeenCalledOnce();
      }
    });
  });
});

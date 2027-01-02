// @vitest-environment jsdom
// BUG-UNIONGROUND-NATIVE-SETTINGS-PILL-OVERFLOWS-AT-LARGEST-TEXT-20261213 (#14315): at iOS's largest text size the
// Settings choice "Me and Admins, in the member directory" ran past its rounded outline. The shared
// Button kept the 999 pill corner on a label many lines tall, so React Native drew it as half the button's
// width, a circle whose curve cut through the words, and the long word broke mid-word. This mounts the real
// card, HomeAccountButton and Button. React Native's layout is modelled: each button's row gives its label the
// inner width of a full-width button on a 390-point phone (the screen and card gutters, then the button's own
// padding), less the check and the row gap when a check sits beside the label and the label may shrink (Yoga's
// default flexShrink of 0 lays a label out at the whole inner width, past its icon). Letters take the app's own
// generous upper bound for a Public Sans letter (wordFit.ts), at the largest system text size each platform
// offers. It is a JS proof of what the app asks the platform to draw, not a device rendering.
import { Children, createElement as h, useContext, useEffect, useRef, type Context, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { WORD_FIT_GLYPH_EM } from '../lib/wordFit';
import { radii, spacing } from '../theme/tokens';

type TextProps = {
  children?: ReactNode; style?: unknown; allowFontScaling?: boolean; maxFontSizeMultiplier?: number;
  onLayout?: (event: unknown) => void; onTextLayout?: (event: unknown) => void;
};
type Style = { fontSize?: number; lineHeight?: number; flexShrink?: number; paddingHorizontal?: number; [key: string]: unknown };
// What a button's row leaves its label: the inner width and what the check beside it takes.
type Row = { inner: number; beside: number };
type Laid = { size: number; lineHeight: number; lines: number; width: number; shrinks: boolean; overflow: number };

const port = vi.hoisted(() => ({
  fontScale: 1,
  memberLanguage: 'en' as 'en' | 'es',
  // A full-width control in the Settings column: 390 less the screen and card gutters (ui.tsx screen, card).
  buttonWidth: 390 - 4 * 16,
  labels: new Map<string, { size: number; lineHeight: number; lines: number; width: number; shrinks: boolean; overflow: number }>(),
  pressable: new Map<string, Record<string, unknown>>(),
  rpc: vi.fn(),
  row: null as Context<{ inner: number; beside: number } | null> | null,
}));
const flatten = (style: unknown): Style => Object.assign({}, ...([style].flat(Infinity) as Style[]).filter(Boolean));
// The check before a chosen label, drawn at the body size (ui.tsx body, 16), and the row's gap (ui.tsx button).
const checkBeside = () => 16 * port.fontScale * WORD_FIT_GLYPH_EM.body + spacing.sm;
// Greedy line breaking at the modelled glyph width; a word longer than the line breaks inside itself.
function lineCount(text: string, size: number, width: number): number {
  const perLine = Math.max(1, Math.floor(width / (size * WORD_FIT_GLYPH_EM.body)));
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/)) {
    const length = [...word].length;
    if (used > 0 && used + 1 + length <= perLine) { used += 1 + length; continue; }
    if (used > 0) lines += 1;
    lines += Math.ceil(length / perLine) - 1;
    used = length % perLine || perLine;
  }
  return lines;
}
async function rowContext() {
  port.row ??= (await import('react')).createContext<Row | null>(null);
  return port.row;
}

vi.mock('react-native', async () => {
  const base = (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks;
  const RowContext = await rowContext();
  // Lays each string out at the width its button row gives it and reports its width and line count back.
  function Text(props: TextProps) {
    const row = useContext(RowContext);
    // The unseen character that holds a role name together takes no room.
    const text = typeof props.children === 'string' ? props.children.replaceAll('\u2060', '') : null;
    const style = flatten(props.style);
    const scale = props.allowFontScaling === false ? 1 : Math.min(port.fontScale, props.maxFontSizeMultiplier ?? Infinity);
    const size = (style.fontSize ?? 16) * scale;
    const lineHeight = (style.lineHeight ?? 20) * scale;
    const shrinks = (style.flexShrink ?? 0) > 0;
    const inner = row?.inner ?? port.buttonWidth;
    // A layout reports whole points; the fit and the line breaks both read that width.
    const width = Math.floor(row && shrinks ? inner - row.beside : inner);
    const lines = text ? lineCount(text, size, width) : 1;
    if (text) port.labels.set(text, { size, lineHeight, lines, width, shrinks, overflow: Math.max(0, width + (row?.beside ?? 0) - inner) });
    const latest = useRef(props);
    latest.current = props;
    useEffect(() => {
      latest.current.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width, height: lines * lineHeight } } });
      latest.current.onTextLayout?.({ nativeEvent: { lines: Array.from({ length: lines }, () => ({})) } });
    }, [width, lines, lineHeight]);
    return base.Text(props as Parameters<typeof base.Text>[0]);
  }
  return { ...base, Text, useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: port.fontScale }) };
});
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: () => undefined, back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../components/TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('../components/PressableScale');
vi.mock('../components/PressableScale', async (original) => {
  const RowContext = await rowContext();
  return {
    ...(await original<PressableScaleModule>()),
    // The pressable row: its flattened style, its chosen state and whether a check sits beside the label.
    PressableScale: ({ style, accessibilityLabel, accessibilityRole, accessibilityState, disabled, onPress, children }: {
      style?: unknown; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { selected?: boolean; checked?: boolean };
      disabled?: boolean; onPress?: () => void; children?: ReactNode;
    }) => {
      const flat = flatten(style);
      const withCheck = Children.toArray(children).length > 1;
      port.pressable.set(String(accessibilityLabel), { ...flat, chosen: accessibilityState?.selected ?? accessibilityState?.checked, withCheck });
      const row: Row = { inner: port.buttonWidth - 2 * (flat.paddingHorizontal ?? 0), beside: withCheck ? checkBeside() : 0 };
      return h(RowContext.Provider, { value: row },
        h('div', { role: accessibilityRole ?? 'button', 'aria-label': accessibilityLabel, onClick: () => { if (!disabled) onPress?.(); } }, children));
    },
  };
});
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../services/supabase', () => ({
  captureSessionWriter: (session: { user?: { id?: string } } | null) => stubSessionWriter(() => ({ rpc: port.rpc }), session?.user?.id ?? 'member-a'),
  getSupabaseClient: () => ({ rpc: port.rpc }),
}));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ mode: 'authenticated', session: { user: { id: 'member-a' } }, sessionRestricted: false, memberLanguage: port.memberLanguage, dashboard: null, sharedDemoVisit: null }),
}));

const { press, render, setPlatform, View } = await import('../testing/reactNativeStandIn');
const { ProfilePhoneCard } = await import('./ProfilePhoneCard');
const { Button } = await import('../components/ui');

const savedRow = {
  pronouns: null, jobTitle: null, worksite: null, shift: null, classification: null,
  workplaceOptions: { worksite: [], shift: [], classification: [] },
  phone: '555 0100', detailsVisibility: 'only_me', phoneVisibility: 'only_me',
};
const CHOICES: Readonly<Record<'en' | 'es', { short: string; long: string }>> = {
  en: { short: 'Only me', long: 'Me, Admins and campaign officers' },
  es: { short: 'Solo yo', long: 'Yo, Administradores/as y dirigentes de la campaña' },
};
// The label's box inside the button: the button's own padding (ui.tsx button).
const PAD_X = spacing.xl;
const PAD_Y = spacing.md;
const INNER = port.buttonWidth - 2 * PAD_X;

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  port.labels.clear(); port.pressable.clear();
  port.rpc.mockReset();
  port.rpc.mockResolvedValue({ data: savedRow, error: null });
});
afterEach(async () => { await unmount?.(); unmount = null; setPlatform('ios'); port.fontScale = 1; port.memberLanguage = 'en'; });

async function draw(element: ReactNode = h(ProfilePhoneCard)) {
  const view = await render(element);
  unmount = () => view.unmount();
  return view;
}
const laid = (label: string): Laid => {
  const entry = port.labels.get(label);
  expect(entry, label).toBeDefined();
  return entry!;
};
// What a choice's row draws: its label, and the check when it is the chosen one.
const rowText = (view: { container: HTMLElement }, label: string) => view.container.querySelector(`[aria-label="${label}"]`)?.textContent ?? '';
const longestWord = (label: string) => Math.max(...label.split(/\s+/).map((word) => [...word].length));
const wordsWhole = (label: string) => longestWord(label) * laid(label).size * WORD_FIT_GLYPH_EM.body <= laid(label).width + 1e-9;
// The corner React Native draws: never more than half the button's shorter side.
function drawnCorner(label: string) {
  const text = laid(label);
  const style = port.pressable.get(label)!;
  const height = Math.max(style.minHeight as number, text.lines * text.lineHeight + 2 * PAD_Y);
  return { radius: Math.min(style.borderRadius as number, height / 2, port.buttonWidth / 2), height };
}
// The row's content box sits PAD_X in and PAD_Y down from the button's corner: inside the curve, or past it.
function contentInsideOutline(label: string) {
  const { radius: r } = drawnCorner(label);
  if (r <= PAD_X || r <= PAD_Y) return true;
  return (r - PAD_X) ** 2 + (r - PAD_Y) ** 2 <= r ** 2;
}

// The largest system text size each platform offers: iOS's largest accessibility size (AX5), Android's 200%.
const LARGEST: ReadonlyArray<readonly ['ios' | 'android', number, 'en' | 'es']> = [
  ['ios', 3.571, 'en'], ['ios', 3.571, 'es'], ['android', 2, 'en'], ['android', 2, 'es'],
];

describe('the Settings phone visibility choices at the largest text sizes (#14315)', () => {
  it.each(LARGEST)('%s at text size %s (%s): each choice keeps its words whole and inside its outline', async (platform, fontScale, language) => {
    setPlatform(platform);
    port.fontScale = fontScale;
    port.memberLanguage = language;
    const { short, long } = CHOICES[language];
    const view = await draw();
    // Only me starts chosen: its check sits beside its label, and the long choice has none.
    expect(port.pressable.get(short)).toMatchObject({ chosen: true, withCheck: true });
    expect(port.pressable.get(long)).toMatchObject({ chosen: false, withCheck: false });
    // The check is the drawn ✓ glyph on the chosen row only, not just any second child (tooling ledger 1801).
    expect(rowText(view, short)).toContain('✓');
    expect(rowText(view, long)).not.toContain('✓');
    for (const label of [short, long]) {
      expect(wordsWhole(label), label).toBe(true);
      expect(laid(label).overflow, label).toBe(0);
      expect(contentInsideOutline(label), label).toBe(true);
      expect(port.pressable.get(label)!.minHeight as number).toBeGreaterThanOrEqual(48);
    }
    expect(laid(long).width).toBe(INNER);
    // The long choice wraps, so its corner is the capped pill, not the 999 circle.
    expect(laid(long).lines).toBeGreaterThan(1);
    expect(port.pressable.get(long)!.borderRadius).toBe(radii.wrappedPill);
    // The label still grows past its unscaled size, as far as its words fit.
    expect(laid(long).size).toBeGreaterThan(16);

    // Chosen, the long choice takes the check: its label shrinks to what the check leaves and stays whole and inside.
    await press(view.container.querySelector(`[aria-label="${long}"]`)!);
    expect(port.pressable.get(long)).toMatchObject({ chosen: true, withCheck: true });
    expect(port.pressable.get(short)).toMatchObject({ chosen: false, withCheck: false });
    expect(rowText(view, long)).toContain('✓');
    expect(rowText(view, short)).not.toContain('✓');
    const chosen = laid(long);
    expect(chosen.shrinks).toBe(true);
    expect(chosen.width).toBe(Math.floor(INNER - checkBeside()));
    expect(chosen.overflow).toBe(0);
    expect(wordsWhole(long)).toBe(true);
    expect(contentInsideOutline(long)).toBe(true);
    expect(port.pressable.get(long)!.borderRadius).toBe(radii.wrappedPill);
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps the full pill at the default text size (%s)', async (language) => {
    port.memberLanguage = language;
    const { short, long } = CHOICES[language];
    await draw();
    expect(port.pressable.get(short)!.borderRadius).toBe(radii.pill);
    expect(laid(short).size).toBe(16);
    // The long choice wraps in both languages and is drawn exactly as before: a capsule
    // whose corner is half its height, since the capped corner reaches past half of a button this short.
    expect(laid(long).size).toBe(16);
    expect(laid(long).lines).toBeGreaterThan(1);
    const { radius, height } = drawnCorner(long);
    expect(height).toBeLessThanOrEqual(2 * radii.wrappedPill);
    expect(radius).toBe(height / 2);
    expect(Math.min(radii.pill, height / 2, port.buttonWidth / 2)).toBe(radius);
  });
});

describe('other fitted choices keep their look (standards 2.17)', () => {
  // A conversation row in Share to a conversation (ShareItemSheet.tsx): a fitted secondary choice, not kept as a pill.
  const title = 'Night shift committee, North office issues';
  it.each<boolean>([false, true])('a two-line fitted choice (chosen: %s) keeps the card corner at the default text size', async (selected) => {
    await draw(h(View, { accessibilityRole: 'radiogroup' },
      h(Button, { label: title, selected, variant: 'secondary', fitWords: true, onPress: () => undefined })));
    expect(laid(title).lines).toBe(2);
    expect(laid(title).shrinks).toBe(false);
    expect(port.pressable.get(title)).toMatchObject({ borderRadius: radii.lg, chosen: selected, withCheck: selected });
  });
});

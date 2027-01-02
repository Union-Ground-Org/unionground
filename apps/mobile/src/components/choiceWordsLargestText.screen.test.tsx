// @vitest-environment jsdom
// BUG-UNIONGROUND-NATIVE-WORDS-BREAK-MID-WORD-AT-LARGEST-TEXT-20261213 (#14316, area 2): choice buttons built on the
// shared Button broke a long word between letters at the largest text sizes ("Coordinat / or", "Administra / dor",
// "Seleccio / nado"). This mounts the real staff role picker (Work and the feature screens), the real event RSVP
// choices (Events), Button and word fit. React Native's layout is modelled as both platforms report it: each View
// hands its children its width (a row of equal cells splits it, less the gaps); a label that fits on one line is as
// wide as its own words (iOS RCTTextLayoutManager's used rect; Android TextLayoutManager's min of the desired and the
// available width), and a wrapped label is as wide as the line it was given: the button's inner width, less the
// check and the row gap beside a chosen label that may shrink. Words are laid out at their real advances in the
// button's face (Public Sans SemiBold, the app's embedded font), while the fit plans with its generous 0.65 em a
// letter, as on a phone. The order of the two layout events is not fixed by React Native, so both are run.
// It is a JS proof of what the app asks the platform to draw, not a device rendering.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Children, createElement as h, isValidElement, useContext, useEffect, useRef, type Context, type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORD_FIT_GLYPH_EM } from '../lib/wordFit';
import { wordEms } from '../testing/fontAdvance';
import { radii, spacing } from '../theme/tokens';

type TextProps = {
  children?: ReactNode; style?: unknown; allowFontScaling?: boolean; maxFontSizeMultiplier?: number;
  onLayout?: (event: unknown) => void; onTextLayout?: (event: unknown) => void;
};
type Style = { fontSize?: number; lineHeight?: number; flexShrink?: number; flexDirection?: string; gap?: number; paddingHorizontal?: number; [key: string]: unknown };
type Row = { inner: number; beside: number };
type Laid = { size: number; lines: number; width: number; lane: number; longest: number; overflow: number; scaled: boolean };
type Role = 'steward' | 'coordinator' | 'advisor' | 'admin' | 'vp';

const port = vi.hoisted(() => ({
  fontScale: 1,
  memberLanguage: 'en' as 'en' | 'es',
  // The column the mounted part sits in.
  containerWidth: 0,
  textFirst: true,
  ems: (_word: string): number => 0,
  labels: new Map<string, { size: number; lines: number; width: number; lane: number; longest: number; overflow: number; scaled: boolean }>(),
  // Every row View drawn since the last clear: its own style and its cells' styles (ledger 1805).
  rows: [] as { style: Record<string, unknown>; cells: Record<string, unknown>[] }[],
  pressable: new Map<string, Record<string, unknown>>(),
  roles: ['steward', 'coordinator', 'advisor', 'admin', 'vp'] as Role[],
  chosen: 'steward' as Role | null,
  row: null as Context<{ inner: number; beside: number } | null> | null,
  width: null as Context<number | null> | null,
}));
// The button label's face (tokens.ts control: Public Sans 600), measured from the embedded font.
const SEMIBOLD = readFileSync(join(__dirname, '../../fonts/PublicSans-SemiBold.ttf'));
port.ems = (word) => wordEms(SEMIBOLD, word);
const flatten = (style: unknown): Style => Object.assign({}, ...([style].flat(Infinity) as Style[]).filter(Boolean));
// The check before a chosen label, drawn at the button text size (ui.tsx buttonText, 16), and the row's gap.
const checkBeside = () => 16 * port.fontScale * WORD_FIT_GLYPH_EM.body + spacing.sm;
// Greedy line breaking at the words' real widths; a word wider than the line breaks inside itself.
function layOut(text: string, size: number, lane: number): { lines: number; oneLine: number; longest: number } {
  const space = port.ems(' ') * size;
  const widths = text.split(/\s+/).map((word) => port.ems(word) * size);
  let lines = 1;
  let used = 0;
  for (const width of widths) {
    if (used > 0 && used + space + width <= lane) { used += space + width; continue; }
    if (used > 0) lines += 1;
    lines += Math.max(1, Math.ceil(width / lane)) - 1;
    used = width > lane ? width % lane || lane : width;
  }
  return { lines, oneLine: widths.reduce((sum, width) => sum + width, 0) + space * (widths.length - 1), longest: Math.max(...widths) };
}
async function contexts() {
  const { createContext } = await import('react');
  port.row ??= createContext<Row | null>(null);
  port.width ??= createContext<number | null>(null);
  return { RowContext: port.row, WidthContext: port.width };
}

vi.mock('react-native', async () => {
  const base = (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks;
  const { RowContext, WidthContext } = await contexts();
  // A View passes its width on. In a row that does not wrap, the cells that grow (flex 1 with minWidth 0, the RSVP
  // halves) share what the gaps leave equally; any other cell may take the whole row (ledger 1805).
  function View(props: Parameters<typeof base.View>[0] & { children?: ReactNode }) {
    const width = useContext(WidthContext) ?? port.containerWidth;
    const style = flatten(props.style);
    // A grid that reads its own width (ChoiceGrid) hears it after its first layout, as on both platforms.
    const onLayout = props.onLayout as ((event: unknown) => void) | undefined;
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width, height: 48 } } }); }, [width]);
    const all = Children.toArray(props.children).filter(isValidElement) as ReactElement<{ style?: unknown }>[];
    // What stands outside the line (the words a row of actions measures) takes no share and no gap.
    const outside = all.filter((cell) => flatten(cell.props.style).position === 'absolute');
    const cells = all.filter((cell) => !outside.includes(cell));
    if (style.flexDirection !== 'row' || cells.length === 0) return base.View({ ...props, children: h(WidthContext.Provider, { value: width }, props.children) });
    const cellStyles = cells.map((cell) => flatten(cell.props.style));
    port.rows.push({ style, cells: cellStyles });
    const grows = (cell: Style) => style.flexWrap === undefined && Number(cell.flex ?? 0) > 0 && cell.minWidth === 0;
    const growing = cellStyles.filter(grows).length;
    const share = growing ? (width - (style.gap ?? 0) * (cells.length - 1)) / growing : width;
    // A cell of a grid takes its percentage of the row.
    // A wrapping row of actions: two shares of 40% fill a line, an odd last one has the line alone.
    const wrapped = (cell: Style) => style.flexWrap === 'wrap' && cell.width === '40%' && Number(cell.flexGrow ?? 0) > 0;
    const wrappedWidth = (cell: Style) => (cells.length % 2 === 1 && cell === cellStyles[cells.length - 1] ? width : (width - (style.gap ?? 0)) / 2);
    const cellWidth = (cell: Style) => wrapped(cell) ? wrappedWidth(cell) : typeof cell.width === 'string' && cell.width.endsWith('%') ? width * Number.parseFloat(cell.width) / 100 - 2 * (cell.paddingHorizontal ?? 0) : grows(cell) ? share : width;
    return base.View({ ...props, children: cells.map((cell, index) => h(WidthContext.Provider, { key: cell.key ?? index, value: cellWidth(cellStyles[index]!) }, cell)).concat(outside as never[]) });
  }
  function Text(props: TextProps) {
    const row = useContext(RowContext);
    // The unseen character that holds a role name together takes no room.
    const text = typeof props.children === 'string' ? props.children.replaceAll('\u2060', '') : null;
    const style = flatten(props.style);
    const scaled = props.allowFontScaling !== false;
    const scale = scaled ? Math.min(port.fontScale, props.maxFontSizeMultiplier ?? Infinity) : 1;
    const size = (style.fontSize ?? 16) * scale;
    const lineHeight = (style.lineHeight ?? 20) * scale;
    const inner = row?.inner ?? port.containerWidth;
    // The line a label is given: the inner width, less the check when the label may shrink beside it.
    const lane = Math.floor(row && (style.flexShrink ?? 0) > 0 ? inner - row.beside : inner);
    const laid = text ? layOut(text, size, lane) : { lines: 1, oneLine: 0, longest: 0 };
    // One line reports its own width; a wrapped text the line's.
    const width = laid.lines > 1 ? lane : Math.min(lane, Math.ceil(laid.oneLine));
    const latest = useRef(props);
    latest.current = props;
    if (text && row) port.labels.set(text, { size, lines: laid.lines, width, lane, longest: laid.longest, overflow: Math.max(0, width + row.beside - inner), scaled });
    const lines = laid.lines;
    // As on both platforms, a mounted text sends onLayout only when its frame changes, and onTextLayout when its
    // lines or words change (ledger 1804: a wrapped label renamed in place keeps its frame).
    const sent = useRef<{ width: number; height: number; lines: number; text: string | null; size: number } | null>(null);
    useEffect(() => {
      const before = sent.current;
      const height = lines * lineHeight;
      sent.current = { width, height, lines, text, size };
      const frame = !before || before.width !== width || before.height !== height;
      const words = !before || before.lines !== lines || before.text !== text || before.size !== size;
      const textLayout = () => { if (words) latest.current.onTextLayout?.({ nativeEvent: { lines: Array.from({ length: lines }, () => ({})) } }); };
      const layout = () => { if (frame) latest.current.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width, height } } }); };
      if (port.textFirst) { textLayout(); layout(); } else { layout(); textLayout(); }
    });
    return base.Text(props as Parameters<typeof base.Text>[0]);
  }
  return { ...base, View, Text, useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: port.fontScale }) };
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
  const { RowContext, WidthContext } = await contexts();
  const { useContext: read } = await import('react');
  return {
    ...(await original<PressableScaleModule>()),
    // The pressable row: its width, flattened style, chosen state and whether a check sits beside the label.
    PressableScale: ({ style, accessibilityLabel, accessibilityRole, accessibilityState, onPress, children }: {
      style?: unknown; accessibilityLabel?: string; accessibilityRole?: string; accessibilityState?: { selected?: boolean; checked?: boolean };
      onPress?: () => void; children?: ReactNode;
    }) => {
      const width = read(WidthContext) ?? port.containerWidth;
      const flat = flatten(style);
      const withCheck = Children.toArray(children).length > 1;
      port.pressable.set(String(accessibilityLabel), { ...flat, width, chosen: accessibilityState?.selected ?? accessibilityState?.checked, withCheck });
      const row: Row = { inner: width - 2 * (flat.paddingHorizontal ?? 0), beside: withCheck ? checkBeside() : 0 };
      return h(RowContext.Provider, { value: row },
        h('div', { role: accessibilityRole ?? 'button', tabIndex: 0, 'aria-label': accessibilityLabel,
          'aria-checked': accessibilityState?.checked, onClick: () => onPress?.() }, children));
    },
  };
});
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', memberLanguage: port.memberLanguage, dashboard: null, regionalFormats: null,
    staffRoleChoices: port.roles, chosenStaffRole: port.chosen, chooseStaffRole: (role: Role) => { port.chosen = role; },
  }),
}));

const { press, render, setPlatform } = await import('../testing/reactNativeStandIn');
const { StaffRolePicker } = await import('./StaffRolePicker');
const { EventRsvpChoices } = await import('../features/EventRsvpChoices');
const { Button, ButtonRow } = await import('./ui');
const { SystemBButtonsContext } = await import('../theme/buttonSystem');
const { LIVE_STAFF_ROLE_LABELS } = await import('../lib/hatFunctions');
const { nativeCatalogLabel, nativeUiText } = await import('../lib/nativeUiCopy');

// The Work screen's column: 390 less the screen gutters (ui.tsx screen). An event card: less the card's too.
const WORK_COLUMN = 390 - 2 * 16;
const CARD_COLUMN = 390 - 4 * 16;
const inner = (width: number) => width - 2 * spacing.xl;
let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.(); unmount = null;
  setPlatform('ios'); port.fontScale = 1; port.memberLanguage = 'en'; port.textFirst = true; port.chosen = 'steward';
  port.labels.clear(); port.pressable.clear(); port.rows = [];
});

async function draw(element: ReactNode, column: number) {
  port.containerWidth = column;
  const view = await render(element);
  unmount = () => view.unmount();
  return view;
}
const roleLabel = (role: Role) => nativeCatalogLabel(port.memberLanguage, LIVE_STAFF_ROLE_LABELS[role]);
const laid = (label: string): Laid => {
  const entry = port.labels.get(label);
  expect(entry, label).toBeDefined();
  return entry!;
};
const letters = (label: string) => Math.max(...label.split(/\s+/).map((word) => [...word].length));
const wordsWhole = (label: string) => laid(label).longest <= laid(label).lane + 1e-9;
// The size the fit settles at on a line `lane` wide: the system size, or the size at which the longest word fills it.
const fittedSize = (label: string, lane: number) => 16 * Math.min(port.fontScale, Math.max(1, lane / (letters(label) * 16 * WORD_FIT_GLYPH_EM.body)));
// Text layout first gives the exact fit; layout first may settle one step lower, never below 90% of it.
const expectFitted = (label: string, lane: number) => {
  if (port.textFirst) expect(laid(label).size, label).toBeCloseTo(fittedSize(label, lane), 1);
  else expect(laid(label).size, label).toBeGreaterThanOrEqual(0.9 * fittedSize(label, lane));
};

// The largest system text size each platform offers: iOS's largest accessibility size (AX5), Android's 200%.
const LARGEST: ReadonlyArray<readonly ['ios' | 'android', number, 'en' | 'es', boolean]> = [
  ['ios', 3.571, 'en', true], ['ios', 3.571, 'es', true], ['android', 2, 'en', true], ['android', 2, 'es', true],
  ['ios', 3.571, 'en', false], ['ios', 3.571, 'es', false],
];

describe('the staff role choices at the largest text sizes (#14316, area 2)', () => {
  it.each(LARGEST)('%s at text size %s (%s, text layout first: %s): every role keeps its words whole, still large', async (platform, fontScale, language, textFirst) => {
    setPlatform(platform);
    port.fontScale = fontScale;
    port.memberLanguage = language;
    port.textFirst = textFirst;
    const view = await draw(h(StaffRolePicker), WORK_COLUMN);
    const INNER = inner(WORK_COLUMN);
    for (const role of port.roles) {
      const label = roleLabel(role);
      expect(port.pressable.get(label)).toMatchObject({ chosen: role === 'steward', withCheck: role === 'steward' });
      expect(wordsWhole(label), label).toBe(true);
      expect(laid(label).overflow, label).toBe(0);
      // A one-word role stays on one line; a two-word role ("Grievance coordinator") may wrap only between
      // its words, never inside one.
      const words = label.split(/\s+/).length;
      expect(laid(label).lines, label).toBeLessThanOrEqual(words);
      if (words === 1) expect(laid(label).lines, label).toBe(1);
      // The fit holds the label as large as its longest word allows; it does not shrink back toward the
      // unscaled size layout after layout (a label one line wide reports only its own width).
      expect(laid(label).size, label).toBeGreaterThan(16);
      expect(laid(label).size, label).toBeGreaterThanOrEqual(0.9 * fittedSize(label, role === 'steward' ? Math.floor(INNER - checkBeside()) : INNER));
      // One line: the label keeps the full pill (ui.tsx button), as an unfitted choice does.
      if (laid(label).lines === 1) expect(port.pressable.get(label)!.borderRadius, label).toBe(radii.pill);
    }

    // Choosing another role draws the check beside it: the label shrinks to what the check leaves and stays whole.
    const target = roleLabel('admin');
    await press(view.container.querySelector(`[aria-label="${target}"]`)!);
    await view.rerender(h(StaffRolePicker));
    expect(port.pressable.get(target)).toMatchObject({ chosen: true, withCheck: true });
    expect(laid(target).lane).toBe(Math.floor(INNER - checkBeside()));
    expect(laid(target).overflow).toBe(0);
    expect(wordsWhole(target)).toBe(true);
    expect(laid(target).size).toBeGreaterThan(16);
  });

  it.each([true, false])('a label whose check moves away is fitted again to its wider line (text layout first: %s)', async (textFirst) => {
    // #14316: Coordinator, chosen at AX5, kept the cap of its narrower checked line after Steward was chosen.
    port.fontScale = 3.571;
    port.textFirst = textFirst;
    port.chosen = 'coordinator';
    const view = await draw(h(StaffRolePicker), WORK_COLUMN);
    const INNER = inner(WORK_COLUMN);
    const coordinator = roleLabel('coordinator');
    expectFitted(coordinator, Math.floor(INNER - checkBeside()));
    await press(view.container.querySelector(`[aria-label="${roleLabel('steward')}"]`)!);
    await view.rerender(h(StaffRolePicker));
    expect(port.pressable.get(coordinator)).toMatchObject({ chosen: false, withCheck: false });
    expect(wordsWhole(coordinator)).toBe(true);
    expectFitted(coordinator, INNER);
    // Back to the default size and up again: fitted afresh each time, never to an earlier line.
    port.fontScale = 1;
    await view.rerender(h(StaffRolePicker));
    expect(laid(coordinator)).toMatchObject({ size: 16, scaled: true });
    port.fontScale = 3.571;
    await view.rerender(h(StaffRolePicker));
    expectFitted(coordinator, INNER);
  });

  it.each<'en' | 'es'>(['en', 'es'])('draws every role exactly as before at the default text size (%s)', async (language) => {
    port.memberLanguage = language;
    await draw(h(StaffRolePicker), WORK_COLUMN);
    for (const role of port.roles) {
      const label = roleLabel(role);
      expect(laid(label)).toMatchObject({ size: 16, lines: 1, scaled: true });
      expect(port.pressable.get(label)!.borderRadius).toBe(radii.pill);
    }
  });
});

describe('the meeting RSVP choices at the default text size (moved from eventsListKeepsPosition.test.ts)', () => {
  // BUG-UNIONGROUND-NATIVE-EVENTS-IGNORE-RSVP-SWITCH-20261106 and #12805 (ios-coordinator-277): the chosen answer is
  // selected with a visible text cue (the card names the radio group around it), and each choice holds an equal half
  // of the row whichever is chosen, so choosing one never widens it and shoves the other aside.
  it.each(['going', 'not_going'] as const)('marks %s chosen with its text cue and keeps equal halves', async (rsvp) => {
    await draw(h(EventRsvpChoices, { rsvp, busy: false, accessibility: {}, onChoose: () => undefined }), CARD_COLUMN);
    const half = (CARD_COLUMN - spacing.sm) / 2;
    expect(port.pressable.get('Going')).toMatchObject({ chosen: rsvp === 'going', withCheck: rsvp === 'going', width: half });
    expect(port.pressable.get("Can't go")).toMatchObject({ chosen: rsvp === 'not_going', withCheck: rsvp === 'not_going', width: half });
    expect([...port.labels.keys()].filter((text) => text !== '✓')).toEqual(rsvp === 'going' ? ['Going · Selected', "Can't go"] : ['Going', "Can't go · Selected"]);
    // Ledger 1805: the halves come from the row's own styles, a row that does not wrap of two cells that grow.
    expectEqualHalves();
  });
});

// The RSVP pair as one row that does not wrap, of two cells that each grow to an equal half (#12805).
function expectEqualHalves() {
  const rows = port.rows.filter((row) => row.cells.length === 2);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(row.style).toMatchObject({ flexDirection: 'row' });
    expect(row.style).not.toHaveProperty('flexWrap');
    for (const cell of row.cells) expect(cell).toMatchObject({ flex: 1, minWidth: 0 });
  }
}

describe('the meeting RSVP choices in Spanish (#14316)', () => {
  const t = nativeUiText('es');
  const choices = (rsvp: 'going' | 'not_going') => h(EventRsvpChoices, { rsvp, busy: false, accessibility: {}, onChoose: () => undefined });
  const going = (rsvp: 'going' | 'not_going') => t(rsvp === 'going' ? 'Going · Selected' : 'Going');
  const notGoing = (rsvp: 'going' | 'not_going') => t(rsvp === 'not_going' ? "Can't go · Selected" : "Can't go");
  const SIZES: ReadonlyArray<readonly ['ios' | 'android', number]> = [['ios', 1], ['android', 1], ['android', 2], ['ios', 3.571]];

  it.each(SIZES)('%s at text size %s: both choices, chosen or not, keep "Seleccionado" whole', async (platform, fontScale) => {
    setPlatform(platform);
    port.fontScale = fontScale;
    port.memberLanguage = 'es';
    const view = await draw(choices('going'), CARD_COLUMN);
    // At the default size the pair keeps its equal halves (#12805), drawn as before: no fit, a wrapped choice's
    // capped pill, the label at the button's inner width. Above it the pair stacks at the card's full width.
    const stacked = fontScale > 1;
    const cell = stacked ? CARD_COLUMN : (CARD_COLUMN - spacing.sm) / 2;
    for (const rsvp of ['going', 'not_going'] as const) {
      if (rsvp === 'not_going') await view.rerender(choices('not_going'));
      for (const label of [going(rsvp), notGoing(rsvp)]) {
        expect(port.pressable.get(t(label.startsWith(t('Going')) ? 'Going' : "Can't go"))!.width, label).toBe(cell);
        expect(wordsWhole(label), label).toBe(true);
        if (stacked) {
          expect(laid(label).overflow, label).toBe(0);
          expect(laid(label).size, label).toBeGreaterThan(16);
        } else {
          expect(laid(label)).toMatchObject({ size: 16, scaled: true, lane: Math.floor(inner(cell)) });
        }
      }
      const chosen = rsvp === 'going' ? going(rsvp) : notGoing(rsvp);
      expect(laid(chosen).lines).toBeGreaterThan(1);
      // Ledger 1805: halves from the row's styles at the default size; no row at all once stacked.
      if (stacked) expect(port.rows).toEqual([]);
      else expectEqualHalves();
      port.rows = [];
      expect(port.pressable.get(t(rsvp === 'going' ? 'Going' : "Can't go"))).toMatchObject({ chosen: true, withCheck: true, borderRadius: radii.wrappedPill });
    }
  });
});

describe('a fitted label renamed in place (ledger 1804)', () => {
  // "North Team" wraps beside its check at AX5 and so does "Longmeadow", which breaks unless fitted: the label keeps
  // its frame, and neither platform sends onLayout for a frame that did not change.
  it.each([true, false])('is fitted afresh to its line (text layout first: %s)', async (textFirst) => {
    port.fontScale = 3.571;
    port.textFirst = textFirst;
    const choice = (label: string) => h(Button, { label, accessibilityLabel: 'unit', selected: true, variant: 'primary', fitWords: true, keepPill: true, onPress: () => undefined });
    const view = await draw(choice('North Team'), WORK_COLUMN);
    const lane = Math.floor(inner(WORK_COLUMN) - checkBeside());
    expect(laid('North Team')).toMatchObject({ lines: 2, lane, width: lane });
    expect(wordsWhole('North Team')).toBe(true);
    await view.rerender(choice('Longmeadow'));
    // Laid out at the system size it breaks and wraps at the same 2-line frame; fitted, it sits on one line.
    expect(laid('Longmeadow')).toMatchObject({ lane, lines: 1 });
    expect(wordsWhole('Longmeadow')).toBe(true);
    expect(laid('Longmeadow').size).toBeGreaterThan(16);
    expectFitted('Longmeadow', lane);
  });
});

describe('a long choice in a pill (#15611)', () => {
  // The check a chosen option gains arrives after the first layout; without a
  // ceiling the pill then runs past its card at large text (#14680).
  it.each([true, false])('is never wider than its card (chosen: %s)', async (selected) => {
    port.fontScale = 2;
    const label = 'Trabajadores que se fueron';
    await draw(h(Button, { label, selected, variant: selected ? 'primary' : 'secondary', fitWords: true, keepPill: true, onPress: () => undefined }), WORK_COLUMN);
    expect(port.pressable.get(label)).toMatchObject({ chosen: selected, maxWidth: '100%' });
  });
});

describe('three or more choices in one row (the issue outcome, seen on the iPhone on December 24, 2026)', () => {
  // The row draws every choice on one line until it knows its width. A one-word choice wrapped inside that narrow
  // share, was fitted to it, and kept the small size after the row had given each choice a whole line.
  const OUTCOMES = { en: ['Upheld', 'Settled', 'Withdrawn', 'Denied', 'Other'], es: ['Aceptado', 'Resuelto por acuerdo', 'Retirado', 'Denegado', 'Otro'] };
  const choices = (labels: string[], chosen = -1) => h(ButtonRow, { accessibilityRole: 'radiogroup', accessibilityLabel: 'Outcome' },
    ...labels.map((label, index) => h(Button, { key: label, label, fitWords: true, variant: 'secondary', accessibilityRole: 'radio', selected: index === chosen, onPress: () => undefined })));

  it.each(LARGEST)('%s at text size %s (%s, text layout first: %s): every choice is as large as its line allows', async (platform, fontScale, language, textFirst) => {
    setPlatform(platform);
    port.fontScale = fontScale;
    port.textFirst = textFirst;
    const view = await draw(choices(OUTCOMES[language]), CARD_COLUMN);
    const lane = laid(OUTCOMES[language][0]!).lane;
    expect(lane).toBeGreaterThan(CARD_COLUMN / 2);
    // At least the size the fit plans; a word that is really narrower than planned stands at the full system size.
    const expectLarge = (label: string) => {
      expect(wordsWhole(label), label).toBe(true);
      expect(laid(label).size, label).toBeGreaterThanOrEqual((textFirst ? 0.99 : 0.9) * fittedSize(label, lane));
    };
    for (const label of OUTCOMES[language]) {
      expect(laid(label).lane, label).toBe(lane);
      expectLarge(label);
    }
    // Choosing one keeps the others as they are.
    await view.rerender(choices(OUTCOMES[language], 1));
    for (const label of OUTCOMES[language].filter((_, index) => index !== 1)) expectLarge(label);
  });

  it('draws them as before at the default text size', async () => {
    await draw(choices(OUTCOMES.en), CARD_COLUMN);
    for (const label of OUTCOMES.en) expect(laid(label)).toMatchObject({ size: 16, lines: 1, scaled: true });
  });
});

// Seen on a Pixel 10a on December 31, 2026: "Cha / nge status" and "Turn into a grieva / nce" at the default text size.
describe('three or more actions in one row', () => {
  type Labels = Record<'en' | 'es', string[]>;
  const LANGUAGES: readonly (keyof Labels)[] = ['en', 'es'];
  const CHOOSABLE: { accessibilityRole: 'button' } = { accessibilityRole: 'button' };
  const ISSUE = { en: ['Change status', 'Edit issue', 'Turn into a complaint', 'Turn into a task'], es: ['Cambiar estado', 'Editar asunto', 'Convertir en un asunto', 'Convertir en una tarea'] };
  const ALERT = { en: ['Open alert', 'Acknowledge', 'Close request'], es: ['Abrir alerta', 'Confirmar', 'Cerrar solicitud'] };
  const LINKED = { en: ['Change status', 'Edit issue', 'Turn into a task'], es: ['Cambiar estado', 'Editar asunto', 'Convertir en una tarea'] };
  const OUTCOMES = { en: ['Back pay', 'Reinstatement', 'Policy change', 'Other'], es: ['Pago retroactivo', 'Reincorporación', 'Cambio de política', 'Otro'] };
  const actions = (labels: string[], chosen?: number) => h(SystemBButtonsContext.Provider, { value: true }, h(ButtonRow, null,
    ...labels.map((label, index) => h(Button, { key: label, label, variant: 'secondary', ...(chosen === undefined ? {} : { selected: index === chosen, ...CHOOSABLE }), onPress: () => undefined }))));
  const line = () => port.rows.at(-1)!;

  it.each<'button' | 'radio'>(['button', 'radio'])('keeps the focused %s and its explanation through a resize and a rename (#15752)', async (role) => {
    setPlatform('android');
    const before = vi.fn();
    const after = vi.fn();
    const row = (label: string, pressNext: () => void) => h(ButtonRow, role === 'radio' ? { accessibilityRole: 'radiogroup' } : null,
      h(Button, { key: 'first', label, disabled: true, disabledReason: 'Choose a date', selected: role === 'radio' ? true : undefined, onPress: before }),
      ...['Save', 'View', 'Send'].map((name) => h(Button, { key: name, label: name, selected: role === 'radio' ? false : undefined, onPress: pressNext })));
    const view = await draw(row('Edit', before), 800);
    const controls = () => Array.from(view.container.querySelectorAll<HTMLElement>(`[role="${role}"]`));
    const first = controls()[0]!;
    first.focus();
    await press(first);
    const check = (label: string, columns: number) => {
      expect(controls()[0]).toBe(first);
      expect(document.activeElement).toBe(first);
      expect(view.container.textContent).toContain('Choose a date');
      const order = [label, 'Save', 'View', 'Send'];
      expect(controls().map((node) => node.getAttribute('aria-label'))).toEqual(order);
      if (role === 'radio') expect(controls().map((node) => node.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false']);
      const gap = role === 'radio' ? columns * 2 * spacing.xs : (columns - 1) * spacing.sm;
      for (const name of order) expect(port.pressable.get(name)!.width).toBe((port.containerWidth - gap) / columns);
    };
    check('Edit', 4);
    port.containerWidth = 288;
    await view.rerender(row('Edit', before));
    check('Edit', 2);
    await view.rerender(row('Acknowledge', after));
    check('Acknowledge', 1);
    await press(controls()[1]!);
    expect(after).toHaveBeenCalledOnce();
    expect(before).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps AX5 when the measured word fits the final line (text layout first: %s)', async (textFirst) => {
    port.fontScale = 3.571;
    port.textFirst = textFirst;
    const label = 'Turn into a complaint';
    const view = await draw(actions(ISSUE.en), WORK_COLUMN);
    expect(laid(label).lines).toBeGreaterThan(1);
    expect(laid(label).size).toBeCloseTo(16 * port.fontScale);
    expect(wordsWhole(label)).toBe(true);
    port.containerWidth = 240;
    await view.rerender(actions(ISSUE.en));
    expect(laid(label).size).toBeLessThan(16 * port.fontScale);
    expect(wordsWhole(label)).toBe(true);
    port.containerWidth = WORK_COLUMN;
    await view.rerender(actions(ISSUE.en));
    expect(laid(label).size).toBeCloseTo(16 * port.fontScale);
  });
  // What a share of one line leaves for words: the row of before, with the button's own padding and edge.
  const shareFits = (labels: string[], width: number) => Math.max(...labels.flatMap((label) => label.split(' ')).map((word) => port.ems(word) * 16 * port.fontScale))
    <= (width - (labels.length - 1) * spacing.sm) / labels.length - 2 * (spacing.lg + 1.5);
  const SETS: readonly [string, Labels][] = [['a worksite issue', ISSUE], ['a worksite issue with an issue', LINKED], ['a request with an alert', ALERT]];
  const WIDTHS = [288, 328, 343, 361, 380, 398, 408, 568, 668];
  const CASES = SETS.flatMap(([what, labels]) => LANGUAGES.flatMap((language) => WIDTHS.map((width): [string, string, number, string[]] => [what, language, width, labels[language]])));

  it.each(CASES)('%s (%s, %s wide): no word breaks, and a line that fits is the line of before', async (_what, _language, width, labels) => {
    setPlatform('android');
    port.fontScale = 1;
    port.rows.length = 0;
    await draw(actions([...labels]), width);
    for (const label of labels) {
      expect(wordsWhole(label), label).toBe(true);
      expect(laid(label).size, label).toBe(16);
    }
    if (shareFits([...labels], width)) {
      expect(line().style).toEqual({ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm });
      for (const cell of line().cells) expect(cell).toEqual({ flex: 1, flexBasis: 0, minWidth: 0 });
    } else {
      expect(line().style.flexWrap).toBe('wrap');
      const half = (width - spacing.sm) / 2;
      expect(labels.map((label) => port.pressable.get(label)!.width)).toEqual(labels.map((_, index) => (labels.length % 2 === 1 && index === labels.length - 1 ? width : half)));
    }
  });

  it('counts both kinds of line above, so neither is tested by accident only', () => {
    port.fontScale = 1;
    const fitting = CASES.filter(([, , width, labels]) => shareFits([...labels], width)).length;
    expect(fitting).toBeGreaterThan(15);
    expect(CASES.length - fitting).toBeGreaterThan(15);
  });

  it.each(LARGEST)('%s at text size %s (%s, text layout first: %s): one to a line before a word would break, and no word is made smaller for a neighbour', async (platform, fontScale, language, textFirst) => {
    setPlatform(platform);
    port.fontScale = fontScale;
    port.textFirst = textFirst;
    await draw(actions(ISSUE[language]), WORK_COLUMN);
    for (const label of ISSUE[language]) {
      expect(wordsWhole(label), label).toBe(true);
      expect(port.pressable.get(label)!.width, label).toBe(WORK_COLUMN);
    }
  });

  it('keeps its lines when an option is chosen, because the check is counted before', async () => {
    port.fontScale = 1;
    const widths = () => OUTCOMES.en.map((label) => port.pressable.get(label)!.width);
    const view = await draw(actions(OUTCOMES.en, -1), WORK_COLUMN);
    const before = widths();
    for (const label of OUTCOMES.en) expect(wordsWhole(label), label).toBe(true);
    await view.rerender(actions(OUTCOMES.en, 1));
    expect(widths()).toEqual(before);
    for (const label of OUTCOMES.en) expect(wordsWhole(label), label).toBe(true);
  });

  it('leaves room for the check beside the longest word', async () => {
    port.fontScale = 1;
    // Half a line that holds the word, but not the check beside it.
    const tight = 2 * (Math.max(...OUTCOMES.en.flatMap((label) => label.split(' ')).map((word) => port.ems(word) * 16)) + 2 * (spacing.xl + 1) + 1) + spacing.sm;
    await draw(actions(OUTCOMES.en, -1), tight);
    expect(OUTCOMES.en.map((label) => port.pressable.get(label)!.width)).toEqual(OUTCOMES.en.map(() => tight));
  });

  it('shows and says every action once: the measured words are for nobody', async () => {
    port.fontScale = 1;
    const view = await draw(actions(ISSUE.en), WORK_COLUMN);
    const buttons = Array.from(view.container.querySelectorAll('[role="button"]'));
    expect(buttons.map((node) => node.getAttribute('aria-label'))).toEqual(ISSUE.en);
    const word = Array.from(view.container.querySelectorAll('span')).find((node) => node.textContent === 'complaint')!;
    expect(word.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('leaves two buttons, and a row that holds words of its own, as they were', async () => {
    port.fontScale = 1;
    port.rows.length = 0;
    await draw(actions(['Turn into a complaint', 'Turn into a task']), 288);
    expect(line().style.flexWrap).toBeUndefined();
    expect(line().cells).toHaveLength(2);
  });
});

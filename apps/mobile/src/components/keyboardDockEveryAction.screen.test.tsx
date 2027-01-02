// @vitest-environment jsdom
// Lab iPhone 15 Plus, December 31, 2026: at the largest text, with the keyboard
// open in Member support's notes, "Alert a Steward now" began past the right
// edge of the bar above the keyboard, which scrolled sideways without a sign.
// The real bar, Button and Text are drawn here; the scroll area lays its
// buttons out as the phone does, at the words' real Public Sans SemiBold
// widths, and reports its height, so "in view" is where a button really stands.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement as h, useLayoutEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { wordEms } from '../testing/fontAdvance';

type Style = Record<string, unknown>;
type Drawn = { style?: unknown; children?: ReactNode; allowFontScaling?: boolean };
type Placed = { label: string; right: number; top: number; bottom: number; wordsWhole: boolean; size: number };
type Bar = { sideways: boolean; placed: Placed[]; height: number; most: number };
type Scroll = { horizontal?: boolean; testID?: string; style?: unknown; contentContainerStyle?: unknown; children?: ReactNode; onContentSizeChange?: (width: number, height: number) => void };
const port = vi.hoisted(() => ({
  fontScale: 1,
  width: 390,
  pressables: new Map<string, unknown>(),
  bar: null as unknown,
  place: (_root: HTMLElement, _props: unknown): unknown => null,
  keyboard: [] as { event: string; handler: (event: unknown) => void }[],
}));

vi.mock('react-native', async () => {
  const base = await import('../testing/reactNativeStandIn');
  return {
    ...base,
    useWindowDimensions: () => ({ width: port.width, height: 844, scale: 3, fontScale: port.fontScale }),
    PixelRatio: { getFontScale: () => port.fontScale },
    View: ({ ref: _ref, ...props }: Parameters<typeof base.View>[0] & { ref?: unknown }) => base.View(props),
    // The size a text is drawn at stands on its node.
    Text: ({ style, allowFontScaling, children }: Drawn) => {
      const grown = allowFontScaling === false ? 1 : port.fontScale;
      const own = base.StyleSheet.flatten(style) as { fontSize?: number; lineHeight?: number };
      return h('span', { 'data-size': (own.fontSize ?? 14) * grown, 'data-line': (own.lineHeight ?? 20) * grown }, children);
    },
    ScrollView: (props: Scroll) => {
      const root = useRef<HTMLDivElement>(null);
      const reported = useRef(0);
      useLayoutEffect(() => {
        if (!root.current?.querySelector('[role="button"]')) return;
        const bar = port.place(root.current, props) as Bar;
        port.bar = bar;
        if (bar.height === reported.current) return;
        reported.current = bar.height;
        props.onContentSizeChange?.(port.width, bar.height);
      });
      return h('div', { ref: root, 'data-testid': props.testID }, props.children);
    },
    Keyboard: {
      addListener: (event: string, handler: (event: unknown) => void) => {
        const entry = { event, handler };
        port.keyboard.push(entry);
        return { remove: () => { port.keyboard.splice(port.keyboard.indexOf(entry), 1); } };
      },
    },
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  PressableScale: ({ style, accessibilityLabel, onPress, children }: { style?: unknown; accessibilityLabel?: string; onPress?: () => void; children?: ReactNode }) => {
    port.pressables.set(String(accessibilityLabel), { style });
    return h('div', { role: 'button', 'aria-label': accessibilityLabel, onClick: onPress }, children);
  },
}));
vi.mock('../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ memberLanguage: 'en', dashboard: null, regionalFormats: null }) }));

const { render, setPlatform } = await import('../testing/reactNativeStandIn');
const { StyleSheet } = await import('react-native');
const { Body, Button } = await import('./ui');
const { DockedActions, KeyboardDockHost } = await import('./KeyboardActionDock');
const { KEYBOARD_REVEAL_MARGIN } = await import('./ScreenKeyboardReveal');
const { REVEAL_FIELD_KEPT } = await import('./keyboardRevealBlocks');
const { nativeUiText } = await import('../lib/nativeUiCopy');
const { minimumTouchTarget, spacing } = await import('../theme/tokens');

const SEMIBOLD = readFileSync(join(__dirname, '../../fonts/PublicSans-SemiBold.ttf'));
const flat = (style: unknown): Style => (StyleSheet.flatten(style as never) ?? {}) as Style;
const ems = (words: string) => words.split(' ').reduce((sum, word) => sum + wordEms(SEMIBOLD, word), 0) + (words.split(' ').length - 1) * wordEms(SEMIBOLD, ' ');

// Where the scroll area's buttons stand, from its top left corner.
port.place = (root, given) => {
  const props = given as Scroll;
  const sideways = props.horizontal === true;
  const row = flat(props.contentContainerStyle);
  const edge = Number(row.paddingHorizontal);
  const gap = Number(row.gap);
  const line = port.width - 2 * edge;
  const sizes = [...root.querySelectorAll('[role="button"]')].map((button) => {
    const label = button.getAttribute('aria-label')!;
    const text = button.querySelector('[data-size]')!;
    const size = Number(text.getAttribute('data-size'));
    const box = flat((port.pressables.get(label) as Drawn).style);
    const inner = sideways ? Infinity : line - 2 * Number(box.paddingHorizontal);
    const lines: string[] = [];
    for (const word of label.split(' ')) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && ems(longer) * size <= inner) lines[lines.length - 1] = longer; else lines.push(word);
    }
    const width = lines.length > 1 ? line : ems(label) * size + 2 * Number(box.paddingHorizontal);
    return { label, size, width, wordsWhole: label.split(' ').every((word) => ems(word) * size <= inner),
      height: Math.max(Number(box.minHeight), lines.length * Number(text.getAttribute('data-line')) + 2 * Number(box.paddingVertical)) };
  });
  const placed: Placed[] = [];
  let [left, top, tallest] = [edge, 0, 0];
  for (const { label, size, width, height, wordsWhole } of sizes) {
    if (!sideways && row.flexWrap === 'wrap' && left > edge && left + width > edge + line) [left, top, tallest] = [edge, top + tallest + gap, 0];
    placed.push({ label, right: left + width, top, bottom: top + height, wordsWhole, size });
    left += width + gap;
    tallest = Math.max(tallest, height);
  }
  return { sideways, placed, height: top + tallest, most: Number(flat(props.style).maxHeight ?? Infinity) } satisfies Bar;
};

type Label = Parameters<ReturnType<typeof nativeUiText>>[0];
type Phone = { name: string; platform: 'ios' | 'android'; width: number; height: number; keyboard: number; minTop: number; largest: number };
const PHONES: Phone[] = [
  { name: 'the smallest iPhone', platform: 'ios', width: 375, height: 667, keyboard: 260, minTop: 80, largest: 3.571 },
  { name: 'iPhone 16e', platform: 'ios', width: 390, height: 844, keyboard: 336, minTop: 111, largest: 3.571 },
  { name: 'iPhone 15 Plus', platform: 'ios', width: 430, height: 932, keyboard: 336, minTop: 123, largest: 3.571 },
  { name: 'a small Android', platform: 'android', width: 360, height: 640, keyboard: 300, minTop: 56, largest: 2 },
];
const SAVE: Label = 'Save progress';
const ALERT: Label = 'Alert a committee member now';

// Every screen whose bar can hold two or more buttons, with the most it holds at once, and three with one long button. `message`: what the
// screen says above them in that state, such as a save that was not confirmed.
type Words = Label | { en: string; es: string };
type Shown = { screen: string; actions: readonly Words[]; message?: true };
const SCREENS: readonly Shown[] = [
  { screen: 'Worker support, emergency rights', actions: [SAVE, ALERT] },
  { screen: 'Worker support, emergency rights, a save that failed', actions: [SAVE, ALERT], message: true },
  { screen: 'Worker support, emergency rights, an open alert', actions: [SAVE, 'Committee alerted', 'Mark alert resolved'] },
  { screen: 'Worker support, accommodation decision', actions: ['Review', 'Approve', 'Deny', 'Cancel'] },
  { screen: 'Worker support, accommodation decision that failed', actions: ['Review', 'Approve', 'Deny', 'Cancel'], message: true },
  { screen: 'Worker support, mentorship outcome', actions: ['Complete pairing', 'Cancel pairing'], message: true },
  { screen: 'Booking a time', actions: ['Confirm booking', 'Cancel'], message: true },
  { screen: 'Schedule a meeting', actions: ['Schedule meeting', 'Cancel'], message: true },
  { screen: 'Issue deadlines, add a deadline', actions: ['Save again', 'Discard'], message: true },
  { screen: 'Issue notes and contacts (Campaign lead)', actions: ['Save again', 'Discard'], message: true },
  { screen: 'Issue note (Committee)', actions: ['Save again', 'Discard'], message: true },
  { screen: 'Issue, take back the last move', actions: ['Take back the move', 'Cancel'], message: true },
  { screen: 'Campaign notice, writing', actions: ['Review notice and guide', 'Send committee notice'] },
  { screen: 'Campaign notice, a send that failed', actions: ['Send committee notice', 'Try again'], message: true },
  { screen: 'Campaign notice, a send without an answer', actions: ['Check the notices you sent', 'Send again', 'Discard'], message: true },
  { screen: 'Campaign invitations', actions: ['Check the invitations', 'Send again', 'Cancel'], message: true },
  { screen: 'Campaign draft', actions: ['Check the campaign list', 'Save again', 'Cancel'], message: true },
  { screen: 'Partner organization request', actions: ['Send again', 'Discard this request'], message: true },
  { screen: 'Campaign health, a measurement', actions: ['Save measurement', 'Cancel'], message: true },
  { screen: 'Campaign health, coaching', actions: ['Save coaching entry', 'Cancel'], message: true },
  { screen: 'Workplace report to the campaign', actions: ['Send again', 'Discard this report'], message: true },
  { screen: 'A form, one step', actions: ['Review & submit', 'Back', 'Save'], message: true },
  { screen: 'Information request', actions: ['Save again', 'Discard'], message: true },
  { screen: 'Q&A, remove a post', actions: ['Confirm removal', 'Cancel'], message: true },
  { screen: 'Workload entry', actions: ['Save workload again', 'Discard this entry'], message: true },
  { screen: 'Unit settings', actions: ['Discard my changes', 'Save unit settings'], message: true },
  { screen: 'Organization groups, a new group', actions: [{ en: 'Retry save', es: 'Reintentar guardado' }, 'Discard'], message: true },
  { screen: 'Group settings', actions: [{ en: 'Save', es: 'Guardar' }, 'Cancel'], message: true },
  { screen: 'Contributions, postal address', actions: [{ en: 'Save address', es: 'Guardar dirección' }, 'Cancel'] },
  { screen: 'Onboarding, skip a step', actions: ['Skip with this reason', 'Cancel'] },
  { screen: 'Learning notes on this phone', actions: ['Save note on this phone', 'Clear draft text'], message: true },
  { screen: 'Saved work filters, rename', actions: ['Save new name', 'Cancel rename'] },
  { screen: 'Share a file to a conversation', actions: ['Discard and share again', 'Discard'], message: true },
  { screen: 'Elected officials, your address', actions: ['Refresh', { en: 'Save and find my officials', es: 'Guardar y buscar a mis representantes' }], message: true },
  { screen: 'Campaign letter', actions: [{ en: 'Help me draft it', es: 'Ayúdenme a redactarlo' }, { en: 'I’ll write it myself', es: 'Lo escribiré yo' }], message: true },
  { screen: 'Profile, phone number', actions: ['Save phone number'], message: true },
  { screen: 'Issue deadlines, ask for an extension', actions: ['Send extension request'], message: true },
  { screen: 'Saved work filters', actions: ['Save current filter'] },
  { screen: 'Delete my account', actions: ['Permanently delete my account', 'Sign out to check account'], message: true },
];

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.(); unmount = null;
  port.fontScale = 1; port.bar = null; port.keyboard.length = 0;
  port.pressables.clear();
  setPlatform('ios');
});

async function dock(phone: Phone, scale: number, language: 'en' | 'es', actions: readonly Words[], message?: boolean, onPress?: (label: string) => void) {
  setPlatform(phone.platform);
  port.fontScale = scale;
  port.width = phone.width;
  const t = nativeUiText(language);
  const say = (words: Words) => (typeof words === 'string' ? t(words) : words[language]);
  const draw = (shown: readonly Words[]) => h(KeyboardDockHost, { minTop: phone.minTop },
    h(DockedActions, { docked: true, notice: message ? h(Body, null, t('An earlier change is not confirmed yet. Press Refresh first.')) : undefined },
      shown.map((words) => h(Button, { key: say(words), label: say(words), onPress: () => onPress?.(say(words)) }))));
  const view = await render(draw(actions));
  unmount = () => view.unmount();
  await act(async () => {
    for (const entry of [...port.keyboard]) if (entry.event === 'keyboardDidShow') entry.handler({ endCoordinates: { screenY: phone.height - phone.keyboard, height: phone.keyboard } });
  });
  return { view, t, labels: actions.map(say), redraw: (shown: readonly Words[]) => view.rerender(draw(shown)) };
}
function expectAllInView(phone: Phone, labels: string[], notice = false) {
  const bar = port.bar as Bar;
  expect(bar.placed.map((entry) => entry.label)).toEqual(labels);
  for (const entry of bar.placed) {
    expect(entry.right, `${entry.label}: right edge`).toBeLessThanOrEqual(phone.width - spacing.lg + 0.01);
    expect(entry.bottom, `${entry.label}: lower edge`).toBeLessThanOrEqual(bar.most);
    expect(entry.bottom - entry.top).toBeGreaterThanOrEqual(minimumTouchTarget);
    expect(entry.wordsWhole, `${entry.label}: whole words`).toBe(true);
    expect(entry.size).toBeGreaterThanOrEqual(16);
  }
  // The field's last rows stay between the page's top line and the bar.
  const whole = Math.min(bar.height, bar.most) + 2 * spacing.sm + (notice ? minimumTouchTarget + spacing.sm : 0);
  // Only a bar drawn at the ordinary text size may take the spare under the field.
  const spare = bar.placed.every((entry) => entry.size === 16) ? KEYBOARD_REVEAL_MARGIN + spacing.xs : 0;
  expect(phone.height - phone.keyboard - whole - KEYBOARD_REVEAL_MARGIN - REVEAL_FIELD_KEPT + spare).toBeGreaterThanOrEqual(phone.minTop);
}

describe.each(PHONES)('the bar above the keyboard on $name', (phone) => {
  describe.each<'en' | 'es'>(['en', 'es'])('in %s', (language) => {
    it.each(SCREENS)('shows every button whole at every text size: $screen', async ({ actions, message }) => {
      for (const scale of [1, 1.15, 1.35, 1.5, 2, phone.largest]) {
        const { labels } = await dock(phone, scale, language, actions, message);
        expectAllInView(phone, labels, message);
        await unmount!(); unmount = null;
        port.keyboard.length = 0;
      }
    });
  });
});

describe('the bar above the keyboard', () => {
  const [SMALLEST, , PLUS] = PHONES as [Phone, Phone, Phone];

  it('keeps one line and the phone\'s own size where the actions fit side by side', async () => {
    await dock(PLUS, 1, 'en', [SAVE, 'Cancel']);
    expect((port.bar as Bar).placed.map((entry) => [entry.top, entry.size])).toEqual([[0, 16], [0, 16]]);
  });

  it('draws large text large where there is room, and smaller only as far as needed', async () => {
    await dock(PLUS, 3.571, 'es', [SAVE, ALERT]);
    expect((port.bar as Bar).placed.map((entry) => entry.size)).toEqual([32, 32]);
    await unmount!(); unmount = null;
    port.keyboard.length = 0;
    await dock(SMALLEST, 3.571, 'es', [SAVE, 'Committee alerted', 'Mark alert resolved']);
    const size = (port.bar as Bar).placed[0]!.size;
    expect(size).toBeGreaterThan(16);
    expect(size).toBeLessThan(32);
  });

  it('keeps Save above the alert, and the text size, while an action comes and goes', async () => {
    const pressed: string[] = [];
    const { view, t, redraw } = await dock(SMALLEST, 3.571, 'es', [SAVE, 'Committee alerted', 'Mark alert resolved'], undefined, (label) => pressed.push(label));
    const size = (port.bar as Bar).placed[0]!.size;
    await redraw([SAVE, ALERT]);
    expectAllInView(SMALLEST, [t(SAVE), t(ALERT)]);
    expect((port.bar as Bar).placed.map((entry) => entry.size)).toEqual([size, size]);
    await act(async () => { view.container.querySelector<HTMLElement>(`[role="button"][aria-label="${t(ALERT)}"]`)!.click(); });
    expect(pressed).toEqual([t(ALERT)]);
  });

  it('fits again when the word suggestions make the keyboard taller', async () => {
    const { t } = await dock({ ...SMALLEST, keyboard: 216 }, 3.571, 'es', [SAVE, ALERT]);
    await act(async () => {
      for (const entry of [...port.keyboard]) if (entry.event === 'keyboardDidChangeFrame') entry.handler({ endCoordinates: { screenY: SMALLEST.height - SMALLEST.keyboard, height: SMALLEST.keyboard } });
    });
    expectAllInView(SMALLEST, [t(SAVE), t(ALERT)]);
  });
});

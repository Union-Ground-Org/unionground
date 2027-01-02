// @vitest-environment jsdom
// Ledger 1774 (#14247): the steward message card's two actions sit in a ButtonRow, which gives
// its shared Buttons fitWords, but the area 11 adapter (HomeAccountButton) is another component, so the row
// skipped it and "conversation" grew past its half of the row at the largest text sizes. This mounts the real
// card, ButtonRow, Button and adapter. React Native's text layout is modelled: each label line is laid out at the
// width the row gives it on a 390-point phone, and the system text size is the largest each platform offers.
// It is a JS proof of what the app asks the platform to draw, not a device rendering.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeTakeover } from '../../lib/memberHomeShared';
import { WORD_FIT_GLYPH_EM } from '../../lib/wordFit';
import { button as buttonSystem } from '../../theme/buttonSystem';
import { spacing } from '../../theme/tokens';

type TextProps = { children?: ReactNode; style?: unknown; allowFontScaling?: boolean; maxFontSizeMultiplier?: number; onLayout?: (event: unknown) => void; onTextLayout?: (event: unknown) => void };

const port = vi.hoisted(() => ({
  fontScale: 1,
  lineWidth: 0,
  labels: new Map<string, TextProps>(),
  memberLanguage: 'en',
  pressable: new Map<string, Record<string, unknown>>(),
  load: vi.fn(),
  markConversationRead: vi.fn(),
  push: vi.fn(),
}));

vi.mock('react-native', async () => {
  const base = await import('../../testing/reactNativeStandIn');
  const { useEffect } = await import('react');
  // Records what each label asks the platform for, and lays a fitted line out at the row's width. A label wider
  // than the row wraps, and both platforms report a wrapped text at the row's width (#14316: the shared Button's fit
  // reads its line from a wrapped layout), so its text layout comes first with the lines it takes.
  function Text(props: TextProps) {
    if (typeof props.children === 'string') port.labels.set(props.children, props);
    const { onLayout, onTextLayout } = props;
    const style = Object.assign({}, ...([props.style].flat(Infinity) as { fontSize?: number }[]).filter(Boolean)) as { fontSize?: number };
    const size = (style.fontSize ?? 16) * (props.allowFontScaling === false ? 1 : port.fontScale);
    const wrapped = typeof props.children === 'string' && [...props.children].length * size * WORD_FIT_GLYPH_EM.body > port.lineWidth;
    useEffect(() => {
      onTextLayout?.({ nativeEvent: { lines: wrapped ? [{}, {}] : [{}] } });
      onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: port.lineWidth, height: 20 } } });
    }, [onLayout, onTextLayout, wrapped]);
    return base.Text(props as Parameters<typeof base.Text>[0]);
  }
  return { ...base, Text, useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: port.fontScale }) };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'div', useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push, back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../../components/TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
// Named first: the pinned Semgrep parser refuses an inline `typeof import()` generic.
type PressableScaleModule = typeof import('../../components/PressableScale');
vi.mock('../../components/PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  // The pressable surface: its flattened style, its busy state and its press.
  PressableScale: ({ style, accessibilityLabel, accessibilityState, disabled, onPress, children }: {
    style?: unknown; accessibilityLabel?: string; accessibilityState?: { busy?: boolean }; disabled?: boolean; onPress?: () => void; children?: ReactNode;
  }) => {
    port.pressable.set(String(accessibilityLabel), Object.assign({}, ...([style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean)));
    return h('div', { role: 'button', 'aria-label': accessibilityLabel, 'aria-busy': accessibilityState?.busy || undefined,
      onClick: () => { if (!disabled) onPress?.(); } }, children);
  },
}));
vi.mock('../../theme/ThemeProvider', async () => {
  const { defaultThemeKey, resolveTheme } = await import('../../theme/tokens');
  return { useTheme: () => resolveTheme(defaultThemeKey) };
});
vi.mock('../../state/AppProvider', () => ({
  useApp: () => ({
    mode: 'authenticated', memberLanguage: port.memberLanguage, sampleHat: null, sharedDemoVisit: null, liveSampleBackend: false,
    session: { user: { id: 'fixture-member' }, access_token: 'fixture-token' }, organizationID: 'organization-a',
    chapterMemberships: [{ chapterID: 'chapter-a', selected: true }], refresh: vi.fn(), captureAuthenticatedSessionGuard: () => () => true,
  }),
}));
vi.mock('../../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../../services/memberHome', () => ({ loadMemberHomeTakeover: port.load, markMemberBroadcastRead: vi.fn() }));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => ({}),
  createCapturedSessionRpcClient: () => ({ rpc: async () => ({ data: null, error: null }) }),
  markConversationRead: port.markConversationRead,
}));

const { press, render, setPlatform } = await import('../../testing/reactNativeStandIn');
const { HomeTakeoverCards } = await import('./HomeTakeoverCards');

const takeover: HomeTakeover = {
  enabled: true,
  message: { id: 'message-a', conversationId: 'conversation-a', senderName: 'Avery', body: 'Fixture committee member message', truncated: false, createdAt: '2026-11-24T05:15:00Z' },
  broadcast: null,
};
// One half of the row on a 390-point phone: the screen and card gutters, the row's gap, then the System B
// button's own padding and edge on each side (ui.tsx screen, card, buttonRow, signedOutControl).
const LINE = (390 - 2 * spacing.lg - 2 * spacing.lg - spacing.sm) / 2 - 2 * spacing.lg - 2 * buttonSystem.edgeWidth;
const BASE = 16; // ui.tsx buttonText

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  vi.clearAllMocks();
  port.labels.clear(); port.pressable.clear();
  port.lineWidth = LINE;
  port.load.mockResolvedValue(takeover);
});
afterEach(async () => { await unmount?.(); unmount = null; setPlatform('ios'); port.fontScale = 1; port.memberLanguage = 'en'; });

async function draw() {
  const view = await render(h(HomeTakeoverCards));
  unmount = () => view.unmount();
  return view;
}
// The point size the platform draws a label at: a fitted label switches system scaling off and carries its
// own size; any other label is scaled by the system text size.
function drawnSize(label: string) {
  const props = port.labels.get(label);
  expect(props, label).toBeDefined();
  const style = Object.assign({}, ...([props!.style].flat(Infinity) as Record<string, unknown>[]).filter(Boolean)) as { fontSize: number };
  return props!.allowFontScaling === false ? style.fontSize : style.fontSize * Math.min(port.fontScale, props!.maxFontSizeMultiplier ?? Infinity);
}
const longestWord = (label: string) => Math.max(...label.split(/\s+/).map((word) => [...word].length));
// The largest size at which the longest word still fits the line, with the app's own generous upper bound for
// a Public Sans letter (wordFit.ts, checked against the embedded fonts), and never below the unscaled label.
const fittedCeiling = (label: string) => Math.max(BASE, LINE / (longestWord(label) * WORD_FIT_GLYPH_EM.body));

// The largest system text size each platform offers: iOS's largest accessibility size, Android's 200%.
const CASES: ReadonlyArray<readonly ['ios' | 'android', number, 'en' | 'es', string, string]> = [
  ['ios', 3.571, 'en', 'Open conversation', 'Mark read'],
  ['ios', 3.571, 'es', 'Abrir conversación', 'Marcar como leído'],
  ['android', 2, 'en', 'Open conversation', 'Mark read'],
  ['android', 2, 'es', 'Abrir conversación', 'Marcar como leído'],
];

describe('the committee member message actions at the largest text sizes (ledger 1774)', () => {
  it.each(CASES)('%s at text size %s (%s): each label grows only while its longest word fits its half of the row', async (platform, fontScale, language, open, mark) => {
    setPlatform(platform);
    port.fontScale = fontScale;
    port.memberLanguage = language;
    await draw();
    for (const label of [open, mark]) {
      expect(drawnSize(label), label).toBeLessThanOrEqual(fittedCeiling(label) + 1e-9);
      // Never smaller than the unscaled label.
      expect(drawnSize(label), label).toBeGreaterThanOrEqual(BASE);
    }
    // "conversation" / "conversación" is the long word: it is held near its unscaled size.
    expect(drawnSize(open)).toBeLessThan(BASE * 1.1);
    // The short-worded action still grows with the system size, as far as its words fit.
    expect(drawnSize(mark)).toBeGreaterThan(BASE * 1.9);
  });

  it('keeps the system size where every word already fits (no change at the default text size)', async () => {
    await draw();
    expect(drawnSize('Open conversation')).toBe(BASE);
    expect(drawnSize('Mark read')).toBe(BASE);
    expect(port.labels.get('Open conversation')!.allowFontScaling).toBeUndefined();
  });

  it('keeps both targets, the handlers and the busy wait with the fit on', async () => {
    port.fontScale = 3.571;
    let release: () => void = () => undefined;
    port.markConversationRead.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    const view = await draw();
    for (const label of ['Open conversation', 'Mark read']) expect(port.pressable.get(label)!.minHeight as number).toBeGreaterThanOrEqual(48);
    await press(view.container.querySelector('[role="button"][aria-label="Open conversation"]')!);
    expect(port.push).toHaveBeenCalledWith('/conversation/conversation-a');
    await press(view.container.querySelector('[role="button"][aria-label="Mark read"]')!);
    expect(port.markConversationRead).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[role="button"][aria-label="Mark read"]')!.getAttribute('aria-busy')).toBe('true');
    release();
  });
});

// @vitest-environment jsdom
// #16112, seen on a Pixel 10a on December 30, 2026: a greyed button at the lower edge
// answers a press with its reason (#9458), but the reason stood below what could be seen,
// so nothing seemed to happen. The page now scrolls just far enough to show it. The places
// are given by hand; a phone proves the picture.
import { act, createElement as h, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import palette from '../theme/palette.json';

type Measured = (x: number, y: number, width: number, height: number) => void;
// A window of 874, whose page ends 40 above it. `reason`: where the line stands on the screen.
const place = vi.hoisted(() => ({ reason: 0, height: 20, moved: [] as number[] }));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  const ScrollView = ({ ref, children }: { ref?: Ref<unknown>; children?: ReactNode }) => {
    useImperativeHandle(ref, () => ({
      getNativeScrollRef: () => ({ measureInWindow: (tell: Measured) => tell(0, 200, 390, 400) }),
      scrollTo: ({ y }: { y: number }) => { place.moved.push(y); },
    }));
    return h(standIn.View, { children });
  };
  return {
    ...standIn,
    ScrollView,
    Animated: { ...standIn.Animated, View: standIn.View, ScrollView },
    Dimensions: { get: () => ({ width: 390, height: 874, scale: 3, fontScale: 1 }) },
    Text: ({ ref, ...props }: { ref?: Ref<unknown>; children?: ReactNode }) => {
      useImperativeHandle(ref, () => ({ measureInWindow: (tell: Measured) => tell(0, place.reason, 350, place.height) }));
      return h(standIn.Text, props);
    },
  };
});
// As in buttonDisabledReason.test.ts: a dimmed button with a reason still takes the press.
vi.mock('./PressableScale', () => ({
  usePressSpring: () => ({}),
  PressableScale: ({ children, disabled, onPress, accessibilityLabel }: { children?: ReactNode; disabled?: boolean; onPress?: () => void; accessibilityLabel?: string }) =>
    h('div', { role: 'button', 'aria-label': accessibilityLabel, onClick: disabled ? undefined : onPress }, h('div', { 'aria-hidden': 'true' }, children)),
}));
vi.mock('react-native-reanimated', () => import('../testing/reanimatedStandIn'));
vi.mock('react-native-gesture-handler', async () => {
  const { View } = await import('../testing/reactNativeStandIn');
  const pan = { runOnJS: () => pan, activeOffsetY: () => pan, failOffsetX: () => pan, onUpdate: () => pan, onEnd: () => pan };
  return { Gesture: { Pan: () => pan }, GestureDetector: ({ children }: { children?: ReactNode }) => children, GestureHandlerRootView: View };
});
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('../testing/reactNativeStandIn')).View, initialWindowMetrics: null, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native-screens/experimental', async () => ({ ScrollViewMarker: (await import('../testing/reactNativeStandIn')).View }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ t: (text: string) => text }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));

const { getExposed, press, render, setPlatform, TextInput } = await import('../testing/reactNativeStandIn');
const { Button, Screen } = await import('./ui');
const { BottomSheet } = await import('./BottomSheet');
const { ScreenKeyboardReveal } = await import('./ScreenKeyboardReveal');
const { NoKeyboardReveal } = await import('./keyboardRevealContext');
const { OUTCOME_LAYOUT_MS } = await import('./useOutcomeInView');
const { SystemBButtons } = await import('../theme/buttonSystem');

const REASON = 'Choose a replacement for each assignment.';
const LABEL = 'Remove roles and end sessions';
const BELOW = 850;
const IN_VIEW = 700;
const onPress = vi.fn<() => void>();
const button = (props: { disabled?: boolean; disabledReason?: string; disabledReasonInline?: boolean } = {}) =>
  h(Button, { label: LABEL, onPress, disabled: true, disabledReason: REASON, ...props });

// The page as Screen builds it: what stands beside `page` is outside its scrolling part.
const scroller = { getNativeScrollRef: () => ({ measureInWindow: (tell: Measured) => tell(0, 0, 390, 874) }), scrollTo: ({ y }: { y: number }) => { place.moved.push(y); } };
// Screen keeps both references for as long as the page lives.
const scrollRef = { current: scroller as never };
const scrollOffsetRef = { current: 500 };
const page = (children: ReactNode, beside?: ReactNode) => h('div', null,
  h(ScreenKeyboardReveal, { page: true, scrollRef, scrollOffsetRef, minTop: 100, animated: false, bottomReserve: 40, children }), beside);

let view: Awaited<ReturnType<typeof render>> | null = null;
const show = async (element: ReactNode) => { view = await render(element); };
const laidOut = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, OUTCOME_LAYOUT_MS + 20); }); });
const tap = async () => { await press(getExposed(view!.container, LABEL)); await laidOut(); };

beforeEach(() => { place.reason = BELOW; place.height = 20; place.moved = []; onPress.mockReset(); });
afterEach(async () => { await view?.unmount(); view = null; setPlatform('ios'); });
const shown = () => view?.container.textContent ?? '';

describe.each<'ios' | 'android'>(['ios', 'android'])('the reason of a greyed button on a page (%s)', (platform) => {
  beforeEach(() => { setPlatform(platform); });

  it('comes into view after a press, no further than needed, and again after the person scrolled away', async () => {
    await show(page(button()));
    expect(place.moved).toEqual([]);
    await tap();
    expect(shown()).toContain(REASON);
    // The line ends at 870 and the page at 834.
    expect(place.moved).toEqual([536]);
    await tap();
    expect(place.moved).toEqual([536, 536]);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('moves nothing when the reason is in view already', async () => {
    place.reason = IN_VIEW;
    await show(page(button()));
    await tap();
    expect(shown()).toContain(REASON);
    expect(place.moved).toEqual([]);
  });

  it('moves nothing without a press: when the reason changes, and when the button is available', async () => {
    place.reason = IN_VIEW;
    await show(page(button()));
    await tap();
    place.reason = BELOW;
    await view!.rerender(page(button({ disabledReason: 'Choose one more.' })));
    await laidOut();
    expect(shown()).toContain('Choose one more.');
    await view!.rerender(page(button({ disabled: false })));
    await tap();
    expect(onPress).toHaveBeenCalledOnce();
    expect(place.moved).toEqual([]);
  });

  it('shows the line that always stands under a System B button, too', async () => {
    await show(page(h(SystemBButtons, { children: button() })));
    expect(shown()).toContain(REASON);
    await laidOut();
    expect(place.moved).toEqual([]);
    await tap();
    expect(place.moved).toEqual([536]);
  });

  it('moves nothing for a reason that another place shows', async () => {
    await show(page(button({ disabledReasonInline: false })));
    await tap();
    expect(place.moved).toEqual([]);
  });
});

describe('the focus stays where it is', () => {
  let field = 'summary';
  const moves = { focus: vi.fn<() => void>(), blur: vi.fn<() => void>() };
  beforeEach(() => {
    field = 'summary';
    moves.focus.mockReset(); moves.blur.mockReset();
    Object.assign(TextInput, { State: { currentlyFocusedInput: () => field, focusTextInput: moves.focus, blurTextInput: moves.blur } });
  });
  afterEach(() => { Reflect.deleteProperty(TextInput, 'State'); });

  it('scrolls beside a field in focus without touching it', async () => {
    await show(page(button()));
    await tap();
    expect(place.moved).toEqual([536]);
    expect(moves.focus).not.toHaveBeenCalled();
    expect(moves.blur).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves the page alone when the person has gone on to another field', async () => {
    await show(page(button()));
    await press(getExposed(view!.container, LABEL));
    field = 'title';
    await laidOut();
    expect(place.moved).toEqual([]);
  });
});

// The reason is said and shown there as before; only the scrolling belongs to a page.
describe.each<'ios' | 'android'>(['ios', 'android'])('nothing moves outside a scrolling page (%s)', (platform) => {
  beforeEach(() => { setPlatform(platform); });
  it.each<[string, () => ReactNode]>([
    ['on no page at all', () => button()],
    ['in a bar fixed beside the page', () => page('Text', button())],
    ['in a dialog over the page', () => page(h(NoKeyboardReveal, null, button()))],
    ['in a bottom sheet', () => page(h(BottomSheet, { open: true, title: 'Update', onClose: () => undefined, children: button() }))],
    ['among the fixed buttons of a bottom sheet', () => page(h(BottomSheet, { open: true, title: 'Update', onClose: () => undefined, footer: button(), children: 'Form' }))],
  ])('%s', async (_where, element) => {
    await show(element());
    await tap();
    expect(shown()).toContain(REASON);
    expect(place.moved).toEqual([]);
  });
});

// Screen also draws the content of dialogs, as a sheet or a side panel (the chart editor, the
// sign-in prompt of the steward finder, the Compass drawer).
it.each<['ios' | 'android', 'page' | 'sheet' | 'panel', number]>([['ios', 'page', 1], ['android', 'page', 1], ['ios', 'sheet', 0], ['android', 'sheet', 0], ['ios', 'panel', 0], ['android', 'panel', 0]])(
  'on %s a Screen drawn as a %s moves %i times', async (platform, layout, times) => {
    setPlatform(platform);
    await show(h(NoKeyboardReveal, null, h(Screen, { layout, children: button() })));
    await tap();
    expect(shown()).toContain(REASON);
    expect(place.moved).toHaveLength(times);
  });

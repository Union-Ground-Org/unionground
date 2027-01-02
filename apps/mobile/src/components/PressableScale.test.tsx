// @vitest-environment jsdom
// UX-UNIONGROUND-APP-NATIVE-PRESS-FEEDBACK-20261208 (#13210; g6-042 on
// #12779): the shared press shows at once, even while JavaScript is busy. A
// native touch-down (gesture handler, UI thread) starts the press before
// React Native's Pressable reports anything; Pressable's press-in drives it
// only where no native touch arrives, and its press-out always releases.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Touch = { numberOfTouches: number };
type StateManager = { begin: () => void; activate: () => void; fail: () => void; end: () => void };
type TouchHandler = (e: Touch, stateManager: StateManager) => void;
type Handlers = { onTouchesDown?: TouchHandler; onTouchesUp?: TouchHandler; onTouchesCancelled?: TouchHandler; onFinalize?: (e: Touch) => void };
type RecordedGesture = { config: { enabled: boolean; shouldCancelWhenOutside: boolean }; handlers: Handlers };
type PressHandlers = {
  onPressIn?: (event: object) => void;
  onPressOut?: (event: object) => void;
  onFocus?: (event: object) => void;
  onBlur?: (event: object) => void;
  android_ripple?: { color?: string; foreground?: boolean; borderless?: boolean };
};

const seen = vi.hoisted(() => ({
  pressable: null as PressHandlers | null,
  surface: [] as unknown[],
  layer: null as Record<string, unknown> | null,
  gesture: null as RecordedGesture | null,
  delays: [] as number[],
  reduce: false,
  manager: { begin: () => undefined, activate: () => undefined, fail: () => undefined, end: () => undefined } as StateManager,
}));

vi.mock('react-native', async () => {
  const standIn = await import('../testing/reactNativeStandIn');
  return {
    ...standIn,
    Pressable: (props: Parameters<typeof standIn.Pressable>[0] & PressHandlers) => {
      seen.pressable = props;
      return standIn.Pressable(props);
    },
  };
});
vi.mock('react-native-reanimated', async () => {
  const standIn = await import('../testing/reanimatedStandIn');
  return {
    ...standIn,
    withDelay: <T,>(ms: number, animation: T) => { seen.delays.push(ms); return animation; },
    // The pressed fill is the only childless view; every other one is a surface.
    default: { View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
      const parts = [style].flat(Infinity);
      if (children === undefined) seen.layer = Object.assign({}, ...parts.filter(Boolean));
      else { seen.surface = parts; seen.layer = null; }
      return h('div', null, children);
    } },
  };
});
vi.mock('react-native-gesture-handler', async () => {
  const standIn = await import('../testing/gestureHandlerStandIn');
  return {
    ...standIn,
    GestureDetector: ({ gesture, children }: { gesture: RecordedGesture; children?: ReactNode }) => { seen.gesture = gesture; return children; },
  };
});
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => seen.reduce }));

const { render, setPlatform } = await import('../testing/reactNativeStandIn');
const { PressableScale, PRESS_SPRING, PRESS_SPRING_UI, MIN_PRESS_MS } = await import('./PressableScale');
const { elevation, pressedScale } = await import('../theme/elevation');
const { contrastRatio } = await import('../theme/contrast');
const { resolveTheme } = await import('../theme/tokens');
const {
  FOCUS_RING_DARK_COLOR,
  FOCUS_RING_OFFSET,
  FOCUS_RING_STYLE,
  FOCUS_RING_WIDTH,
  FocusRingColorContext,
  FocusRingSurfaceContext,
} = await import('../theme/focusRing');

function surface(): Record<string, unknown> {
  return seen.surface.reduce<Record<string, unknown>>((merged, part) => (part && typeof part === 'object' ? { ...merged, ...(part as object) } : merged), {});
}
// The fill a person sees: the pressed layer while it shows, else the surface's.
const fill = () => (seen.layer?.opacity === 1 ? seen.layer.backgroundColor : surface().backgroundColor);
function scale(): number {
  const transform = surface().transform as { scale: number }[] | undefined;
  return transform?.[0]?.scale ?? 1;
}

const element = (props: Record<string, unknown> = {}) => h(PressableScale, {
  accessibilityLabel: 'Sign in',
  onPress: () => undefined,
  pressedOpacity: 0.82,
  pressedFill: '#ddeedd',
  style: { backgroundColor: '#ffffff', borderRadius: 12 },
  ...props,
}, h('span', null, 'Sign in'));

let view: Awaited<ReturnType<typeof render>> | null = null;
async function mount(props: Record<string, unknown> = {}) {
  view = await render(element(props));
  return async () => { await act(async () => { await view!.rerender(element(props)); }); };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(1_000_000);
  seen.manager = { begin: vi.fn(), activate: vi.fn(), fail: vi.fn(), end: vi.fn() };
});
afterEach(async () => {
  await view?.unmount(); view = null;
  setPlatform('ios');
  vi.useRealTimers();
  seen.pressable = null; seen.surface = []; seen.layer = null; seen.gesture = null; seen.delays = []; seen.reduce = false;
});

describe('PressableScale press feedback (#13210)', () => {
  it('rests at full size with the resting shadow, opacity and fill', async () => {
    await mount();
    expect(scale()).toBe(1);
    expect(surface().shadowOpacity).toBe(elevation.level1.shadowOpacity);
    expect(surface().shadowRadius).toBe(elevation.level1.shadowRadius);
    expect(surface().opacity).toBe(1);
    expect(fill()).toBe('#ffffff');
  });

  it('shows the press on the native touch-down, before Pressable reports anything', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    await redraw();
    expect(scale()).toBeCloseTo(pressedScale);
    expect(surface().shadowOpacity).toBe(elevation.pressedShadow.shadowOpacity);
    expect(surface().opacity).toBe(0.82);
    expect(fill()).toBe('#ddeedd');
    // JavaScript's press-in arriving late changes nothing.
    act(() => { seen.pressable!.onPressIn!({}); });
    await redraw();
    expect(scale()).toBeCloseTo(pressedScale);
  });

  it('releases on the last native touch-up, and keeps a quick tap visible for 130 ms', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    vi.setSystemTime(1_000_040);
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 0 }, seen.manager); });
    await redraw();
    expect(seen.delays).toEqual([MIN_PRESS_MS - 40]);
    expect(scale()).toBe(1);
    expect(fill()).toBe('#ffffff');
  });

  it('keeps the press while another finger is still down, and releases after a long press at once', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 1 }, seen.manager); });
    await redraw();
    expect(scale()).toBeCloseTo(pressedScale);
    vi.setSystemTime(1_000_500);
    act(() => { seen.gesture!.handlers.onFinalize!({ numberOfTouches: 0 }); });
    await redraw();
    expect(seen.delays).toEqual([]);
    expect(scale()).toBe(1);
  });

  it("releases on Pressable's press-out, as when a list scroll takes the touch", async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    vi.setSystemTime(1_000_300);
    act(() => { seen.pressable!.onPressOut!({}); });
    await redraw();
    expect(scale()).toBe(1);
  });

  it("falls back to Pressable's press-in where no native touch arrives", async () => {
    const pressIn = vi.fn();
    const pressOut = vi.fn();
    const redraw = await mount({ onPressIn: pressIn, onPressOut: pressOut });
    act(() => { seen.pressable!.onPressIn!({}); });
    await redraw();
    expect(scale()).toBeCloseTo(pressedScale);
    expect(pressIn).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_000_300);
    act(() => { seen.pressable!.onPressOut!({}); });
    await redraw();
    expect(scale()).toBe(1);
    expect(pressOut).toHaveBeenCalledTimes(1);
  });

  it('turns the native gesture off for a disabled control', async () => {
    await mount({ disabled: true });
    expect(seen.gesture!.config.enabled).toBe(false);
    await view!.unmount(); view = null;
    await mount();
    expect(seen.gesture!.config.enabled).toBe(true);
    expect(seen.gesture!.config.shouldCancelWhenOutside).toBe(true);
  });

  it('never scales under Reduce Motion, while the shadow, dim and fill still change', async () => {
    seen.reduce = true;
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    await redraw();
    expect(scale()).toBe(1);
    expect(surface().shadowOpacity).toBe(elevation.pressedShadow.shadowOpacity);
    expect(fill()).toBe('#ddeedd');
  });

  it("keeps a caller's own opacity when the control has no pressed dim", async () => {
    await mount({ pressedOpacity: 1, pressedFill: undefined, style: { opacity: 0.5 } });
    expect(surface().opacity).toBe(0.5);
    expect('backgroundColor' in surface()).toBe(false);
    expect(seen.layer).toBeNull();
  });

  it('never animates the fill of the surface itself, and gives the pressed layer its corners', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    await redraw();
    expect(surface().backgroundColor).toBe('#ffffff');
    expect(seen.layer).toMatchObject({ backgroundColor: '#ddeedd', borderRadius: 12, opacity: 1 });
  });
});

// BUG-UNIONGROUND-IOS-PICKER-DISMISS-TOUCH-BLOCK-20261212 (#14229): the
// manual gesture never finished by itself, so after a tap its iOS recognizer
// stayed "possible", and a tap outside the date picker's popover then blocked
// every later tap and scroll. It now fails once no finger is left.
describe('PressableScale gesture lifecycle (#14229)', () => {
  it('fails the gesture when the last finger lifts, and never activates or ends it', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    expect(seen.manager.fail).not.toHaveBeenCalled();
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 0 }, seen.manager); });
    await redraw();
    expect(seen.manager.fail).toHaveBeenCalledTimes(1);
    expect(seen.manager.activate).not.toHaveBeenCalled();
    expect(seen.manager.end).not.toHaveBeenCalled();
    expect(seen.manager.begin).not.toHaveBeenCalled();
    // The release keeps the 130 ms floor; failing changes nothing visible.
    expect(seen.delays).toEqual([MIN_PRESS_MS]);
    expect(scale()).toBe(1);
  });

  it('keeps the gesture open while another finger is still down', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 2 }, seen.manager); });
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 1 }, seen.manager); });
    await redraw();
    expect(seen.manager.fail).not.toHaveBeenCalled();
    expect(scale()).toBeCloseTo(pressedScale);
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 0 }, seen.manager); });
    expect(seen.manager.fail).toHaveBeenCalledTimes(1);
  });

  it('fails the gesture and releases when the touch is cancelled, as when a list takes it', async () => {
    const redraw = await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    vi.setSystemTime(1_000_300);
    act(() => { seen.gesture!.handlers.onTouchesCancelled!({ numberOfTouches: 0 }, seen.manager); });
    await redraw();
    expect(seen.manager.fail).toHaveBeenCalledTimes(1);
    expect(seen.manager.activate).not.toHaveBeenCalled();
    expect(scale()).toBe(1);
  });

  it('fails the gesture under Reduce Motion too', async () => {
    seen.reduce = true;
    await mount();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 0 }, seen.manager); });
    expect(seen.manager.fail).toHaveBeenCalledTimes(1);
  });

  // Read as text from the installed native source (nothing is evaluated): the
  // reason for the repair and the call it relies on. If an upgrade makes the
  // recognizer finish by itself, this says so, and the repair can be revisited.
  it('matches the installed iOS recognizer: no state on lift, and fail sets Failed', () => {
    const requireHere = createRequire(import.meta.url);
    const root = dirname(requireHere.resolve('react-native-gesture-handler/package.json'));
    const manual = readFileSync(join(root, 'apple/Handlers/RNManualHandler.m'), 'utf8');
    const ended = manual.slice(manual.indexOf('- (void)interactionsEnded:'), manual.indexOf('#if !TARGET_OS_OSX\n- (void)touchesBegan:'));
    expect(ended).toContain('[_gestureHandler handleGesture:self fromReset:NO];');
    expect(ended).not.toContain('self.state =');
    const cancelled = manual.slice(manual.indexOf('- (void)touchesCancelled:'), manual.indexOf('#else'));
    expect(cancelled).not.toContain('self.state =');
    const module = readFileSync(join(root, 'apple/RNGestureHandlerModule.mm'), 'utf8');
    expect(module).toContain('if (state == 1) { // FAILED\n      handler.recognizer.state = RNGHGestureRecognizerStateFailed;');
  });
});

describe('the UI-thread spring', () => {
  // React Native's SpringConfig.fromBouncinessAndSpeed for bounciness 0, read
  // as text from the installed source (nothing is evaluated): the pinned lines
  // below are the whole path that bounciness 0 takes.
  it("is React Native's own press spring (speed 26, bounciness 0)", () => {
    const requireHere = createRequire(import.meta.url);
    const source = readFileSync(join(dirname(requireHere.resolve('react-native/package.json')), 'Libraries/Animated/SpringConfig.js'), 'utf8');
    for (const line of [
      'return (oValue - 30) * 3.62 + 194;',
      'return (oValue - 8) * 3 + 25;',
      '0.00000045 * Math.pow(x, 3) -',
      '0.000332 * Math.pow(x, 2) +',
      '0.1078 * x +',
      '5.84',
      'const s = normalize(speed / 1.7, 0, 20);',
      'const bouncyTension = projectNormal(s, 0.5, 200);',
    ]) expect(source, line).toContain(line);
    expect(PRESS_SPRING.bounciness).toBe(0);
    // Bounciness 0 leaves the friction at b3Nobounce(tension); the tension is
    // above 44, so b3Friction3 applies.
    const tension = 0.5 + (PRESS_SPRING.speed / 1.7 / 20) * (200 - 0.5);
    expect(tension).toBeGreaterThan(44);
    const friction = 0.00000045 * tension ** 3 - 0.000332 * tension ** 2 + 0.1078 * tension + 5.84;
    expect(PRESS_SPRING_UI.stiffness).toBeCloseTo((tension - 30) * 3.62 + 194, 1);
    expect(PRESS_SPRING_UI.damping).toBeCloseTo((friction - 8) * 3 + 25, 1);
    expect(PRESS_SPRING_UI.mass).toBe(1);
  });
});

// BUG-UNIONGROUND-ANDROID-KEYBOARD-FOCUS-RING-FAINT-20261218 (#14602):
//   - Single solid ring, 3dp wide, 2dp outside offset, light and dark
//     bands alike, no halo.
//   - Dark-band gold #F2C879 (--sg-light-accent-on-dark).
//   - Light surfaces follow active theme.ring, #0E4034 by default.
describe('PressableScale Android keyboard focus ring (#14602)', () => {
  it('stays absent at rest and after touch presses on Android', async () => {
    setPlatform('android');
    const redraw = await mount();
    expect(seen.pressable!.android_ripple).toEqual({ color: 'transparent', foreground: true });
    expect(surface().outlineWidth).toBeUndefined();
    expect(surface().outlineColor).toBeUndefined();
    act(() => { seen.gesture!.handlers.onTouchesDown!({ numberOfTouches: 1 }, seen.manager); });
    await redraw();
    expect(surface().outlineWidth).toBeUndefined();
    vi.setSystemTime(1_000_300);
    act(() => { seen.gesture!.handlers.onTouchesUp!({ numberOfTouches: 0 }, seen.manager); });
    await redraw();
    expect(surface().outlineWidth).toBeUndefined();
  });

  it('shows the 3dp/2dp solid Union green ring on Android focus and clears it explicitly on blur', async () => {
    setPlatform('android');
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    await mount({ onFocus, onBlur });
    act(() => { seen.pressable!.onFocus!({}); });
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(surface()).toMatchObject({
      outlineWidth: FOCUS_RING_WIDTH,
      outlineOffset: FOCUS_RING_OFFSET,
      outlineStyle: FOCUS_RING_STYLE,
      outlineColor: '#0E4034',
    });
    expect(FOCUS_RING_WIDTH).toBe(3);
    expect(FOCUS_RING_OFFSET).toBe(2);
    expect(FOCUS_RING_STYLE).toBe('solid');
    expect(surface().boxShadow).toBeUndefined();

    // BaseViewManagerDelegate turns an omitted outlineWidth into Float.NaN,
    // which OutlineDrawable.draw does not skip, so blur clears with 0 explicitly.
    act(() => { seen.pressable!.onBlur!({}); });
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(surface().outlineWidth).toBe(0);
    expect(surface().outlineColor).toBe('transparent');
  });

  it('clears the ring if the control becomes disabled while focused', async () => {
    setPlatform('android');
    await mount();
    act(() => { seen.pressable!.onFocus!({}); });
    expect(surface().outlineWidth).toBe(3);
    await act(async () => { await view!.rerender(element({ disabled: true })); });
    expect(surface().outlineWidth).toBe(0);
    expect(surface().outlineColor).toBe('transparent');
  });

  it('draws no outline on iOS while still forwarding onFocus and onBlur', async () => {
    setPlatform('ios');
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    await mount({ onFocus, onBlur });
    expect(seen.pressable!.android_ripple).toBeUndefined();
    act(() => { seen.pressable!.onFocus!({}); });
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(surface().outlineWidth).toBeUndefined();
    act(() => { seen.pressable!.onBlur!({}); });
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(surface().outlineWidth).toBeUndefined();
  });
});

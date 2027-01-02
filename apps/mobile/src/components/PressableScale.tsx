import { useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren, type Ref } from 'react';
import { Animated, Platform, Pressable, StyleSheet, type PressableProps, type StyleProp, type View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';

import { useReduceMotion } from '../lib/reduceMotion';
import { elevation, pressedScale, type ElevationToken } from '../theme/elevation';
import { FocusRingColorContext, FocusRingSurfaceContext, focusRingStyle, type FocusRingState, type FocusRingSurface } from '../theme/focusRing';

// The shared press response (the "Controls feel alive"; Codex
// thread 3). Every pressable surface compresses and softens its shadow through
// one spring, so no screen grows its own press constant or its own timing.
//
// The spring is deliberately calm: fast enough to feel attached to the finger,
// with zero bounciness so nothing overshoots. The contract forbids excessive
// bounce, and a button that wobbles on release reads as a toy.
export const PRESS_SPRING = { speed: 26, bounciness: 0 } as const;

// The same spring for the UI thread (#13210). React Native turns speed 26 and
// bounciness 0 into stiffness 639.47 and damping 49.53 at mass 1
// (SpringConfig.fromBouncinessAndSpeed); PressableScale.test.tsx recomputes it,
// so the two drivers cannot drift apart.
export const PRESS_SPRING_UI = { stiffness: 639.47, damping: 49.53, mass: 1 } as const;

// React Native's Pressability keeps a press visible for at least 130 ms
// (DEFAULT_MIN_PRESS_DURATION), so a quick tap still reads as a press. The
// native release keeps the same floor.
export const MIN_PRESS_MS = 130;

// Suppresses Android's default rectangular focus highlight (drawn when a
// focusable View has no stateful foreground drawable) so PressableScale's own
// rounded 3dp outline stands alone with no grey box behind pills (#14602).
const SUPPRESS_DEFAULT_FOCUS_HIGHLIGHT: PressableProps['android_ripple'] = { color: 'transparent', foreground: true };

// Elevation tokens are typed against ViewStyle, whose shadow values allow
// animated nodes; the ladder only ever ships plain numbers.
function numeric(value: ElevationToken['shadowOpacity' | 'shadowRadius']): number {
  return typeof value === 'number' ? value : 0;
}

// The surface's own corners, for the pressed fill laid over it.
function corners(style: ViewStyle | undefined): ViewStyle {
  const { borderRadius, borderTopLeftRadius, borderTopRightRadius, borderBottomLeftRadius, borderBottomRightRadius } = style ?? {};
  return Object.fromEntries(Object.entries({ borderRadius, borderTopLeftRadius, borderTopRightRadius, borderBottomLeftRadius, borderBottomRightRadius })
    .filter(([, value]) => value !== undefined));
}

/**
 * Drives the compression for a surface whose pressed state is owned elsewhere
 * (the shared Card takes `pressed` as a prop).
 *
 * Reduce Motion keeps the previous behaviour exactly: values are applied
 * instantly and the scale is not driven at all, so nothing on screen moves.
 */
export function usePressSpring(pressed: boolean, resting: ElevationToken = elevation.level1) {
  const reduceMotion = useReduceMotion();
  const press = useRef(new Animated.Value(pressed ? 1 : 0)).current;
  // Lists mount many cards at rest; without this every one of them would start
  // a spring to the value it already holds.
  const settled = useRef(pressed ? 1 : 0);

  useEffect(() => {
    const toValue = pressed ? 1 : 0;
    if (settled.current === toValue) return;
    settled.current = toValue;
    if (reduceMotion) {
      press.setValue(toValue);
      return;
    }
    const animation = Animated.spring(press, { toValue, useNativeDriver: false, ...PRESS_SPRING });
    animation.start();
    return () => { animation.stop(); };
  }, [press, pressed, reduceMotion]);

  // Shadow and transform animate off one value, so they cannot drift apart.
  // The JS driver is required: shadowOpacity and shadowRadius have no native
  // animated equivalent, and splitting the two would need two springs.
  return {
    transform: [{
      scale: press.interpolate({
        inputRange: [0, 1],
        outputRange: [1, reduceMotion ? 1 : pressedScale],
      }),
    }],
    shadowOpacity: press.interpolate({
      inputRange: [0, 1],
      outputRange: [numeric(resting.shadowOpacity), numeric(elevation.pressedShadow.shadowOpacity)],
    }),
    shadowRadius: press.interpolate({
      inputRange: [0, 1],
      outputRange: [resting.shadowRadius ?? 0, elevation.pressedShadow.shadowRadius ?? 0],
    }),
  };
}

/**
 * A Pressable that owns its own press state and springs. The visual surface is
 * the inner animated view, so `style` carries the fill, radius and resting
 * elevation exactly as it did on the plain Pressable.
 *
 * #13210 (g6-042 on #12779): the press shows at once, even while JavaScript is
 * busy (just after launch, a tap used to show nothing for about 0.66 s). A
 * native touch-down gesture starts the spring on the UI thread, and the
 * compression, shadow, dim and pressed fill all animate there (Reanimated), so
 * no frame of the press waits on JavaScript. React Native's Pressable still
 * owns what a press means (onPress, long press, accessibility, focus refs), so
 * every caller keeps its behaviour. Its press-in drives the same spring only
 * where the native gesture never reports a touch (a surface outside the
 * gesture root), and its press-out always releases, which covers a scroll or a
 * drag that takes the touch away.
 */
export function PressableScale({
  style,
  hostStyle,
  resting = elevation.level1,
  pressedOpacity = 1,
  pressedFill,
  focusSurface,
  children,
  onPressIn,
  onPressOut,
  onFocus,
  onBlur,
  android_ripple,
  ref,
  ...pressableProps
}: PropsWithChildren<PressableProps & {
  /** The pressable host view, for a screen that moves accessibility focus to it. */
  ref?: Ref<View>;
  style?: StyleProp<ViewStyle>;
  /**
   * Optional style for the wrapper Pressable, which otherwise carries none.
   * Only for sizing: a surface that must fill the cell it sits in (the
   * Messages tiles, ledger 1485) lets the wrapper grow first.
   */
  hostStyle?: StyleProp<ViewStyle>;
  /** Resting elevation the shadow springs back to. */
  resting?: ElevationToken;
  /** Optional dim on the way down, for fills that need more than compression. */
  pressedOpacity?: number;
  /**
   * Optional fill painted only while pressed. A level-0 row inside a flat
   * grouped block has no fill and no shadow of its own, so compression plus
   * the dim alone reads as nothing happening on a phone (
   * check 4); the fill is the visible pressed state for such rows.
   */
  pressedFill?: string;
  /**
   * Surface behind the control for Android's keyboard focus ring (#14602):
   * `'light'` uses the active theme's `ring` colour (`#0E4034` by default),
   * `'dark'` uses the dark-band gold (the accent). Defaults to the nearest
   * `FocusRingSurfaceContext` (`'light'`).
   */
  focusSurface?: FocusRingSurface;
}>) {
  const reduceMotion = useReduceMotion();
  const disabled = pressableProps.disabled === true;
  const themeRing = useContext(FocusRingColorContext);
  const inheritedFocusSurface = useContext(FocusRingSurfaceContext);
  const [focusState, setFocusState] = useState<FocusRingState>('idle');
  const ring = focusRingStyle(Platform.OS, focusState, disabled, focusSurface ?? inheritedFocusSurface, themeRing);
  // press: where the surface is (0 resting, 1 pressed). target: where it is
  // heading. downAt: when the current press began, for the 130 ms floor.
  const press = useSharedValue(0);
  const target = useSharedValue(0);
  const downAt = useSharedValue(0);
  const nativeDowns = useSharedValue(0);
  const reduce = useSharedValue(reduceMotion);
  useEffect(() => { reduce.set(reduceMotion); }, [reduce, reduceMotion]);

  // Runs on the UI thread from the gesture, and on JavaScript from Pressable.
  const drive = (to: 0 | 1) => {
    'worklet';
    if (target.get() === to) return;
    target.set(to);
    const now = Date.now();
    if (to === 1) downAt.set(now);
    const wait = to === 0 ? Math.max(0, MIN_PRESS_MS - (now - downAt.get())) : 0;
    const motion = reduce.get() ? withTiming(to, { duration: 0 }) : withSpring(to, PRESS_SPRING_UI);
    press.set(wait > 0 ? withDelay(wait, motion) : motion);
  };

  // A manual gesture never activates, so it never takes the touch from
  // Pressable or from a scrolling list; it only reports the touch going down
  // and coming up, on the UI thread.
  //
  // #14229: a manual gesture also never finishes by itself. On iOS the
  // installed recognizer (RNManualHandler.m) sets no state when the last
  // finger lifts or the touch is cancelled, so after a tap it stayed
  // "possible". On iOS 27 a button left that way, followed by a tap outside
  // the date picker's popover, blocked every later tap and scroll. So the
  // gesture fails once no finger is left: failed, not ended, because it never
  // activated, and a failure takes nothing from Pressable or a list. Android
  // ignores a fail on a gesture that has already finished.
  const gesture = useMemo(() => Gesture.Manual()
    .enabled(!disabled)
    .shouldCancelWhenOutside(true)
    .onTouchesDown(() => {
      'worklet';
      nativeDowns.set(nativeDowns.get() + 1);
      drive(1);
    })
    .onTouchesUp((event, stateManager) => {
      'worklet';
      if (event.numberOfTouches !== 0) return;
      drive(0);
      stateManager.fail();
    })
    .onTouchesCancelled((_event, stateManager) => {
      'worklet';
      drive(0);
      stateManager.fail();
    })
    .onFinalize(() => {
      'worklet';
      drive(0);
    }),
  // drive reads only shared values, which keep their identity across renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [disabled]);

  // The pressed dim returns to the surface's own value on release. The pressed
  // fill is a layer of its own over the surface, shown only while pressed: an
  // animated `backgroundColor` outlived its press on Android, so a button that
  // was switched off right after a press kept its green under the grey words
  // (Save assignment on a Pixel; #13874 area 11 met it first).
  const surface = style as StyleProp<ViewStyle>;
  const flat: ViewStyle | undefined = StyleSheet.flatten(surface);
  const restingAlpha = typeof flat?.opacity === 'number' ? flat.opacity : 1;
  const dims = pressedOpacity !== 1;
  const restingOpacity = numeric(resting.shadowOpacity);
  const restingRadius = resting.shadowRadius ?? 0;
  const pressedShadowOpacity = numeric(elevation.pressedShadow.shadowOpacity);
  const pressedShadowRadius = elevation.pressedShadow.shadowRadius ?? 0;
  // Shadow and transform animate off one value, so they cannot drift apart.
  // Reduce Motion keeps the previous behaviour: nothing scales, and the
  // shadow, dim and fill change at once.
  const animated = useAnimatedStyle(() => {
    const at = press.get();
    const shown = at >= 0.5;
    return {
      transform: [{ scale: reduce.get() ? 1 : 1 + (pressedScale - 1) * at }],
      shadowOpacity: restingOpacity + (pressedShadowOpacity - restingOpacity) * at,
      shadowRadius: restingRadius + (pressedShadowRadius - restingRadius) * at,
      ...(dims ? { opacity: shown ? pressedOpacity : restingAlpha } : {}),
    };
  });
  const pressedLayer = useAnimatedStyle(() => ({ opacity: press.get() >= 0.5 ? 1 : 0 }));

  return (
    <GestureDetector gesture={gesture}>
      <Pressable
        {...pressableProps}
        ref={ref}
        style={hostStyle}
        android_ripple={android_ripple ?? (Platform.OS === 'android' ? SUPPRESS_DEFAULT_FOCUS_HIGHLIGHT : undefined)}
        onPressIn={(event) => { if (nativeDowns.get() === 0) drive(1); onPressIn?.(event); }}
        onPressOut={(event) => { drive(0); onPressOut?.(event); }}
        onFocus={(event) => { if (Platform.OS === 'android') setFocusState('focused'); onFocus?.(event); }}
        onBlur={(event) => { setFocusState((current) => (current === 'idle' ? 'idle' : 'blurred')); onBlur?.(event); }}
      >
        {/* The wrapper Pressable carries no style unless the caller sizes it
            (hostStyle), so the surface keeps the sizing it had when the
            Pressable was the surface. */}
        <Reanimated.View style={[surface, animated, ring]}>
          {pressedFill === undefined ? null : (
            <Reanimated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={[StyleSheet.absoluteFill, corners(flat), { backgroundColor: pressedFill }, pressedLayer]} />
          )}
          {children}
        </Reanimated.View>
      </Pressable>
    </GestureDetector>
  );
}

// #13210: Vitest stand-in for react-native-gesture-handler (aliased in
// vitest.config.mts). The real package registers native handlers and cannot
// load in Node. PressableScale wraps its Pressable in a GestureDetector, so
// every screen test that renders a shared button reaches this.
//
// The detector renders its child unchanged, so presses still reach React
// Native's Pressable (the test's stand-in or mock). The gesture keeps the
// callbacks it was given on `handlers`, so a test can fire the native
// touch-down and touch-up by hand.
import { Fragment, createElement as h, isValidElement, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';

type TouchEvent = { numberOfTouches: number };
// #14229: the touch callbacks get the gesture's state manager, as in the real
// package, so a test can see the gesture finish.
export type StandInStateManager = { begin: () => void; activate: () => void; fail: () => void; end: () => void };
type Handler = (event: TouchEvent, stateManager: StandInStateManager) => void;
type FinalizeHandler = (event: TouchEvent) => void;

export type StandInGesture = {
  config: { enabled: boolean; shouldCancelWhenOutside: boolean };
  handlers: { onTouchesDown?: Handler; onTouchesUp?: Handler; onTouchesCancelled?: Handler; onFinalize?: FinalizeHandler };
  enabled: (on: boolean) => StandInGesture;
  shouldCancelWhenOutside: (on: boolean) => StandInGesture;
  onTouchesDown: (handler: Handler) => StandInGesture;
  onTouchesUp: (handler: Handler) => StandInGesture;
  onTouchesCancelled: (handler: Handler) => StandInGesture;
  onFinalize: (handler: FinalizeHandler) => StandInGesture;
};

function manual(): StandInGesture {
  const gesture: StandInGesture = {
    config: { enabled: true, shouldCancelWhenOutside: false },
    handlers: {},
    enabled: (on) => { gesture.config.enabled = on; return gesture; },
    shouldCancelWhenOutside: (on) => { gesture.config.shouldCancelWhenOutside = on; return gesture; },
    onTouchesDown: (handler) => { gesture.handlers.onTouchesDown = handler; return gesture; },
    onTouchesUp: (handler) => { gesture.handlers.onTouchesUp = handler; return gesture; },
    onTouchesCancelled: (handler) => { gesture.handlers.onTouchesCancelled = handler; return gesture; },
    onFinalize: (handler) => { gesture.handlers.onFinalize = handler; return gesture; },
  };
  return gesture;
}

type PanEvent = { translationX: number; translationY: number; velocityY: number; absoluteX: number; absoluteY: number; x: number; y: number };
type PanHandler = (event: PanEvent) => void;

export type StandInPan = {
  config: { activateAfterLongPress: number | null; minDistance: number | null; enabled: boolean };
  handlers: { onBegin?: PanHandler; onStart?: PanHandler; onUpdate?: PanHandler; onEnd?: PanHandler; onFinalize?: PanHandler };
  runOnJS: (on: boolean) => StandInPan;
  enabled: (on: boolean) => StandInPan;
  minDistance: (distance: number) => StandInPan;
  maxPointers: (count: number) => StandInPan;
  shouldCancelWhenOutside: (on: boolean) => StandInPan;
  hitSlop: (band: object) => StandInPan;
  activeOffsetX: (offset: number | number[]) => StandInPan;
  activeOffsetY: (offset: number | number[]) => StandInPan;
  failOffsetX: (offset: number | number[]) => StandInPan;
  failOffsetY: (offset: number | number[]) => StandInPan;
  activateAfterLongPress: (ms: number) => StandInPan;
  onBegin: (handler: PanHandler) => StandInPan;
  onStart: (handler: PanHandler) => StandInPan;
  onUpdate: (handler: PanHandler) => StandInPan;
  onEnd: (handler: PanHandler) => StandInPan;
  onFinalize: (handler: PanHandler) => StandInPan;
};

// #13639: the shared bottom sheet (BottomSheet.tsx) drags on a native pan, so
// a screen test that opens its Display sheet reaches this. #13660: My work's
// board lifts a card after a hold and swipes between stages on pans too. The
// pan keeps its callbacks on `handlers` and never fires them by itself; the
// detector exposes it to a test (`data-gesture-*` and `gestureOf`).
function pan(): StandInPan {
  const gesture: StandInPan = {
    config: { activateAfterLongPress: null, minDistance: null, enabled: true },
    handlers: {},
    runOnJS: () => gesture,
    enabled: (on) => { gesture.config.enabled = on; return gesture; },
    minDistance: (distance) => { gesture.config.minDistance = distance; return gesture; },
    maxPointers: () => gesture,
    shouldCancelWhenOutside: () => gesture,
    hitSlop: () => gesture,
    activeOffsetX: () => gesture,
    activeOffsetY: () => gesture,
    failOffsetX: () => gesture,
    failOffsetY: () => gesture,
    activateAfterLongPress: (ms) => { gesture.config.activateAfterLongPress = ms; return gesture; },
    onBegin: (handler) => { gesture.handlers.onBegin = handler; return gesture; },
    onStart: (handler) => { gesture.handlers.onStart = handler; return gesture; },
    onUpdate: (handler) => { gesture.handlers.onUpdate = handler; return gesture; },
    onEnd: (handler) => { gesture.handlers.onEnd = handler; return gesture; },
    onFinalize: (handler) => { gesture.handlers.onFinalize = handler; return gesture; },
  };
  return gesture;
}

/** A pan event with every field zero unless given. */
export function panEvent(fields: Partial<PanEvent> = {}): PanEvent {
  return { translationX: 0, translationY: 0, velocityY: 0, absoluteX: 0, absoluteY: 0, x: 0, y: 0, ...fields };
}

export const Gesture = { Manual: manual, Pan: pan };

// The gesture each detector last wrapped, by its child's testID, so a test can
// fire a hold, a drag or a swipe by hand.
const detected = new Map<string, StandInGesture | StandInPan>();

export function gestureOf(testID: string): StandInPan {
  const gesture = detected.get(testID);
  if (!gesture || !('onStart' in gesture)) throw new Error(`No pan gesture is wrapping ${testID}.`);
  return gesture;
}

export function GestureDetector({ gesture, children }: { gesture: StandInGesture | StandInPan; children?: ReactNode }) {
  const testID = isValidElement<{ testID?: unknown }>(children) ? children.props.testID : undefined;
  if (typeof testID === 'string') detected.set(testID, gesture);
  return h(Fragment, null, children);
}

export function GestureHandlerRootView(props: ViewProps) {
  return h(View, props);
}

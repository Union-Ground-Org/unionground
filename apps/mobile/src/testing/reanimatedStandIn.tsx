// #13210: Vitest stand-in for react-native-reanimated (aliased in
// vitest.config.mts). The real package needs the native worklet runtime and
// cannot load in Node. PressableScale animates its press on the UI thread
// through it, so every screen test that renders a shared button reaches this.
//
// Animations resolve at once to their end value, and an animated style is the
// worklet's result for the current values. Reanimated.View is the test's own
// React Native View (its stand-in or mock), so press, accessibility and style
// assertions read the same element they read before.
import { createElement as h, useRef } from 'react';
import { View, type ViewProps } from 'react-native';

export type StandInSharedValue<T> = { value: T; get: () => T; set: (next: T) => void };

export function useSharedValue<T>(initial: T): StandInSharedValue<T> {
  const ref = useRef<StandInSharedValue<T> | null>(null);
  if (ref.current === null) {
    const box: StandInSharedValue<T> = {
      value: initial,
      get: () => box.value,
      set: (next) => { box.value = next; },
    };
    ref.current = box;
  }
  return ref.current;
}

export function useAnimatedStyle<T>(worklet: () => T): T {
  return worklet();
}

export function withSpring<T>(to: T): T {
  return to;
}

export function withTiming<T>(to: T): T {
  return to;
}

export function withDelay<T>(_ms: number, animation: T): T {
  return animation;
}

function AnimatedView(props: ViewProps) {
  return h(View, props);
}

const Reanimated = { View: AnimatedView };
export default Reanimated;

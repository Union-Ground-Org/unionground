import { createContext, useContext, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

// Shared Reduce Motion probe. Motion primitives (pressed compression, dock
// fade, hat pulse) all read this so the accessibility setting is honored in
// exactly one place. Cards and buttons render in bulk, so the native listener
// is registered once for the whole tree rather than once per component.
// Unknown is conservative: a device with Reduce Motion already on must not
// animate during the first-paint window before isReduceMotionEnabled resolves.
let enabled = true;
let known = false;
let started = false;
const listeners = new Set<() => void>();

function publish(next: boolean) {
  known = true;
  if (enabled === next) return;
  enabled = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!started) {
    started = true;
    try {
      if (typeof AccessibilityInfo?.isReduceMotionEnabled === 'function') {
        void AccessibilityInfo.isReduceMotionEnabled().then(publish).catch(() => undefined);
      }
      if (typeof AccessibilityInfo?.addEventListener === 'function') {
        AccessibilityInfo.addEventListener('reduceMotionChanged', publish);
      }
    } catch {
      // Partial react-native mocks in tests may omit AccessibilityInfo.
    }
  }
  return () => { listeners.delete(listener); };
}

function read(): boolean {
  return enabled;
}

/**
 * Whether the device has answered yet. Until it has, useReduceMotion reports
 * true, and a one-time entrance (a chart's arrival) that cannot wait for the
 * answer draws itself finished rather than risk moving.
 */
export function reduceMotionKnown(): boolean {
  return known;
}

/**
 * Reduce Motion held on for one part of the page, whatever the phone says. The
 * Component Kit (record #13242; standards list 2.16) shows each part with it
 * on beside the same part moving; nothing in the product sets this, and it can
 * only stop motion, never start it.
 */
export const HoldStillContext = createContext(false);

export function useReduceMotion(): boolean {
  const held = useContext(HoldStillContext);
  return useSyncExternalStore(subscribe, read, read) || held;
}

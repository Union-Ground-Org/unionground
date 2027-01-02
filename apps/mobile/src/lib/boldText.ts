import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

// Record 14723: the iPhone's Bold Text setting widens every word without
// changing the text size, so a layout measured with it off must be measured
// again when it turns on, and the other way round. One shared probe, as
// reduceMotion.ts does for Reduce Motion. Android has no Bold Text switch;
// isBoldTextEnabled answers false there.
let enabled = false;
let started = false;
const listeners = new Set<() => void>();

function publish(next: boolean) {
  if (enabled === next) return;
  enabled = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!started) {
    started = true;
    try {
      if (typeof AccessibilityInfo?.isBoldTextEnabled === 'function') {
        void AccessibilityInfo.isBoldTextEnabled().then(publish).catch(() => undefined); // swallow-ok: an unread setting keeps regular text, and the change listener still reports it
      }
      if (typeof AccessibilityInfo?.addEventListener === 'function') {
        AccessibilityInfo.addEventListener('boldTextChanged', publish);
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

export function useBoldText(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

/** Test hook: what the device just reported. */
export function publishBoldTextForTest(next: boolean): void {
  publish(next);
}

import type { ReactElement } from 'react';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import * as ReactNative from 'react-native';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { useSideTabs } from './readingRegions';

// #13568 and #13762:
// the bottom bar carries + beside it, and on My work, Messages and
// Pulse the page's controls in a strip above it. The tab layout draws the bar;
// choices + offers is src/lib/plusChooser.ts.

function currentPlatform() {
  return 'Platform' in ReactNative ? ReactNative.Platform : undefined;
}

/**
 * Whether the bottom bar can carry a page's action on this phone. Android's
 * capsule always can. iPhone's system tab bar gains its accessory in iOS 26
 * (UITabBarController.bottomAccessory); an older iPhone keeps the action
 * inside the page, so nothing a person could do before is lost (W12).
 */
export function barCarriesPageAction(
  os: string = currentPlatform()?.OS ?? '',
  version: string | number = currentPlatform()?.Version ?? 0,
): boolean {
  if (os === 'android') return true;
  return os === 'ios' && Number.parseInt(String(version), 10) >= 26;
}

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// #13579, #13762 (areas 2, 3 & 8): each tab's strip belongs to its focused
// page, independently of Add. One stack per tab so a pushed host (Messages
// from a case) never wipes the underlying tab's strip. Older iPhones before
// iOS 26 show the active strip beside + inside the page above the tab bar.
const tabStrips = new Map<string, ReactElement[]>();

function activeTabStrip(tab: string | null): ReactElement | null {
  if (!tab) return null;
  const stack = tabStrips.get(tab);
  return stack && stack.length > 0 ? stack[stack.length - 1] ?? null : null;
}

export function usePublishTabStrip(tab: string, strip: ReactElement | null): void {
  useEffect(() => {
    if (!strip || (!barCarriesPageAction() && currentPlatform()?.OS !== 'ios')) return undefined;
    const stack = tabStrips.get(tab) ?? [];
    stack.push(strip);
    tabStrips.set(tab, stack);
    notify();
    return () => {
      const current = tabStrips.get(tab);
      const index = current?.lastIndexOf(strip) ?? -1;
      if (current && index !== -1) {
        current.splice(index, 1);
        if (current.length === 0) tabStrips.delete(tab);
        notify();
      }
    };
  }, [tab, strip]);
}

export function useTabStrip(tab: string | null): ReactElement | null {
  return useSyncExternalStore(subscribe, () => activeTabStrip(tab), () => null);
}

export function usePublishWorkStrip(strip: ReactElement | null): void {
  usePublishTabStrip('work', strip);
}

export function useWorkStrip(): ReactElement | null {
  return useTabStrip('work');
}

// iPhone shows the accessory above the full bar: 48 points tall with 8 points
// between it and the bar (iOS 26 and 27, measured on the simulator). A tab
// page that shows + ends this much higher so its last item clears
// the accessory as well as the bar. Android's action shares the capsule's row,
// which the tab page already clears.
export const IOS_TAB_ACCESSORY_RESERVE = 56;

export function tabBarActionReserve(os: string, hasAction: boolean): number {
  return os === 'ios' && hasAction ? IOS_TAB_ACCESSORY_RESERVE : 0;
}

// #13762: the tabs that carry + for the person signed in, published by the tab
// layout from what the person may add (src/lib/plusChooser.ts), never from
// which tab is in focus, so a tab page keeps its end padding while a screen
// slides in over it (ledger 1439 (c)).
let plusTabs: ReadonlySet<string> = new Set();

export function usePublishPlusTabs(tabs: readonly string[]): void {
  const key = [...tabs].sort().join(',');
  // Before paint, so a tab page never draws a frame without its room.
  useLayoutEffect(() => {
    const next = new Set(key ? key.split(',') : []);
    if (next.size === plusTabs.size && [...next].every((tab) => plusTabs.has(tab))) return;
    plusTabs = next;
    notify();
  }, [key]);
}

/** The extra end padding a tab page needs while iPhone carries + or a strip above the bar (iOS 26+ accessory or pre-iOS 26 in-page row). */
export function usePlusAccessoryReserve(tab: string, active = false): number {
  const side = useSideTabs();
  const shown = useSyncExternalStore(subscribe, () => plusTabs.has(tab) || activeTabStrip(tab) !== null, () => false);
  return !side && (shown || active) ? tabBarActionReserve(currentPlatform()?.OS ?? '', true) : 0;
}

/** The extra end padding a tab page needs while its own strip rides above the tabs (Android capsule, iOS 26+ accessory, or pre-iOS 26 in-page row). */
export function useTabStripReserve(tab: string, active: boolean): number {
  const plusReserve = usePlusAccessoryReserve(tab, active);
  const side = useSideTabs();
  const os = currentPlatform()?.OS ?? '';
  if (!active || (!barCarriesPageAction() && os !== 'ios')) return plusReserve;
  return os === 'ios' || side ? plusReserve : minimumTouchTarget + spacing.sm;
}

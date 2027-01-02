import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { DEMO_PILL_CONDENSING_TABS, demoPillCondensed } from './chromeGeometry';

// Record 12784, option A: on Messages, Pulse and Work the labelled DEMO
// pill condenses to the compact corner pill once the tab scrolls away from its
// top, and comes back at the top.
//
// The pill is drawn by the root layout and the scroll view by each tab's
// Screen. Screen cannot read its route (its tests mock expo-router), and the
// tab route files stay as they are, so a tab root learns its tab from its own
// first scroll event: a person scrolls only the tab in front, which the pill
// publishes here, and a Screen never changes tabs. Momentum events that
// arrive after the person has tapped another tab stay with the tab that
// scrolled. Native tabs keep every tab mounted, so each tab keeps its own
// state while another tab is shown.

function normalizedPath(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  return pathname.replace(/\/+$/, '') || '/';
}

let focusedTab: string | null = null;

/** The pill publishes the route in front; only Messages, Pulse and Work count. */
export function setFocusedTabPath(pathname: string | null | undefined): void {
  const path = normalizedPath(pathname);
  focusedTab = path && DEMO_PILL_CONDENSING_TABS.includes(path) ? path : null;
}

const condensedTabs = new Set<string>();
const listeners = new Set<() => void>();

// #13568: Android's capsule folds to the tab's
// own button while the tab scrolls down, as iPhone's system bar does
// ("onScrollDown"): a scroll up, a tap on the folded button or the top brings
// the four tabs back. A move under this many points is momentum noise.
const FOLD_DIRECTION_SLOP = 4;
const foldedTabs = new Set<string>();
const lastOffsets = new Map<string, number>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function syncTabRootScroll(path: string, offset: number): void {
  const condensed = demoPillCondensed(offset);
  const last = lastOffsets.get(path) ?? 0;
  const delta = offset - last;
  if (!condensed || Math.abs(delta) >= FOLD_DIRECTION_SLOP) lastOffsets.set(path, offset);
  const folded = !condensed ? false
    : delta >= FOLD_DIRECTION_SLOP ? true
      : delta <= -FOLD_DIRECTION_SLOP ? false : foldedTabs.has(path);
  let changed = false;
  if (condensed !== condensedTabs.has(path)) {
    if (condensed) condensedTabs.add(path);
    else condensedTabs.delete(path);
    changed = true;
  }
  if (folded !== foldedTabs.has(path)) {
    if (folded) foldedTabs.add(path);
    else foldedTabs.delete(path);
    changed = true;
  }
  if (changed) notify();
}

/** The folded button was tapped: the four tabs come back until the next scroll down. */
export function unfoldTabRoot(pathname: string | null | undefined): void {
  const path = normalizedPath(pathname);
  if (path && foldedTabs.delete(path)) notify();
}

/**
 * A tab root's scroll reporter. It learns its tab on its first scroll event
 * while Messages, Pulse or Work is in front, and leaves the pill labelled for
 * that tab when the page unmounts (a loading state giving way to the inbox
 * starts a new scroll view at its top).
 */
export function useTabRootScrollReporter(enabled: boolean): (offset: number) => void {
  const tab = useRef<string | null>(null);
  useEffect(() => () => {
    if (tab.current) syncTabRootScroll(tab.current, 0);
  }, []);
  return useCallback((offset: number) => {
    if (!enabled) return;
    tab.current ??= focusedTab;
    if (tab.current) syncTabRootScroll(tab.current, offset);
  }, [enabled]);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** True while the given tab root is scrolled past the pill. */
export function useTabRootPillCondensed(pathname: string | null | undefined): boolean {
  const path = normalizedPath(pathname);
  const read = useCallback(() => path !== null && condensedTabs.has(path), [path]);
  return useSyncExternalStore(subscribe, read, read);
}

/** True while the given tab root is away from its top and was last scrolled down. */
export function useTabRootFolded(pathname: string | null | undefined): boolean {
  const path = normalizedPath(pathname);
  const read = useCallback(() => path !== null && foldedTabs.has(path), [path]);
  return useSyncExternalStore(subscribe, read, read);
}

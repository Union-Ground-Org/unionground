import { createContext, createElement, useContext, useEffect, useSyncExternalStore, type PropsWithChildren } from 'react';

import { FLOATING_CONTROL_HIT_WIDTH, hatPillPlacementForPath } from './chromeGeometry';

// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// a pushed screen's More circle takes the top right gutter
// only when it holds something, and the compact DEMO pill then sits just left
// of it. The header publishes that its More circle is showing; the pill reads
// it and steps one column in.

/** Space between the DEMO pill's column and More's column. */
export const TRAILING_CONTROL_GAP = 4;

/** How far the compact DEMO pill steps in while More shows. */
export const TRAILING_CONTROL_SHIFT = FLOATING_CONTROL_HIT_WIDTH + TRAILING_CONTROL_GAP;

let shown = 0;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function read(): boolean {
  return shown > 0;
}

/** Held by the header while its More circle is on screen. */
export function useHoldTrailingControl(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    shown += 1;
    changed();
    return () => { shown -= 1; changed(); };
  }, [active]);
}

/** True while a pushed screen's More circle holds the top right gutter. */
export function useTrailingControlShown(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

// Ledger 1840: the grown compact DEMO exit control's width
// reservation is decided in the root layout's render from the same placement
// and pathname that draw StoreDemoExit, and handed down as context — just like
// TabRootExitBandProvider for tab roots (#11072). The overlay and pushed-screen
// title insets therefore change in one commit, with no first-render overlap.
const CompactDemoPillContext = createContext(false);

/** True when the floating Exit demo is drawn in its compact, pinned-trailing form. */
export function compactDemoPillShown(demoExit: string, pathname: string | null | undefined): boolean {
  return demoExit === 'floating' && hatPillPlacementForPath(pathname) === 'pinned-trailing';
}

export function CompactDemoPillProvider({ shown, children }: PropsWithChildren<{ shown: boolean }>) {
  return createElement(CompactDemoPillContext.Provider, { value: shown }, children);
}

// Ledger 1704 / 1834: the compact DEMO role switcher also grows past its 48pt
// column on Android at large text. The root layout provides it synchronously
// from the same state that mounts HatSwitcher so pushed titles clear it on the
// first render, and HatSwitcher also holds the fallback store for standalone
// mounts outside the root layout.
const CompactRolePillContext = createContext<boolean | null>(null);

/** True when the DEMO role switcher is drawn in its compact, pinned-trailing form. */
export function compactRolePillShown(state: {
  sampleHat: string | null | undefined;
  locked: boolean;
  privacyCovered: boolean;
  pathname: string | null | undefined;
}): boolean {
  return Boolean(state.sampleHat)
    && !state.locked
    && !state.privacyCovered
    && state.pathname !== '/offline'
    && hatPillPlacementForPath(state.pathname) === 'pinned-trailing';
}

export function CompactRolePillProvider({ shown, children }: PropsWithChildren<{ shown: boolean }>) {
  return createElement(CompactRolePillContext.Provider, { value: shown }, children);
}

let demoPillShown = 0;

function readDemoPill(): boolean {
  return demoPillShown > 0;
}

/** Held by the DEMO role switcher while it is on screen. */
export function useHoldDemoPill(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    demoPillShown += 1;
    changed();
    return () => { demoPillShown -= 1; changed(); };
  }, [active]);
}

// Only the role switcher steps left when More holds the trailing gutter.
export function useDemoPillVisibility() {
  const exitShown = useContext(CompactDemoPillContext);
  const roleShown = useContext(CompactRolePillContext);
  const heldShown = useSyncExternalStore(subscribe, readDemoPill, readDemoPill);
  // The root also knows when the role has gone, before the held effect cleans up.
  const role = roleShown ?? heldShown;
  return { shown: exitShown || role, role };
}

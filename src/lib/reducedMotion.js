// The website's one Reduce Motion signal.
// Every script-driven effect reads it here; the CSS half is the universal
// `@media (prefers-reduced-motion: reduce)` guard in src/styles.css, which
// tests/reduced-motion-guard.test.js pins. Under Reduce Motion nothing moves
// and everything shows in its final state. React components read it through
// usePrefersReducedMotion (src/lib/usePrefersReducedMotion.js). This file
// imports nothing, so plain modules (src/lib/staffNavigation.js is in the
// disposable auth drill's reviewed source graph) can read it without pulling
// in a package.
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** The browser's Reduce Motion query, or null where there is none. */
export function reducedMotionMedia(win = globalThis.window) {
  try {
    return typeof win?.matchMedia === "function" ? win.matchMedia(REDUCED_MOTION_QUERY) ?? null : null;
  } catch {
    // swallow-ok: a browser that refuses the query is treated as unable to say; callers pass their fallback.
    return null;
  }
}

/**
 * True while the visitor asks for reduced motion. `fallback` is the answer
 * where the browser cannot say (no matchMedia, or it throws): most effects
 * play there, and a caller that must stay still passes `true`.
 */
export function prefersReducedMotion({ fallback = false, win } = {}) {
  const media = reducedMotionMedia(win);
  return media ? media.matches === true : fallback;
}

/** Calls `listener` when the Reduce Motion setting changes; returns the unsubscribe. */
export function subscribeReducedMotion(listener, win) {
  const media = reducedMotionMedia(win);
  if (!media) return () => {};
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", listener);
    return () => media.removeEventListener?.("change", listener);
  }
  media.addListener?.(listener);
  return () => media.removeListener?.(listener);
}

import { useEffect, useLayoutEffect, useRef } from "react";
import { noteRouteVisit } from "./routeVisit.js";

// The eager half of the website's one motion set. It notes every page the reader switches to (src/lib/routeVisit.js)
// and, once the motion module is loaded, rises the view's cards on every
// switch. App fetches the module with its route-chunk warm-up
// (warmViewMotion), after WARM_UP_DELAY_MS and at idle time, so the chunk
// never competes with the page's largest paint; the page's first load never
// plays it either, so Home's load timings do not change. Everything else lives
// in the lazy chunk (src/lib/viewMotion.js and viewMotion.css).
let motion = null;
let loading = null;
const waiting = new Set();

function loadViewMotion() {
  loading ??= import("./viewMotion.js").then((module) => {
    motion = module;
    for (const listener of [...waiting]) listener(module);
    waiting.clear();
    return module;
  }, () => {
    loading = null;
    return null;
  });
  return loading;
}

/** Fetches the motion module; App calls it from its route-chunk warm-up. */
export function warmViewMotion() {
  return loadViewMotion();
}

/**
 * Runs a tab switch through the motion set when it is loaded (the pill slides
 * and the leaving view fades), and at once otherwise.
 */
export function switchTabWithMotion(strip, update) {
  if (motion && strip?.closest?.(".sg-app[data-fern-layout]:not(.ugalt)")) motion.runTabSwitch(strip, update);
  else update();
}

/**
 * `enabled`: the workspace layout's layout (the workspace layout) is showing in the classic shell. `route`: the
 * address shown (its path decides what counts as a switch). `scopeId`: the
 * element whose cards rise.
 */
export function useViewMotion({ enabled, route, scopeId = "main-content" }) {
  const path = String(route ?? "").split(/[?#]/, 1)[0];
  const firstPath = useRef(path);

  useEffect(() => {
    noteRouteVisit(path);
  }, [path]);

  // When the module arrives, the cards of the page shown then are marked so
  // they lift; nothing rises.
  useEffect(() => {
    if (!enabled) return undefined;
    const mark = (module) => module.markViewCards(globalThis.document?.getElementById(scopeId));
    if (motion) {
      mark(motion);
      return undefined;
    }
    waiting.add(mark);
    return () => waiting.delete(mark);
  }, [enabled, scopeId]);

  // Before paint, so a card is never drawn still and then hidden.
  useLayoutEffect(() => {
    if (path !== firstPath.current) firstPath.current = null;
    if (!enabled || !motion || firstPath.current !== null) return;
    motion.playViewEntrance(globalThis.document?.getElementById(scopeId));
  }, [enabled, path, scopeId]);
}

/** The motion set as an element App renders inside its main region. */
export function ViewMotion(props) {
  useViewMotion(props);
  return null;
}

// Test-only: forget the loaded module.
export function resetViewMotion() {
  motion = null;
  loading = null;
  waiting.clear();
}

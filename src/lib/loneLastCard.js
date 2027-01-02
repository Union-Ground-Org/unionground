// Cards in
// a row share one height with their buttons on the bottom edge, and a lone
// last card fills its row instead of leaving a hole beside it. Standards 2.12;
// the rule is for one card, so a last row of
// two or more cards is left as it is.
//
// A grid opts in through this hook's ref; the hook writes data-last-span and
// --last-span on the grid when its last row holds one card, and the CSS in
// src/components/workspacePages.css spans that card. A span wider than the
// grid adds columns of its own, so when the grid narrows (a tablet turned, a
// window made smaller) the old span is taken off before the columns are counted.
import { useCallback, useEffect, useRef } from "react";
import { gridTrackCount } from "./gridTracks.js";

// How many columns the last card spans: the whole row when it is alone on
// its row, otherwise 1.
export function lastCardSpan(count, tracks) {
  if (!(tracks > 1) || !(count > 1)) return 1;
  return count % tracks === 1 ? tracks : 1;
}

export function applyLastCardSpan(grid, win = globalThis.window) {
  if (!grid || !win?.getComputedStyle) return 1;
  grid.removeAttribute("data-last-span");
  const span = lastCardSpan(grid.children.length, gridTrackCount(win.getComputedStyle(grid).gridTemplateColumns));
  if (span > 1) {
    grid.setAttribute("data-last-span", String(span));
    grid.style.setProperty("--last-span", String(span));
  } else {
    grid.style.removeProperty("--last-span");
  }
  return span;
}

export function useLoneLastCard() {
  const cleanupRef = useRef(null);
  const ref = useCallback((node) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!node || typeof window === "undefined") return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => { frame = 0; applyLastCardSpan(node); });
    };
    applyLastCardSpan(node);
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    resize?.observe(node);
    const children = typeof MutationObserver === "function" ? new MutationObserver(schedule) : null;
    children?.observe(node, { childList: true });
    window.addEventListener("resize", schedule);
    cleanupRef.current = () => {
      if (frame) window.cancelAnimationFrame(frame);
      resize?.disconnect();
      children?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, []);
  useEffect(() => () => cleanupRef.current?.(), []);
  return ref;
}

// On a wide
// page, a short side column beside a long list stays in view while the list
// scrolls. A side column taller than the window moves above the list at full
// width instead, so none of its fields is ever out of reach. Standards 3.3.
//
// A layout opts in with data-sticky-side-layout, and its short column is the
// direct child matching the hook's selector (data-sticky-side by default; the
// hook marks it with data-sticky-side and the class sticky-side-column, which
// the CSS keys on: a class subject keeps the route-style split from treating
// the rule as one that could reach any element). The hook writes
// data-side-fit on the layout:
// "single" one column already (a narrow screen): nothing changes,
// "stick" side by side and the side fits the window: the side is sticky,
// "stack" side by side but the side is taller than the window: the
// layout becomes one column and the side comes first,
// "beside" the same tall side on a page that asks for { tall: "beside" }:
// it stays beside the list and scrolls with it, never sticky.
// "stick" is CSS in src/fern-theme.css. "stack" is set inline here (one column
// on the layout, order -1 on the side), so it holds over each page's own grid
// and the stylesheet needs no rule that reaches every child.
import { useCallback, useEffect, useRef } from "react";
import { gridTrackCount } from "./gridTracks.js";

// The side's sticky top and the room kept under it (CSS px). Matches
// var(--sg-space-s16) in the sticky rule.
export const STICKY_SIDE_GAP = 16;

// The state for a layout measured side by side.
export function stickySideFit({ tracks, sideHeight, viewportHeight, gap = STICKY_SIDE_GAP, tall = "stack" }) {
  if (!(tracks > 1)) return "single";
  return sideHeight <= viewportHeight - 2 * gap ? "stick" : tall;
}

// Measures the layout side by side (its plain two-column state), then writes
// the state. Both happen in one task, so the plain state is never painted.
export const STICKY_SIDE_DEFAULT = "[data-sticky-side]";

export function stickySideOf(layout, selector = STICKY_SIDE_DEFAULT) {
  const side = [...(layout?.children || [])].find((child) => child.matches(selector)) || null;
  if (side && !side.hasAttribute("data-sticky-side")) side.setAttribute("data-sticky-side", "");
  side?.classList.add("sticky-side-column");
  return side;
}

export function applyStickySideFit(layout, selector = STICKY_SIDE_DEFAULT, win = globalThis.window, tall = "stack") {
  if (!layout || !win?.getComputedStyle) return null;
  const side = stickySideOf(layout, selector);
  if (!side) {
    layout.removeAttribute("data-side-fit");
    layout.style.removeProperty("grid-template-columns");
    return null;
  }
  const previous = layout.getAttribute("data-side-fit");
  layout.setAttribute("data-side-fit", "measure");
  layout.style.removeProperty("grid-template-columns");
  side.style.removeProperty("order");
  const tracks = gridTrackCount(win.getComputedStyle(layout).gridTemplateColumns);
  const sideHeight = side.getBoundingClientRect().height;
  const fit = stickySideFit({ tracks, sideHeight, viewportHeight: win.innerHeight, tall });
  layout.setAttribute("data-side-fit", fit);
  if (fit === "stack") {
    layout.style.setProperty("grid-template-columns", "minmax(0, 1fr)");
    side.style.setProperty("order", "-1");
  }
  return previous === fit ? null : fit;
}

// Returns a ref for the layout element. It re-measures when the layout or
// its side changes size, when children change, and when the window resizes.
export function useStickySideLayout(selector = STICKY_SIDE_DEFAULT, { tall = "stack" } = {}) {
  const layoutRef = useRef(null);
  const cleanupRef = useRef(null);
  const ref = useCallback((node) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    layoutRef.current = node;
    if (!node || typeof window === "undefined") return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => { frame = 0; applyStickySideFit(node, selector, window, tall); });
    };
    applyStickySideFit(node, selector, window, tall);
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    const observeAll = () => {
      if (!resize) return;
      resize.disconnect();
      resize.observe(node);
      const side = stickySideOf(node, selector);
      if (side) resize.observe(side);
    };
    observeAll();
    const children = typeof MutationObserver === "function" ? new MutationObserver(() => { observeAll(); schedule(); }) : null;
    children?.observe(node, { childList: true });
    window.addEventListener("resize", schedule);
    cleanupRef.current = () => {
      if (frame) window.cancelAnimationFrame(frame);
      resize?.disconnect();
      children?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [selector, tall]);
  useEffect(() => () => cleanupRef.current?.(), []);
  return ref;
}

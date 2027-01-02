import { createContext, useContext } from 'react';
import { singlePane, type Rect } from './readingSpace';

export type Regions = {
  width: number;
  height: number;
  /** UIKit UIVerticalBarEdge: unspecified, leading or trailing. Android: androidRegions, below. */
  verticalEdge?: 0 | 1 | 2;
  divisions: Rect[];
  occlusions: Rect[];
};

export const ReadingRegions = createContext<Regions | null>(null);
export const WindowEdges = createContext({ top: 0, left: 0, right: 0, bottom: 0 });
const DEFAULT_WINDOW_METRICS = { width: 390, height: 844, fontScale: 1 };
export const WindowMetrics = createContext(DEFAULT_WINDOW_METRICS);
export function useWindowEdges() {
  return useContext(WindowEdges);
}
export function useWindowMetrics() {
  return useContext(WindowMetrics) ?? DEFAULT_WINDOW_METRICS;
}

// Whenever the status bar leaves the top edge, insets.top is 0 and a side inset
// holds the camera: the iPhone Duo's vertical-bar poses (closed outer display
// or unfolded landscape) and, by the same rule, any notched iPhone turned to
// landscape. Give floating top chrome 8pt of extra breathing room there (12pt
// from the bezel instead of 4pt) so pills, glows and Back do not scrape the
// top edge or crowd titles. Portrait iPhones keep their top inset and get 0.
export function sideBarTopOffset(
  insets: { top: number; left: number; right: number },
  windowEdges?: { top: number; left: number; right: number } | null,
): number {
  const top = windowEdges ? Math.max(insets.top, windowEdges.top) : insets.top;
  const side = Math.max(insets.left, insets.right, windowEdges?.left ?? 0, windowEdges?.right ?? 0);
  return top === 0 && side > 0 ? 8 : 0;
}
// A scene can be smaller than its window. Drawers need the viewport;
// centred columns need the width remaining after both safe edges.
export const ReadingFrame = createContext<{ width: number; height: number; contentWidth: number; windowY?: number } | null>(null);
/**
 * Set for a tab page while a fold or hinge divides it into two usable halves
 * (record 15492): the first half's width inside the safe
 * edges, and the hinge's own width. Null on every other phone, pose and page.
 */
export type Halves = { leading: number; gap: number };
export const TabHalves = createContext<Halves | null>(null);
export function useReadingFrame() {
  return useContext(ReadingFrame);
}

// React Native and UIKit can deliver a window change and its new regions
// in either order. Never apply an old frame to another size.
export function activeRegions(regions: Regions | null, width: number, height: number) {
  if (!regions || Math.abs(regions.width - width) > 1 || Math.abs(regions.height - height) > 1) return null;
  return regions;
}

export function useReadingRegions(width: number, height: number) {
  return activeRegions(useContext(ReadingRegions), width, height);
}

/** The shortest side of an open foldable, in dp. A phone or a narrow cover is under it. */
export const OPEN_FOLDABLE_MIN_SIDE = 600;

// #15462: an open Android foldable uses
// the iPhone Duo's layouts, with its controls on the right edge. The cover, a
// split-screen half and a tabletop pose (a fold across the window) keep the
// bottom bar. Until the sensor answers for this window size, or without one,
// the window itself decides and no fold is assumed.
export function androidRegions(sensed: Regions | null, width: number, height: number): Regions {
  const current = activeRegions(sensed, width, height);
  const divisions = current?.divisions ?? [];
  const across = divisions.some(fold => fold.width >= fold.height);
  return { width, height, divisions, occlusions: current?.occlusions ?? [],
    verticalEdge: Math.min(width, height) >= OPEN_FOLDABLE_MIN_SIDE && !across ? 2 : 0 };
}

/** Whether the four tabs stand at a side of this window instead of below it. */
export function useSideTabs() {
  const { width, height } = useWindowMetrics();
  return Boolean(useReadingRegions(width, height)?.verticalEdge);
}

// Transparent modals occupy the whole window, even if their presenting
// screen is in a pane. Follow the tapped control when both sides fit.
export function overlayEdges(window: { width: number; height: number }, edges: { top: number; bottom: number; left?: number; right?: number },
  regions: Regions | null, anchor?: Rect | null) {
  const safe = protectedEdges({ left: 0, right: 0, ...edges }, regions);
  const division = regions?.divisions[0];
  if (!division) return safe;
  if (anchor && division.height > division.width) {
    const end = division.x + division.width;
    if (anchor.x + anchor.width / 2 < division.x && division.x - safe.left >= 280) {
      return { ...safe, right: window.width - division.x };
    }
    if (anchor.x + anchor.width / 2 >= end && window.width - safe.right - end >= 280) {
      return { ...safe, left: end };
    }
  }
  return singlePane({ ...window, ...safe, fontScale: 1, division });
}

// A bottom sheet's stage. The sheet stays 90% of the whole window, as before
// the Duo layouts, on an ordinary iPhone in portrait: the top reserve applies
// only when a division, a cutout below the top inset or a side inset needs
// it (#14617).
export function sheetStageEdges(window: { width: number; height: number },
  edges: { top: number; bottom: number; left?: number; right?: number }, regions: Regions | null) {
  const safe = overlayEdges(window, edges, regions);
  const reserve = Boolean(regions?.divisions.length) || safe.top > edges.top || safe.left > 0 || safe.right > 0;
  return reserve ? safe : { ...safe, top: 0 };
}

// Add clearance only at the nearest edge of a camera cutout and never
// double-count an inset that already protects it.
export function protectedEdges(edges: {top: number; bottom: number; left: number; right: number}, regions: Regions | null) {
  if (!regions?.occlusions.length) return edges;
  const safe = { ...edges };
  for (const box of regions.occlusions) {
    const x2 = box.x + box.width;
    const y2 = box.y + box.height;
    if (x2 <= safe.left || y2 <= safe.top || box.x >= regions.width - safe.right || box.y >= regions.height - safe.bottom) continue;
    const costs = { top: y2, left: x2, right: regions.width - box.x, bottom: regions.height - box.y };
    const sides: (keyof typeof safe)[] = ['top', 'left', 'right', 'bottom'];
    const nearest = sides.reduce((a,b) => costs[b] - safe[b] < costs[a] - safe[a] ? b : a);
    safe[nearest] = Math.max(safe[nearest], costs[nearest]);
  }
  return safe;
}

import { createContext, useContext } from 'react';
import type { KeyboardMetrics } from 'react-native';
import { minimumTouchTarget as target, spacing } from '../theme/tokens';
import { TabHalves, useReadingFrame } from './readingRegions';
import type { Rect } from './readingSpace';

export const SideTools = createContext(false);
export const ToolLane = createContext<Edge | null>(null);

// Use the live route's own usable width, including when a fold moves
// without a change in window dimensions. The adjacent rail is the only
// placement that consumes additional content space.
export const adjacentToolWidth = target + spacing.sm;
export function usePageWidth(windowWidth: number) {
  const frame = useReadingFrame();
  const lane = useContext(ToolLane);
  const halves = usePageHalves();
  // Nothing crosses the fold, so a page in two halves is as wide as one.
  if (halves) return Math.max(0, Math.min(halves.left, halves.right));
  return Math.max(0, (frame?.contentWidth ?? windowWidth) - (lane ? adjacentToolWidth : 0));
}

/** The room on each side of a fold or hinge that divides this tab page, beside its controls; null on any other page. */
export function usePageHalves() {
  const halves = useContext(TabHalves);
  const frame = useReadingFrame();
  const lane = useContext(ToolLane);
  if (!halves || !frame) return null;
  const tools = (side: Edge) => (lane === side ? adjacentToolWidth : 0);
  return {
    left: halves.leading - tools('left'),
    gap: halves.gap,
    right: frame.contentWidth - halves.leading - halves.gap - tools('right'),
  };
}

/** The column an open Android foldable keeps for its controls: one full target and 12 each side. */
export const ANDROID_RAIL_WIDTH = target + 2 * spacing.md;

export type Edge = 'left' | 'right';
type Insets = { top: number; left: number; right: number; bottom: number };

// A panel change can deliver a zero frame after the keyboard hid. That
// is not a keyboard covering the entire screen.
export function toolKeyboardTop(frame?: Pick<KeyboardMetrics, 'height' | 'screenY'>) {
  return frame && frame.height > 0 && frame.screenY > 0 ? frame.screenY : Infinity;
}

export const SIDE_TABS_TOP = 236;
export const SIDE_TABS_BOTTOM = 24;

/** Where a side column may start, under the clock and battery; closer only where it needs the room. */
export function sideColumnTop(end: number, needed: number, insetTop: number, obstacles: readonly Rect[], windowY = 0) {
  const below = (clearance: number) => Math.max(insetTop, 2 * target + clearance, ...obstacles.map(box => box.y + box.height - windowY));
  return end - below(spacing.xl) < needed ? below(spacing.md) : below(spacing.xl);
}

/** The camera cutouts on the edge the controls use. */
export function edgeObstacles(side: Edge, insets: { left: number; right: number }, width: number, occlusions: readonly Rect[] = []) {
  return occlusions.filter(box => side === 'left' ? box.x < insets.left : box.x + box.width > width - insets.right);
}

// The Duo's four-tab capsule starts 236pt from the bottom on both panels.
// Keep a 12pt gap above it. Occlusion frames already include interaction
// margins; on the inner display only the clock and status icons precede us.
// The closed phone on its side is 466pt tall: + and one more control still
// stand in the column there, so the page's tools fold into that one instead of
// taking a second column. Only a keyboard or a
// tabletop fold leaves too little for even those two.
export function sideToolFrame(side: Edge, insets: Insets, height: number, keyboardScreenY: number,
  obstacles: readonly Rect[], hasStrip: boolean, hasPlus: boolean, windowY = 0) {
  // Keyboard and camera frames are window-relative. The tab host may
  // start below a horizontal fold even without a window resize.
  const keyboardTop = keyboardScreenY - windowY;
  const gap = spacing.sm;
  const inset = Math.max(insets[side], target);
  const center = Math.min(spacing.xl, inset - target);
  const end = Math.min(height - SIDE_TABS_TOP - spacing.md, keyboardTop - gap);
  const needed = hasStrip && hasPlus ? 2 * target + spacing.xs : target;
  const top = sideColumnTop(end, needed, insets.top, obstacles, windowY);
  const adjacent = end - top < needed;
  const limit = Math.min(height - insets.bottom, keyboardTop) - gap;
  const start = Math.max(insets.top + gap, Math.min(2 * target, limit - needed));
  const room = adjacent ? limit - start : end - top;
  // Show whole controls at rest. A longer list still scrolls in the same
  // space; + sits outside that scroller, above it, so the filters
  // meet the native tabs with nothing between them.
  const stride = target + spacing.xs;
  const rows = Math.floor((room + spacing.xs) / stride);
  const shown = Math.max(needed, rows * stride - spacing.xs);
  return {
    adjacent,
    folded: hasStrip && !adjacent && room < needed + stride,
    position: { [side]: adjacent ? inset + gap : center, top: adjacent ? start : end - shown,
      height: shown, width: target },
  };
}

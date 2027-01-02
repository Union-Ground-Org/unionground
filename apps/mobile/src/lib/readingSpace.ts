// Work in the current scene's coordinates. An unfolded display with no
// division must not acquire a permanent gutter in the middle.
export type Rect = { x: number; y: number; width: number; height: number };
export const WIDE_READABLE_MAX_WIDTH = 680;
export type ReadingSpace = {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontScale: number;
  division?: Rect | null;
};

export function readingPanes(space: ReadingSpace) {
  const { width, height, left, right, top, bottom, fontScale, division } = space;
  if (![width, height, left, right, top, bottom, fontScale].every(Number.isFinite)
    || Math.min(left, right, top, bottom) < 0 || fontScale <= 0 || fontScale >= 1.4) return null;
  const usable = width - left - right;
  if (height - top - bottom < 480) return null;
  // Both panes must remain usable at the reader's current text size.
  const minimum = Math.ceil(360 * Math.max(1, fontScale));
  if (usable < 2 * minimum) return null;
  if (division) {
    if (division.height <= division.width || division.width < 0
      || division.x - left < minimum || width - right - division.x - division.width < minimum
      || ![division.x, division.y, division.width, division.height].every(Number.isFinite)) return null;
    return { leading: division.x - left, gap: division.width, trailing: width - right - division.x - division.width };
  }
  // On an unfolded flat screen, give the detail reading pane ~60% while keeping
  // the list sidebar at or above the 360pt minimum (360 / 537 on 951pt Duo).
  const leading = Math.max(minimum, Math.min(368, Math.floor(usable * 0.4)));
  return { leading, gap: 0, trailing: usable - leading };
}

// With a horizontal fold prefer the top half: the keyboard can fill the
// lower half. With a vertical fold, keep the roomier reading surface.
export function singlePane(space: ReadingSpace) {
  const { division: fold, width, height, left, right, top, bottom } = space;
  if (!fold) return { left, right, top, bottom };
  if (fold.width >= fold.height) {
    const below = fold.y + fold.height;
    return fold.y - top >= 200 || fold.y - top >= height - bottom - below
      ? { left, right, top, bottom: Math.max(bottom, height - fold.y) }
      : { left, right, top: Math.max(top, below), bottom };
  }
  const after = fold.x + fold.width;
  // Equal halves can differ by a rounding error; they go to the trailing side.
  return fold.x - left - 1 > width - right - after
    ? { left, right: Math.max(right, width - fold.x), top, bottom }
    : { left: Math.max(left, after), right, top, bottom };
}

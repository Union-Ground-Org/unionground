// Geometry for the Home sheet over its drawer: the render sample, the
// sheet's corner radius and the widget rail insets. Pure functions, so tests
// can assert them at any progress without React Native.
// UX-UNIONGROUND-PHONE-HOME-RIGHT-EDGE-
// SWIPE-OPENS-WORK-NOT-COMPASS-20261211: Home has one drawer, All features on
// the left; its right edge opens Compass, as every other screen's does.

export type OpenDrawer = 'features' | null;

// One immutable render sample supplies every visible part of a drawer frame.
// Animated.Value is only a clock; it must not also drive native view props.
export function drawerFrame(offset: number, width: number, maxRadius: number) {
  const x = width > 0 && Number.isFinite(offset) ? Math.max(0, Math.min(width, offset)) : 0;
  const reveal = width > 0 ? x / width : 0;
  const side: OpenDrawer = x > 0 ? 'features' : null;
  return { x, side, reveal, radius: revealedRadius(reveal, maxRadius) };
}

export function interactiveDrawer(visible: OpenDrawer, settled: OpenDrawer, moving: boolean): OpenDrawer {
  return !moving && visible === settled ? settled : null;
}

// The side card: the sheet's
// corner is the screen's own corner, at full size from the first pixel of a
// reveal. While the sheet is at rest it is square, under the display's own
// rounded corners. The sheet's clip and its shadow host read this in one
// render, so the two corners never diverge during a drag.
export function revealedRadius(progress: number, maxRadius: number): number {
  return Number.isFinite(progress) && progress > 0 ? maxRadius : 0;
}

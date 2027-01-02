import { useCallback, useRef } from 'react';

export const DRAWER_SNAP_MS = 360;
export const DRAWER_SNAP_DEADLINE_MS = DRAWER_SNAP_MS + 150;
export const DRAWER_DRAG_IDLE_MS = 2000;
// Record 12805 (motion-ios-011, -013, -025): the Home drawers open and close on
// one spring. The old 360 ms curve, bezier(0.32, 0.72, 0, 1), put about two
// thirds of the travel in its first frames, so on a phone the drawer read as
// appearing in one frame after a pause. This spring starts from rest, so its
// first frames visibly move. It is critically damped and clamped (no bounce),
// is 90% of the way at about 195 ms, and settles by about 620 ms.
export const DRAWER_SPRING = {
  stiffness: 400,
  damping: 40,
  mass: 1,
  overshootClamping: true,
  restDisplacementThreshold: 0.5,
  restSpeedThreshold: 0.5,
};
// A spring that has not reported its end by now lands where it was going.
export const DRAWER_SPRING_DEADLINE_MS = 800;

/**
 * Where a side drawer goes when the finger lifts. `amount` is how far it is
 * out (0 to 1); `opening` is the finger's speed toward open, in points per
 * second. A flick decides by its direction. Otherwise a quarter of the way is
 * enough to finish what the person began, opening or closing.
 */
export function sideDrawerTarget(amount: number, opening: number, wasOpen: boolean): 0 | 1 {
  if (Math.abs(opening) >= 250) return opening > 0 ? 1 : 0;
  return amount >= (wasOpen ? 3 / 4 : 1 / 4) ? 1 : 0;
}

// A drawer is either dragging or snapping. Its next transition replaces
// the previous deadline, and the owner clears it when leaving the screen.
export function useDrawerRecoveryTimer() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearRecovery = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const recoverAfter = useCallback((delay: number, recover: () => void) => {
    clearRecovery();
    timer.current = setTimeout(() => {
      timer.current = null;
      recover();
    }, delay);
  }, [clearRecovery]);
  return { clearRecovery, recoverAfter };
}

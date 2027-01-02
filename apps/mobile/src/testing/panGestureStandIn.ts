import type { ReactNode } from 'react';

// Stands in for react-native-gesture-handler's Pan where a test drives a drag
// by hand: it keeps what the app configured and the handlers it gave, and
// says whether a finger that lands and moves so would start the drag.

type PanEvent = { translationX: number; velocityX: number };
type Band = { right?: number; width?: number; bottom?: number };

export type StandInPan = {
  on: boolean;
  band: Band | null;
  claim: number | readonly [number, number];
  giveUp: readonly [number, number] | null;
  start: () => void;
  update: (event: PanEvent) => void;
  end: (event: PanEvent, success: boolean) => void;
  finalize: (event: PanEvent, success: boolean) => void;
};

export const pans: { made: StandInPan[] } = { made: [] };

function pan() {
  const state: StandInPan = { on: true, band: null, claim: 0, giveUp: null, start: () => undefined, update: () => undefined, end: () => undefined, finalize: () => undefined };
  pans.made.push(state);
  const chain = {
    runOnJS: () => chain,
    enabled: (on: boolean) => { state.on = on; return chain; },
    hitSlop: (band: Band) => { state.band = band; return chain; },
    activeOffsetX: (claim: StandInPan['claim']) => { state.claim = claim; return chain; },
    failOffsetY: (range: readonly [number, number]) => { state.giveUp = range; return chain; },
    onStart: (handler: StandInPan['start']) => { state.start = handler; return chain; },
    onUpdate: (handler: StandInPan['update']) => { state.update = handler; return chain; },
    onEnd: (handler: StandInPan['end']) => { state.end = handler; return chain; },
    onFinalize: (handler: StandInPan['finalize']) => { state.finalize = handler; return chain; },
  };
  return chain;
}

// PressableScale's touch gesture, which no test here fires. This file imports
// no other stand-in: a mock of react-native that is still loading would wait
// for it, and it for the mock.
function manual() {
  const chain = {
    enabled: () => chain, shouldCancelWhenOutside: () => chain, onTouchesDown: () => chain, onTouchesUp: () => chain,
    onTouchesCancelled: () => chain, onFinalize: () => chain,
  };
  return chain;
}

export const Gesture = { Manual: manual, Pan: pan };
export const GestureDetector = ({ children }: { children?: ReactNode }) => children;

const last = (kind: (each: StandInPan) => boolean): StandInPan => {
  const found = pans.made.filter(kind).at(-1);
  if (!found) throw new Error('No such pan was made');
  return found;
};
/** The newest pan that listens at the right edge. */
export const edgePan = () => last((each) => typeof each.claim === 'number' && each.claim < 0);
/** The newest pan on the open panel. */
export const panelPan = () => last((each) => typeof each.claim !== 'number');

/** Whether a finger landing at x, y in a window and moving by dx, dy starts this pan. */
export function startsPan(each: StandInPan, window: { width: number; height: number }, at: { x: number; y: number }, by: { dx: number; dy: number }): boolean {
  if (!each.on) return false;
  if (each.band && at.x < window.width - (each.band.width ?? 0)) return false;
  if (each.band && at.y >= window.height + (each.band.bottom ?? 0)) return false;
  if (each.giveUp && (by.dy < each.giveUp[0] || by.dy > each.giveUp[1])) return false;
  if (typeof each.claim !== 'number') return by.dx <= each.claim[0] || by.dx >= each.claim[1];
  return by.dx <= each.claim;
}

/** One whole drag: the finger moves by dx and lifts at a speed in points per second. */
export function dragPan(each: StandInPan, dx: number, velocityX: number): void {
  each.start();
  each.update({ translationX: dx, velocityX });
  each.end({ translationX: dx, velocityX }, true);
  each.finalize({ translationX: dx, velocityX }, true);
}

/** The system takes the drag away: the library reports an end without success first, then finalizes. */
export function cancelPan(each: StandInPan, dx: number, velocityX: number): void {
  each.end({ translationX: dx, velocityX }, false);
  each.finalize({ translationX: dx, velocityX }, false);
}

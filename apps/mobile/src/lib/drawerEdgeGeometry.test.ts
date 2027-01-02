import { describe, expect, it } from 'vitest';

import { drawerFrame, revealedRadius, interactiveDrawer, type OpenDrawer } from './drawerEdgeGeometry';

const SETTLED_SIDES: OpenDrawer[] = ['features'];
const VISIBLE_SIDES: OpenDrawer[] = ['features', null];


describe('atomic drawer render samples', () => {
  it('keeps translation, active side, opacity and the corner radius coherent through reversals', () => {
    for (const x of [300, 150, 1, 0.1, 0, 0.1, 1, 150, 300]) {
      const frame = drawerFrame(x, 300, 44);
      expect(frame.x).toBe(x);
      expect(frame.reveal).toBe(x / 300);
      // The screen's own corner from the first pixel.
      expect(frame.radius).toBe(x === 0 ? 0 : 44);
      expect(frame.side).toBe(x > 0 ? 'features' : null);
    }
    expect(drawerFrame(150, 300, 44).radius).toBe(44);
    expect(drawerFrame(50, 0, 44)).toMatchObject({ x: 0, radius: 0, side: null });
  });

  // Home's right edge opens Compass, so the sheet
  // never travels left to reveal a second drawer.
  it('never moves the sheet left of rest', () => {
    for (const x of [-0.1, -1, -150, -300, -900]) {
      expect(drawerFrame(x, 300, 44)).toMatchObject({ x: 0, reveal: 0, radius: 0, side: null });
    }
    expect(drawerFrame(900, 300, 44)).toMatchObject({ x: 300, reveal: 1, side: 'features' });
  });

  it('never gives an invisible or moving drawer input or accessibility ownership', () => {
    for (const settled of SETTLED_SIDES) {
      for (const visible of VISIBLE_SIDES) {
        expect(interactiveDrawer(visible, settled, true)).toBeNull();
        expect(interactiveDrawer(visible, settled, false)).toBe(visible === settled ? settled : null);
      }
    }
    expect(interactiveDrawer(null, null, false)).toBeNull();
  });
});

describe('revealedRadius', () => {
  it('is square at rest and the full corner from the first pixel of a reveal', () => {
    expect(revealedRadius(0, 55)).toBe(0);
    expect(revealedRadius(0.001, 55)).toBe(55);
    expect(revealedRadius(0.5, 55)).toBe(55);
    expect(revealedRadius(1, 55)).toBe(55);
    expect(revealedRadius(1.4, 55)).toBe(55);
    expect(revealedRadius(-0.2, 55)).toBe(0);
    expect(revealedRadius(Number.NaN, 55)).toBe(0);
    expect(revealedRadius(Number.POSITIVE_INFINITY, 55)).toBe(0);
  });
});

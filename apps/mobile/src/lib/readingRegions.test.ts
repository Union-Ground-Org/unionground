import { expect, it } from 'vitest';
import { activeRegions, overlayEdges, protectedEdges, sheetStageEdges, sideBarTopOffset } from './readingRegions';
import { readingPanes, singlePane } from './readingSpace';

const frame = { width: 951, height: 669, divisions: [], occlusions: [] };
const edges = { top: 0, bottom: 20, left: 0, right: 56 };
const space = { ...frame, ...edges, fontScale: 1 };
it('tracks changes at the same size, ignoring a stale resize meeting', () => {
  const bent = { ...frame, divisions: [{ x: 450, width: 50, y: 0, height: 669 }] };
  expect(activeRegions(bent, 466, 678)).toBeNull();
  expect(activeRegions(bent, 669, 951)).toBeNull();
  for (const regions of [frame, bent, frame]) {
    const current = activeRegions(regions, space.width, space.height);
    expect(readingPanes({ ...space, division: current?.divisions[0] })?.gap).toBe(regions === bent ? 50 : 0);
  }
});
it('ignores a camera inside the system inset and protects one which extends beyond it', () => {
  const cutout = (x: number) => ({ x, y: 37, width: 36, height: 36 });
  expect(protectedEdges(edges, { ...frame, occlusions: [cutout(905)] })).toEqual(edges);
  expect(protectedEdges(edges, { ...frame, occlusions: [cutout(883)] })).toEqual({ ...edges, right: 68 });
  expect(protectedEdges(edges, { ...frame, occlusions: [cutout(8)] })).toEqual({ ...edges, left: 44 });
});
it('uses the upper surface above a keyboard and never imposes a gap on an open display', () => {
  const division = { x: 0, y: 300, width: 951, height: 70 };
  expect(singlePane({ ...space, division })).toEqual({ ...edges, bottom: 369 });
  expect(singlePane(space)).toEqual(edges);
});
it('keeps a floating control with its anchor, protecting the outer camera and the inner fold', () => {
  const bent = { ...frame, divisions: [{ x: 450, width: 50, y: 0, height: 669 }],
    occlusions: [{ x: 0, y: 20, width: 38, height: 38 }] };
  const anchor = { x: 320, y: 90, width: 100, height: 50 };
  expect(overlayEdges(frame, edges, bent, anchor)).toEqual({ ...edges, left: 38, right: 501 });
  expect(overlayEdges(frame, edges, bent, { ...anchor, x: 620 })).toEqual({ ...edges, left: 500 });
  expect(overlayEdges(frame, edges, frame, anchor)).toEqual(edges);
});

it('keeps a single reader on one side if large text prevents two panes', () => {
  const book = { ...space, fontScale: 2, division: { x: 433, width: 20, y: 0, height: 669 } };
  expect(readingPanes(book)).toBeNull();
  expect(singlePane(book)).toEqual({ ...edges, left: 453 });
});

// #14617: an ordinary iPhone in portrait keeps the sheet at 90% of
// the whole window (0.9 × 844 ≈ 760 pt), as before the Duo layouts.
it('reserves the top of a sheet only for a fold, a cutout below the inset or a side inset', () => {
  const portrait = { width: 390, height: 844 };
  const edges = { top: 59, bottom: 34, left: 0, right: 0 };
  const none = { ...portrait, divisions: [], occlusions: [] };
  expect(sheetStageEdges(portrait, edges, null)).toEqual({ ...edges, top: 0 });
  // The Dynamic Island sits inside the top inset, so it needs no reserve either.
  expect(sheetStageEdges(portrait, edges, { ...none, occlusions: [{ x: 126, y: 11, width: 138, height: 37 }] }))
    .toEqual({ ...edges, top: 0 });
  const landscape = { width: 844, height: 390 };
  const sides = { top: 0, bottom: 21, left: 59, right: 59 };
  expect(sheetStageEdges(landscape, sides, null)).toEqual(sides);
  const camera = { ...none, occlusions: [{ x: 160, y: 0, width: 70, height: 80 }] };
  expect(sheetStageEdges(portrait, edges, camera).top).toBe(80);
  const fold = { ...none, divisions: [{ x: 0, y: 410, width: 390, height: 24 }] };
  expect(sheetStageEdges(portrait, edges, fold)).toEqual(overlayEdges(portrait, edges, fold));
  expect(sheetStageEdges(portrait, edges, fold).top).toBeGreaterThan(0);
});

it('adds top bezel breathing room whenever the status bar leaves the top edge (Duo side-bar poses and any iPhone in landscape)', () => {
  expect(sideBarTopOffset({ top: 0, left: 0, right: 54 })).toBe(8);
  expect(sideBarTopOffset({ top: 0, left: 54, right: 0 })).toBe(8);
  expect(sideBarTopOffset({ top: 0, left: 0, right: 0 }, { top: 0, left: 54, right: 0 })).toBe(8);
  expect(sideBarTopOffset({ top: 59, left: 0, right: 0 })).toBe(0);
  expect(sideBarTopOffset({ top: 0, left: 0, right: 0 })).toBe(0);
  // An ordinary notched iPhone in landscape: no status bar on top, camera on a side.
  expect(sideBarTopOffset({ top: 0, left: 59, right: 59 })).toBe(8);
});

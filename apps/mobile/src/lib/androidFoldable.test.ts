import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

import { androidRegions, overlayEdges, type Regions } from './readingRegions';
import { readingPanes, singlePane } from './readingSpace';

// Record 15462: an open Android foldable
// uses the iPhone Duo's layouts. Sizes: Pixel 9 Pro Fold (443 cover, 852 x 883
// open) and a two-screen phone spanned across its hinge (1114 x 720).
const sensed = (width: number, height: number, ...divisions: Regions['divisions']): Regions => ({ width, height, divisions, occlusions: [] });

describe('androidRegions', () => {
  it('puts the tabs at the right edge of an open foldable and below a phone, a cover and a split-screen half', () => {
    expect(androidRegions(sensed(852, 883), 852, 883).verticalEdge).toBe(2);
    expect(androidRegions(sensed(1114, 720, { x: 540, y: 0, width: 34, height: 720 }), 1114, 720).verticalEdge).toBe(2);
    for (const [width, height] of [[412, 915], [443, 971], [426, 883], [852, 440]] as const) {
      expect(androidRegions(null, width, height).verticalEdge).toBe(0);
    }
  });

  it('keeps the tabs below in a tabletop pose and leaves the upper half to the page', () => {
    const fold = { x: 0, y: 441, width: 852, height: 0 };
    const regions = androidRegions(sensed(852, 883, fold), 852, 883);
    expect(regions.verticalEdge).toBe(0);
    expect(singlePane({ width: 852, height: 883, left: 0, right: 0, top: 24, bottom: 24, fontScale: 1, division: regions.divisions[0] }).bottom).toBe(442);
  });

  it('never places an old fold in a new window and assumes none until the sensor answers', () => {
    const open = sensed(852, 883, { x: 426, y: 0, width: 0, height: 883 });
    expect(androidRegions(open, 443, 971).divisions).toEqual([]);
    expect(androidRegions(null, 852, 883)).toMatchObject({ divisions: [], verticalEdge: 2 });
  });

  it('gives a flat display no gap, a half-open fold no crossing and a hinge its own width', () => {
    const space = { width: 852, height: 883, left: 0, right: 0, top: 24, bottom: 24, fontScale: 1 };
    expect(readingPanes(space)).toEqual({ leading: 360, gap: 0, trailing: 492 });
    expect(readingPanes({ ...space, division: { x: 426, y: 0, width: 0, height: 883 } })).toEqual({ leading: 426, gap: 0, trailing: 426 });
    expect(readingPanes({ ...space, width: 1114, height: 720, division: { x: 540, y: 0, width: 34, height: 720 } }))
      .toEqual({ leading: 540, gap: 34, trailing: 540 });
  });

  it('keeps a menu on the side of the hinge it was opened from', () => {
    const hinge = sensed(1114, 720, { x: 540, y: 0, width: 34, height: 720 });
    const edges = { top: 24, bottom: 24, left: 0, right: 0 };
    expect(overlayEdges(hinge, edges, hinge, { x: 1000, y: 24, width: 48, height: 48 })).toMatchObject({ left: 574, right: 0 });
    expect(overlayEdges(hinge, edges, hinge, { x: 20, y: 24, width: 48, height: 48 })).toMatchObject({ left: 0, right: 574 });
  });
});

describe('with-android-fold-config-changes', () => {
  const { keepThroughFold } = createRequire(import.meta.url)('../../plugins/with-android-fold-config-changes.js') as {
    keepThroughFold: (manifest: object) => unknown;
  };
  it('keeps the activity, and so an unsent draft, when the two screens differ in density', () => {
    const activity = { $: { 'android:name': '.MainActivity', 'android:configChanges': 'keyboard|screenSize' } };
    const manifest = { manifest: { application: [{ $: { 'android:name': '.MainApplication' }, activity: [activity] }] } };
    keepThroughFold(manifest);
    keepThroughFold(manifest);
    expect(activity.$['android:configChanges']).toBe('keyboard|screenSize|smallestScreenSize|screenLayout|orientation|density|fontScale');
  });
});

it('keeps a page with no list in the half beside the tabs when the halves are equal', () => {
  // The fold and the window arrive as separately rounded numbers.
  const division = { x: 425.8462, y: 0, width: 0, height: 883 };
  expect(singlePane({ width: 851.6923, height: 883, left: 0, right: 0, top: 24, bottom: 24, fontScale: 1, division }))
    .toMatchObject({ left: 425.8462, right: 0 });
});

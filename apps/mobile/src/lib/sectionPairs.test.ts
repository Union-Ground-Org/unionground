import { describe, expect, it } from 'vitest';

import { sectionPairColumns, type SectionPairSpace } from './sectionPairs';

// Sections beside the selection only when
// both sides are useful and fit at the current text size.
const duoOpen: SectionPairSpace = { available: 951 - 2 * 47, height: 820, fontScale: 1, padding: 16, gap: 16 };

describe('sectionPairColumns', () => {
  it('pairs on an unfolded wide iPhone, the list at most 300pt and the content at least 360pt', () => {
    const pair = sectionPairColumns(duoOpen)!;
    expect(pair).not.toBeNull();
    expect(pair.list).toBeGreaterThanOrEqual(220);
    expect(pair.list).toBeLessThanOrEqual(300);
    expect(pair.content).toBeGreaterThanOrEqual(360);
    expect(pair.list + pair.content + 16).toBe(duoOpen.available - 32);
  });

  it('keeps one column on an ordinary phone, a narrow detail pane and a short landscape phone', () => {
    expect(sectionPairColumns({ ...duoOpen, available: 430 })).toBeNull();
    expect(sectionPairColumns({ ...duoOpen, available: 537 })).toBeNull();
    expect(sectionPairColumns({ ...duoOpen, available: 932, height: 430 })).toBeNull();
  });

  it('pairs beside the side column of an open Pixel fold, by the same measure (#15462)', () => {
    const pair = sectionPairColumns({ ...duoOpen, available: 852 - 72, height: 883 })!;
    expect(pair.list).toBeGreaterThanOrEqual(220);
    expect(pair.content).toBeGreaterThanOrEqual(360);
  });

  it('keeps one column on either side of a fold the width did not place, and at large text sizes', () => {
    expect(sectionPairColumns({ ...duoOpen, unaccountedDivision: true })).toBeNull();
    expect(sectionPairColumns({ ...duoOpen, fontScale: 1.4 })).toBeNull();
    // At 135% both minimums grow; 857pt still holds 297 + 486.
    const large = sectionPairColumns({ ...duoOpen, fontScale: 1.35 })!;
    expect(large.list).toBeGreaterThanOrEqual(Math.ceil(220 * 1.35));
    expect(large.content).toBeGreaterThanOrEqual(Math.ceil(360 * 1.35));
  });

  it('refuses unmeasured or invalid space', () => {
    expect(sectionPairColumns({ ...duoOpen, available: Number.NaN })).toBeNull();
    expect(sectionPairColumns({ ...duoOpen, fontScale: 0 })).toBeNull();
  });
});

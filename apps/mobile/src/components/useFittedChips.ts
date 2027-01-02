import { useState } from 'react';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';

import { useTextScale } from '../lib/textScale';
import { fittedChipGrid } from '../lib/wordFit';

// UX-UNIONGROUND-PHONE-PULSE-FILTER-CHIP-SPLITS-CHAPTER-20261223 (#15614): a
// row of filter chips that keeps its words whole at every text size. Three to
// a row go to two where larger text would break a word between letters
// ("Chapte / r"); a word still too wide then sets one smaller size for the
// whole set (src/lib/wordFit.ts). `even` is the set's even grid
// (evenChipColumns); a set without one keeps its free wrap and fits its words
// to a chip as wide as the row. `padding` is a chip's own
// on each side, its edge included.
export function useFittedChips(labels: readonly string[], even: number | null, { gap, padding, fontSize, lineHeight }: {
  gap: number; padding: number; fontSize: number; lineHeight?: number;
}) {
  const fontScale = useTextScale();
  const [rowWidth, setRowWidth] = useState(0);
  const { columns, multiplier } = fittedChipGrid(labels, even ?? 1, { rowWidth, gap, padding, fontSize, fontScale });
  const cell: ViewStyle | null = even === null ? null : { flexGrow: 1, width: columns === 2 ? '48%' : '31%' };
  return {
    onLayout: (event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width),
    cell,
    /** False while the set draws at its own fitted size. */
    allowFontScaling: multiplier === null,
    fitted: multiplier === null ? null : { fontSize: fontSize * multiplier, ...(lineHeight === undefined ? {} : { lineHeight: lineHeight * multiplier }) },
  };
}

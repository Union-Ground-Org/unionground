// BUG-UNIONGROUND-NATIVE-CROWDED-CHOICE-ROWS-20261222 (#15403):
// a row of three or more single-choice filters (Later, Email intake,
// Workplace issues) split its labels a letter at a time on the iPhone Duo's
// cover display, because four equal shares of a narrow pane leave less room
// than one word. The row keeps one line when every label's longest word fits
// its share, and otherwise lays the choices out two to a line (an even count)
// or one to a line.
import { longestWordLength } from './homeSummaryLayout';
import { WORD_FIT_GLYPH_EM } from './wordFit';

export type ChoiceGridMetrics = Readonly<{
  /** The label's unscaled font size. */
  fontSize: number;
  /** The button's padding on each side of its label. */
  paddingHorizontal: number;
  /** The space between the check of a selected choice and its label. */
  checkGap: number;
  /** The space each cell keeps on each side, half the gap between cells. */
  cellInset: number;
}>;

// The narrowest a choice can be without breaking a word: its longest word,
// one more glyph for the check a selected choice shows (so selecting another
// choice never rearranges the grid), the check's gap and the padding.
export function choiceMinimumWidth(labels: readonly string[], fontScale: number, metrics: ChoiceGridMetrics): number {
  const glyphs = longestWordLength(labels) + 1;
  const text = glyphs * metrics.fontSize * WORD_FIT_GLYPH_EM.body * Math.max(1, fontScale);
  return Math.ceil(text + metrics.checkGap + 2 * metrics.paddingHorizontal);
}

// How many choices share a line in a grid `width` points wide (the grid's own
// measured width, cell insets included). Before the first measurement every
// choice shares one line, as the row always drew them.
export function choiceGridColumns(labels: readonly string[], width: number, fontScale: number, metrics: ChoiceGridMetrics): number {
  const count = labels.length;
  if (width <= 0) return count;
  const minimum = choiceMinimumWidth(labels, fontScale, metrics);
  const fits = (columns: number) => width / columns - 2 * metrics.cellInset >= minimum;
  if (fits(count)) return count;
  if (count % 2 === 0 && fits(2)) return 2;
  return 1;
}

// How many of three or more actions share a line in a row `width` points wide. `needed` is what the widest word among them
// takes with its own button's padding and edge, as the phone drew it; null until that is known, and the row then stays one
// line, as it always was. Only a word that would break moves the buttons: two to a line, or one where half a line is too
// narrow as well. A tenth of a point is the rounding between two layouts, not a missing letter.
export function actionRowColumns(count: number, width: number, gap: number, needed: number | null): number {
  if (needed === null || width <= 0) return count;
  const fits = (columns: number) => (width - (columns - 1) * gap) / columns + 0.1 >= needed;
  return fits(count) ? count : fits(2) ? 2 : 1;
}

// A cell's share of the line, as a percentage of the grid, so the measured
// width only picks the column count and can never widen the grid itself.
export function choiceGridCellWidth(columns: number): `${number}%` {
  return `${Math.floor((100 / Math.max(1, columns)) * 1e4) / 1e4}%`;
}

import { spacing } from '../theme/tokens';

import { WIDE_READABLE_MAX_WIDTH } from './readingSpace';

// One card of a pair is never narrower than this, scaled with the text size,
// as AdaptiveCards decides.
const PAIRED_CELL_MIN_WIDTH = 320;

/**
 * How far a group of independent cards on a readable page may reach past the
 * readable column on each side, so two of them fit side by side at the
 * current text size. Zero keeps the group in the column: an ordinary iPhone,
 * a folded Duo, or text too large for two cards. Long text, rows and a single
 * form outside the group keep the readable column.
 */
export function pairedCardsReach(availableWidth: number, fontScale: number) {
  if (availableWidth <= WIDE_READABLE_MAX_WIDTH) return 0;
  const readablePadding = Math.max(spacing.lg, Math.floor((availableWidth - WIDE_READABLE_MAX_WIDTH) / 2));
  const cell = Math.floor((availableWidth - 2 * spacing.lg - spacing.lg) / 2);
  if (cell < PAIRED_CELL_MIN_WIDTH * Math.max(1, fontScale)) return 0;
  return readablePadding - spacing.lg;
}

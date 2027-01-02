// On a wide iPhone, and (#15462) on
// an open
// Android foldable, a page with sections or a list keeps that list beside
// the selection, so a person switches topics without going back. It pairs
// only when both sides are useful and fit at the current text size; every
// other case keeps the sections above the content, as before.

/** Width each side must keep at text size 100%. The list is a column of short labels. */
export const SECTION_LIST_MIN_WIDTH = 220;
export const SECTION_LIST_MAX_WIDTH = 300;
export const SECTION_CONTENT_MIN_WIDTH = 360;
/** Below this height (a phone turned to landscape) the page stays one column. */
export const SECTION_PAIR_MIN_HEIGHT = 480;

export type SectionPairSpace = {
  /** Width the page's own content can use, after both safe edges and any fold. */
  available: number;
  height: number;
  fontScale: number;
  /** A fold the width did not already account for. */
  unaccountedDivision?: boolean;
  /** The page's own horizontal padding, on each side. */
  padding: number;
  gap: number;
};

export function sectionPairColumns(space: SectionPairSpace): { list: number; content: number } | null {
  const { available, height, fontScale, unaccountedDivision, padding, gap } = space;
  if (unaccountedDivision) return null;
  if (![available, height, fontScale, padding, gap].every(Number.isFinite) || fontScale <= 0 || fontScale >= 1.4) return null;
  if (height < SECTION_PAIR_MIN_HEIGHT) return null;
  const scale = Math.max(1, fontScale);
  const inner = available - 2 * padding;
  const listMinimum = Math.ceil(SECTION_LIST_MIN_WIDTH * scale);
  const contentMinimum = Math.ceil(SECTION_CONTENT_MIN_WIDTH * scale);
  if (inner - gap < listMinimum + contentMinimum) return null;
  const list = Math.max(listMinimum, Math.min(Math.ceil(SECTION_LIST_MAX_WIDTH * scale), Math.floor(inner * 0.3)));
  const content = inner - gap - list;
  return content >= contentMinimum ? { list, content } : null;
}

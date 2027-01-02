import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from './Text';
import { useWordFit } from './useWordFit';
import { useTextScale } from '../lib/textScale';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// The work row, one shared part (tooling ledger 1494; standards list 2.16: a
// shared part gets its Kit entry before a second screen uses it, here
// WorkRow.kit.tsx). My work draws its rows with it (src/features/MyWorkList.tsx)
// and so do Search's results (SearchResultRow.tsx, record #12812):
// one card with a line between
// rows; each row a 48 pt lead (a 24 pt kind mark, or the screen's own control),
// the title on one line, one grey line, then the row's end (a stage pill, a
// status word, a due date, an arrow). Each screen keeps its own pressable parts
// and its own spoken names; nothing in here is read on its own.

// UX-UNIONGROUND-PHONE-SECTION-TABS-BREAK-WORDS-20261223 (#15602): from this
// text size up, a row that wraps gives its words at least three quarters of
// its width, and an end too wide to stand beside them takes the line below.
// My work has wrapped its rows from the same size since ledger 1494.
export const WORK_ROW_LARGE_TEXT = 1.35;

// A 24 pt mark grows with the text as far as its 48 pt lead leaves an edge
// around it; past that neither the square nor its letter grows (#15602).
const LARGEST_MARK = 40 / 24;
export function useWorkRowMark(fontSize: number, lineHeight: number) {
  const scale = useTextScale();
  const grown = Math.min(Math.max(1, scale), LARGEST_MARK);
  return {
    box: grown === 1 ? null : { width: 24 * grown, height: 24 * grown },
    /** The same growth for a person's initials at the row's end, a round mark as wide as its letters need. */
    initials: grown === 1 ? null : { minWidth: 24 * grown, height: 24 * grown, borderRadius: 12 * grown },
    // Drawn at its own size: a letter capped with maxFontSizeMultiplier keeps its uncapped line on Android.
    letter: { allowFontScaling: false, style: { fontSize: fontSize * grown, lineHeight: lineHeight * grown } },
  };
}

/** The one card that holds a list of work rows. */
export function WorkRowList({ children, testID }: { children: ReactNode; testID?: string }) {
  const theme = useTheme();
  return <View testID={testID} style={[workRowStyles.rows, { backgroundColor: theme.card, borderColor: theme.border }]}>{children}</View>;
}

/** The line above every row but the first. */
export function workRowEdge(first: boolean, line: string) {
  return first ? null : { borderTopColor: line, borderTopWidth: StyleSheet.hairlineWidth };
}

/** A row's 48 pt lead holding its 24 pt kind mark (the kind's first letter). */
export function WorkRowKindMark({ mark }: { mark: string }) {
  const theme = useTheme();
  const { box, letter } = useWorkRowMark(workRowStyles.kindMarkText.fontSize, workRowStyles.kindMarkText.lineHeight);
  return (
    <View style={workRowStyles.lead} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {mark ? (
        <View style={[workRowStyles.kindMark, box, { backgroundColor: theme.muted }]}>
          <Text allowFontScaling={letter.allowFontScaling} style={[workRowStyles.kindMarkText, letter.style, { color: theme.mutedForeground }]}>{mark}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The row's words and its end, laid inside the screen's own body (a Pressable
 * on My work, a View on Search, styled `workRowStyles.rowBody`). A finished row
 * is struck through and grey. `titleLines` has no default on purpose: a
 * default would also replace an explicit undefined, and My work passes
 * undefined at large text sizes so the title and grey line wrap. Search passes
 * 1 until large text. The title, the grey line and the end keep their reading order whether
 * the end stands beside the words or below them (#15602).
 */
export function WorkRowContent({ title, meta, note, done = false, titleLines, end }: {
  title: string;
  meta?: string | null;
  /** A longer line about the row's date, below the grey line; it always wraps. */
  note?: { text: string; color: string } | null;
  done?: boolean;
  /** 1 keeps each line to one line; undefined lets them wrap. */
  titleLines?: number;
  end?: ReactNode;
}) {
  const theme = useTheme();
  const large = useTextScale() >= WORK_ROW_LARGE_TEXT && titleLines === undefined;
  const titleFit = useWordFit(large, title, workRowStyles.rowTitle);
  const metaFit = useWordFit(large, meta, workRowStyles.rowMeta);
  const noteFit = useWordFit(large, note?.text, workRowStyles.rowNote);
  const words = (
    <View style={large ? workRowStyles.rowTextLarge : workRowStyles.rowText}>
      <Text numberOfLines={titleLines} onLayout={titleFit.onLayout} allowFontScaling={titleFit.allowFontScaling}
        style={[workRowStyles.rowTitle, done ? workRowStyles.rowTitleDone : null, { color: done ? theme.mutedForeground : theme.cardForeground }, titleFit.style]}>{title}</Text>
      {meta ? <Text numberOfLines={titleLines} onLayout={metaFit.onLayout} allowFontScaling={metaFit.allowFontScaling}
        style={[workRowStyles.rowMeta, { color: theme.mutedForeground }, metaFit.style]}>{meta}</Text> : null}
      {note ? <Text onLayout={noteFit.onLayout} allowFontScaling={noteFit.allowFontScaling}
        style={[workRowStyles.rowNote, { color: note.color }, noteFit.style]}>{note.text}</Text> : null}
    </View>
  );
  if (large) return <View style={workRowStyles.rowContentLarge}>{words}<View style={workRowStyles.rowEndLarge}>{end}</View></View>;
  return <>{words}<View style={workRowStyles.rowEnd}>{end}</View></>;
}

export const workRowStyles = StyleSheet.create({
  rows: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  lead: { width: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  kindMark: { width: 24, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  kindMarkText: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  rowBody: { flex: 1, minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, paddingRight: spacing.md },
  rowText: { flex: 1, gap: 2 },
  // Large text (#15602): the words keep at least three quarters of the row, so
  // an arrow stays beside them and a stage or a date that needs more goes below.
  rowContentLarge: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, rowGap: spacing.xs },
  rowTextLarge: { width: '75%', flexGrow: 1, gap: 2 },
  rowEndLarge: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  rowTitle: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
  rowTitleDone: { textDecorationLine: 'line-through' },
  rowMeta: { fontSize: 13, lineHeight: 18, ...typeface.control },
  rowNote: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  rowEnd: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 0 },
});

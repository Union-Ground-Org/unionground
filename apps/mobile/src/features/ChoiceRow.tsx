import { Fragment, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';
import { ButtonRow } from '../components/ui';
import { choiceGridColumns, type ChoiceGridMetrics } from '../lib/choiceGrid';
import { useWindowMetrics } from '../lib/readingRegions';
import { grownSize } from '../lib/textScale';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// The shared button's own measures (ui.tsx): its label, its padding and the gap beside its check.
const CHOICE: ChoiceGridMetrics = { fontSize: 16, paddingHorizontal: spacing.xl, checkGap: spacing.sm, cellInset: spacing.xs };
const LINE_HEIGHT = 20;
const CHECK = '✓';
// How near a check may come to the button's edge before it is drawn smaller.
const CHECK_EDGE = spacing.sm;
// The dashed edge of a greyed button, which takes its width from the words.
const HELD_EDGE = 1;

// The check a chosen word needs in place of the button's own, or undefined where the button's own fits beside the word.
// `lane` is what the button's padding leaves, `word` and `check` what the phone drew them at, both at the full text size.
function checkBeside(lane: number, word: number, check: number, full: number): { size: number; marginLeft: number } | undefined {
  // A point more than the word, so rounding never takes its last letter. A word wider than the line keeps the whole line.
  const needed = Math.min(Math.ceil(word) + 1, lane) + CHOICE.checkGap;
  if (needed + check <= lane) return undefined;
  const room = lane + CHOICE.paddingHorizontal - CHECK_EDGE - needed;
  const size = Math.min(full, Math.max(CHOICE.fontSize, (full * room) / check));
  // What the line cannot give comes out of the padding, so the word is laid out as if nothing stood beside it.
  return { size, marginLeft: Math.min(0, lane - needed - (check * size) / full) };
}

// #16618, seen on a Pixel 10a at the largest text: of two choices in one row the chosen "Resuelto" was drawn a third
// smaller than "Activo", because its check took the room. The shared row gives three or more choices a second line for
// that, by the rule used here; two always share one. At ordinary text no word is made smaller, so the row stays.
// The coordinator's New status and the language of a message to a member are the same kind of pair and use it too.
// On an iPhone 14 Pro at its largest text the word and its check were wider than a whole line, and "Resuelto" shrank by a
// quarter on being chosen. There the check gives way instead of the word: `check` is the icon for a chosen button,
// `held` says that the button is greyed meanwhile.
export function ChoiceRow({ label, words, children }: { label: string; words: readonly string[]; children: (check: (word: string, held?: boolean) => ReactNode) => ReactNode }) {
  const theme = useTheme();
  const { fontScale } = useWindowMetrics();
  const [width, setWidth] = useState(0);
  const [drawn, setDrawn] = useState<Readonly<Record<string, number>>>({});
  const apart = words.length === 2 && fontScale > 1 && choiceGridColumns(words, width + 2 * CHOICE.cellInset, fontScale, CHOICE) === 1;
  // What was drawn at another text size is not read.
  const at = (word: string) => `${fontScale} ${word}`;
  const check = (word: string, held = false): ReactNode => {
    const wide = drawn[at(word)];
    const mark = drawn[at(CHECK)];
    const beside = apart && wide !== undefined && mark !== undefined
      ? checkBeside(width - 2 * (CHOICE.paddingHorizontal + (held ? HELD_EDGE : 0)), wide, mark, grownSize(CHOICE.fontSize, fontScale)) : undefined;
    return beside ? <Text accessibilityElementsHidden importantForAccessibility="no" allowFontScaling={false} numberOfLines={1}
      style={[typeface.control, { color: held ? theme.quietForeground : theme.primaryForeground, fontSize: beside.size, lineHeight: Math.min((beside.size * LINE_HEIGHT) / CHOICE.fontSize, grownSize(LINE_HEIGHT, fontScale)), marginLeft: beside.marginLeft }]}>{CHECK}</Text> : undefined;
  };
  return <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {apart ? <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.apart}>
      {/* A label the button made smaller is not read again on a wider line, so another width draws the choices afresh. */}
      <Fragment key={width}>{children(check)}</Fragment>
    </View>
      : <ButtonRow accessibilityRole="radiogroup" accessibilityLabel={label}>{children(check)}</ButtonRow>}
    {/* The phone's own widths of the words and the check. Takes no room, and nobody sees or hears it. */}
    {apart ? <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.measured}>
      {[...words, CHECK].map((word) => <Text key={at(word)} numberOfLines={1} style={styles.word}
        onLayout={(event) => { const next = event.nativeEvent.layout.width; setDrawn((known) => (known[at(word)] === next ? known : { ...known, [at(word)]: next })); }}>{word}</Text>)}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  apart: { gap: spacing.sm },
  // Wide enough that no word is measured against the page's edge.
  measured: { position: 'absolute', left: 0, top: 0, width: 4096, height: 0, overflow: 'hidden', opacity: 0, alignItems: 'flex-start' },
  word: { ...typeface.control, fontSize: CHOICE.fontSize, lineHeight: LINE_HEIGHT },
});

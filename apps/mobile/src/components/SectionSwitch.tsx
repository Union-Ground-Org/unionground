import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './Text';
import { useTextScale } from '../lib/textScale';
import { tabFit } from '../lib/tabWords';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

export type SectionSwitchOption<Key extends string> = {
  key: Key;
  label: string;
  /** Read instead of the label when the label alone is too short to say what the section is. */
  accessibilityLabel?: string;
};

// Record 12818: every switch between
// sections of one screen is equal segments across the full width, the selected
// one green. The segments are fills with no edge (standards 2.17); a long word
// wraps inside its own segment instead of pushing the others onto a second
// line. A screen that gives a selection haptic gives it in onSelect. Each
// segment is a button with a selected state inside a tab list, which VoiceOver
// conveys (Q19, voiceoverQ19.test.ts). Beside the selection on a wide iPhone (SectionBeside), the same segments
// stack as one column of rows, read the same way, with each label starting at
// the leading edge. UX-UNIONGROUND-PHONE-SECTION-TABS-BREAK-WORDS-20261223
// (#15602): no word breaks between letters ("Overvie / w", and at the ordinary
// text size "Herramien / tas"). The labels share one size, which grows with the
// text as far as the longest word fits its segment and goes a little under the
// ordinary size for a word that does not fit there. Where large text cannot
// reach the size the person asked for that way, the segments stack as
// full-width rows, as My work's Mine | Chapter does (ledger 1699).
const LARGE_TEXT = 1.35;

export function SectionSwitch<Key extends string>({ options, selected, onSelect, testID, orientation = 'horizontal', accessibilityLabel }: {
  options: readonly SectionSwitchOption<Key>[];
  selected: Key;
  onSelect: (key: Key) => void;
  testID?: string;
  orientation?: 'horizontal' | 'vertical';
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const beside = orientation === 'vertical';
  const scale = useTextScale();
  const [rowWidth, setRowWidth] = useState(0);
  const labels = options.map((option) => option.label);
  const width = rowWidth - 2 * styles.track.padding;
  const segment = (width - (options.length - 1) * styles.track.gap) / options.length;
  // The one size at which every word fits a tab this wide, less its own side padding.
  const fitIn = (tab: number, padding: number) => tabFit(labels, tab - 2 * padding, styles.label.fontSize);
  // A word too long at the ordinary size first takes half its segment's side padding.
  const tight = !beside && (fitIn(segment, styles.segment.paddingHorizontal) ?? 1) < 1;
  const inRow = beside ? undefined : fitIn(segment, tight ? styles.tight.paddingHorizontal : styles.segment.paddingHorizontal);
  // Larger text never draws a tab under its ordinary size: just above that size a set that would shrink stacks too.
  const stacked = inRow !== undefined && (scale >= LARGE_TEXT ? inRow < scale : scale > 1 && inRow < 1);
  const column = beside || stacked;
  const fit = column ? fitIn(width, styles.row.paddingHorizontal) : inRow;
  const fitted = fit !== undefined && fit < scale
    ? { fontSize: styles.label.fontSize * fit, lineHeight: styles.label.lineHeight * fit } : null;
  return (
    <View testID={testID} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel}
      onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
      style={[styles.track, column ? styles.column : null, { backgroundColor: theme.secondary }]}>
      {options.map((option) => {
        const on = option.key === selected;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            onPress={() => {
              if (!on) onSelect(option.key);
            }}
            style={({ pressed }) => [
              styles.segment,
              tight ? styles.tight : null,
              column ? styles.row : null,
              stacked ? styles.stackedRow : null,
              on ? { backgroundColor: theme.primary } : null,
              pressed && !on ? { opacity: 0.82 } : null,
            ]}
          >
            <Text allowFontScaling={fitted === null} style={[styles.label, beside ? styles.rowLabel : null, fitted, { color: on ? theme.primaryForeground : theme.secondaryForeground }]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', alignSelf: 'stretch', padding: spacing.xs, gap: spacing.xs, borderRadius: radii.controlRadius },
  segment: {
    // A mounted tab can keep its stacked height as its flex basis (#15752).
    // A definite width makes Yoga measure equal shares again in the row.
    flexGrow: 1,
    width: '0%',
    minWidth: minimumTouchTarget,
    minHeight: minimumTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
    borderRadius: radii.controlRadius - spacing.xs,
  },
  tight: { paddingHorizontal: spacing.xs / 2 },
  column: { flexDirection: 'column' },
  row: { flexGrow: 0, width: '100%', alignItems: 'flex-start', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  stackedRow: { alignItems: 'center' },
  rowLabel: { textAlign: 'left' },
  label: { fontSize: 14, lineHeight: 18, textAlign: 'center', ...typeface.controlStrong },
});

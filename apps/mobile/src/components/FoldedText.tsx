import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './Text';
import { Body } from './ui';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';
import { typeface } from '../theme/typeface';

// #12813 (UX-UNIONGROUND-AUDIT-APPS-PAGE-TOO-DENSE-20261207): long text on a
// list card (an event agenda, a record summary) folds to its first lines
// behind one tap, so the list reads as a list and not as pages of prose.
// Short text shows whole, with no control. The full words stay available to
// a screen reader on the folded line, and the control says whether it opens
// or closes.
export const FOLDED_TEXT_LINES = 3;
// Past this many characters a summary runs past three lines on a phone card
// at the default text size; shorter text never gets a control.
export const FOLDED_TEXT_THRESHOLD = 180;

export function FoldedText({ text, moreLabel, lessLabel, lines = FOLDED_TEXT_LINES, threshold = FOLDED_TEXT_THRESHOLD }: {
  text: string;
  moreLabel: string;
  lessLabel: string;
  lines?: number;
  threshold?: number;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  if (text.length <= threshold) return <Body>{text}</Body>;
  return (
    <View style={styles.root}>
      <Body numberOfLines={open ? undefined : lines}>{text}</Body>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={styles.toggle}
        testID="folded-text-toggle"
      >
        <Text style={[styles.toggleText, { color: theme.primary }]}>{open ? lessLabel : moreLabel}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: spacing.xs },
  toggle: { minHeight: minimumTouchTarget, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: spacing.sm, marginLeft: -spacing.sm },
  toggleText: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong },
});

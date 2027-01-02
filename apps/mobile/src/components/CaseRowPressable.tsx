import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type PressableProps } from 'react-native';

import { CASE_ROW_ACCESSIBILITY_HINT, caseRowAccessibilityLabel } from '../lib/caseRowLine';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';

// The one pressable for a row that opens a case. Its accessible name is the
// row's own visible text, reference first
// (A11Y-UNIONGROUND-NATIVE-STAFF-CASE-QUEUE-ROWS-SPEAK-ONLY-THE-REFERENCE-20261109).
export function CaseRowPressable({ reference, visible, accessibilityHint, ...pressableProps }: Omit<PressableProps, 'accessibilityRole' | 'accessibilityLabel'> & {
  reference: string;
  /** The row's other visible parts, in reading order. */
  visible: readonly (string | null | undefined)[];
}) {
  const { t } = useNativeUi();
  return (
    <Pressable
      {...pressableProps}
      accessibilityRole="button"
      accessibilityLabel={caseRowAccessibilityLabel(reference, visible)}
      accessibilityHint={accessibilityHint ?? t(CASE_ROW_ACCESSIBILITY_HINT)}
    />
  );
}

// #12816 (ios-admin-231, ios-advisor-245, ios-member-267, android-advisor-254,
// android-member-194): a case card that opens its case ends in a chevron, so
// it no longer reads as static text. Screen readers already hear the row as a
// button; the chevron is drawn for sight only.
export function CaseRowOpens({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.opens}>
      <View style={styles.body}>{children}</View>
      <Ionicons testID="case-row-chevron" name="chevron-forward" size={18} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no" />
    </View>
  );
}

const styles = StyleSheet.create({
  opens: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // The card's own gap, so wrapping the rows keeps their spacing.
  body: { flex: 1, gap: spacing.sm },
});

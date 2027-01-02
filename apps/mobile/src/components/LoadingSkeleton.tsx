import { StyleSheet, View } from 'react-native';

import { radii, spacing } from '../theme/tokens';
import { useTheme } from '../theme/ThemeProvider';

// #12797 (UX-UNIONGROUND-AUDIT-APPS-LOADING-STATE-20261207): while a page
// reads its list, it shows the shape of the cards that are coming, at the
// page margin, instead of a bare centred headline in an empty page. The
// placeholders are still: a skeleton that pulses would be a decorative loop
// (standards 2.10), so nothing here animates. Screen readers skip them; the
// loading words above them are what is spoken.
export const LOADING_SKELETON_ROWS = 3;

export function LoadingSkeleton({ rows = LOADING_SKELETON_ROWS }: { rows?: number }) {
  const theme = useTheme();
  const bar = { backgroundColor: theme.secondary };
  return (
    <View
      testID="loading-skeleton"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.list}
    >
      {Array.from({ length: Math.max(1, rows) }, (_, index) => (
        <View key={index} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={[styles.line, styles.eyebrow, bar]} />
          <View style={[styles.line, styles.title, bar]} />
          <View style={[styles.line, styles.meta, bar]} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  card: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, padding: spacing.lg, gap: spacing.sm },
  line: { borderRadius: radii.sm, height: 12 },
  eyebrow: { width: '28%' },
  title: { width: '72%', height: 18 },
  meta: { width: '52%' },
});

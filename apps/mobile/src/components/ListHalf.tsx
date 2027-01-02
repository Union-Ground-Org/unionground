import { Ionicons } from '@expo/vector-icons';
import { useContext, useMemo, type ComponentProps, type PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ReadingFrame, TabHalves, useReadingFrame, useWindowEdges } from '../lib/readingRegions';
import { adjacentToolWidth, ToolLane } from '../lib/sideTabTools';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { PANE_DIVIDER_COLOR } from './ReadingPanes';
import { Text } from './Text';

// Record 15492: while a vertical fold or
// hinge divides an Android foldable or the iPhone Duo, Messages and My work
// keep their list in the first half and say in the other what opens there. On
// every other phone and pose the page is drawn as before, in the same place in
// the tree, so nothing mounts again when the phone folds.
/** A tab whose list stays in the first half, with one quiet line in the other until something is open. */
export function ListHalf({ icon, hint, children }: PropsWithChildren<{ icon: ComponentProps<typeof Ionicons>['name']; hint: string | null }>) {
  const theme = useTheme();
  const halves = useContext(TabHalves);
  const frame = useReadingFrame();
  const lane = useContext(ToolLane);
  const insets = useSafeAreaInsets();
  const edges = useWindowEdges();
  const leading = halves?.leading ?? null;
  const list = useMemo(() => (leading === null || !frame ? frame : { ...frame, width: insets.left + leading, contentWidth: leading }), [frame, leading, insets.left]);
  // The native safe-area view keeps the window's far inset wherever it stands,
  // so the list's box runs that much under the other half, which covers it.
  return (
    <View style={styles.fill}>
      <View style={leading === null ? styles.fill : [styles.list, { width: insets.left + leading + edges.right }]}>
        <ReadingFrame.Provider value={list}>
          <TabHalves.Provider value={null}>
            <ToolLane.Provider value={halves && lane === 'right' ? null : lane}>{children}</ToolLane.Provider>
          </TabHalves.Provider>
        </ReadingFrame.Provider>
      </View>
      {halves ? (
        <View testID="half-hint" style={[styles.hint, {
          left: insets.left + halves.leading + halves.gap,
          paddingRight: insets.right + spacing.xl + (lane === 'right' ? adjacentToolWidth : 0),
          backgroundColor: theme.background,
          borderLeftWidth: halves.gap === 0 ? StyleSheet.hairlineWidth : 0,
        }]}>
          {hint ? <>
            <View style={[styles.mark, { backgroundColor: theme.secondary }]}>
              <Ionicons name={icon} size={28} color={theme.primary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            </View>
            <Text style={[styles.words, { color: theme.foreground }]}>{hint}</Text>
          </> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  hint: { position: 'absolute', top: 0, bottom: 0, right: 0, paddingLeft: spacing.xl, borderLeftColor: PANE_DIVIDER_COLOR, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  mark: { width: 60, height: 60, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  words: { textAlign: 'center', fontSize: 16, lineHeight: 23, ...typeface.control },
});

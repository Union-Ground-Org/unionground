import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Modal } from './AdaptiveModal';
import { overlayEdges, useReadingRegions } from '../lib/readingRegions';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNativeUi } from '../lib/useNativeUi';
import { useReduceMotion } from '../lib/reduceMotion';
import { useTheme } from '../theme/ThemeProvider';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { estimatedMenuHeight, holdMenuLayout, LIFT_PAD, LIFT_SCALE, type HoldAnchor } from './holdMenuLayout';
import { LiftedCopyContext } from './liftedCopy';
import { Text } from './Text';

export type RowHoldMenuItem = { id: string; label: string; onPress: () => void };

/**
 * Press and hold on a Messages inbox row (record #13572):
 * the row lifts, the rest of the screen dims, and one short menu sits under
 * it, drawn as the message menu is (MessageHoldMenu, record #13584) but with
 * no reactions, since a conversation has nothing to react to. A tap outside,
 * Back on Android or the screen reader's escape closes it; a choice closes it
 * before its action runs. Under Reduce Motion the row is drawn in place.
 */
export function RowHoldMenu({ anchor, row, label, items, onClose }: {
  anchor: HoldAnchor | null;
  /** The row as it sits in the list, drawn again above the dimmed screen. */
  row: ReactNode;
  /** What a screen reader calls the menu. */
  label: string;
  items: RowHoldMenuItem[];
  onClose: () => void;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const reduceMotion = useReduceMotion();
  const window = useWindowDimensions();
  const regions = useReadingRegions(window.width, window.height);
  const insets = overlayEdges(window, useSafeAreaInsets(), regions, anchor);
  const progress = useRef(new Animated.Value(0)).current;
  const [measuredMenu, setMeasuredMenu] = useState<number | null>(null);

  useEffect(() => {
    if (!anchor) { progress.setValue(0); setMeasuredMenu(null); return; }
    if (reduceMotion) { progress.setValue(1); return; }
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [anchor, reduceMotion, progress]);

  if (!anchor || items.length === 0) return null;
  const layout = holdMenuLayout(anchor, measuredMenu ?? estimatedMenuHeight(items.length, window.fontScale), window, insets, false);
  const scale = reduceMotion ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [1, LIFT_SCALE] });

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.foreground, opacity: Animated.multiply(progress, 0.4) }]} />
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={t('Close')} onPress={onClose} />
        <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
          style={[styles.lifted, { top: layout.messageTop - LIFT_PAD, left: layout.messageLeft - LIFT_PAD, width: layout.messageWidth + 2 * LIFT_PAD, height: layout.messageHeight + 2 * LIFT_PAD, backgroundColor: theme.background, transform: [{ scale }] }]}>
          <LiftedCopyContext.Provider value>{row}</LiftedCopyContext.Provider>
        </Animated.View>
        <View accessibilityRole="menu" accessibilityLabel={label}
          style={[styles.menu, { top: layout.menuTop, left: layout.menuLeft, width: layout.menuWidth, height: layout.menuHeight, backgroundColor: theme.card, borderColor: theme.border }, elevation.level3]}>
          <ScrollView scrollEnabled={layout.menuScrolls} showsVerticalScrollIndicator={layout.menuScrolls} contentContainerStyle={styles.menuContent}
            onContentSizeChange={(_width, height) => { const next = Math.ceil(height); setMeasuredMenu((current) => (current === next ? current : next)); }}>
            {items.map((item, index) => (
              <Pressable key={item.id} accessibilityRole="menuitem" accessibilityLabel={item.label}
                onPress={item.onPress}
                style={({ pressed }) => [styles.item, index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null, pressed ? { backgroundColor: theme.muted } : null]}>
                <Text style={[styles.itemLabel, { color: theme.foreground }]}>{item.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  lifted: { position: 'absolute', overflow: 'hidden', padding: LIFT_PAD, borderRadius: radii.sm },
  menu: { position: 'absolute', overflow: 'hidden', borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth },
  menuContent: { paddingVertical: spacing.xs },
  item: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  itemLabel: { fontSize: 16, lineHeight: 22, ...typeface.control },
});

import { Ionicons } from '@expo/vector-icons';
import type { ReactElement } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AndroidTab } from './AndroidTabCapsule';
import { Text } from './Text';
import { ANDROID_TAB_CAPSULE_BOTTOM_GAP } from '../lib/chromeGeometry';
import { ANDROID_RAIL_WIDTH, SideTools } from '../lib/sideTabTools';
import { haptics } from '../services/haptics';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// #15462: an open Android foldable keeps
// its controls together on the right edge, as the iPhone Duo does: +, the
// page's filters, then the four tabs, with nothing between the filters and
// the tabs. The page is laid out beside this column, never under it, so the
// controls stay while it scrolls and cover none of it.
export function AndroidTabRail({ tabs, current, onSelect, plus = null, strip, tools = null, keyboard = 0 }: {
  /** Empty while the keyboard leaves an opened screen no room for them. */
  tabs: readonly AndroidTab[];
  current: AndroidTab['name'] | null;
  onSelect: (tab: AndroidTab['name'], alreadySelected: boolean) => void;
  plus?: ReactElement | null;
  strip?: ReactElement | null;
  /** An opened screen's More and Back, where a tab page has its filters. */
  tools?: ReactElement | null;
  /** How much of the window's bottom the keyboard covers. */
  keyboard?: number;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View testID="android-tab-rail" pointerEvents="box-none" style={[styles.rail, {
      right: insets.right, top: insets.top + spacing.sm,
      bottom: Math.max(insets.bottom, keyboard) + ANDROID_TAB_CAPSULE_BOTTOM_GAP,
    }]}>
      {plus}
      {/* The filters scroll in whatever room is left; + and the tabs stay. */}
      {strip ? <SideTools.Provider value><View pointerEvents="box-none" style={styles.strip}>{strip}</View></SideTools.Provider> : null}
      {tools}
      {tabs.length ? <SideTabList tabs={tabs} current={current} onSelect={onSelect} /> : null}
    </View>
  );
}

/** The four tabs in a column: Android's side column, and the edge of an opened screen on both phones. */
export function SideTabList({ tabs, current, onSelect, style, tabStyle }: {
  tabs: readonly AndroidTab[];
  current: AndroidTab['name'] | null;
  onSelect: (tab: AndroidTab['name'], alreadySelected: boolean) => void;
  style?: StyleProp<ViewStyle>;
  tabStyle?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  return (
      <View
        accessibilityRole="tablist"
        style={[styles.capsule, elevation.level2, { backgroundColor: theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }, style]}
      >
        {tabs.map((tab) => {
          const selected = tab.name === current;
          const badge = tab.badge && tab.badge > 0 ? (tab.badge > 99 ? '99+' : String(tab.badge)) : null;
          return (
            <Pressable
              key={tab.name}
              accessibilityRole="tab"
              accessibilityLabel={tab.accessibilityLabel}
              accessibilityState={{ selected }}
              testID={`android-tab-${tab.name}`}
              onPress={() => { void haptics.select(); onSelect(tab.name, selected); }}
              style={({ pressed }) => [styles.tab, tabStyle, { backgroundColor: selected ? theme.secondary : pressed ? theme.muted : 'transparent' }]}
            >
              <Ionicons name={selected ? tab.selectedIcon : tab.icon} size={24} color={selected ? theme.primary : theme.mutedForeground} />
              {badge ? (
                <View style={[styles.badge, { backgroundColor: theme.primary }]}>
                  <Text allowFontScaling={false} style={[styles.badgeText, { color: theme.primaryForeground }]}>{badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
  );
}

const styles = StyleSheet.create({
  rail: { position: 'absolute', width: ANDROID_RAIL_WIDTH, alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm },
  strip: { flexShrink: 1, minHeight: minimumTouchTarget },
  capsule: { borderRadius: radii.pill, padding: spacing.xs, gap: spacing.xs },
  tab: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 0, right: 0, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 11, lineHeight: 14, ...typeface.controlStrong },
});

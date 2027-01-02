import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, ReactElement } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from './Text';
import { ANDROID_TAB_CAPSULE_BOTTOM_GAP, ANDROID_TAB_CAPSULE_HEIGHT } from '../lib/chromeGeometry';
import { haptics } from '../services/haptics';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// BUG-UNIONGROUND-AUDIT-APPS-BOTTOM-BAR-OVERLAP-20261207 (#12788): Android's
// Material bar sat on an opaque full-width band, which the no-band rule removes from every screen.
// Android's tab bar is now
// this floating capsule; content runs edge to edge under it and every tab root
// ends clear of it (useNativeTabContentInset). The native bar stays hidden and
// keeps the scenes and back history. iPhone keeps the platform tab bar
// (apps/mobile/AGENTS.md).

type IconName = ComponentProps<typeof Ionicons>['name'];

export type AndroidTab = {
  /** Route segment, also the pathname without its slash. */
  name: 'home' | 'work' | 'compass' | 'campaign' | 'account';
  label: string;
  accessibilityLabel: string;
  icon: IconName;
  selectedIcon: IconName;
  /** Unread count shown on the tab; null or 0 shows none. */
  badge?: number | null;
};

export function AndroidTabCapsule({ tabs, current, onSelect, plus = null, strip }: {
  strip?: ReactElement | null;
  tabs: readonly AndroidTab[];
  /** The selected tab's name. */
  current: AndroidTab['name'] | null;
  onSelect: (tab: AndroidTab['name'], alreadySelected: boolean) => void;
  /** #13762: +, a round control at the capsule's right end. */
  plus?: ReactElement | null;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const bar = (
    <View pointerEvents="box-none" style={styles.barRow}>
      {/* The capsule's own keyline and level-2 shadow: a floating control,
          never a full-width band (#9128 edge-band check). */}
      <View
        accessibilityRole="tablist"
        style={[styles.capsule, plus ? styles.capsuleBesideAction : null, elevation.level2, { backgroundColor: theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }]}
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
              style={styles.tab}
            >
              {({ pressed }) => (
                <>
                  {/* collapsable={false}: a clear highlight is otherwise left out of
                      Android's view tree and comes back square, without its
                      radius, when its tab is selected. */}
                  <View collapsable={false} testID={`android-tab-${tab.name}-highlight`} style={[styles.indicator, { backgroundColor: selected ? theme.secondary : pressed ? theme.muted : 'transparent' }]}>
                    <Ionicons name={selected ? tab.selectedIcon : tab.icon} size={22} color={selected ? theme.primary : theme.mutedForeground} />
                    {/* #12872: the one pine unread colour, as on iPhone and in every list. */}
                    {badge ? (
                      <View style={[styles.badge, { backgroundColor: theme.primary }]}>
                        <Text allowFontScaling={false} style={[styles.badgeText, { color: theme.primaryForeground }]}>{badge}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.3}
                    style={[styles.label, selected ? typeface.controlStrong : typeface.control, { color: selected ? theme.primary : theme.mutedForeground }]}
                  >
                    {tab.label}
                  </Text>
                </>
              )}
            </Pressable>
          );
        })}
      </View>
      {plus}
    </View>
  );
  return (
    <View pointerEvents="box-none" style={[styles.host, { bottom: insets.bottom + ANDROID_TAB_CAPSULE_BOTTOM_GAP }]}>
      {/* The capsule grows with system text size. Stack above its actual
          height so the strip and the tab targets never overlap. */}
      {strip ? <View pointerEvents="box-none" style={styles.strip}>{strip}</View> : null}
      {bar}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: spacing.md, right: spacing.md, gap: spacing.sm },
  strip: { alignItems: 'center' },
  // In the wide upper half of a tabletop pose the bar keeps a phone's width.
  barRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, width: '100%', maxWidth: 480, alignSelf: 'center' },
  capsule: {
    flexDirection: 'row',
    minHeight: ANDROID_TAB_CAPSULE_HEIGHT,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xs,
    flexGrow: 1,
  },
  capsuleBesideAction: { flexShrink: 1 },
  tab: {
    flex: 1,
    minHeight: Math.max(minimumTouchTarget, ANDROID_TAB_CAPSULE_HEIGHT),
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  indicator: { width: 56, height: 28, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -4, right: 6, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 11, lineHeight: 14, ...typeface.controlStrong },
  label: { fontSize: 11, lineHeight: 14 },
});

// UX-UNIONGROUND-AUDIT-APPS-TOUCH-TARGET-TOO-SMALL-20261207 (#12839,
// ios-member-047, ios-steward-127, android-vp-270): the app's one on/off switch.
//
// A native Switch cannot be made easier to tap from its own props. On iPhone
// React Native mounts the UISwitch as the component view's content and UIKit
// ignores any size given to it, so it stays 63 x 28 pt (iOS 26) however tall
// the style is; a tap in the rest of the view, or in a hitSlop, lands on the
// host view and never reaches the UISwitch (RCTViewComponentView betterHitTest
// returns the host). The Dec 7 audit measured exactly that: switches styled
// 48 x 48 still offered 28 pt. On Android a hitSlop never reaches the native
// switch's own touch handling either.
//
// So the 48pt target is a Pressable that owns the tap, the role, the label and
// the on, off, disabled and busy states; the native Switch inside it is drawn
// only (no touches, hidden from both screen-reader trees) and still animates
// when the value changes. The visible switch keeps its platform size.
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget } from '../theme/tokens';

export function SwitchControl({
  value,
  onValueChange,
  accessibilityLabel,
  accessibilityHint,
  disabled = false,
  busy = false,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  disabled?: boolean;
  busy?: boolean;
}) {
  const theme = useTheme();
  const inert = disabled || busy;
  return (
    // blocked-control: each setting that can lock its switch says why beside it or in its DisabledStateBoundary label; busy is a save in flight
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled: inert, busy }}
      disabled={inert}
      onPress={() => onValueChange(!value)}
      style={styles.target}
    >
      {/* collapsable={false}: Fabric must keep this holder as a real view, or
          view flattening could drop it and its pointerEvents with it. */}
      <View collapsable={false} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Switch
          value={value}
          disabled={inert}
          trackColor={{ false: theme.border, true: theme.primary }}
          thumbColor={theme.primaryForeground}
        />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { minWidth: minimumTouchTarget, minHeight: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
});

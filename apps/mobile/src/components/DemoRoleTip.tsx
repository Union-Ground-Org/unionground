import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { HAT_MENU_WIDTH } from '../lib/chromeGeometry';
import { DEMO_ROLE_TIP_CARET, demoRoleTipShort } from '../lib/demoRoleTip';
import { keepSlashedWords } from '../lib/lineBreaks';
import { useNativeUi } from '../lib/useNativeUi';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { Text } from './Text';

// The words stop at the pill's own 1.4x cap: the bubble is narrower than the
// role menu, and at 2x it grew tall enough to cover Home's first rows.
const TIP_TEXT_CAP = 1.4;
const CARET = DEMO_ROLE_TIP_CARET;

// The one-time bubble under the labelled DEMO pill (lib/demoRoleTip.ts). Its
// sentence opens the role menu, the same as the pill; the close button spends
// the tip without opening anything. Both are 48pt targets. It is drawn in the
// theme's primary pair, the app's own filled-button colours.
export function DemoRoleTip({ onOpenMenu, onClose, width = HAT_MENU_WIDTH }: { onOpenMenu: () => void; onClose: () => void; width?: number }) {
  const theme = useTheme();
  const { language, t } = useNativeUi();
  // A narrow phone gets the short form, so the bubble stays two or three lines.
  const message = demoRoleTipShort(width, language) ? t('Tap DEMO to switch roles.') : t('Tap DEMO to see the app as a committee member, campaign lead or another role.');
  return (
    // box-none: the caret's strip at the top sits inside the pill's 48pt tap
    // area, so a tap there reaches the pill instead of stopping here.
    <View pointerEvents="box-none" style={[styles.wrap, { width }]}>
      <View pointerEvents="none" style={[styles.caret, { backgroundColor: theme.primary }]} />
      <View style={[styles.bubble, { backgroundColor: theme.primary }]}>
        <Pressable
          testID="demo-role-tip"
          accessibilityRole="button"
          accessibilityLabel={message}
          accessibilityHint={t('Opens the demo role menu')}
          onPress={onOpenMenu}
          style={styles.message}
        >
          <Text maxFontSizeMultiplier={TIP_TEXT_CAP} style={[styles.messageText, { color: theme.primaryForeground }]}>{keepSlashedWords(message)}</Text>
        </Pressable>
        <Pressable
          testID="demo-role-tip-close"
          accessibilityRole="button"
          accessibilityLabel={t('Close tip')}
          onPress={onClose}
          style={({ pressed }) => [styles.close, pressed ? styles.closePressed : null]}
        >
          <Ionicons name="close" size={18} color={theme.primaryForeground} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingTop: CARET / 2 },
  caret: { position: 'absolute', top: 0, width: CARET, height: CARET, borderRadius: 2, transform: [{ rotate: '45deg' }] },
  bubble: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: minimumTouchTarget,
    borderRadius: radii.md,
    paddingLeft: spacing.md,
    ...elevation.level3,
  },
  message: { flex: 1, minHeight: minimumTouchTarget, justifyContent: 'center', paddingVertical: spacing.sm },
  messageText: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong },
  close: { width: minimumTouchTarget, minHeight: minimumTouchTarget, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  closePressed: { opacity: 0.7 },
});

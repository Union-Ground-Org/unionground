import { Pressable, StyleSheet } from 'react-native';

import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { Text } from './Text';

/**
 * The quiet line in place of a channel post by a person the reader blocked
 * (#15989). It never names the person, for a screen reader either. It stays
 * above the post once that is open, so focus keeps its place and the same press
 * puts the post away again.
 */
export function BlockedPostLine({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const action = open ? t('Hide post') : t('Show post');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t('You blocked this person.')} ${action}`}
      accessibilityState={{ expanded: open }} onPress={onToggle}
      style={({ pressed }) => [styles.line, pressed ? styles.pressed : null]}>
      <Text style={[styles.words, { color: theme.mutedForeground }]}>
        {t('You blocked this person.')}{' '}
        <Text style={[styles.action, { color: theme.primary }]}>{action}</Text>
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: { minHeight: minimumTouchTarget, justifyContent: 'center', alignSelf: 'stretch' },
  pressed: { opacity: 0.6 },
  words: { ...typeface.body, fontSize: 15, lineHeight: 21 },
  action: { ...typeface.control, textDecorationLine: 'underline' },
});

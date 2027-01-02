import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { Body } from './ui';

// Record 12805: the one line a demo role switch shows while it runs, on the
// role switch cover and on the session check the switch passes through, so
// the wait reads as one step that names the role being opened. It is laid out
// as SessionCheckStatus is, so the line does not move between the two.
export function RoleSwitchStatus({ label }: { label: string }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const text = t('Opening the {role} view…', { role: label });
  return (
    <View style={styles.status}>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={text} accessibilityLiveRegion="polite">
        <ActivityIndicator color={theme.primary} />
        <Body muted>{text}</Body>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
});

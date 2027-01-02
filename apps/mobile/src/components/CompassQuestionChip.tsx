import { StyleSheet } from 'react-native';

import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { ReasonedPressable } from './ReasonedPressable';
import { Text } from './Text';

/** A question that fills Compass's composer; the person reads it and sends it. */
export function CompassQuestionChip({ question, blocked, reason, onPress }: { question: string; blocked: boolean; reason: string; onPress: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  return (
    <ReasonedPressable
      accessibilityRole="button"
      accessibilityHint={t('Puts this question in the composer so you can edit it before sending')}
      accessibilityState={{ disabled: blocked }}
      disabled={blocked}
      disabledReason={reason}
      reasonShown
      onPress={onPress}
      style={({ pressed }) => [styles.chip, { backgroundColor: theme.secondary, borderColor: theme.border, opacity: blocked ? 0.6 : pressed ? 0.82 : 1 }]}
    >
      <Text style={[styles.text, { color: theme.secondaryForeground }]}>{question}</Text>
    </ReasonedPressable>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: minimumTouchTarget / 2, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, justifyContent: 'center' },
  text: { fontSize: 14, lineHeight: 19, ...typeface.control },
});

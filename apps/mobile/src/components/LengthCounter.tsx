import { Text } from './Text';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';

// React Native's maxLength discards overflow before the app sees it.
// Say when the limit is reached. Composers can count from the empty field
// or show the counter only near the cap.
export const LENGTH_COUNTER_NEAR = 0.8;

export function LengthCounter({ value, max, showFromStart = false, codePoints = false }: { value: string; max: number; showFromStart?: boolean; codePoints?: boolean }) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const count = codePoints ? [...value].length : value.length;
  if (!showFromStart && count < Math.ceil(max * LENGTH_COUNTER_NEAR)) return null;
  const atLimit = count >= max;
  return (
    <Text
      accessibilityLiveRegion={atLimit ? 'polite' : 'none'}
      accessibilityRole={atLimit ? 'alert' : 'text'}
      style={{ color: atLimit ? theme.foreground : theme.mutedForeground, fontWeight: atLimit ? '700' : '400' }}
    >
      {atLimit
        ? t('Limit reached: {max} characters.', { max })
        : t('{count} of {max} characters', { count, max })}
    </Text>
  );
}

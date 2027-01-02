import { useId } from 'react';
import { Pressable, type PressableProps } from 'react-native';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useTheme } from '../theme/ThemeProvider';
import { Text } from './Text';

// For rows and icon controls that keep their own layout and selection state.
// Like Button, keep the target reachable and replace the action with its reason.
export function ReasonedPressable({ disabled, disabledReason, reasonShown = false, accessibilityState, onPress, style, ...props }: PressableProps & {
  disabledReason: string;
  /** The same message already sits beside the control (e.g. a composer footer). */
  reasonShown?: boolean;
}) {
  const announce = useAccessibilityAnnouncementQueue(useId());
  const theme = useTheme();
  const reason = disabled && !accessibilityState?.busy ? disabledReason : '';
  return <>
    <Pressable
      {...props}
      {...(disabled && !reason ? { disabled: true } : {})}
      style={reason ? state => [typeof style === 'function' ? style(state) : style, { opacity: 0.6 }] : style}
      accessibilityState={{ ...accessibilityState, disabled: Boolean(disabled) }}
      accessibilityHint={reason || props.accessibilityHint}
      onPress={reason ? () => announce(reason) : onPress}
    />
    {reason && !reasonShown ? <Text style={{ color: theme.mutedForeground }}>{reason}</Text> : null}
  </>;
}

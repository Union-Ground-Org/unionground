import { Ionicons } from '@expo/vector-icons';
import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import { Pressable, StyleSheet, View, type TextInput as NativeTextInput } from 'react-native';
import type { NativeUiText } from '../lib/nativeUiCopy';
import { useNativeUi } from '../lib/useNativeUi';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { useRevealAboveKeyboard } from './keyboardRevealContext';
import { Text } from './Text';

/** Whom a reply answers: the strip's words, and the message field's hint for a screen reader. */
export function replyingToLabel(name: string | null | undefined, t: NativeUiText): string {
  return name ? t('Replying to {name}', { name }) : t('Reply');
}

// Record #13584: while a reply is being written, a strip above
// the message field says whom it answers, with a way to cancel.
//
// iPhone 16e, January 1, 2027: a channel's strip and field end the page, about
// 820 points below the screen at the usual text size and 3,400 at the largest,
// so Reply seemed to do nothing. `asked` says that Reply was just chosen: the strip brings itself and
// the field into view and gives the field the cursor, once. A reply that came
// back with the page was not just chosen, and moves nothing.
export function ReplyingToStrip({ name, asked, onAnswered, field, onCancel }: {
  name?: string | null; asked: boolean; onAnswered: () => void; field: RefObject<NativeTextInput | null>; onCancel: () => void;
}) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const strip = useRef<View>(null);
  const { bringIntoView } = useRevealAboveKeyboard();
  const show = useEffectEvent(() => {
    onAnswered();
    bringIntoView({
      measureInWindow: (tell) => strip.current?.measureInWindow((x, top, width, height) => {
        if (!field.current) { tell(x, top, width, height); return; }
        field.current.measureInWindow((_x, fieldTop, _width, fieldHeight) => tell(x, top, width, fieldTop + fieldHeight - top));
      }),
    }, () => {
      const input = field.current;
      // Cancelled while the page was still moving: no keyboard for a reply that is over.
      if (!input || !strip.current) return;
      // With the keyboard put away the field keeps the cursor, and asking again
      // for what it has opens nothing.
      if (input.isFocused()) input.blur();
      input.focus();
    });
  });
  useEffect(() => { if (asked) show(); }, [asked]);
  return (
    <View ref={strip} collapsable={false} style={[styles.strip, { borderBottomColor: theme.border }]}>
      {/* No line limit: the name stays whole, and the shared Text keeps a long word on its line. */}
      <Text accessibilityRole="text" style={[styles.label, { color: theme.mutedForeground }]}>{replyingToLabel(name, t)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Cancel reply')} hitSlop={spacing.xs} onPress={onCancel}
        style={({ pressed }) => [styles.cancel, pressed ? { backgroundColor: theme.muted } : null]}>
        <Ionicons name="close" size={20} color={theme.foreground} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: spacing.xs },
  label: { flex: 1, fontSize: 14, lineHeight: 19, ...typeface.control },
  cancel: { width: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: minimumTouchTarget / 2 },
});

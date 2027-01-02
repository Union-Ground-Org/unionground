import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { ReactionCornerMark } from './MessageReactions';
import { CHIP_TEXT_CAP } from './quietChip';
import { Text } from './Text';

// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// nothing sits under a bubble in a conversation
// between two people. A reply quotes what it answers at the top inside its
// bubble (a tap opens it), and the bubble's corner carries small marks: the
// replies (a 48 pt target that opens them), saved, a reminder, and the
// reactions. The message's own spoken name says all of it, and the screen
// reader's named actions open the quote and the replies
// (NativeMessageActions `extraActions`), so these painted copies stay out of
// the accessibility tree.

type Reaction = { kind: string; glyph?: string; emoji?: string; mine?: boolean; count?: number };

/** How far below the bubble its corner row reaches, so the next message clears it. */
export function bubbleMarksClearance({ replies }: { replies: number }): number {
  return replies > 0 ? minimumTouchTarget / 2 : spacing.md;
}

export function BubbleCornerMarks({ mine, replies, onOpenReplies, onLongPress, saved, reminder, reactions }: {
  mine: boolean;
  replies: number;
  onOpenReplies: () => void;
  /** Press and hold opens the message's menu, as it does on the bubble. */
  onLongPress?: () => void;
  saved: boolean;
  reminder: boolean;
  reactions: readonly Reaction[];
}) {
  const theme = useTheme();
  const reacted = reactions.some((entry) => (entry.count ?? 0) > 0);
  if (!replies && !saved && !reminder && !reacted) return null;
  const quiet = { backgroundColor: theme.card, borderColor: theme.border };
  return (
    <View pointerEvents="box-none" style={[styles.row, mine ? styles.rowMine : styles.rowTheirs]}>
      {replies > 0 ? (
        <Pressable
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onPress={onOpenReplies}
          onLongPress={onLongPress}
          delayLongPress={500}
          style={styles.target}
          testID="bubble-replies-mark"
        >
          {({ pressed }) => (
            <View style={[styles.mark, quiet, pressed ? { backgroundColor: theme.muted } : null]}>
              <Ionicons name="chatbubble-outline" size={13} color={theme.foreground} />
              <Text accessible={false} maxFontSizeMultiplier={CHIP_TEXT_CAP} style={[styles.count, { color: theme.foreground }]}>{String(replies)}</Text>
            </View>
          )}
        </Pressable>
      ) : null}
      {saved ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[styles.mark, quiet]} testID="bubble-saved-mark">
          <Ionicons name="bookmark" size={13} color={theme.foreground} />
        </View>
      ) : null}
      {reminder ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[styles.mark, quiet]} testID="bubble-reminder-mark">
          <Ionicons name="notifications" size={13} color={theme.foreground} />
        </View>
      ) : null}
      {reacted ? <ReactionCornerMark entries={reactions} /> : null}
    </View>
  );
}

/** A reply's one-line quote of what it answers, at the top inside its bubble. */
export function BubbleQuote({ heading, text, onPress, onLongPress }: { heading: string; text?: string | null; onPress: () => void; onLongPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={500}
      style={({ pressed }) => [styles.quote, { borderLeftColor: theme.primary }, pressed ? { opacity: 0.7 } : null]}
      testID="bubble-quote"
    >
      <Text numberOfLines={1} style={[styles.quoteHeading, { color: theme.foreground }]}>{heading}</Text>
      {text ? <Text numberOfLines={1} style={[styles.quoteText, { color: theme.foreground }]}>{text}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // A 48 pt row centred on the bubble's lower edge: each mark overlaps the
  // corner by half its height, and the replies mark's target is the full row.
  // It starts at the bubble's outer corner and grows toward the middle of the
  // screen (#13576 r1), so on a short bubble it runs into free space rather
  // than past the screen's edge; the marks never shrink.
  row: { position: 'absolute', bottom: -minimumTouchTarget / 2, height: minimumTouchTarget, alignItems: 'center', gap: spacing.xs },
  rowTheirs: { left: -spacing.xs, flexDirection: 'row' },
  rowMine: { right: -spacing.xs, flexDirection: 'row-reverse' },
  target: { flexShrink: 0, minWidth: minimumTouchTarget, height: minimumTouchTarget, alignItems: 'center', justifyContent: 'center' },
  mark: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 24, minWidth: 24, justifyContent: 'center', paddingHorizontal: 6, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth },
  count: { fontSize: 12, lineHeight: 16, ...typeface.control },
  // A 48 pt target: the author line and one line of what it answers, set off
  // by a thin bar in the bubble's own fill.
  quote: { minHeight: minimumTouchTarget, justifyContent: 'center', borderLeftWidth: 3, paddingLeft: spacing.sm, marginBottom: spacing.xs },
  quoteHeading: { fontSize: 12, lineHeight: 17, ...typeface.controlStrong },
  quoteText: { fontSize: 14, lineHeight: 19 },
});

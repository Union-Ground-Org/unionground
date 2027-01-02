import { StyleSheet, View } from 'react-native';

import { Text } from './Text';
import { StatusPill } from './StatusPill';
import { Button } from './ui';
import type { StatusTone } from '../theme/statusRamp';
import { useTheme } from '../theme/ThemeProvider';
import { level1 } from '../theme/elevation';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// REQ-UNIONGROUND-CONVERSATION-LINKED-ITEM-CARD-20261209 (#13643):
// an item named in a conversation sits in its flow, right after the
// message, as a small card: the kind word, the item's title in bold, and one
// row with a pill for when it is due and one button that opens it. No outline
// and no pointed corner, like the soft bubbles beside it; the card's own
// surface and the standard card shadow (level 1) set it apart. Shown only to a
// reader who may open the item; the screen decides that and passes no card
// otherwise. A screen reader reads the kind, title and due state as one item,
// then the button. #13649: a finished, late or closed task keeps the same card,
// and the pill says Done, Past due or Closed in its status tone (2.8;
// taskStatusTone) in place of the due date. A closed card has no button when
// there is nowhere to open it. #14123: tasks and saved forms alike (the kind
// word says which), and the card attached to a message being written carries
// Remove instead.

export function ConversationItemCard({ kindLabel, title, dueLabel, state = null, openLabel = null, onOpen = null, removeLabel = null, onRemove = null, testID }: {
  /** "Task" or "Form" in the language on screen. */
  kindLabel: string;
  title: string;
  /** "Due Fri", or null when the item has no date still to come. */
  dueLabel: string | null;
  /** A finished, late or closed item's word and tone; it takes the due pill's place. */
  state?: { label: string; tone: StatusTone } | null;
  /** "Open task" or "Open form" in the language on screen; no button without it. */
  openLabel?: string | null;
  onOpen?: (() => void) | null;
  /** "Remove" on the card attached to a message not sent yet. */
  removeLabel?: string | null;
  onRemove?: (() => void) | null;
  testID?: string;
}) {
  const theme = useTheme();
  const opens = Boolean(openLabel && onOpen);
  const removes = Boolean(removeLabel && onRemove);
  return (
    <View testID={testID} style={[styles.card, level1, { backgroundColor: theme.card }]}>
      <View accessible accessibilityLabel={[kindLabel, title, state ? state.label : dueLabel].filter(Boolean).join(', ')}>
        <Text style={[styles.kind, { color: theme.mutedForeground }]}>{kindLabel}</Text>
        <Text style={[styles.title, { color: theme.cardForeground }]}>{title}</Text>
      </View>
      {state || dueLabel || opens || removes ? <View style={styles.row}>
        {state ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <StatusPill label={state.label} tone={state.tone} />
          </View>
        ) : dueLabel ? (
          <View style={[styles.pill, { backgroundColor: theme.secondary }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Text style={[styles.pillText, { color: theme.foreground }]}>{dueLabel}</Text>
          </View>
        ) : null}
        {opens && openLabel && onOpen ? (
          <View style={styles.action}>
            <Button label={openLabel} accessibilityLabel={`${openLabel}: ${title}`} onPress={onOpen} fitWords />
          </View>
        ) : null}
        {removes && removeLabel && onRemove ? (
          <View style={styles.action}>
            <Button label={removeLabel} accessibilityLabel={`${removeLabel}: ${title}`} variant="quiet" onPress={onRemove} fitWords />
          </View>
        ) : null}
      </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs, marginTop: spacing.xs },
  kind: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  title: { fontSize: 16, lineHeight: 21, ...typeface.controlStrong },
  // Wraps at the largest text sizes so nothing is clipped: the pill above, the button below.
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  pill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  pillText: { fontSize: 13, lineHeight: 18, ...typeface.controlStrong },
  action: { marginLeft: 'auto', flexShrink: 1 },
});

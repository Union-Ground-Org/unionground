import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ConversationItemCard } from '../../components/ConversationItemCard';
import { Body, Button } from '../../components/ui';
import type { NamedItem, NamedItemCardModel } from '../../lib/conversationNamedItems';
import { useNativeUi } from '../../lib/useNativeUi';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';

// #14123: the parts both conversation screens (private and steward, and peer)
// share for named items: the cards after a message, the + in the message field
// and the item attached to the message being written.

/** The cards right after one message. A task opens its own screen; a form opens read-only in the conversation. */
export function MessageItemCards({ cards, onOpenForm }: { cards: readonly NamedItemCardModel[]; onOpenForm: (formID: string) => void }) {
  const router = useRouter();
  const { t } = useNativeUi();
  return <>{cards.map((card) => {
    const open = card.open;
    return <ConversationItemCard
      key={card.key}
      testID={`conversation-${card.kind}-${card.key.slice(card.kind.length + 1)}`}
      kindLabel={card.kind === 'task' ? t('Task') : t('Form')}
      title={card.title}
      dueLabel={card.dueLabel}
      state={card.state}
      openLabel={open ? (card.kind === 'task' ? t('Open task') : t('Open form')) : null}
      onOpen={open ? () => { if (open.kind === 'task') router.push(open.route as never); else onOpenForm(open.formID); } : null}
    />;
  })}</>;
}

/** Why the conversation's cards are not shown, with Retry (a failed read hides them rather than show stale access). */
export function MessageItemCardsFailure({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  if (!failed) return null;
  return <View style={styles.failure}>
    <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t('Linked items could not be checked. Retry to check your access.')}</Body>
    <Button label={t('Retry')} variant="secondary" onPress={onRetry} />
  </View>;
}

/** + in the message field: opens the task and form picker; busy (not blocked) while a message is going. */
export function AttachItemButton({ onPress, sending = false }: { onPress: () => void; sending?: boolean }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={t('Attach a task or form')}
    accessibilityState={{ disabled: sending, busy: sending }}
    disabled={sending}
    onPress={onPress}
    style={({ pressed }) => [styles.attach, { opacity: sending ? 0.5 : pressed ? 0.7 : 1 }]}
  >
    <Ionicons name="add" size={24} color={theme.primary} />
  </Pressable>;
}

/**
 * The item going with the message being written: its card with Remove, the
 * no-access notice, and, while a reply or an edit is being written, the plain
 * line that the item waits for the next new message (ledger 1712 (f)).
 */
export function AttachedItem({ item, onRemove, waitsForNewMessage = false }: { item: NamedItem; onRemove: (() => void) | null; waitsForNewMessage?: boolean }) {
  const { t } = useNativeUi();
  return <View style={styles.attached}>
    <ConversationItemCard kindLabel={item.kind === 'task' ? t('Task') : t('Form')} title={item.title} dueLabel={null}
      removeLabel={onRemove ? t('Remove attached item') : null} onRemove={onRemove} testID="conversation-attached-item" />
    <Body muted>{t('Sharing this item grants no access.')}</Body>
    {waitsForNewMessage ? <Body>{t('The attached item goes with your next new message, not with this reply or edit.')}</Body> : null}
  </View>;
}

const styles = StyleSheet.create({
  failure: { gap: spacing.xs },
  attach: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  attached: { gap: spacing.xs },
});

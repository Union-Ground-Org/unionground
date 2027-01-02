import { useEffect, useId, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '../components/Text';
import { Body, Button } from '../components/ui';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useAlertAnnouncement } from '../lib/useAlertAnnouncement';
import { useNativeUi } from '../lib/useNativeUi';
import type { MemberMessage } from '../models/member';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// REQ-UNIONGROUND-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206
// (#12620): the reader's Archived list at the top of a direct conversation,
// closed until opened, oldest first, each with Bring back. Archive is the
// reader's own view: bringing a message back changes nothing for anyone else. A
// removed message shows its tombstone here too, never text (ledger 1634).

type Props = {
  archived: readonly MemberMessage[];
  ready: boolean;
  failed: boolean;
  onRestore: (messageID: string) => Promise<{ stale?: boolean } | void>;
  onRetry: () => void;
  onRefused?: () => void;
  onOpenChange?: (open: boolean) => void;
  senderName: (message: MemberMessage) => string;
  bodyText: (message: MemberMessage) => string;
  isRemoved: (message: MemberMessage) => boolean;
  formatTime: (iso: string) => string;
};

export function NativeArchivedMessagesPanel({
  archived,
  ready,
  failed,
  onRestore,
  onRetry,
  onRefused,
  onOpenChange,
  senderName,
  bodyText,
  isRemoved,
  formatTime,
}: Props) {
  const theme = useTheme();
  const { locale, t } = useNativeUi();
  const [open, setOpen] = useState(false);
  const [busyID, setBusyID] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [allBack, setAllBack] = useState(false);
  const working = useRef(false);
  const mounted = useRef(true);
  const archivedRef = useRef(archived);
  archivedRef.current = archived;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The "all back" line only answers the last Bring back; a list that fills
  // again drops it.
  useEffect(() => {
    if (archived.length > 0) setAllBack(false);
  }, [archived.length]);

  useAlertAnnouncement(failure);
  // The "all back" outcome is spoken once, on both phones, through the shared
  // queue this panel owns: unmounting it (the conversation, account or reader
  // changed; the parent keys it by that scope) cancels words not yet spoken.
  // The line itself carries no live region, so TalkBack does not say it twice.
  const announce = useAccessibilityAnnouncementQueue(`archived-messages:${useId()}`);

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    onOpenChange?.(next);
  }

  async function bringBack(message: MemberMessage) {
    if (working.current) return;
    working.current = true;
    setBusyID(message.id);
    setFailure(null);
    try {
      const outcome = await onRestore(message.id);
      if (!mounted.current || (outcome && outcome.stale)) return;
      void haptics.success();
      // Check the latest archived rows after the
      // restore settles so a message archived while awaiting confirmation is
      // never hidden by a stale pre-request count.
      const remaining = archivedRef.current.some((row) => row.id !== message.id);
      if (!remaining) {
        setAllBack(true);
        setOpen(false);
        announce(t('Every archived message is back in the conversation.'));
      }
    } catch (error: unknown) {
      if (!mounted.current) return;
      setFailure(t('The message was not brought back. Try again.'));
      void haptics.warning();
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === '42501') {
        onRefused?.();
      }
    } finally {
      working.current = false;
      if (mounted.current) setBusyID(null);
    }
  }

  if (failed && !ready) {
    return (
      <View style={styles.container}>
        <Body accessibilityRole="alert" style={{ color: theme.destructive }}>
          {t('Archived messages could not be checked, so every message is shown.')}
        </Body>
        <Button label={t('Try again')} variant="secondary" onPress={onRetry} />
      </View>
    );
  }

  if (archived.length === 0) {
    return allBack ? (
      <View style={styles.container}>
        <Text style={[styles.body, { color: theme.mutedForeground }]}>
          {t('Every archived message is back in the conversation.')}
        </Text>
      </View>
    ) : null;
  }

  const toggleLabel = archived.length === 1
    ? t('Archived (1)')
    : t('Archived ({count})', { count: archived.length.toLocaleString(locale) });

  return (
    <View style={styles.container} accessibilityLabel={t('Archived messages')}>
      <Button
        label={toggleLabel}
        variant="secondary"
        expanded={open}
        onPress={toggleOpen}
        testID="archived-messages-toggle"
      />
      {open ? (
        <View style={[styles.panel, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Body muted>
            {t('Only you see this list. Older messages move here on their own so the conversation shows the newest ones. Bringing one back changes nothing for anyone else.')}
          </Body>
          {failure ? (
            <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{failure}</Body>
          ) : null}
          <View style={styles.list}>
            {archived.map((message, index) => {
              const name = senderName(message);
              const body = bodyText(message);
              const removed = isRemoved(message);
              const time = formatTime(message.createdAt);
              const otherBusy = busyID !== null && busyID !== message.id;
              return (
                <View
                  key={message.id}
                  style={[
                    styles.row,
                    index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingTop: spacing.md } : null,
                  ]}
                >
                  <View style={styles.rowBody}>
                    {name ? <Text style={[styles.sender, { color: theme.foreground }]}>{name}</Text> : null}
                    <Text style={[styles.body, removed ? styles.bodyRemoved : null, { color: removed ? theme.mutedForeground : theme.foreground }]}>
                      {body}
                    </Text>
                    <Text style={[styles.time, { color: theme.mutedForeground }]}>{time}</Text>
                  </View>
                  <Button
                    label={t('Bring back')}
                    accessibilityLabel={name ? t('Bring back message from {name}', { name }) : t('Bring back')}
                    variant="secondary"
                    busy={busyID === message.id}
                    disabled={otherBusy}
                    disabledReason={otherBusy ? t('Wait until the message being brought back is done.') : undefined}
                    onPress={() => { void bringBack(message); }}
                  />
                </View>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm, paddingBottom: spacing.md },
  panel: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.md, gap: spacing.md },
  list: { gap: spacing.md },
  row: { gap: spacing.sm },
  rowBody: { gap: spacing.xs },
  sender: { fontSize: 14, lineHeight: 19, ...typeface.controlStrong },
  body: { fontSize: 15, lineHeight: 21 },
  bodyRemoved: { fontStyle: 'italic' },
  time: { fontSize: 12, lineHeight: 16, ...typeface.bodyMedium },
});

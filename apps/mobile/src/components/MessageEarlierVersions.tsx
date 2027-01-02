import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { messageRevisionsFailure, offersEarlierVersions } from '../../../../src/features/messaging/messageRevisions.js';
import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import type { NativeUiText } from '../lib/nativeUiCopy';
import { withReadDeadline } from '../lib/readDeadline';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';

// #12666: the earlier versions of an edited staff message in a conversation.
// The word Edited inside the bubble is
// the control (EditedControl, a 48 pt target, and the row's named screen-reader
// action), and the list opens under the bubble (MessageEarlierVersions). The
// web inbox and steward desk read the same versions
// (src/components/MessageEarlierVersions.jsx) through
// public.list_member_message_revisions. A member's own message, a removed one
// and an unedited one offer nothing. A refused or failed read says why in
// place, never as an empty list, and a read that never answers reaches the same
// retryable failure at the app's read deadline. On iPhone the result is spoken
// (VoiceOver has no live regions); Android's live regions speak it.
export type MessageRevision = { revision: number; body: string; replacedAt: string | null };
type RevisionMessage = { id: string; senderKind?: string | null; editedAt?: string | null; redactedAt?: string | null };
type Failure = 'stepUp' | 'signIn' | 'unavailable' | 'failed';
type Read = { status: 'idle' } | { status: 'loading' } | { status: 'loaded'; revisions: MessageRevision[] } | { status: 'failed'; reason: Failure };
type Props = {
  message: RevisionMessage;
  open: boolean;
  load: (messageID: string) => Promise<MessageRevision[]>;
  t: NativeUiText;
  formatMoment: (value: string) => string;
  align: 'start' | 'end';
};

/** True when the message has earlier versions a reader may open. */
export function hasEarlierVersions(message: RevisionMessage): boolean {
  return offersEarlierVersions(message);
}

/**
 * The word Edited inside the bubble, as the control that opens the earlier
 * versions. Hidden from screen readers like the bubble's quote: the row's
 * named action does the same for them. A hold on it opens the message's menu,
 * with the same delay as the bubble's other controls.
 */
export function EditedControl({ open, onToggle, onLongPress, t, align }: { open: boolean; onToggle: () => void; onLongPress?: () => void; t: NativeUiText; align: 'start' | 'end' }) {
  const theme = useTheme();
  return (
    <Pressable
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={onToggle}
      onLongPress={onLongPress}
      delayLongPress={500}
      testID="edited-control"
      style={({ pressed }) => [styles.edited, align === 'end' ? styles.alignEnd : styles.alignStart, pressed ? { opacity: 0.7 } : null]}
    >
      <Text style={[styles.editedLabel, { color: theme.primary }]}>{t('Edited')} {open ? '⌃' : '›'}</Text>
    </Pressable>
  );
}

/** The earlier versions, under the bubble while `open`. */
export function MessageEarlierVersions(props: Props) {
  if (!offersEarlierVersions(props.message) || !props.open) return null;
  return <EarlierVersions key={`${props.message.id}:${props.message.editedAt ?? ''}`} {...props} />;
}

function failureText(reason: Failure, t: NativeUiText): string {
  if (reason === 'stepUp') return t('Sign in with your password to see earlier versions.');
  if (reason === 'signIn') return t('Sign in and complete the second verification step to see earlier versions.');
  if (reason === 'unavailable') return t("This message is no longer available, so its earlier versions can't be shown.");
  return t('Earlier versions could not be loaded.');
}

function EarlierVersions({ message, load, t, formatMoment, align }: Props) {
  const theme = useTheme();
  // The app's one announcement path: owned by this open list, so closing it
  // cancels a result that has not been spoken yet.
  const announce = useAccessibilityAnnouncementQueue(`earlier-versions:${message.id}`);
  const speak = (text: string) => { if (Platform.OS === 'ios') announce(text); };
  const [read, setRead] = useState<Read>({ status: 'idle' });
  const request = useRef(0);
  // Read once each time the list opens; closing it drops an answer in flight.
  useEffect(() => {
    void fetchVersions();
    return () => { request.current += 1; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- one read per opening

  async function fetchVersions() {
    const version = ++request.current;
    setRead({ status: 'loading' });
    try {
      const revisions = await withReadDeadline(load(message.id));
      if (version !== request.current) return;
      setRead({ status: 'loaded', revisions });
      speak(revisions.length === 0 ? t('No earlier text was kept for this message.') : t('Earlier versions shown: {count}', { count: revisions.length }));
    } catch (error) {
      if (version !== request.current) return;
      const reason = messageRevisionsFailure(error) as Failure;
      setRead({ status: 'failed', reason });
      speak(failureText(reason, t));
    }
  }

  return (
    <View style={[styles.wrap, align === 'end' ? styles.alignEnd : styles.alignStart]}>
      <View accessibilityLabel={t('Earlier versions of this message')} style={[styles.panel, { borderLeftColor: theme.border }]}>
        {read.status === 'idle' || read.status === 'loading'
          ? <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.mutedForeground }]}>{t('Loading earlier versions…')}</Text>
          : read.status === 'failed'
            ? <View>
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.note, styles.failure, { color: theme.destructive }]}>{failureText(read.reason, t)}</Text>
              {read.reason === 'failed' ? <Pressable accessibilityRole="button" accessibilityLabel={t('Try again')} onPress={() => { void fetchVersions(); }} style={styles.toggle}>
                <Text style={[styles.toggleLabel, { color: theme.primary }]}>{t('Try again')}</Text>
              </Pressable> : null}
            </View>
            : read.revisions.length === 0
              ? <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.mutedForeground }]}>{t('No earlier text was kept for this message.')}</Text>
              : <View>
                <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.mutedForeground }]}>{t('Staff messages are kept as part of the record. Oldest first; the current text is shown above.')}</Text>
                {read.revisions.map((revision) => <View key={revision.revision} style={styles.item}>
                  <Text style={[styles.when, { color: theme.mutedForeground }]}>{t('Version {revision}, replaced {time}', {
                    revision: revision.revision,
                    time: revision.replacedAt ? formatMoment(revision.replacedAt) : t('Time unavailable'),
                  })}</Text>
                  <Text selectable style={[styles.body, { color: theme.foreground }]}>{revision.body}</Text>
                </View>)}
              </View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { maxWidth: '100%' },
  // A 48 pt target, drawn as the bubble's one small line: the negative margins
  // keep the bubble its size, as the quote's target does on its own row.
  edited: { minHeight: minimumTouchTarget, marginVertical: -spacing.sm - 4, justifyContent: 'center' },
  editedLabel: { fontSize: 12, lineHeight: 16, textDecorationLine: 'underline', ...typeface.controlStrong },
  alignStart: { alignSelf: 'flex-start' },
  alignEnd: { alignSelf: 'flex-end' },
  toggle: { minHeight: minimumTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.xs },
  toggleLabel: { fontSize: 14, lineHeight: 19, textDecorationLine: 'underline', ...typeface.controlStrong },
  panel: { marginTop: spacing.xs, paddingLeft: spacing.sm, borderLeftWidth: 3, gap: spacing.xs },
  note: { fontSize: 13, lineHeight: 18 },
  failure: { ...typeface.controlStrong },
  item: { marginTop: spacing.xs },
  when: { fontSize: 12, lineHeight: 16, ...typeface.controlStrong },
  body: { fontSize: 15, lineHeight: 21 },
});

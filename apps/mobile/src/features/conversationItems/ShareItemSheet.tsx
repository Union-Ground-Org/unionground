import { useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { StyleSheet, View, type View as NativeView } from 'react-native';

import { createOperationKeys } from '../../../../../src/lib/operationKey.js';
import { BottomSheet } from '../../components/BottomSheet';
import { SheetAnswer } from '../../components/SheetAnswer';
import { ConversationItemCard } from '../../components/ConversationItemCard';
import { TextInput } from '../../components/Text';
import { Body, Button } from '../../components/ui';
import { namedItemRefusal, newOperationID, type NamedItem, type NamedItemKind, type ShareDestination } from '../../lib/conversationNamedItems';
import { useNativeUi } from '../../lib/useNativeUi';
import { useAlertAnnouncement } from '../../lib/useAlertAnnouncement';
import { useTheme } from '../../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../theme/tokens';
import { peerConversationsChanged } from '../../services/peerConversations';
import { useConversationItemsApi } from './useConversationItemsApi';
import { useStepUpText } from '../../lib/stepUpText';
import { useClosedSheetWords } from '../../lib/closedSheetWords';
import { defineRetainedSurface } from '../../lib/resumeDraftHolder';

// #14123: Share in a conversation on a
// task or a saved form opens this sheet over the item: the conversations the
// person may write in under the worn hat, a message field, the item's card with
// Remove, the notice that sharing grants no access, and Send. The item is read
// again first, so one the person may no longer open is refused before anything
// is written. A failed send keeps the text and the item and offers Retry with
// the same operation key, so a send whose answer was lost is never written
// twice; a sent message offers Open conversation.

export const CONVERSATION_ITEM_BODY_MAX = 4000;

type Failure = 'load' | 'send' | 'item' | 'destination' | 'required';
const failureWords = {
  load: 'These conversations could not be loaded. Retry to check your current access.',
  send: 'The message was not confirmed. Your text and attached item are kept. Retry to check the result safely.',
  item: 'This item is no longer available to you. Remove it or retry after checking your access.',
  destination: 'You can no longer write in that conversation. Choose another one.',
  required: 'Choose a conversation and write a message to send.',
} as const;

// #16042: the message waits when the sheet is closed, for this item only, with
// the operation keys of its sends: one whose answer was lost is retried, not
// written twice.
type SharedText = { body: string; choice: string | null; chosen: ShareDestination | null; withoutItem: boolean };
/** The words and the conversation of one send: `unconfirmed` is the one without an answer, whatever was typed since. */
type SentWords = { text: string; choice: string | null };
type ShareWords = SharedText & { keys: ReturnType<typeof createOperationKeys>; unconfirmed: SentWords | null };
const sameSend = (left: SentWords | null | undefined, right: SentWords) => left?.text === right.text && left.choice === right.choice;
const shareWordsSurface = defineRetainedSurface<ShareWords>('share-item');

// #16428: a send can be answered after its sheet went and another was opened on
// the same words. The open one shares that send's keys, and hears of it here.
type Arrived = { keys: ShareWords['keys']; choice: string | null; text: string; destination: ShareDestination; messageID: string };
const openSheets = new Set<(arrived: Arrived) => void>();

// The haptics service loads with a plain require at first use, as the
// operation key's expo-crypto does (newOperationID), so opening the sheet loads
// no native module until a send happens.
function feel(kind: 'success' | 'warning') {
  void (require('../../services/haptics') as typeof import('../../services/haptics')).haptics[kind]();
}

export function ShareItemSheet({ kind, id, onClose, onShown, onSent, returnFocusRef }: { kind: NamedItemKind; id: string; onClose: () => void; onShown?: () => void; onSent?: () => void; returnFocusRef?: RefObject<NativeView | null> }) {
  const theme = useTheme();
  const router = useRouter();
  const { t, language } = useNativeUi();
  const { api } = useConversationItemsApi();
  const [attached, setAttached] = useState<NamedItem | null>(null);
  const [rows, setRows] = useState<ShareDestination[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [kept, changeKept] = useClosedSheetWords(shareWordsSurface, `${kind}:${id}`, 'organization');
  const [choice, setChoice] = useState(kept?.choice ?? null);
  const [body, setBody] = useState(kept?.body ?? '');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sent, setSent] = useState<{ destination: ShareDestination; messageID: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const alive = useRef(true);
  const working = useRef(false);
  const [keys] = useState(() => kept?.keys ?? createOperationKeys(newOperationID, { maxAgeMs: Infinity }));
  const unconfirmed = useRef(kept?.unconfirmed ?? null);
  // A card the member took off stays off, and the conversation they chose is
  // listed even if it was on a later page (the website's ShareItemSheet).
  const returned = useRef<{ chosen: ShareDestination | null; withoutItem: boolean } | null>(kept);
  const loaded = useRef(false);
  const destination = rows.find((row) => `${row.kind}:${row.id}` === choice) ?? null;
  const typed = (): SharedText | null => (body.trim() && !sent ? { body, choice, chosen: destination ?? returned.current?.chosen ?? null, withoutItem: loaded.current ? !attached : returned.current?.withoutItem ?? false } : null);
  const typedSend = useStepUpText<SharedText>(`share-item:${kind}:${id}`, typed,
    (words) => { setBody(words.body); setChoice(words.choice); returned.current = { chosen: words.chosen, withoutItem: words.withoutItem }; });
  useEffect(() => {
    if (sent) return;
    const words = typed();
    changeKept(() => words && { ...words, keys, unconfirmed: unconfirmed.current });
    // Written on each change of what the person typed, chose or took off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, choice, destination, attached, sent, changeKept, keys]);
  // Coming back to the app reads the lists again, which changes neither.
  const picked = useRef({ chosen: destination, withoutItem: false });
  useLayoutEffect(() => { picked.current = { chosen: destination, withoutItem: !attached }; });
  useEffect(() => () => { alive.current = false; }, []);
  useAlertAnnouncement(failure ? t(failureWords[failure]) : null);
  // Reading the lists again ends neither: a send whose answer was lost waits
  // for its Retry, with the same key, and a message that is sent stays sent.
  const done = useRef(false);
  const sending = useRef(false);
  const waiting = () => loaded.current && unconfirmed.current !== null && !sending.current;
  const tell = (what: Failure | null) => setFailure(done.current ? null : waiting() ? 'send' : what);
  useEffect(() => {
    if (!api || done.current) return undefined;
    let active = true;
    setLoading(true); tell(null);
    Promise.all([api.item(kind, id, language), api.conversations(null)]).then(([fresh, page]) => {
      if (!active) return;
      if (!fresh) { tell('item'); return; }
      const before = returned.current ?? (loaded.current ? picked.current : null);
      returned.current = null;
      loaded.current = true;
      setAttached(before?.withoutItem ? null : fresh); setCursor(page.nextCursor);
      setRows(before?.chosen && !page.items.some((row) => row.kind === before.chosen?.kind && row.id === before.chosen.id) ? [before.chosen, ...page.items] : page.items);
      if (waiting()) tell('send');
    }).catch(() => { if (active) tell('load'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // `tell` reads only refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, kind, id, language, revision]);

  const arrive = useRef((_arrived: Arrived) => {});
  useLayoutEffect(() => {
    arrive.current = (arrived) => {
      if (arrived.keys !== keys || done.current) return;
      const own = unconfirmed.current;
      if (sameSend({ text: body.trim(), choice }, arrived)) {
        unconfirmed.current = null;
        keys.settle(intentOf(arrived.text));
        done.current = true;
        setSent({ destination: arrived.destination, messageID: arrived.messageID });
        onSent?.();
        setFailure(null);
        // The answer of an earlier send says nothing about a later one of this window.
      } else if (sameSend(own, arrived)) {
        unconfirmed.current = null;
        setFailure((shown) => (shown === 'send' ? null : shown));
      }
    };
  });
  useEffect(() => {
    const hear = (arrived: Arrived) => arrive.current(arrived);
    openSheets.add(hear);
    return () => { openSheets.delete(hear); };
  }, []);

  const intentOf = (text: string) => JSON.stringify([choice, text, attached?.kind ?? null, attached?.id ?? null]);
  const more = async () => {
    if (!api || working.current || !cursor) return;
    working.current = true; setLoading(true); tell(null);
    try {
      const page = await api.conversations(cursor);
      if (alive.current) { setRows((previous) => [...previous, ...page.items.filter((row) => !previous.some((seen) => seen.kind === row.kind && seen.id === row.id))]); setCursor(page.nextCursor); }
    } catch { if (alive.current) tell('load'); } finally {
      working.current = false;
      if (alive.current) setLoading(false);
    }
  };
  const send = async () => {
    if (!api || working.current) return;
    const text = body.trim();
    if (!destination || !text) { setFailure('required'); return; }
    const intent = intentOf(text);
    working.current = true; sending.current = true; setBusy(true); setFailure(null);
    // Marked before the answer: the page can be taken away while it is awaited.
    const mine: SentWords = { text, choice };
    const mark = (open: boolean) => {
      unconfirmed.current = open ? mine : null;
      changeKept((now) => (now && (open ? now.body.trim() === text : sameSend(now.unconfirmed, mine)) ? { ...now, unconfirmed: open ? mine : null } : now));
    };
    mark(true);
    try {
      // The same words for another conversation have not been sent there.
      const result = await typedSend((typed) => typed.body.trim() === text && (!typed.choice || typed.choice === choice),
        () => api.send({ kind: destination.kind, conversationID: destination.id, body: text, item: attached, operationID: keys.keyFor(intent) }));
      // A sheet opened again meanwhile still offers these words: its retry must carry this key.
      if (alive.current) keys.settle(intent);
      // Other words, or the same for another conversation, chosen since in a
      // sheet opened again, are still to be sent.
      let others = false;
      changeKept((now) => {
        others = Boolean(now?.body.trim()) && !sameSend({ text: now!.body.trim(), choice: now!.choice }, mine);
        return !others || !now ? null : sameSend(now.unconfirmed, mine) ? { ...now, unconfirmed: null } : now;
      });
      unconfirmed.current = null; done.current = true;
      if (!others) onSent?.();
      if (destination.kind === 'peer') peerConversationsChanged();
      if (!alive.current) {
        for (const hear of openSheets) hear({ keys, choice, text, destination, messageID: result.messageID });
        return;
      }
      setSent({ destination, messageID: result.messageID }); setFailure(null);
      feel('success');
    } catch (error) {
      const refused = namedItemRefusal(error);
      if (refused) mark(false);
      if (!alive.current || done.current) return;
      // Not chosen any more, so no later read of the lists puts it back.
      if (refused === 'conversation') setChoice(null);
      setFailure(refused === 'conversation' ? 'destination' : refused === 'item' ? 'item' : 'send');
      feel('warning');
    } finally {
      working.current = false; sending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const openConversation = () => {
    if (!sent) return;
    const { destination: where, messageID } = sent;
    onClose();
    router.push((where.kind === 'peer' ? `/peer-conversation/${encodeURIComponent(where.id)}` : `/conversation/${encodeURIComponent(where.id)}?message=${encodeURIComponent(messageID)}`) as never);
  };
  const kindLabel = (row: ShareDestination) => (row.kind === 'peer' ? t('Private conversation') : row.surface === 'steward' ? t('Committee desk conversation') : t('The committee conversation'));
  return (
    <BottomSheet open title={t('Share in a conversation')} onClose={() => { if (!working.current) onClose(); }} onShown={onShown} returnFocusRef={returnFocusRef} testID="share-item-sheet"
      footer={sent ? null : <Button label={t('Send')} busy={busy} disabled={loading || !destination || !body.trim()} disabledReason={t(failureWords.required)} onPress={() => { void send(); }} />}>
      <View style={styles.body}>
        {sent ? <>
          <Body accessibilityRole="text">{t('Message sent.')}</Body>
          <Button label={t('Open conversation')} variant="secondary" onPress={openConversation} />
        </> : <>
          {loading && rows.length === 0 ? <Body muted>{t('Loading…')}</Body> : null}
          {rows.length > 0 ? (
            <View accessibilityRole="radiogroup" accessibilityLabel={t('Choose a conversation')} style={styles.rows}>
              {rows.map((row) => {
                const key = `${row.kind}:${row.id}`;
                const name = row.title || t('Conversation name unavailable');
                return <Button key={key} label={name} accessibilityLabel={`${name}, ${kindLabel(row)}`} selected={choice === key} variant="secondary" disabled={busy} disabledReason={t('Wait for the current action to finish.')} onPress={() => setChoice(key)} fitWords />;
              })}
            </View>
          ) : null}
          {!loading && failure !== 'load' && rows.length === 0 && !cursor ? <Body muted>{t('No conversations you can write in.')}</Body> : null}
          {cursor ? <Button label={t('Show more')} variant="secondary" busy={loading} onPress={() => { void more(); }} /> : null}
          <TextInput
            accessibilityLabel={t('Message')}
            placeholder={t('Message')}
            placeholderTextColor={theme.quietForeground}
            multiline
            editable={!busy}
            maxLength={CONVERSATION_ITEM_BODY_MAX}
            value={body}
            onChangeText={(value) => { setBody(value); if (failure === 'required') setFailure(null); }}
            keyboardAppearance={theme.appearance}
            selectionColor={theme.primary}
            style={[styles.input, { color: theme.foreground, backgroundColor: theme.input, borderColor: theme.border }]}
          />
          <Body muted>{t('Up to 4,000 characters.')}</Body>
          {attached ? <ConversationItemCard kindLabel={attached.kind === 'task' ? t('Task') : t('Form')} title={attached.title} dueLabel={null}
            removeLabel={busy || failure === 'send' ? null : t('Remove attached item')} onRemove={busy || failure === 'send' ? null : () => setAttached(null)} /> : null}
          {/* Ledger 1712 (d): after a send that was not confirmed, the item stays
              until Retry answers, so the retry keeps the same operation key and
              a message the server did write is never written twice. */}
          <Body muted>{t('Sharing this item grants no access.')}</Body>
        </>}
        {failure ? (
          <SheetAnswer answer={failure} style={styles.failure}>
            <Body accessibilityRole="alert" style={{ color: theme.destructive }}>{t(failureWords[failure])}</Body>
            {failure === 'load' || failure === 'item' && !attached ? <Button label={t('Retry')} variant="secondary" onPress={() => setRevision((value) => value + 1)} /> : null}
            {failure === 'send' ? <Button label={t('Retry')} variant="secondary" busy={busy} onPress={() => { void send(); }} /> : null}
          </SheetAnswer>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  rows: { gap: spacing.xs },
  failure: { gap: spacing.xs },
  input: { minHeight: minimumTouchTarget * 2, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
});

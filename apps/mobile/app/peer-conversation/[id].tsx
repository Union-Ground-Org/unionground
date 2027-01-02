import { DemoMessageEchoes } from '../../src/components/DemoMessageEchoes';
import { SystemBButtons } from '../../src/theme/buttonSystem';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AppState, Pressable, StyleSheet, View, useWindowDimensions, type ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PinnedHeaderScreen, type ConversationPerson, type PinnedHeaderMore } from '../../src/components/PinnedHeader';
import { ProfilePhoto } from '../../src/features/ProfilePhoto';
import { useRevealAboveKeyboard } from '../../src/components/ScreenKeyboardReveal';
import { Text, TextInput } from '../../src/components/Text';
import { Body, Button, Notice, Screen, StateMessage } from '../../src/components/ui';
import { channelOpensAtNewest } from '../../src/lib/chromeGeometry';
import { composerMaxHeight, conversationCountShows, conversationGroups } from '../../src/lib/conversationGroups';
import { useAccessibilityAnnouncementQueue } from '../../src/lib/announce';
import { withReadDeadline } from '../../src/lib/readDeadline';
import { useAlertAnnouncement } from '../../src/lib/useAlertAnnouncement';
import { formatZoneInstant } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../../src/lib/evidenceTimestamp';
import { useSessionViewerTimeZone } from '../../src/lib/useSessionViewerTimeZone';
import { useHeldScreenScope } from '../../src/lib/heldScreenScope';
import { randomUUID } from 'expo-crypto';
import type { NativeUiKey } from '../../src/lib/nativeUiCopy';
import { PEER_MESSAGE_LIMIT, PEER_THREAD_WINDOW, PeerBlockUnconfirmed, PeerConversationClosed, PeerMessageNotSent, peerInitials, peerReplyBody, practicePeerMark, type PeerConversation, type PeerConversationState, type PeerMessage } from '../../src/lib/peerConversations';
import { useNativeUi } from '../../src/lib/useNativeUi';
import { messageDay } from '../../src/lib/messageTimes';
import type { MoreChoice } from '../../src/lib/moreMenu';
import { useReduceMotion } from '../../src/lib/reduceMotion';
import { haptics } from '../../src/services/haptics';
import { blockReachesChannels, loadMyPeerConversations, markMyPeerConversationRead, peerConversationsChanged, sendMyPeerMessage, setMyPeerConversationBlock, subscribePeerConversations } from '../../src/services/peerConversations';
import { useApp } from '../../src/state/AppProvider';
import { namedItemCardModels, namedItemRefusal, sameNamedItem, sentWithItem, useConversationNamedItems, type NamedItem } from '../../src/lib/conversationNamedItems';
import { myWorkToday, weekEndDay } from '../../src/lib/myWorkList';
import { useConversationItemsApi } from '../../src/features/conversationItems/useConversationItemsApi';
import { AttachItemButton, AttachedItem, MessageItemCards, MessageItemCardsFailure } from '../../src/features/conversationItems/ConversationItemParts';
import { LazyConversationFormReader, LazyConversationItemPicker } from '../../src/features/conversationItems/LazyConversationItemSheets';
import { useTheme } from '../../src/theme/ThemeProvider';
import { elevation } from '../../src/theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../../src/theme/tokens';
import { typeface } from '../../src/theme/typeface';
import { useStepUpText } from '../../src/lib/stepUpText';
import { useLeftWords, useSentWords } from '../../src/lib/leftWords';
import { SendWarning } from '../../src/components/SendWarning';
import { UnansweredMessages } from '../../src/components/UnansweredMessages';
import { createSendKeys, sentAfter, useUnansweredMessages } from '../../src/lib/unansweredMessages';

type PeerBlockFailure = 'failed' | 'unconfirmed';
const peerBlockCopy: Record<PeerBlockFailure, NativeUiKey> = {
  failed: 'That did not go through. Try again.',
  unconfirmed: 'The answer did not arrive, so we could not confirm this. If the chat does not look right, try again.',
};

// Each attempt creates new feedback even when a retry ends the same way.
type PeerSendFeedback = { kind: 'sent' | 'failed' | 'unconfirmed' | 'itemRefused' };
const peerSendCopy: Record<PeerSendFeedback['kind'], NativeUiKey> = {
  sent: 'Message sent.',
  failed: 'That message could not be sent. Your draft is still here.',
  unconfirmed: 'We could not confirm that your message was sent. Check the conversation before sending again.',
  // #14123: the attached task or form is no longer one this person may open.
  itemRefused: 'This item is no longer available to you. Remove it or retry after checking your access.',
};

// BUG-UG-NATIVE-NO-TWO-PERSON-OFFICER-CONVERSATIONS-20261118 (#9162):
// one private two-person conversation, as the website's Messages thread shows
// it: the other person's name, who can read it, the messages oldest to newest
// and a reply field. Only its two participants can read it; the server checks
// that on every read and send. Sends are online only: a failed send keeps the
// draft and is never retried by itself.
// #9189 (PR #9201): the server says whether this person may still write. Open
// shows the reply field; closed (a person left, or the other person blocked:
// it never says which) and blocked-by-you show a line instead, and either
// person can block or unblock from here. An older server sends no state,
// which means open.
// #9227: the draft and a send in flight belong to the content, not the
// reply field, so a conversation that closes keeps what the person wrote
// (shown for copying, and back in the field if it reopens), and the content's
// scope is held while a return to the app re-checks the session.
export default function PeerConversationRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { mode, session, dashboard, organizationID, sessionRestricted } = useApp();
  const { t, language } = useNativeUi();
  const scope = useHeldScreenScope(mode === 'booting', [session?.user.id, id], [organizationID, dashboard?.member.chapterID]);
  // The other person's name belongs to the conversation it was read for: it
  // is kept with that scope and shown only for it, and never beside the
  // step-up prompt, so a reused route or a restricted session never shows the
  // previous person's name. A callback from an old scope's content is ignored.
  // #13576: their picture and name float at the
  // top centre, kept with the same scope as the name always was.
  const [titled, setTitled] = useState<{ scope: string; person: ConversationPerson | null }>({ scope, person: null });
  const onPerson = useCallback((person: ConversationPerson | null) => setTitled((previous) => previous.scope === scope && previous.person?.name === person?.name && previous.person?.initials === person?.initials ? previous : { scope, person }), [scope]);
  // More shows only where it holds something (Block or
  // Unblock), and belongs to the same scope as the person.
  const [held, setHeld] = useState<{ scope: string; more: PinnedHeaderMore | null }>({ scope, more: null });
  const onMore = useCallback((more: PinnedHeaderMore | null) => setHeld((previous) => previous.scope === scope && previous.more === more ? previous : { scope, more }), [scope]);
  if (mode === 'signedOut') return <Redirect href="/sign-in" />;
  if (mode === 'mfaRequired') return <Redirect href="/mfa-challenge" />;
  const person = !sessionRestricted && titled.scope === scope ? titled.person : null;
  const heading = person?.name ?? t('Private conversation');
  const more = !sessionRestricted && held.scope === scope ? held.more : null;
  // Record #13874, area 12: System B on a private conversation's buttons.
  return (
    <SystemBButtons>
      <PinnedHeaderScreen title={heading} screenName={heading} language={language} person={person} more={more}
        portrait={(size) => person && typeof id === 'string' && id ? <ProfilePhoto size={size} conversationId={id} name={person.name} /> : null}>
        <PeerConversationContent key={scope} conversationID={typeof id === 'string' ? id : ''} live={mode === 'authenticated'} onPerson={onPerson} onMore={onMore} />
      </PinnedHeaderScreen>
    </SystemBButtons>
  );
}

// #17129: what the header shows for More until the conversation was read (PinnedHeaderMore).
const MORE_WHILE_READING: PinnedHeaderMore = { reading: true };

function PeerConversationContent({ conversationID, live, onPerson, onMore }: { conversationID: string; live: boolean; onPerson: (person: ConversationPerson | null) => void; onMore: (more: PinnedHeaderMore | null) => void }) {
  const theme = useTheme();
  const { t, locale, language, regionalFormats } = useNativeUi();
  // #9530: message times on the reader's delivered group clock, never the device's.
  const { viewerZone } = useSessionViewerTimeZone();
  const sentAt = (value: string) => formatZoneInstant(parseDatabaseTimestamp(value), language, viewerZone, regionalFormats) ?? t('time unavailable');
  // The session that pressed Send goes with the message (#9203).
  const { conversationPollConnected, session, sharedDemoVisit, locked, privacyCovered, sessionRestrictionPending } = useApp();
  const connected = useRef(conversationPollConnected !== false);
  connected.current = conversationPollConnected !== false;
  const [conversation, setConversation] = useState<PeerConversation | null>(null);
  const [error, setError] = useState(false);
  const [readNotice, setReadNotice] = useState<'reload' | 'mark' | null>(null);
  const [revision, setRevision] = useState(0);
  // Whether a list read in this signed-in stretch has listed the conversation
  // (#9227 delta F2). The kept conversation, its title, its messages and the
  // reply field show only once it has: across a return to the app they wait
  // for the read after the session check, and a missing or failed read keeps
  // them hidden. The draft and a send in flight stay with this content.
  const [fresh, setFresh] = useState(false);
  // Bumped by every state this screen learns first (a block, an unblock, a
  // send refused as closed): a read that started before it is dropped, so a
  // stale answer never puts the old state back.
  const localChange = useRef(0);
  const showState = (state: PeerConversationState) => {
    localChange.current += 1;
    setConversation((previous) => (previous && previous.id === conversationID ? { ...previous, state } : previous));
  };
  const sendingNow = useRef(false);
  const alive = useRef(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<PeerSendFeedback | null>(null);
  // #9772: one key per message text, kept across every Send of that text, so
  // Send again after a lost answer returns the first message instead of a
  // second copy. Editing the text does not drop it (#12224): returning to a
  // text whose answer was lost reuses that text's key, and a confirmed send
  // settles only its own key. Emptying the field is discarding the draft: it
  // retires every unconfirmed key, so the same words written again are a new
  // message (#12236). The keys live with this
  // content, which a sign-out, another account or another conversation
  // replaces.
  const [operations] = useState(() => createSendKeys(randomUUID));
  useEffect(() => () => { alive.current = false; }, []);
  // #14123: tasks and saved forms named in this conversation show as cards
  // after their message, for a reader who may open them; + in the field names
  // one in the next message, which keeps the item with its text until a send
  // is confirmed, under one key per text and item.
  // The cards are read with each read of the conversation (every 30 seconds
  // while connected), not on a timer of their own.
  const items = useConversationItemsApi();
  const focused = useIsFocused();
  const visit = useRef(sharedDemoVisit);
  visit.current = sharedDemoVisit;
  const reader = useRef(session);
  reader.current = session;
  const visible = focused && !locked && !privacyCovered && !sessionRestrictionPending;
  const namedItems = useConversationNamedItems({ api: items.api, scopeKey: `${items.scopeKey}:${conversationID}`, kind: 'peer', messageIDs: conversation?.messages.map((message) => message.id) ?? [], language, enabled: live && fresh, focused, pollMs: null });
  const reloadCards = useRef(namedItems.reload);
  reloadCards.current = namedItems.reload;
  const itemToday = myWorkToday(new Date(), viewerZone);
  const itemWeekEnd = weekEndDay(itemToday, regionalFormats?.weekStart ?? 1);
  const [formOpen, setFormOpen] = useState<string | null>(null);
  const [attached, setAttached] = useState<NamedItem | null>(null);
  const [picker, setPicker] = useState<'open' | 'closing' | 'closed'>('closed');
  // The picker still covers the chat until the sheet has finished closing.
  const covered = formOpen !== null || picker !== 'closed';
  // After a session check the sheet itself cannot remount until the reader
  // has access again. That first list may restore it, but must not mark.
  const sheetMounted = covered && fresh;
  // Mounted from the first +, so the sheet keeps its closing motion after that.
  const [pickerUsed, setPickerUsed] = useState(false);
  const [itemSends] = useState(() => createSendKeys(randomUUID));
  const itemCards = (messageID: string) => <MessageItemCards cards={namedItemCardModels(namedItems.cards.get(messageID), { mayOpenTasks: items.mayOpenTasks, today: itemToday, weekEnd: itemWeekEnd, locale, t })} onOpenForm={setFormOpen} />;
  const typedSend = useStepUpText<{ draft: string; attached: NamedItem | null }>(conversationID ? `peer-conversation:${conversationID}` : null,
    () => (draft.trim() ? { draft, attached } : null), (kept) => { setDraft(kept.draft); setAttached(kept.attached); });
  // Half-written words are here again after Back; sent ones are not.
  const sentWords = useSentWords(draft);
  useLeftWords<{ draft: string; attached: NamedItem | null }>(conversationID ? `peer:${conversationID}` : null,
    sentWords.unsent ? { draft, attached } : null, (left) => { setDraft(left?.draft ?? ''); setAttached(left?.attached ?? null); }, 'every');
  // Record 17151: a message that was never answered waits here after the chat was left.
  const lost = useUnansweredMessages<{ draft: string; attached: NamedItem | null }>({
    item: conversationID ? `peer:${conversationID}` : null, role: 'every', field: draft, words: sentWords,
    read: live && fresh && !error && conversation !== null, writable: conversation?.state === 'open',
    arrived: (sent, others) => sentWithItem((conversation?.messages ?? []).filter((row) => row.sentByMe && row.body.trim() === sent.body && sentAfter(row.createdAt, sent.after)),
      sent.draft.attached, namedItems, { rivals: others.flatMap((other) => other.draft.attached ?? []), linksTasks: false }),
    keysOf: (sent) => (sent.draft.attached ? itemSends : operations),
    giveBack: (sent) => {
      setDraft(sent.draft.draft); setAttached(sent.draft.attached);
      setStatus({ kind: sent.refused === 'itemRefused' ? 'itemRefused' : sent.refused ? 'failed' : 'unconfirmed' });
    },
    onArrived: (sent, open) => {
      const inField = sameNamedItem(attached, sent.draft.attached);
      // The same words with another item since then are a message of their own,
      // and that one may still be without an answer.
      if (!inField && open.some((other) => sameNamedItem(attached, other.draft.attached))) return;
      sentWords.forget();
      if (!inField) { setStatus(null); return; }
      setDraft(''); setAttached(null); setStatus({ kind: 'sent' });
    },
  });
  const discard = () => { operations.clear(); itemSends.clear(); sentWords.forget(); lost.discard(); };
  const send = async () => {
    const body = peerReplyBody(draft);
    if (sendingNow.current || body === null) return;
    const refusedSend = (error: unknown) => error instanceof PeerMessageNotSent || error instanceof PeerConversationClosed;
    const dispatch = <R,>(intent: string, key: string, work: () => Promise<R>) => lost.during(
      { body, intent, key, after: conversation?.messages.at(-1)?.createdAt ?? '', draft: { draft, attached } },
      () => sentWords.during(draft, () => typedSend((typed) => peerReplyBody(typed.draft) === body, work, refusedSend), refusedSend),
      refusedSend, (error) => (namedItemRefusal(error) === 'item' ? 'itemRefused' : 'failed'));
    if (attached && items.api && items.canShare) {
      const api = items.api;
      const item = attached;
      const intent = JSON.stringify([conversationID, body, item.kind, item.id]);
      const first = lost.before(intent);
      sendingNow.current = true; setSending(true); setStatus(null);
      try {
        const key = lost.keyFor(itemSends, intent);
        const result = await dispatch(intent, key, () => api.send({ kind: 'peer', conversationID, body, item, operationID: key }));
        itemSends.settle(intent);
        // Ledger 1712 (c): Messages re-reads its list at once, as after a plain send.
        peerConversationsChanged();
        if (!alive.current) return;
        const createdAt = typeof result.message.createdAt === 'string' ? result.message.createdAt : new Date().toISOString();
        const saved: PeerMessage = { id: result.messageID, body: typeof result.message.body === 'string' ? result.message.body : body, createdAt, sentByMe: true };
        setDraft(''); setAttached(null); setStatus({ kind: 'sent' });
        setConversation((previous) => (previous && previous.id === conversationID ? withMessage(previous, saved) : previous));
        namedItems.reload();
        void haptics.success();
      } catch (reason: unknown) {
        if (!alive.current) return;
        const refused = namedItemRefusal(reason);
        if (refused === 'conversation') {
          localChange.current += 1;
          setConversation((previous) => (previous && previous.id === conversationID && previous.state === 'open' ? { ...previous, state: 'closed' } : previous));
        // A refused second try says nothing about the first one, which may stand in the chat without its card.
        } else { setStatus({ kind: refused === 'item' && !first ? 'itemRefused' : 'unconfirmed' }); void haptics.warning(); }
      } finally {
        sendingNow.current = false;
        if (alive.current) setSending(false);
      }
      return;
    }
    if (sharedDemoVisit) {
      if (conversation?.state !== 'open') return;
      sharedDemoVisit.writeMessage(`peer:${conversationID}`, body);
      setDraft(''); setStatus(null);
      return;
    }
    sendingNow.current = true; setSending(true); setStatus(null);
    try {
      const key = lost.keyFor(operations, body);
      const saved = await dispatch(body, key, () => sendMyPeerMessage(session, conversationID, draft, key));
      if (!alive.current) return;
      operations.settle(body);
      setDraft(''); setStatus({ kind: 'sent' });
      setConversation((previous) => (previous && previous.id === conversationID ? withMessage(previous, saved) : previous));
      void haptics.success();
    } catch (reason: unknown) {
      if (!alive.current) return;
      // Closed while the screen was open: show it closed, not a failed send.
      // A block this person made meanwhile stays their own (#9201).
      if (reason instanceof PeerConversationClosed) {
        localChange.current += 1;
        setConversation((previous) => (previous && previous.id === conversationID && previous.state === 'open' ? { ...previous, state: 'closed' } : previous));
      } else { setStatus({ kind: reason instanceof PeerMessageNotSent ? 'failed' : 'unconfirmed' }); void haptics.warning(); }
    } finally {
      sendingNow.current = false;
      if (alive.current) setSending(false);
    }
  };
  // Retire pending automatic writes in the same commit as the cover, not
  // after the next paint when a session or list promise may have resolved.
  useLayoutEffect(() => {
    if (!live || !visible) {
      setFresh(false);
      // A closing picker unmounts here, so it can no longer call onClosed.
      setPicker((state) => state === 'closing' ? 'closed' : state);
      return undefined;
    }
    // Keep the form or picker mounted, but retire the previous list read.
    // Returning to the conversation requires a fresh answer for this reader.
    if (sheetMounted) return undefined;
    let current = true, loaded = false, marking = false;
    // An older list may still refresh the messages, but cannot undo a mark
    // already confirmed for this reader while the list was in flight.
    let confirmed = 0;
    const unsubscribe = subscribePeerConversations((mark) => {
      if (mark && mark.userID === reader.current?.user.id && mark.conversationID === conversationID) {
        confirmed += 1;
        setReadNotice((notice) => notice === 'mark' ? null : notice);
      }
    });
    setError(false); setReadNotice(null);
    // A slow poll or mark must not replace a newer answer's feedback.
    let requested = 0, answered = 0;
    const load = async (request: number) => {
      const startedAt = localChange.current;
      const beforeRead = confirmed;
      // Bounded: a read that never ends would keep More busy.
      const found = (await withReadDeadline(loadMyPeerConversations())).find((item) => item.id === conversationID) ?? null;
      if (!current || request < answered) return;
      answered = request;
      // A stale answer still says the conversation is listed for this person.
      if (startedAt !== localChange.current) { if (found) setFresh(true); return; }
      // A conversation that is no longer listed is gone for this person, not
      // a passing failure: the screen stops showing it.
      if (!found) throw new Error('missing');
      loaded = true;
      setConversation((previous) => keepSent(previous, found));
      setFresh(true); setError(false);
      setReadNotice((notice) => found.unreadCount && notice === 'mark' ? notice : null);
      reloadCards.current();
      // Only an open, foreground chat marks inbound messages. The next
      // successful list read retries a failure without hiding the thread.
      const canMark = () => current && !covered && request === answered && beforeRead === confirmed && AppState.currentState === 'active';
      if (!canMark()) return;
      if (visit.current) {
        practicePeerMark(visit.current, found, 'read');
      } else if (found.unreadCount && !marking) {
        marking = true;
        try {
          await markMyPeerConversationRead(reader.current, conversationID, 'read', canMark);
        } catch {
          if (canMark()) setReadNotice('mark');
        } finally {
          marking = false;
        }
      }
    };
    // The #8769 rule: a failed first read shows the unavailable state; a
    // failed later read keeps the loaded messages with a not-updated notice.
    const refresh = (first = false) => {
      if (!first && !connected.current) return;
      const request = ++requested;
      void load(request).catch((reason: unknown) => {
        if (!current || request < answered) return;
        answered = request;
        if (!loaded || (reason instanceof Error && reason.message === 'missing')) {
          loaded = false; setConversation(null); setReadNotice(null); setError(true);
        } else setReadNotice('reload');
      });
    };
    refresh(true);
    const timer = setInterval(refresh, 30000);
    return () => { current = false; unsubscribe(); clearInterval(timer); };
  }, [conversationID, covered, live, revision, sheetMounted, visible]);
  const peerName = conversation?.peerName || null;
  const peerMark = conversation ? peerInitials(conversation) : null;
  useEffect(() => { onPerson(fresh && peerName ? { name: peerName, initials: peerMark || '?' } : null); }, [fresh, peerName, peerMark, onPerson]);
  // A short conversation whose newest message already shows on the first
  // screen opens at its top so the privacy notice never starts scrolled behind
  // the floating header (#12802 / ledger 1834); a longer thread opens at its
  // newest message, and any new message while open brings the reader to the end (#13576).
  const viewportHeight = useWindowDimensions().height;
  const bottomInset = useSafeAreaInsets().bottom;
  const scrollRef = useRef<ScrollView | null>(null);
  const field = useRef<View>(null);
  const typing = useRef(false);
  const shownNewest = useRef<string | null>(null);
  const opened = useRef(false);
  const contentReady = useRef(false);
  const messagesBottom = useRef<number | null>(null);
  const newestID = conversation?.messages.at(-1)?.id ?? null;
  useEffect(() => {
    if (fresh) return;
    opened.current = false;
    shownNewest.current = null;
    contentReady.current = false;
    messagesBottom.current = null;
  }, [fresh]);
  const placeNewest = useCallback(() => {
    if (!fresh) return;
    if (!newestID) {
      opened.current = true;
      shownNewest.current = null;
      return;
    }
    if (shownNewest.current === newestID) return;
    if (opened.current) {
      shownNewest.current = newestID;
      scrollRef.current?.scrollToEnd({ animated: false });
      return;
    }
    if (!contentReady.current || messagesBottom.current === null) return;
    opened.current = true;
    shownNewest.current = newestID;
    if (channelOpensAtNewest({ contentTop: 0, threadBottom: messagesBottom.current, viewportHeight, bottomInset })) {
      scrollRef.current?.scrollToEnd({ animated: false });
    }
  }, [bottomInset, fresh, newestID, viewportHeight]);
  const onContentHeight = useCallback(() => {
    contentReady.current = true;
    placeNewest();
  }, [placeNewest]);

  const name = conversation?.peerName || t('the other person');
  // Block and Unblock live in More; Block keeps its confirm
  // step, drawn in the page and brought into view when it opens.
  const block = usePeerBlock(conversation?.id ?? conversationID, conversation?.state ?? null, showState);
  const reducedMotion = useReduceMotion();
  const blockState = conversation?.state ?? null;
  const offersBlock = Boolean(live && fresh && !error && conversation?.blockable);
  const moreRef = useRef<() => readonly MoreChoice[]>(() => []);
  moreRef.current = () => {
    if (!blockState) return [];
    if (blockState === 'blocked_by_viewer') return [{ label: t('Unblock'), run: () => { void block.change(false); } }];
    return [{ label: t('Block {name}', { name }), destructive: true, run: () => { block.confirm(); requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: !reducedMotion })); } }];
  };
  const more = useMemo<PinnedHeaderMore>(() => ({ choices: () => moreRef.current() }), []);
  const reading = !error && !(conversation && live && fresh);
  useEffect(() => { onMore(offersBlock ? more : reading ? MORE_WHILE_READING : null); }, [offersBlock, reading, more, onMore]);
  useEffect(() => () => onMore(null), [onMore]);
  if (error) {
    return <Screen>
      <StateMessage title={t('Conversation unavailable')} body={t('This conversation is not available to you any more, or it could not be read.')} />
      <Button label={t('Try again')} onPress={() => setRevision((value) => value + 1)} />
      <UnansweredMessages lost={lost} />
    </Screen>;
  }
  // `live` is false only while the app is still restoring the session.
  if (!conversation || !live || !fresh) return <Screen><StateMessage loading title={t('Loading conversation')} body={t('Getting your private messages.')} /></Screen>;
  const failure = conversation.state === 'open' && status && status.kind !== 'sent' ? t(peerSendCopy[status.kind]) : null;
  const offersRetry = failure !== null && !sending && peerReplyBody(draft) !== null;
  return <Screen fillHeight scrollRef={scrollRef} onContentHeight={onContentHeight}>
    {conversation.state !== 'open' ? <View style={styles.contact}>
      <View style={styles.audience}>
        <Ionicons accessible={false} name="lock-closed" size={13} color={theme.mutedForeground} />
        <Text style={[styles.audienceText, { color: theme.mutedForeground }]}>{t('Only you and {name} can read it', { name })}</Text>
      </View>
    </View> : null}
    {readNotice === 'reload' ? <Notice>{t('Not updated. Showing the messages that loaded earlier; this tries again shortly.')}</Notice> : null}
    {readNotice === 'mark' ? <Notice>{t('We could not confirm whether this chat was marked as read. We’ll check again when the chat updates.')}</Notice> : null}
    {conversation.messages.length >= PEER_THREAD_WINDOW ? <Body muted>{t('Showing the newest {count} messages.', { count: PEER_THREAD_WINDOW.toLocaleString(locale) })}</Body> : null}
    {conversation.messages.length === 0 ? (conversation.state === 'open' ? <Body muted>{t('No messages yet. Write the first one below.')}</Body> : null) : (
      <View
        style={styles.messages}
        onLayout={(event) => {
          messagesBottom.current = event.nativeEvent.layout.y + event.nativeEvent.layout.height;
          placeNewest();
        }}
      >
        {conversationGroups(conversation.messages, (message) => (message.sentByMe ? 'me' : 'them'), (message) => messageDay(message.createdAt, language, viewerZone, regionalFormats) ?? message.createdAt.slice(0, 10)).map(({ message, groupStart }) => <Fragment key={message.id}>
          <PeerBubble message={message} name={name} when={sentAt(message.createdAt)} groupStart={groupStart} />
          {itemCards(message.id)}
        </Fragment>)}
      </View>
    )}
    <MessageItemCardsFailure failed={namedItems.failed} onRetry={namedItems.reload} />
    <DemoMessageEchoes messages={sharedDemoVisit?.messages.get(`peer:${conversationID}`)} />
    {/* Who can read it ends the history, above the floating field (#13576). */}
    {conversation.state === 'open' ? <Text style={[styles.visibility, { color: theme.mutedForeground }]}>{t('A conversation with one officer or worker: only you and {name} can read it. Committee members, other officers and your employer cannot.', { name })}</Text> : null}
    {/* #12802 (audit android-coordinator-120, android-steward-177, android-admin-149):
        the reply field docks at the bottom of a short thread instead of
        floating under the first message. */}
    <View style={styles.fill} />
    <SendWarning lost={lost} shown={failure} busy={sending} field={field} typing={typing}>
      {failure ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{failure}</Text> : null}
      {/* A message that did not go keeps its text and offers Retry; the same
          text keeps its key, so a retry after a lost answer is never a copy. */}
      {offersRetry ? <View style={styles.choices}>
        <Button label={t('Retry')} variant="secondary" onPress={() => { void send(); }} />
        <Button label={t('Discard')} variant="quiet" onPress={() => { discard(); setDraft(''); setAttached(null); setStatus(null); }} />
      </View> : null}
    </SendWarning>
    {conversation.state === 'open' ? (
      <PeerReplyComposer
        name={name}
        draft={draft}
        sending={sending}
        status={status}
        attached={attached}
        onAttach={items.canShare ? () => { setPickerUsed(true); setPicker('open'); } : null}
        onRemoveAttached={() => { setAttached(null); if (status?.kind === 'itemRefused') setStatus(null); }}
        onDraft={(value) => {
          if (!value.trim()) discard();
          setDraft(value);
          if (status?.kind === 'sent') setStatus(null);
        }}
        onSend={() => { void send(); }}
        field={field}
        typing={typing}
      />
    ) : null}
    {conversation.state === 'closed' ? <Notice>{t('This conversation is closed. You can still read it.')}</Notice> : null}
    {conversation.state !== 'open' && sentWords.unsent && peerReplyBody(draft) !== null ? <View style={styles.unsent}>
      <Text style={[styles.unsentLabel, { color: theme.mutedForeground }]}>{t('Your message was not sent. You can copy it from here:')}</Text>
      <Text selectable accessibilityLabel={t('Your unsent message: {text}', { text: draft })} style={[styles.unsentText, { color: theme.foreground, borderColor: theme.border, backgroundColor: theme.card }]}>{draft}</Text>
      <Button label={t('Dismiss')} variant="secondary" onPress={() => { discard(); setDraft(''); setAttached(null); }} />
    </View> : null}
    {conversation.blockable ? <PeerBlockPanel block={block} state={conversation.state} name={name} /> : null}
    {pickerUsed ? <LazyConversationItemPicker open={picker === 'open'} api={items.api} mayOpenTasks={items.mayOpenTasks} onPick={setAttached}
      onClose={() => setPicker('closing')} onClosed={() => setPicker((state) => state === 'closing' ? 'closed' : state)} /> : null}
    {formOpen ? <LazyConversationFormReader key={`${items.scopeKey}:${formOpen}`} formID={formOpen} onClose={() => setFormOpen(null)} /> : null}
  </Screen>;
}

// Block from More, behind a confirm step; the person who blocked sees their own
// block and lifts it from More too. The server answers with this person's new
// state. The step's state lives with the content, so it survives a new state.
type PeerBlock = ReturnType<typeof usePeerBlock>;
function usePeerBlock(conversationID: string, state: PeerConversationState | null, onState: (state: PeerConversationState) => void) {
  // The session that pressed Block or Unblock goes with the call (#9203).
  const { session, dashboard, captureAccountSessionGuard } = useApp();
  const alive = useRef(true);
  const busyNow = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [reachesChannels, setReachesChannels] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<PeerBlockFailure | null>(null);
  useEffect(() => () => { alive.current = false; }, []);
  // A new state (blocked, unblocked, closed meanwhile) ends an open step.
  useEffect(() => { setConfirming(false); setFailed(null); }, [state]);
  const change = async (blocked: boolean) => {
    if (busyNow.current) return;
    busyNow.current = true; setBusy(true); setFailed(null);
    try {
      const current = captureAccountSessionGuard(session?.user.id ?? null);
      const next = await setMyPeerConversationBlock(session, conversationID, blocked, {
        chapterID: dashboard?.member.chapterID ?? null, current,
      });
      if (!alive.current) return;
      setConfirming(false);
      void haptics.success();
      onState(next);
    } catch (error) {
      if (alive.current) { setFailed(error instanceof PeerBlockUnconfirmed ? 'unconfirmed' : 'failed'); void haptics.warning(); }
    } finally {
      busyNow.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return {
    confirming, reachesChannels, busy, failed, change,
    confirm: () => {
      setFailed(null); setConfirming(true);
      void blockReachesChannels().then((reaches) => { if (alive.current) setReachesChannels(reaches); });
    },
    cancel: () => { setConfirming(false); setFailed(null); },
  };
}

function PeerBlockPanel({ block, state, name }: { block: PeerBlock; state: PeerConversationState; name: string }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // the failed Block or Unblock is spoken on both platforms. Each attempt
  // clears it first, so a second failure is spoken again (#10918).
  const failureText = block.failed && t(peerBlockCopy[block.failed]);
  useAlertAnnouncement(failureText);
  const failure = failureText ? <Text accessibilityRole="alert" style={{ color: theme.destructive }}>{failureText}</Text> : null;
  if (state === 'blocked_by_viewer') {
    return <View style={styles.safety}>
      <Notice spoken={t('You blocked {name}. Neither of you can send messages here.', { name: t('this person') })}>{t('You blocked {name}. Neither of you can send messages here.', { name })}</Notice>
      {failure}
    </View>;
  }
  // #12821 (android-advisor-114, android-vp-326): Block closes the conversation
  // for both people, so it takes the destructive style; this step still asks
  // before it acts.
  if (block.confirming) {
    return <View accessibilityRole="none" accessibilityLabel={t('Block {name}', { name })} style={styles.safety}>
      <Body>{t('Block {name}? Neither of you will be able to send messages here, and they will see the conversation as closed.', { name })}</Body>
      {block.reachesChannels ? <Body>{t('In campaign channels one quiet line takes the place of their posts, but what they write as a committee member, officer or Admin still shows, so that you do not miss an official notice.')}</Body> : null}
      <Button label={t('Block')} variant="danger" busy={block.busy} onPress={() => { void block.change(true); }} />
      <Button label={t('Cancel')} variant="quiet" disabled={block.busy} disabledReason={t('Wait for the current action to finish.')} onPress={block.cancel} />
      {failure}
    </View>;
  }
  return failure ? <View style={styles.safety}>{failure}</View> : null;
}

function withMessage(conversation: PeerConversation, message: PeerMessage): PeerConversation {
  if (conversation.messages.some((item) => item.id === message.id)) return conversation;
  const messages = [...conversation.messages, message].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  return { ...conversation, updatedAt: messages.at(-1)?.createdAt || conversation.updatedAt, messages };
}

// A re-read that raced a send may not list the message just sent yet; keep it
// until the server's list does.
function keepSent(previous: PeerConversation | null, next: PeerConversation): PeerConversation {
  if (!previous || previous.id !== next.id) return next;
  const known = new Set(next.messages.map((item) => item.id));
  const newest = Date.parse(next.messages.at(-1)?.createdAt ?? '') || 0;
  const pending = previous.messages.filter((item) => item.sentByMe && !known.has(item.id) && (Date.parse(item.createdAt) || 0) > newest);
  return pending.length ? { ...next, messages: [...next.messages, ...pending] } : next;
}

// #13576: a soft fill with no outline and no pointed corner, theirs neutral and
// the reader's own in green tint. The time shows once, above each group;
// nothing sits under a bubble. A screen reader still hears who, when and what.
function PeerBubble({ message, name, when, groupStart }: { message: PeerMessage; name: string; when: string; groupStart: boolean }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const mine = message.sentByMe;
  const author = mine ? t('You') : name;
  return (
    <View accessible accessibilityLabel={`${author}, ${when}: ${message.body}`} style={groupStart ? styles.groupStart : null}>
      {groupStart ? <Text style={[styles.time, { color: theme.mutedForeground }]}>{when}</Text> : null}
      <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : null]}>
        <View style={[styles.bubbleStack, mine ? styles.bubbleStackMine : null]}>
          <View style={[styles.bubble, { backgroundColor: mine ? theme.secondary : theme.muted }]}>
            <Text style={[styles.bubbleText, { color: theme.foreground }]}>{message.body}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

// The reply field and Send button are one block the page lifts above the
// keyboard while the field has focus (ScreenKeyboardReveal), as the task
// conversation's reply does. The full who-can-read sentence sits under it.
function PeerReplyComposer({ name, draft, sending, status, attached, onAttach, onRemoveAttached, onDraft, onSend, field, typing }: { name: string; draft: string; sending: boolean; status: PeerSendFeedback | null; attached: NamedItem | null; onAttach: (() => void) | null; onRemoveAttached: () => void; onDraft: (value: string) => void; onSend: () => void; field: RefObject<View | null>; typing: RefObject<boolean> }) {
  const theme = useTheme();
  const { t, locale } = useNativeUi();
  const keyboardReveal = useRevealAboveKeyboard();
  const { fontScale } = useWindowDimensions();
  const hasText = peerReplyBody(draft) !== null;
  const ready = hasText && !sending;
  const statusText = status ? t(peerSendCopy[status.kind]) : '';
  const announceStatus = useAccessibilityAnnouncementQueue(useId());
  // Sent, or why not, is queued for VoiceOver and TalkBack alike: a live
  // region on a line mounted with its words is dropped on Android (#10918).
  // Each send gives a new status, so the same words are spoken again.
  useEffect(() => {
    if (status) return announceStatus(statusText);
    return undefined;
  }, [announceStatus, status, statusText]);
  return <View ref={field} collapsable={false} style={styles.dock}>
    {status?.kind === 'sent' ? <Text style={{ color: theme.mutedForeground }}>{statusText}</Text> : null}
    {/* Ledger 1712 (d): no Remove after an unconfirmed send, so Retry keeps its operation key. */}
    {attached ? <AttachedItem item={attached} onRemove={sending || status?.kind === 'unconfirmed' ? null : onRemoveAttached} /> : null}
    <View style={[styles.composer, elevation.level2, { backgroundColor: theme.input, borderColor: theme.border }, onAttach ? styles.composerWithAttach : null]}>
      {onAttach ? <AttachItemButton sending={sending} onPress={onAttach} /> : null}
      <TextInput
        accessibilityLabel={t('Write to {name}', { name })}
        multiline
        maxLength={PEER_MESSAGE_LIMIT}
        editable={!sending}
        keyboardAppearance={theme.appearance}
        selectionColor={theme.primary}
        value={draft}
        onChangeText={onDraft}
        onFocus={() => { typing.current = true; keyboardReveal.reveal(field.current); }}
        onBlur={() => { typing.current = false; keyboardReveal.release(field.current); }}
        placeholder={t('Write a private message…')}
        placeholderTextColor={theme.quietForeground}
        style={[styles.input, { color: theme.foreground, maxHeight: composerMaxHeight(fontScale) }]}
      />
      {/* Send appears once there is text; while sending it stays, says so
          and cannot be pressed twice. */}
      {hasText ? <Pressable
        accessibilityRole="button"
        accessibilityLabel={sending ? t('Sending message') : t('Send message')}
        accessibilityState={{ disabled: !ready, busy: sending }}
        disabled={!ready}
        onPress={onSend}
        style={({ pressed }) => [styles.send, { backgroundColor: ready ? theme.primary : theme.muted, opacity: pressed && ready ? 0.82 : 1 }]}
      >
        <Ionicons name="arrow-up" size={22} color={ready ? theme.primaryForeground : theme.mutedForeground} />
      </Pressable> : null}
    </View>
    {conversationCountShows(draft.length, PEER_MESSAGE_LIMIT) ? <Text style={[styles.counter, { color: theme.mutedForeground }]}>{draft.length.toLocaleString(locale)}/{PEER_MESSAGE_LIMIT.toLocaleString(locale)}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  contact: { alignItems: 'center', gap: spacing.xs, paddingBottom: spacing.md },
  audience: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  audienceText: { flexShrink: 1, fontSize: 12, lineHeight: 17, ...typeface.bodyMedium, textAlign: 'center' },
  messages: { gap: spacing.xs },
  groupStart: { gap: spacing.xs, paddingTop: spacing.md },
  bubbleRow: { flexDirection: 'row' },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubbleStack: { maxWidth: '82%', gap: 3 },
  bubbleStackMine: { alignItems: 'flex-end' },
  bubble: { borderRadius: 20, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  bubbleText: { fontSize: 16, lineHeight: 22 },
  time: { fontSize: 12, lineHeight: 17, ...typeface.controlStrong, textAlign: 'center' },
  dock: { gap: spacing.xs, paddingTop: spacing.md },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  composer: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderRadius: 24, paddingLeft: spacing.md, paddingRight: 2, paddingVertical: 2 },
  // #14123: + sits at the field's start, its own 48 pt target inside the capsule.
  composerWithAttach: { paddingLeft: 2 },
  input: { flex: 1, minHeight: minimumTouchTarget - 4, maxHeight: 120, paddingVertical: 10, fontSize: 16, lineHeight: 22, textAlignVertical: 'center' },
  send: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  counter: { alignSelf: 'flex-end', fontSize: 11, lineHeight: 15, ...typeface.control },
  visibility: { fontSize: 12, lineHeight: 17, ...typeface.bodyMedium, paddingTop: spacing.md },
  safety: { gap: spacing.sm, paddingTop: spacing.md },
  unsent: { gap: spacing.xs, paddingTop: spacing.md },
  unsentLabel: { fontSize: 13, lineHeight: 18, ...typeface.bodyMedium },
  unsentText: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 16, lineHeight: 22 },
});
